# Sổ tay Triển khai, Bảo mật & Vận hành (API-GPT)

Tài liệu này hướng dẫn cấu hình môi trường Production, xác thực webhook thanh toán HMAC-SHA256, xử lý mã lỗi mua hàng từ InfinityAPI Resell API và khắc phục sự cố trong quy trình hoàn tiền.

---

## 1. Checklist tăng cường bảo mật Production (Production Hardening)

Trước khi mở dịch vụ cho khách hàng thật, kiểm tra và xác nhận toàn bộ các mục sau:

### 1.1. Biến môi trường & Bí mật
- [ ] `RESELL_MOCK_MODE=false` (tắt hoàn toàn Mock Server nội bộ; backend sẽ tự kiểm tra bảo mật khi khởi động và **từ chối chạy** nếu thiếu `RESELL_TOKEN`, bí mật yếu hoặc còn bật giả lập thanh toán).
- [ ] `ALLOW_PAYMENT_SIMULATION=false` (tắt hoàn toàn endpoint `/api/orders/:order_code/simulate-payment` và nút giả lập thanh toán trên UI).
- [ ] `COOKIE_SECURE=true` (bắt buộc trên HTTPS / Dokploy để cookie phiên chỉ gửi qua kết nối mã hóa).
- [ ] `RESELL_TOKEN` được cung cấp **duy nhất** qua biến môi trường hoặc trình quản lý bí mật trên máy chủ backend; không tồn tại trong git history, ảnh Docker, frontend bundle hay tệp `.env.example`.
- [ ] `APP_SECRET` là chuỗi ngẫu nhiên tối thiểu 32 byte (64 ký tự hex), khác hoàn toàn với `PAYMENT_WEBHOOK_SECRET`.
- [ ] `PAYMENT_WEBHOOK_SECRET` là chuỗi ngẫu nhiên tối thiểu 32 byte, khớp chính xác với khóa ký phía cổng thanh toán.
- [ ] `ADMIN_EMAIL` và `ADMIN_PASSWORD` (`>= 8` ký tự mạnh) được thiết lập cho lần khởi động đầu tiên trên cơ sở dữ liệu trống (khi `RESELL_MOCK_MODE=false`, hệ thống **tuyệt đối không** tạo tài khoản mẫu `admin@apigpt.local` / `customer@apigpt.local`).
- [ ] `CORS_ORIGIN` trỏ chính xác về tên miền HTTPS của storefront (ví dụ `https://gpt.empirex.org`), không dùng `*`.
- [ ] `BACKEND_URL` trỏ về địa chỉ nội bộ của backend Rust (`http://127.0.0.1:8080`), không công khai cổng `8080` ra mạng ngoài.

### 1.2. Mạng, TLS & Phân quyền
- [ ] Toàn bộ lưu lượng người dùng đi qua Reverse Proxy (Nginx / Caddy / Cloudflare) có chứng chỉ HTTPS hợp lệ (TLS 1.2+).
- [ ] Chỉ mở public tới Next.js frontend và tuyến webhook thanh toán (nếu cổng thanh toán gọi trực tiếp qua reverse proxy, nên giới hạn IP allowlist của nhà cung cấp thanh toán).
- [ ] Xác minh các tuyến `/api/admin/*` trả về `401 Unauthorized` khi chưa đăng nhập và `403 Forbidden` đối với tài khoản vai trò `customer`.
- [ ] Xác minh các tuyến công khai (`/api/products`, `/api/products/:id`, `/api/products/:id/quote`, `/api/orders/:code`) **không bao giờ** trả về `wholesale_vnd`, `debited_usd`, số dư ví CTV hay thông tin hoàn tiền nội bộ đối với tài khoản khách.
- [ ] Không tạo hoặc giữ lại tài khoản sandbox mặc định (`admin@apigpt.local`, `customer@apigpt.local`) trên cơ sở dữ liệu Production.

### 1.3. Cơ sở dữ liệu SQLite & Nhật ký (Logging)
- [ ] Thư mục `backend/data/` có quyền truy cập hạn chế chỉ dành cho user chạy tiến trình backend (ví dụ `chmod 700 backend/data && chmod 600 backend/data/shop.db`).
- [ ] Thiết lập sao lưu định kỳ SQLite an toàn (dùng `sqlite3 backend/data/shop.db ".backup '/backup/shop-YYYYMMDD.db'"`, không copy thô khi đang ghi WAL).
- [ ] Kiểm tra cấu hình log (ví dụ `RUST_LOG=info`): tuyệt đối không bật trace dump raw HTTP headers/body để tránh vô tình ghi `Authorization: Bearer ...`, `RESELL_TOKEN`, khóa GPT đầy đủ (`sk-...`) hay nội dung đơn hàng nhạy cảm.
- [ ] Luôn giữ `RESELL_RATE_LIMIT_RPS <= 1200` (tính tổng trên toàn bộ route và tác vụ nền) và `RESELL_TIMEOUT_SECS` ở mức hợp lý (mặc định `15` giây).

