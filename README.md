# API-GPT — Cửa hàng bán & quản trị khóa API GPT (InfinityAPI Resell)

**API-GPT** là nền tảng bán lẻ khóa API GPT cho khách hàng cuối kết hợp bảng điều khiển quản trị đại lý (CTV) tích hợp trực tiếp với **InfinityAPI Resell API**, được xây dựng trên kiến trúc **Rust (Axum + SQLite)** phía máy chủ và **Next.js (App Router) + shadcn/ui** phía giao diện.

---

## 1. Kiến trúc hệ thống

```mermaid
flowchart LR
    Browser["Trình duyệt (Khách hàng / Admin)"] -->|Same-origin /api/*| Next["Next.js Frontend (App Router + shadcn/ui)"]
    Next -->|Proxy nội bộ BACKEND_URL| Rust["Rust Axum Backend"]
    PaymentGW["Cổng thanh toán"] -->|POST /api/webhooks/payment + HMAC-SHA256| Rust
    Rust <--> DB[("SQLite (backend/data/shop.db)")]
    Rust -->|Rate Limiter 1,200 req/s + Timeout 15s + Bearer RESELL_TOKEN| Upstream["InfinityAPI Resell API / Mock Server"]
```

### Nguyên tắc kiến trúc & ranh giới bảo mật

- **Ranh giới bí mật tuyệt đối phía server**: `RESELL_TOKEN` chỉ được nạp từ biến môi trường của backend Rust. Frontend chỉ gọi các tuyến cùng nguồn `/api/*` (được `next.config.ts` chuyển tiếp sang `BACKEND_URL`), không bao giờ gọi trực tiếp InfinityAPI và không bao giờ nhận `RESELL_TOKEN`.
- **Tách biệt quyền Khách hàng (`customer`) và Chủ shop (`admin`)**: Mọi thông tin nhạy cảm phía đại lý — bao gồm giá nhập `wholesale_vnd`, số dư ví CTV (`GET /balance`), lịch sử đơn/ví CTV, tra cứu khóa (`GET /keys`) và thao tác hoàn tiền (`POST /refunds`) — đều bị chặn ở tầng backend bằng kiểm tra phiên và vai trò (HTTP `401`/`403`), tuyệt đối không lọt ra API công khai hay tài khoản khách.
- **Điều phối tốc độ & độ tin cậy toàn cục**: Mọi yêu cầu đi ra InfinityAPI (từ API người dùng, bảng điều khiển Admin đến tác vụ đối soát) đều đi qua một bộ giới hạn tốc độ dùng chung tối đa **1,200 req/s** (`RESELL_RATE_LIMIT_RPS=1200`), áp dụng timeout kết nối + toàn phiên (`RESELL_TIMEOUT_SECS=15`), và chỉ chấp nhận dữ liệu khi đồng thời thỏa mãn **HTTP `200` VÀ `code == 0`**.
- **Không lộ bí mật trong log/URL/lỗi**: Hệ thống không ghi `RESELL_TOKEN`, header `Authorization`, khóa GPT đầy đủ (`sk-...`) hay nội dung đơn hàng nhạy cảm vào log, query string hoặc thông báo lỗi trả về client.

---

## 2. Cấu trúc thư mục

```text
API-GPT/
├── backend/              # Máy chủ Rust Axum, SQLx SQLite, Resell Client, Mock Server & 24 kiểm thử tự động
├── frontend/             # Ứng dụng Next.js (App Router, shadcn/ui, giao diện Console Sidebar Light/Dark chuẩn ChatGPT)
│   └── public/brand/     # Bộ nhận diện collab EMPIRE X × GPT (SVG/PNG sáng-tối & biểu tượng vuông)
├── docker/
│   └── entrypoint.sh     # Script khởi chạy đồng thời Rust (:8080) + Next.js standalone (:3000) trong 1 container
├── docs/
│   └── SETUP.md          # Sổ tay vận hành, bảo mật Production, triển khai Dokploy, HMAC webhook & xử lý sự cố
├── scripts/
│   └── dev.ps1           # Script PowerShell kiểm tra .env và khởi chạy nhanh môi trường Mock Mode
├── Dockerfile            # Build đa tầng Production (Rust release + Next.js standalone) cho Docker / Dokploy
├── .dockerignore         # Loại trừ target, SQLite db, node_modules, .next và .env khỏi build context
├── .env.example          # Mẫu biến môi trường an toàn (RESELL_TOKEN để trống)
├── .gitignore            # Loại trừ target, SQLite db, node_modules, .next, .env và log
└── README.md             # Tài liệu tổng quan & hướng dẫn sử dụng
```