---

## 2. Đặc tả Webhook thanh toán & Chữ ký HMAC-SHA256

### 2.1. Endpoint & Headers

- **Method & Path**: `POST /api/webhooks/payment`
- **Headers bắt buộc**:
  - `Content-Type: application/json`
  - `X-Webhook-Signature: <chuỗi hex chữ thường của HMAC-SHA256>`

### 2.2. Định dạng JSON Payload

```json
{
  "order_code": "ORD-20261231-A1B2C3",
  "paid_amount_vnd": 150000,
  "buyer_user_id": "550e8400-e29b-41d4-a716-446655440000",
  "provider_tx_id": "PAYGW-TX-99887766"
}
```

### 2.3. Cách tính chữ ký `X-Webhook-Signature`

1. Lấy nguyên văn chuỗi byte thô (**raw request body bytes**) của payload JSON trước khi gửi (không chuẩn hóa lại khoảng trắng hay thay đổi thứ tự key sau khi ký).
2. Tính `HMAC-SHA256(key = PAYMENT_WEBHOOK_SECRET, message = raw_body_bytes)`.
3. Mã hóa kết quả sang chuỗi **hex chữ thường** (64 ký tự) và đặt vào header `X-Webhook-Signature`.
4. Backend so sánh chữ ký theo thuật toán hằng thời gian (constant-time) để chống timing attack.

**Ví dụ tạo chữ ký và gửi thử webhook cục bộ (Windows PowerShell):**

```powershell
$secret = $env:PAYMENT_WEBHOOK_SECRET
$body = '{"order_code":"ORD-TEST-001","paid_amount_vnd":150000,"buyer_user_id":"user-1","provider_tx_id":"TX-001"}'

$hmac = New-Object System.Security.Cryptography.HMACSHA256
$hmac.Key = [System.Text.Encoding]::UTF8.GetBytes($secret)
$hashBytes = $hmac.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($body))
$signature = ($hashBytes | ForEach-Object { $_.ToString("x2") }) -join ""

Invoke-RestMethod -Method Post `
  -Uri "http://127.0.0.1:8080/api/webhooks/payment" `
  -Headers @{ "X-Webhook-Signature" = $signature } `
  -ContentType "application/json" `
  -Body $body
```

**Ví dụ trên Linux / macOS (`bash` + `openssl` + `curl`):**

```bash
BODY='{"order_code":"ORD-TEST-001","paid_amount_vnd":150000,"buyer_user_id":"user-1","provider_tx_id":"TX-001"}'
SIGNATURE=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$PAYMENT_WEBHOOK_SECRET" -hex | awk '{print $NF}')

curl -X POST "http://127.0.0.1:8080/api/webhooks/payment" \
  -H "Content-Type: application/json" \
  -H "X-Webhook-Signature: ${SIGNATURE}" \
  -d "$BODY"
```

### 2.4. Chuỗi xác minh & Idempotency phía máy chủ

Khi nhận `POST /api/webhooks/payment`, backend bắt buộc thực hiện theo đúng thứ tự:

1. Xác thực chữ ký `X-Webhook-Signature` bằng `PAYMENT_WEBHOOK_SECRET`. Nếu sai hoặc thiếu -> từ chối (`401`/`403`).
2. Tra cứu đơn theo `order_code` và kiểm tra đối khớp tuyệt đối:
   - `paid_amount_vnd == retail_total_vnd`
   - `buyer_user_id == order.buyer_user_id`
3. Bảo đảm idempotent khi webhook đến trùng lặp hoặc 2 yêu cầu song song: ràng buộc `UNIQUE(order_code)`, `UNIQUE(request_id)` cùng chuyển trạng thái nguyên tử đảm bảo **tối đa 1 yêu cầu `POST /orders`** được gửi lên InfinityAPI (kèm header `Idempotency-Key: <request_id>`).
4. Kiểm tra chéo phản hồi từ InfinityAPI (`request_id`, `millions`, `validity_days`, `quantity`, `wholesale_vnd`, `keys.len() == quantity`) trước khi lưu khóa và bàn giao cho đúng người mua.

---

## 3. Sổ tay xử lý mã lỗi mua hàng & đối soát (Purchase Runbook)

Mọi phản hồi từ InfinityAPI chỉ hợp lệ khi **HTTP `200` VÀ `code == 0`**. Khi phát sinh lỗi, hệ thống ánh xạ trạng thái và xử lý theo bảng dưới đây:

| Mã lỗi / HTTP Status | Trạng thái đơn nội bộ | Hành vi tự động của hệ thống | Quy trình xử lý của Admin |
| :--- | :--- | :--- | :--- |
| `PRICE_CHANGED` | `needs_admin_action` | **Dừng mua ngay**, không tự mua theo giá nhập mới; gắn cờ cảnh báo Admin. | 1. Mở `/admin/pricing` xem `wholesale_vnd` mới.<br>2. Cập nhật `retail_vnd` nếu cần cho đơn tương lai.<br>3. Liên hệ khách hàng (hoàn tiền hoặc xác nhận chênh lệch) và xử lý đơn tồn. |
| `OUT_OF_STOCK` / `PRODUCT_UNAVAILABLE` | `needs_admin_action` | **Dừng mua ngay**, gắn cờ cảnh báo Admin; ngăn khách tiếp tục mua gói không còn `enabled && available`. | 1. Kiểm tra tồn kho thực tế tại `/admin/pricing`.<br>2. Thông báo khách hàng chờ nhập hàng hoặc thực hiện hoàn tiền phía shop. |
| `INSUFFICIENT_BALANCE` | `needs_admin_action` | Tại bước báo giá: trả `can_buy: false` kèm `shortfall_usd`. Tại bước mua: **dừng mua ngay**, cảnh báo Admin. | 1. Mở `/admin` kiểm tra số dư ví USD/VND và tỷ giá `rate_vnd`.<br>2. Nạp thêm tiền qua liên kết `topup_url` (từ `GET /balance`).<br>3. Sau khi ví đủ số dư, thực hiện đối soát / xử lý đơn tại `/admin/orders`. |
| `ORDER_CONFLICT` / `ORDER_KEYS_UNAVAILABLE` | `manual_reconciliation_required` | **Không tự tạo `request_id` mới**, dừng mọi lần thử lại tự động. | 1. Mở `/admin/orders` (tab **Lịch sử đơn CTV**) kiểm tra theo `request_id` / `supplier_order_id`.<br>2. Đối chiếu lịch sử ví (`/admin/orders`, tab **Giao dịch ví**).<br>3. Liên hệ hỗ trợ InfinityAPI kèm `request_id` (không gửi token hoặc khóa GPT). |
| Timeout / Mất kết nối / Body thiếu / HTTP `5xx` | `pending_reconciliation` | Giữ nguyên đơn ở trạng thái chờ đối soát; **tuyệt đối không tự tạo UUID mới**. | 1. Nhấn **Đối soát ngay** (`POST /api/admin/orders/:order_code/reconcile`).<br>2. Backend kiểm tra `GET /orders/by-request/{request_id}/payment-status`.<br>3. Nếu `payment_status == "paid"` -> tự động gọi `GET /orders/by-request/{request_id}` lấy khóa và bàn giao (không trừ tiền lần 2).<br>4. Chỉ retry `POST /orders` khi nhận chính xác **HTTP `404` với `reason == "ORDER_NOT_FOUND"`**, giữ nguyên đúng 5 trường gốc & cùng UUID `request_id`, tối đa 3 lần. |
| HTTP `429` (Too Many Requests) | Giữ trạng thái hiện tại / hoãn thử lại | Tự động chờ theo đúng giá trị header `Retry-After` trước khi gọi lại. | Kiểm tra nhật ký xem có đợt đối soát hàng loạt hay tiến trình ngoài nào khiến tổng lưu lượng tiến sát `1,200 req/s` (`RESELL_RATE_LIMIT_RPS`) hay không. |
| HTTP `410` (Gone khi đọc khóa) | `delivery_halted_gone` | **Lập tức dừng giao khóa tự động cho khách** để tránh bàn giao khóa đã bị thu hồi/không còn hiệu lực. | 1. Mở `/admin/orders`, chọn đơn bị tạm dừng và mở hộp thoại **Xem khóa còn hiệu lực** (`GET /api/admin/orders/:order_code/active-keys`).<br>2. Đối chiếu các khóa còn hợp lệ với lịch sử hoàn tiền tại `/admin/refunds`.<br>3. Chỉ bàn giao/xử lý thủ công sau khi đã đối soát xong. |