---

## 3. Hướng dẫn cấu hình môi trường

### Bước 1: Tạo tệp `.env` từ mẫu

**Windows PowerShell:**

```powershell
Copy-Item .env.example .env
```

**Linux / macOS:**

```bash
cp .env.example .env
```

### Bước 2: Điền cấu hình an toàn

Mở `.env` và kiểm tra các biến chính:

| Biến môi trường | Mặc định (Mock) | Vai trò |
| :--- | :--- | :--- |
| `RESELL_API_BASE_URL` | `https://api.infinityapi.pro/api/v1/resell-api` | URL gốc của InfinityAPI Resell API |
| `RESELL_TOKEN` | *(để trống)* | Khóa API CTV dùng cho header `Authorization: Bearer <token>` |
| `RESELL_MOCK_MODE` | `true` | `true` để chạy Mock Server cục bộ; `false` để gọi API thật |
| `RESELL_TIMEOUT_SECS` | `15` | Timeout kết nối + phản hồi tới InfinityAPI (giây) |
| `RESELL_RATE_LIMIT_RPS` | `1200` | Giới hạn tốc độ yêu cầu đi ra InfinityAPI toàn cục |
| `DATABASE_URL` | `sqlite://data/shop.db?mode=rwc` | Chuỗi kết nối SQLite (lưu tại `backend/data/shop.db`) |
| `APP_SECRET` | *(tự tạo chuỗi mạnh)* | Khóa bí mật ký session cookie |
| `PAYMENT_WEBHOOK_SECRET` | *(tự tạo chuỗi mạnh)* | Khóa bí mật xác thực chữ ký HMAC-SHA256 của webhook thanh toán |
| `ALLOW_PAYMENT_SIMULATION` | `true` | Bật nút giả lập thanh toán trong sandbox; **bắt buộc `false`** trên Production |
| `COOKIE_SECURE` | `false` | Bật cờ `Secure` cho session cookie; **bắt buộc `true`** khi chạy HTTPS / Dokploy |
| `ADMIN_EMAIL` | *(để trống)* | Email tài khoản quản trị CTV khởi tạo lần đầu khi `RESELL_MOCK_MODE=false` |
| `ADMIN_PASSWORD` | *(để trống)* | Mật khẩu tài khoản quản trị lần đầu (`>= 8` ký tự) khi `RESELL_MOCK_MODE=false` |
| `PORT` | `8080` | Cổng lắng nghe của Rust backend (khi chạy cục bộ) |
| `CORS_ORIGIN` | `http://localhost:3000` | Origin được phép truy cập backend (đặt `https://<ten-mien>` trên Production) |
| `BACKEND_URL` | `http://127.0.0.1:8080` | Địa chỉ backend để Next.js proxy `/api/*` |

Tạo khóa ngẫu nhiên 32 byte cho `APP_SECRET` và `PAYMENT_WEBHOOK_SECRET`:

```powershell
# Windows PowerShell
-join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) })
```

```bash
# Linux / macOS
openssl rand -hex 32
```

> **Quy tắc bảo mật bắt buộc**
> - Chỉ điền `RESELL_TOKEN` trực tiếp vào `.env` (hoặc trình quản lý bí mật) trên máy chủ triển khai.
> - Tuyệt đối **không commit** `.env`, không dán `RESELL_TOKEN`, header `Authorization`, khóa GPT đầy đủ (`sk-...`) hay bí mật vào khung chat, mã nguồn, URL hoặc log.

### So sánh Mock Mode và Production Mode

| Tiêu chí | Mock Mode (Phát triển & Kiểm thử) | Production Mode (Vận hành thật) |
| :--- | :--- | :--- |
| `RESELL_MOCK_MODE` | `true` | `false` |
| `RESELL_TOKEN` | Để trống | Bắt buộc điền khóa API CTV thật trên server |
| `ALLOW_PAYMENT_SIMULATION` | `true` | **Bắt buộc `false`** |
| Giao dịch tới InfinityAPI | Chạy Mock Server cục bộ, **không mua/hoàn tiền thật** | Gọi thật tới `RESELL_API_BASE_URL` |
| Tài khoản mẫu có sẵn | Tự động tạo `admin@apigpt.local` / `Admin123!` và `customer@apigpt.local` / `Customer123!` | **Không tạo tài khoản mẫu**; khởi tạo duy nhất admin thật từ `ADMIN_EMAIL`/`ADMIN_PASSWORD` và từ chối khởi động nếu thiếu bí mật mạnh |