> **Lưu ý khi thử lại `POST /orders`**: Không bao giờ đổi `request_id` hay thay đổi bất kỳ trường nào trong 5 trường (`request_id`, `millions`, `validity_days`, `quantity`, `wholesale_vnd`) cho cùng một đơn hàng đã lưu. Việc sinh UUID mới khi chưa chắc đơn cũ thất bại sẽ dẫn đến trừ tiền 2 lần trên ví CTV.

---

## 4. Sổ tay xử lý sự cố hoàn tiền (Refund Troubleshooting)

Quy trình hoàn tiền chỉ dành cho **Admin / Chủ shop** tại `/admin/keys` và `/admin/refunds`. Mọi yêu cầu hoàn tiền đều phải đi qua 2 bước: lấy báo giá mới nhất (`GET /api/admin/keys/:key_id`) -> xác nhận thủ công (`confirmed: true`, `reason` từ 1–300 ký tự không chứa khóa thật) -> gửi `POST /api/admin/refunds` (backend lưu trước UUID v4 `request_id` và gắn `Idempotency-Key`).

### 4.1. Bảng xử lý mã lỗi hoàn tiền

| Mã lỗi / Tình huống | Nguyên nhân | Cách khắc phục |
| :--- | :--- | :--- |
| `400 Bad Request` khi tìm khóa | Ô tìm kiếm chứa khóa đầy đủ (`sk-...`) hoặc định dạng không hợp lệ. | Chỉ nhập **đúng 4 ký tự cuối của khóa** hoặc **UUID** (mã đơn / mã hoàn tiền). Không bao giờ dán khóa GPT đầy đủ vào ô tìm kiếm hay ô lý do hoàn tiền. |
| `409 REFUND_CHANGED` | Trong lúc chờ Admin xác nhận, khóa vừa phát sinh thêm token sử dụng, đổi số tiền hoàn dự kiến (`expected_refund_vnd`) hoặc đổi chế độ (`expected_mode`). | Nhấn **Cập nhật báo giá mới** trên hộp thoại hoàn tiền để gọi lại `GET /api/admin/keys/:key_id`, kiểm tra số tiền hoàn & chế độ mới rồi xác nhận gửi lại. |
| `409 REFUND_CONFLICT` | Đã có một yêu cầu hoàn tiền đang xử lý cho khóa này (`pending_id`) hoặc `request_id` trùng với yêu cầu khác. | Không tạo thêm yêu cầu mới. Chuyển sang `/admin/refunds` để kiểm tra bản ghi đang tồn tại hoặc bấm **Đối soát hoàn tiền** (`POST /api/admin/refunds/:request_id/reconcile`). |
| `409 REFUND_UNAVAILABLE` hoặc `eligible: false` | Khóa không đủ điều kiện hoàn theo chính sách (đã dùng hết hạn mức, hết hạn, đã hoàn trước đó, khóa bị chỉnh sửa `modified`, hoặc khóa đã nạp Redeem top-up). | Đọc trường `block_reason` và cờ cảnh báo `modified` / Redeem hiển thị trên hộp thoại báo giá để giải thích rõ cho khách. Không cố gửi `POST /refunds`. |
| `403 REFUND_DISABLED` | Chức năng hoàn tiền đang ở chế độ `disabled` trên tài khoản CTV hoặc cho gói sản phẩm này. | Kiểm tra chính sách tài khoản đại lý trên InfinityAPI; nếu cần mở quyền hoàn tiền, liên hệ quản trị viên InfinityAPI. |
| `404 RESELL_KEY_NOT_FOUND` hoặc `404 REFUND_NOT_FOUND` | Không tìm thấy `key_id` hoặc mã khoản hoàn trên tài khoản CTV hiện tại. | Kiểm tra lại `key_id` / `refund_id` dạng chuỗi và đúng tài khoản CTV — đặc biệt tránh lỗi làm tròn số nguyên 64-bit nếu tích hợp công cụ ngoài (ví dụ `"9007199254740993"` vượt `Number.MAX_SAFE_INTEGER = 9007199254740991`). |
| Lỗi mạng / timeout khi gửi `POST /refunds` | Không rõ yêu cầu đã được InfinityAPI tiếp nhận hay chưa. | Vào `/admin/refunds`, tìm bản ghi hoàn tiền theo `request_id` đã lưu và bấm **Đối soát hoàn tiền** (`POST /api/admin/refunds/:request_id/reconcile`). Backend giữ nguyên UUID `request_id` gốc để truy vấn trạng thái an toàn. |