---

## 4. Hướng dẫn khởi chạy nhanh (Quickstart)

### Yêu cầu môi trường

- **Rust toolchain** (stable, `cargo` & `rustc`)
- **Node.js >= 20** (`npm` hoặc `pnpm`)

### Windows PowerShell

**Cách 1 — Chạy nhanh bằng script hỗ trợ (khuyến nghị, mặc định Mock Mode):**

```powershell
.\scripts\dev.ps1
# Nếu PowerShell chặn chạy script cục bộ theo ExecutionPolicy:
powershell -ExecutionPolicy Bypass -File .\scripts\dev.ps1
```

Script sẽ tự kiểm tra/tạo `.env` từ `.env.example`, tạo thư mục `backend/data`, kiểm tra chế độ Mock Mode an toàn, cài đặt dependencies frontend nếu thiếu, sau đó khởi chạy đồng thời Rust backend (`http://127.0.0.1:8080`) và Next.js frontend (`http://localhost:3000`). Nhấn `Ctrl+C` để dừng gọn cả hai tiến trình.

Chỉ kiểm tra cấu hình mà chưa khởi động server:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\dev.ps1 -CheckOnly
```

**Cách 2 — Chạy thủ công từng tiến trình:**

Terminal 1 (Backend Rust):

```powershell
Get-Content .env | Where-Object { $_ -match '^\s*[^#][^=]*=' } | ForEach-Object {
    $k, $v = $_ -split '=', 2
    [Environment]::SetEnvironmentVariable($k.Trim(), $v.Trim().Trim('"'), 'Process')
}
New-Item -ItemType Directory -Force -Path backend\data | Out-Null
Set-Location backend
cargo run
```

Terminal 2 (Frontend Next.js):

```powershell
Set-Location frontend
npm install
npm run dev
```

### Linux / macOS

Terminal 1 (Backend Rust):

```bash
set -a
source .env
set +a
mkdir -p backend/data
cd backend
cargo run
```

Terminal 2 (Frontend Next.js):

```bash
cd frontend
npm install
npm run dev
```

Truy cập cửa hàng tại `http://localhost:3000` và bảng điều khiển CTV tại `http://localhost:3000/admin`.

### Chạy kiểm thử tự động & kiểm tra mã nguồn

Toàn bộ bộ kiểm thử tích hợp của backend chạy trên **Mock InfinityAPI Resell Server nội bộ** (cổng cục bộ ngẫu nhiên) — **tuyệt đối không phát sinh yêu cầu mua hàng hay hoàn tiền thật tới InfinityAPI**.

```powershell
# Kiểm thử toàn bộ 24 bài kiểm thử (4 unit + 20 integration) + kiểm tra tĩnh Rust
cd backend
cargo test
cargo clippy --all-targets -- -D warnings
```

```powershell
# Kiểm tra lint & build production cho Next.js frontend
cd frontend
npm run lint
npm run build
```

Bộ kiểm thử tự động (`backend/tests/integration_tests.rs`, **24/24 đạt**) bao phủ đầy đủ 16 kịch bản InfinityAPI Resell trọng yếu + 4 kịch bản console & bảo mật Production: mua hàng & kiểm tra đối chiếu trường phản hồi, `PRICE_CHANGED`, `OUT_OF_STOCK` / `PRODUCT_UNAVAILABLE`, `INSUFFICIENT_BALANCE` (cả báo giá lẫn đặt hàng), webhook trùng lặp & đồng thời, phục hồi sau gián đoạn (`pending_reconciliation`, `payment-status`, `by-request`, retry an toàn 404 `ORDER_NOT_FOUND`), HTTP `429` (`Retry-After`) & HTTP `410` dừng giao tự động, phân quyền RBAC khách hàng/admin, từ chối hoàn tiền chưa xác nhận (`confirmed: false`), `409 REFUND_CHANGED`, `409 REFUND_CONFLICT` & phục hồi cùng UUID, hoàn tiền `review` (`pending`), `rejected`, `auto` (`approved` + đối soát `resell_refund`), `403 REFUND_DISABLED`, `409 REFUND_UNAVAILABLE`, chặn tìm kiếm bằng khóa đầy đủ (`400`), bảo toàn `key_id` chuỗi lớn (`"9007199254740993"`), 4 API người dùng (`GET /api/me/keys`, `GET /api/me/dashboard`, `PATCH /api/auth/profile`, `POST /api/auth/change-password`), và cơ chế chặn khởi động Production khi thiếu cấu hình bảo mật / không seed tài khoản mẫu.

### Triển khai nhanh bằng Docker / Dokploy (1 container)

Dự án đi kèm [Dockerfile](Dockerfile) đa tầng gom sẵn Rust release (`:8080` nội bộ) và Next.js standalone (`:3000` public):

- **Builder**: `Dockerfile` | **Docker File**: `Dockerfile` | **Context Path**: `.`
- **Container Port**: `3000` (bật HTTPS Let's Encrypt)
- **Volume Mount**: gắn Docker Volume tên `api-gpt-data` vào Mount Path `/app/data` để bảo toàn SQLite `shop.db` qua các lần redeploy
- **Environment**: điền `RESELL_TOKEN`, `APP_SECRET` (64 hex), `PAYMENT_WEBHOOK_SECRET` (64 hex), `CORS_ORIGIN=https://<ten-mien>`, `COOKIE_SECURE=true`, `RESELL_MOCK_MODE=false`, `ALLOW_PAYMENT_SIMULATION=false`, `ADMIN_EMAIL` và `ADMIN_PASSWORD` (xem chi tiết tại [docs/SETUP.md](docs/SETUP.md)).

---

## 5. Tổng quan tính năng & quy trình nghiệp vụ

### 5.1. Giao diện Console & Luồng mua hàng cho khách hàng cuối

- **Giao diện Console Sidebar hợp nhất (Sáng / Tối chuẩn ChatGPT)**: Thanh điều hướng trái thu gọn được kèm bộ nhận diện **EMPIRE X × GPT**, nút chuyển **Sáng | Tối** ở chân sidebar, hộp thoại đăng nhập/đăng ký (`AuthDialog`) và đầy đủ các màn hình: Tổng quan (`/`), Mua gói khóa (`/shop` dạng workbench 2 cột chọn gói + báo giá trực tiếp), Khóa API của tôi (`/keys`), Đơn hàng (`/orders`, `/orders/[code]`), Thanh toán (`/checkout`), Hướng dẫn kết nối (`/docs`) và Cài đặt hồ sơ (`/profile`).
- **Danh mục & Báo giá trực tiếp**: Chỉ cho phép đặt mua khi gói thỏa mãn `enabled && available` và số lượng là số nguyên trong khoảng `1 <= quantity <= min(max_quantity, 100)`. Mô tả gói hiển thị nguyên văn plain-text giữ đúng xuống dòng. Hệ thống luôn gọi báo giá mới nhất (`POST /products/{product_id}/quote`) trước thanh toán và thông báo rõ báo giá không giữ tồn kho.
- **Bàn giao khóa & Hướng dẫn sử dụng**: Sau khi thanh toán được xác nhận hợp lệ, khách hàng nhận khóa ngay tại trang chi tiết đơn (`/orders/[code]`) cũng như quản lý tập trung tại `/keys` (`GET /api/me/keys`, tự động loại trừ các đơn bị dừng do HTTP `410`). Giao diện cung cấp:
  - **Base URL GPT**: `https://api.infinityapi.pro/v1`
  - Lưu ý rõ ràng: **thời hạn hiệu lực của khóa chỉ bắt đầu tính từ lần gọi API thành công đầu tiên**.
  - Mã mẫu sao chép nhanh cho `curl`, Python và Node.js.

### 5.2. Webhook thanh toán idempotent & Đối soát đơn hàng

- **Lưu bền vững trước khi mua**: Trước khi gửi `POST /orders` tới InfinityAPI, backend lưu đầy đủ 5 trường gốc (`request_id` dạng UUID v4 chữ thường có gạch nối, `millions`, `validity_days`, `quantity`, `wholesale_vnd`) cùng `order_code`, `buyer_user_id` và `retail_total_vnd` với ràng buộc `UNIQUE(order_code)` và `UNIQUE(request_id)`.
- **Xác thực thanh toán 4 lớp**: Chỉ kích hoạt `POST /orders` (kèm header `Idempotency-Key` trùng `request_id`) sau khi server xác thực thành công chữ ký HMAC-SHA256 (`X-Webhook-Signature`), khớp chính xác `order_code`, đúng `paid_amount_vnd == retail_total_vnd` và đúng `buyer_user_id`. Webhook gửi trùng hoặc đồng thời không bao giờ gây mua đúp.
- **Kiểm tra chéo phản hồi**: Trước khi đánh dấu đã giao khóa, backend đối chiếu lại `request_id`, `millions`, `validity_days`, `quantity`, `wholesale_vnd` và `keys.len() == quantity`.
- **Đối soát gián đoạn an toàn**:
  - Khi gặp timeout, đứt kết nối, body không đầy đủ hoặc HTTP `5xx`, đơn được giữ ở trạng thái `pending_reconciliation`.
  - Backend tra cứu `GET /orders/by-request/{request_id}/payment-status` (hoặc `/orders/{id}/payment-status`); nếu `payment_status == "paid"` thì truy xuất khóa qua `GET /orders/by-request/{request_id}` mà không trừ tiền lần hai.
  - **Chỉ thử lại `POST /orders`** sau khi chờ và nhận chính xác **HTTP `404` với `reason == "ORDER_NOT_FOUND"`**, sử dụng đúng 5 trường gốc và cùng UUID `request_id`, có giới hạn số lần thử lại.
  - Tuân thủ header `Retry-After` khi gặp **HTTP `429`**.
  - Khi nhận **HTTP `410`** lúc đọc khóa, hệ thống lập tức dừng giao khóa tự động (`delivery_halted_gone`); chỉ quản trị viên có thể kiểm tra các khóa còn hiệu lực trong bảng điều khiển CTV.

### 5.3. Tra cứu khóa & Quy trình hoàn tiền có xác nhận rõ ràng (Chỉ Admin / Chủ shop)

- **Tra cứu khóa (`GET /keys`)**: Tối đa 20 khóa đã che (`masked_key`) mỗi trang cùng thanh tổng hợp `summary` (`total_keys`, `refundable_count`, `refundable_vnd`, `refunded_count`, `refunded_vnd`, `pending_count`) và bộ lọc trạng thái (`all`, `unused`, `active`, `exhausted`, `expired`, `pending`, `refunded`, `unavailable`).
- **Chặn tìm kiếm bằng khóa đầy đủ**: Trường `search` chỉ chấp nhận chuỗi rỗng, **đúng 4 ký tự cuối** hoặc **UUID** — từ chối khóa đầy đủ (`sk-...`) ở cả giao diện lẫn backend (HTTP `400`).
- **Bảo toàn `key_id` kiểu chuỗi (`String`)**: Mọi tầng backend, JSON và frontend luôn xử lý `key_id` là chuỗi để không bao giờ bị làm tròn số nguyên lớn vượt quá `Number.MAX_SAFE_INTEGER` trong JavaScript (ví dụ `"9007199254740993"`).
- **Hoàn tiền 2 bước bắt buộc xác nhận**:
  1. Gọi báo giá hoàn tiền mới nhất (`GET /keys/{key_id}`) để hiển thị số token đã dùng, số tiền hoàn dự kiến (VND/USD), chế độ `auto` / `review` / `disabled`, lý do chặn (`block_reason`) và cảnh báo khóa bị chỉnh sửa (`modified`) hoặc đã nạp Redeem.
  2. Không bao giờ tự động gửi yêu cầu hoàn tiền: Admin phải nhập lý do (1–300 ký tự, không chứa khóa đầy đủ) và đánh dấu xác nhận tường minh (`confirmed: true`).
  3. Khi báo giá thay đổi giữa chừng (`409 REFUND_CHANGED`), giao diện báo rõ và cho phép tải lại báo giá mới để xác nhận lại.
  4. Đối soát kết quả hoàn tiền (`approved` / `pending` / `rejected`) với giao dịch ví `resell_refund` và trường `refunded_count` / `refunded_vnd` trên lịch sử đơn CTV.

---

## 6. Tài liệu vận hành chi tiết

Xem [docs/SETUP.md](docs/SETUP.md) để biết danh sách kiểm tra bảo mật Production, đặc tả ký HMAC-SHA256 cho webhook thanh toán, hướng dẫn xử lý toàn bộ mã lỗi (`PRICE_CHANGED`, `OUT_OF_STOCK`, `INSUFFICIENT_BALANCE`, `ORDER_CONFLICT`, HTTP `410`) và sổ tay khắc phục sự cố hoàn tiền.