### 4.2. Đối soát sau hoàn tiền theo chế độ (`auto` vs `review`)

- **Chế độ `auto` (`status: approved`)**:
  - Khóa bị thu hồi ngay lập tức và tiền hoàn được cộng lại ví CTV.
  - Xác nhận đối khớp tại 2 nơi:
    1. `/admin/orders` -> tab **Giao dịch ví**: có bản ghi loại `resell_refund` khớp số tiền hoàn.
    2. `/admin/orders` -> tab **Lịch sử đơn CTV** (hoặc `/admin/refunds`): các trường `refunded_count` và `refunded_vnd` được cập nhật tương ứng.
- **Chế độ `review` (`status: pending`)**:
  - Yêu cầu đang chờ InfinityAPI duyệt thủ công.
  - Theo dõi định kỳ tại `/admin/refunds` (bộ lọc `pending`) và sử dụng nút **Đối soát hoàn tiền**:
    - Nếu chuyển `approved`: đối chiếu giao dịch ví `resell_refund` và cập nhật hoàn tiền cho khách hàng.
    - Nếu chuyển `rejected`: xem lý do từ chối, khóa không bị hoàn tiền và tiếp tục giữ trạng thái hiện có.

---

## 5. Quy trình triển khai Production & Kiểm tra sau phát hành

### 5.1. Triển khai bằng Docker / Dokploy (Khuyến nghị — 1 container)

[Dockerfile](../Dockerfile) ở thư mục gốc xây dựng đa tầng gồm Rust release (`api-gpt-backend` lắng nghe nội bộ `127.0.0.1:8080`) và Next.js standalone (`0.0.0.0:3000`), điều phối qua [docker/entrypoint.sh](../docker/entrypoint.sh) (hỗ trợ dừng êm `SIGTERM`/`SIGINT`):

1. **General → Build type**:
   - **Builder**: `Dockerfile`
   - **Docker File**: `Dockerfile`
   - **Docker Context Path**: `.`
   - **Docker Build Stage**: *(để trống)*
2. **General → Volumes** (chọn tab **Volume**):
   - **Volume name**: `api-gpt-data`
   - **Mount path**: `/app/data` (SQLite tự lưu tại `/app/data/shop.db`)
3. **General → Domains**:
   - **Container Port**: `3000`
   - **HTTPS**: bật `On` (Let's Encrypt)
4. **Environment**:
   - Điền `RESELL_API_BASE_URL`, `RESELL_TOKEN`, `RESELL_MOCK_MODE=false`, `ALLOW_PAYMENT_SIMULATION=false`, `COOKIE_SECURE=true`, `APP_SECRET`, `PAYMENT_WEBHOOK_SECRET`, `CORS_ORIGIN=https://<ten-mien>`, `DATABASE_URL=sqlite:///app/data/shop.db?mode=rwc`, `ADMIN_EMAIL` và `ADMIN_PASSWORD`.

### 5.2. Biên dịch bản phát hành thủ công (Bare-metal / VPS)

**Backend Rust:**

```bash
cd backend
cargo build --release
# Tệp nhị phân tạo ra tại: backend/target/release/api-gpt-backend (hoặc .exe trên Windows)
```

**Frontend Next.js:**

```bash
cd frontend
npm ci
npm run build
# Khởi chạy production server:
npm run start
```

### 5.3. Kiểm tra nhanh sau triển khai (Post-Deploy Smoke Check)

1. Kiểm tra sức khỏe hệ thống (chạy nội bộ trên server):
   ```bash
   curl -s http://127.0.0.1:8080/api/health
   ```
   Xác nhận phản hồi có:
   - `"status": "ok"`
   - `"mock_mode": false`
   - `"token_configured": true`
   - `"gpt_base_url": "https://api.infinityapi.pro/v1"`
2. Mở trang chủ storefront qua HTTPS, xác nhận danh mục gói GPT tải được và mô tả hiển thị đúng xuống dòng.
3. Mở DevTools Network (chưa đăng nhập hoặc tài khoản khách): xác nhận `/api/products` không chứa `wholesale_vnd`, và gọi `/api/admin/balance` trả về HTTP `401` / `403`.
4. Đăng nhập tài khoản Admin trên `/admin`, kiểm tra hiển thị số dư ví CTV, tỷ giá và liên kết `topup_url` (không thực hiện lệnh mua/hoàn thử bằng tiền thật trên Production).
