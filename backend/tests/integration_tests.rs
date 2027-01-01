use std::time::Instant;

use axum::body::Body;
use axum::http::{header, Method, Request, StatusCode};
use axum::Router;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tower::ServiceExt;

use api_gpt_backend::auth::sign_hmac_hex;
use api_gpt_backend::config::{AppConfig, SecretString, GPT_BASE_URL};
use api_gpt_backend::db::{
    DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD, DEMO_CUSTOMER_EMAIL, DEMO_CUSTOMER_PASSWORD,
};
use api_gpt_backend::mock_resell::{
    compute_prorata_refund, MockOrderFault, MockRefundFault, SharedMockResellState,
};
use api_gpt_backend::validation::new_uuid_v4;
use api_gpt_backend::{build_app, AppState};

struct TestHarness {
    app: Router,
    mock: SharedMockResellState,
    webhook_secret: String,
    resell_token: String,
}

impl TestHarness {
    async fn new() -> Self {
        let webhook_secret = "test-webhook-hmac-secret".to_string();
        let resell_token = "test-secret-resell-token-never-expose".to_string();
        let config = AppConfig {
            resell_api_base_url: "http://127.0.0.1:0/unused".to_string(),
            resell_token: SecretString::new(resell_token.clone()),
            resell_mock_mode: true,
            resell_timeout_secs: 10,
            resell_connect_timeout_secs: 5,
            resell_rate_limit_rps: 1200,
            database_url: "sqlite::memory:".to_string(),
            app_secret: SecretString::new("test-app-session-secret"),
            payment_webhook_secret: SecretString::new(webhook_secret.clone()),
            allow_payment_simulation: true,
            port: 0,
            cors_origin: "http://localhost:3000".to_string(),
            max_purchase_retries: 3,
            retry_backoff_ms: 25,
            cookie_secure: false,
            admin_email: None,
            admin_password: None,
            admin_name: "Quản trị viên CTV".to_string(),
        };

        let state = AppState::initialize(config)
            .await
            .expect("initialize test AppState");
        let mock = state
            .mock_server
            .as_ref()
            .expect("mock server spawned")
            .state
            .clone();
        let app = build_app(state);

        Self {
            app,
            mock,
            webhook_secret,
            resell_token,
        }
    }

    async fn send(
        &self,
        method: Method,
        uri: &str,
        cookie: Option<&str>,
        body: Option<Value>,
    ) -> (StatusCode, Option<String>, Value) {
        let mut builder = Request::builder().method(method).uri(uri);
        if let Some(c) = cookie {
            builder = builder.header(header::COOKIE, c);
        }
        let req = match body {
            Some(v) => builder
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(serde_json::to_vec(&v).unwrap()))
                .unwrap(),
            None => builder.body(Body::empty()).unwrap(),
        };

        let resp = self.app.clone().oneshot(req).await.unwrap();
        let status = resp.status();
        let set_cookie = resp
            .headers()
            .get(header::SET_COOKIE)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.split(';').next().unwrap_or(s).to_string());
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let json: Value = serde_json::from_slice(&bytes).unwrap_or_else(|_| {
            json!({ "_raw": String::from_utf8_lossy(&bytes).to_string() })
        });
        (status, set_cookie, json)
    }

    async fn login(&self, email: &str, password: &str) -> (String, String) {
        let (status, cookie, body) = self
            .send(
                Method::POST,
                "/api/auth/login",
                None,
                Some(json!({ "email": email, "password": password })),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "login failed: {body}");
        let user_id = body["user"]["id"].as_str().unwrap().to_string();
        (user_id, cookie.expect("session cookie set"))
    }

    async fn register(&self, email: &str, password: &str, full_name: &str) -> (String, String) {
        let (status, cookie, body) = self
            .send(
                Method::POST,
                "/api/auth/register",
                None,
                Some(json!({
                    "email": email,
                    "password": password,
                    "full_name": full_name
                })),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "register failed: {body}");
        let user_id = body["user"]["id"].as_str().unwrap().to_string();
        (user_id, cookie.expect("session cookie set"))
    }

    async fn send_signed_webhook(&self, payload: Value) -> (StatusCode, Value) {
        let bytes = serde_json::to_vec(&payload).unwrap();
        let sig = sign_hmac_hex(&self.webhook_secret, &bytes);
        self.send_raw_webhook(bytes, &sig).await
    }

    async fn send_raw_webhook(&self, raw_bytes: Vec<u8>, signature: &str) -> (StatusCode, Value) {
        let req = Request::builder()
            .method(Method::POST)
            .uri("/api/webhooks/payment")
            .header(header::CONTENT_TYPE, "application/json")
            .header("X-Webhook-Signature", signature)
            .body(Body::from(raw_bytes))
            .unwrap();
        let resp = self.app.clone().oneshot(req).await.unwrap();
        let status = resp.status();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        let json: Value = serde_json::from_slice(&bytes).unwrap_or(json!({}));
        (status, json)
    }

    async fn checkout_single(
        &self,
        cookie: &str,
        product_id: &str,
        quantity: i64,
    ) -> Value {
        let (status, _, body) = self
            .send(
                Method::POST,
                "/api/orders/checkout",
                Some(cookie),
                Some(json!({
                    "items": [{ "product_id": product_id, "quantity": quantity }],
                    "use_cart": false
                })),
            )
            .await;
        assert_eq!(status, StatusCode::CREATED, "checkout failed: {body}");
        body["orders"][0].clone()
    }
}

// ============================================================================
// Case 1: Successful order purchase, field verification, key delivery, revisit
// ============================================================================
#[tokio::test]
async fn test_01_successful_order_purchase_delivery_and_revisit() {
    let h = TestHarness::new().await;
    let (customer_id, cust_cookie) = h.login(DEMO_CUSTOMER_EMAIL, DEMO_CUSTOMER_PASSWORD).await;

    // Health check reports mock mode & GPT Base URL
    let (st, _, health) = h.send(Method::GET, "/api/health", None, None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(health["mock_mode"], true);
    assert_eq!(health["gpt_base_url"], GPT_BASE_URL);

    // Customer catalog hides wholesale_vnd & preserves multiline plain-text description
    let (st, _, catalog) = h.send(Method::GET, "/api/products", Some(&cust_cookie), None).await;
    assert_eq!(st, StatusCode::OK);
    let catalog_text = catalog.to_string();
    assert!(!catalog_text.contains("wholesale_vnd"));
    assert!(!catalog_text.contains("balance_usd"));
    assert!(!catalog_text.contains(&h.resell_token));
    let first_desc = catalog["products"][0]["description"].as_str().unwrap();
    assert!(first_desc.contains('\n'), "multiline description must preserve newlines");

    // Quote validates quantity boundaries (0 and 101 rejected)
    let (st_zero, _, _) = h
        .send(
            Method::POST,
            "/api/products/pkg-gpt-100m-30d/quote",
            Some(&cust_cookie),
            Some(json!({ "quantity": 0 })),
        )
        .await;
    assert_eq!(st_zero, StatusCode::BAD_REQUEST);
    let (st_over, _, _) = h
        .send(
            Method::POST,
            "/api/products/pkg-gpt-100m-30d/quote",
            Some(&cust_cookie),
            Some(json!({ "quantity": 101 })),
        )
        .await;
    assert_eq!(st_over, StatusCode::BAD_REQUEST);

    // Valid quote for customer hides admin_quote
    let (st, _, quote) = h
        .send(
            Method::POST,
            "/api/products/pkg-gpt-100m-30d/quote",
            Some(&cust_cookie),
            Some(json!({ "quantity": 2 })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(quote["can_buy"], true);
    assert_eq!(quote["total_retail_vnd"], 590_000);
    assert!(quote.get("admin_quote").is_none());

    // Checkout creates awaiting_payment order with ZERO upstream POST /orders yet
    let order = h.checkout_single(&cust_cookie, "pkg-gpt-100m-30d", 2).await;
    let order_code = order["order_code"].as_str().unwrap().to_string();
    assert_eq!(order["status"], "awaiting_payment");
    assert_eq!(order["retail_total_vnd"], 590_000);
    assert_eq!(h.mock.read().await.post_orders_calls.len(), 0);

    // Bad HMAC signature rejected (401), zero upstream calls
    let payload = json!({
        "order_code": order_code,
        "paid_amount_vnd": 590_000,
        "buyer_user_id": customer_id,
        "provider_tx_id": "tx-bad-sig"
    });
    let (bad_st, _) = h
        .send_raw_webhook(serde_json::to_vec(&payload).unwrap(), "deadbeef")
        .await;
    assert_eq!(bad_st, StatusCode::UNAUTHORIZED);
    assert_eq!(h.mock.read().await.post_orders_calls.len(), 0);

    // Wrong paid_amount_vnd rejected (400), zero upstream calls
    let (wrong_amt_st, wrong_amt_body) = h
        .send_signed_webhook(json!({
            "order_code": order_code,
            "paid_amount_vnd": 589_999,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-wrong-amt"
        }))
        .await;
    assert_eq!(wrong_amt_st, StatusCode::BAD_REQUEST);
    assert_eq!(wrong_amt_body["error"]["reason"], "AMOUNT_MISMATCH");
    assert_eq!(h.mock.read().await.post_orders_calls.len(), 0);

    // Valid signed webhook triggers exactly 1 POST /orders and delivers keys
    let (ok_st, ok_body) = h
        .send_signed_webhook(json!({
            "order_code": order_code,
            "paid_amount_vnd": 590_000,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-valid-01"
        }))
        .await;
    assert_eq!(ok_st, StatusCode::OK);
    assert_eq!(ok_body["result"]["status"], "delivered");
    assert_eq!(h.mock.read().await.post_orders_calls.len(), 1);

    // Buyer revisits order and receives 2 keys + GPT Base URL
    let (st, _, detail) = h
        .send(
            Method::GET,
            &format!("/api/orders/{order_code}"),
            Some(&cust_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(detail["order"]["status"], "delivered");
    assert_eq!(detail["order"]["gpt_base_url"], GPT_BASE_URL);
    assert_eq!(detail["order"]["keys"].as_array().unwrap().len(), 2);
    assert!(!detail.to_string().contains("wholesale_vnd"));

    // Buyer lists past orders
    let (st, _, list) = h.send(Method::GET, "/api/orders", Some(&cust_cookie), None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(list["orders"].as_array().unwrap().len(), 1);
}

// ============================================================================
// Case 2: PRICE_CHANGED stops purchase & flags admin attention
// ============================================================================
#[tokio::test]
async fn test_02_price_changed_stops_purchase_and_flags_admin_attention() {
    let h = TestHarness::new().await;
    let (customer_id, cust_cookie) = h.login(DEMO_CUSTOMER_EMAIL, DEMO_CUSTOMER_PASSWORD).await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    let order = h.checkout_single(&cust_cookie, "pkg-gpt-50m-30d", 1).await;
    let order_code = order["order_code"].as_str().unwrap().to_string();
    let retail_total = order["retail_total_vnd"].as_i64().unwrap();

    // Supplier changes wholesale_vnd before payment webhook executes
    {
        let mut m = h.mock.write().await;
        let p = m.products.iter_mut().find(|p| p.id == "pkg-gpt-50m-30d").unwrap();
        p.wholesale_vnd = 135_000;
    }

    let (st, body) = h
        .send_signed_webhook(json!({
            "order_code": order_code,
            "paid_amount_vnd": retail_total,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-price-changed"
        }))
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(body["result"]["status"], "needs_admin_action");
    assert_eq!(body["result"]["last_error_reason"], "PRICE_CHANGED");
    assert_eq!(h.mock.read().await.post_orders_calls.len(), 1);

    // Flagged in admin overview attention_orders
    let (st, _, overview) = h
        .send(Method::GET, "/api/admin/overview", Some(&admin_cookie), None)
        .await;
    assert_eq!(st, StatusCode::OK);
    let attention = overview["attention_orders"].as_array().unwrap();
    assert!(attention.iter().any(|o| o["order_code"] == order_code && o["last_error_reason"] == "PRICE_CHANGED"));

    // Reconcile must NOT blindly re-submit a PRICE_CHANGED order
    let (st, _, rec) = h
        .send(
            Method::POST,
            &format!("/api/admin/orders/{order_code}/reconcile"),
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rec["order"]["status"], "needs_admin_action");
    assert_eq!(h.mock.read().await.post_orders_calls.len(), 1);
}

// ============================================================================
// Case 3: OUT_OF_STOCK & PRODUCT_UNAVAILABLE
// ============================================================================
#[tokio::test]
async fn test_03_out_of_stock_and_product_unavailable() {
    let h = TestHarness::new().await;
    let (customer_id, cust_cookie) = h.login(DEMO_CUSTOMER_EMAIL, DEMO_CUSTOMER_PASSWORD).await;

    // Unavailable product quote & checkout
    let (st, _, q) = h
        .send(
            Method::POST,
            "/api/products/pkg-gpt-200m-30d-oos/quote",
            Some(&cust_cookie),
            Some(json!({ "quantity": 1 })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(q["can_buy"], false);
    assert_eq!(q["reason"], "PRODUCT_UNAVAILABLE");

    let (st, _, chk_err) = h
        .send(
            Method::POST,
            "/api/orders/checkout",
            Some(&cust_cookie),
            Some(json!({ "items": [{ "product_id": "pkg-gpt-200m-30d-oos", "quantity": 1 }] })),
        )
        .await;
    assert_eq!(st, StatusCode::CONFLICT);
    assert_eq!(chk_err["error"]["reason"], "PRODUCT_UNAVAILABLE");

    // OUT_OF_STOCK during purchase after checkout
    let order = h.checkout_single(&cust_cookie, "pkg-gpt-50m-30d", 3).await;
    let order_code = order["order_code"].as_str().unwrap().to_string();
    let retail_total = order["retail_total_vnd"].as_i64().unwrap();

    {
        let mut m = h.mock.write().await;
        m.products
            .iter_mut()
            .find(|p| p.id == "pkg-gpt-50m-30d")
            .unwrap()
            .stock = 1;
    }

    let (st, body) = h
        .send_signed_webhook(json!({
            "order_code": order_code,
            "paid_amount_vnd": retail_total,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-oos"
        }))
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(body["result"]["status"], "needs_admin_action");
    assert_eq!(body["result"]["last_error_reason"], "OUT_OF_STOCK");

    // PRODUCT_UNAVAILABLE during purchase after checkout
    let order2 = h.checkout_single(&cust_cookie, "pkg-gpt-100m-30d", 1).await;
    let code2 = order2["order_code"].as_str().unwrap().to_string();
    let total2 = order2["retail_total_vnd"].as_i64().unwrap();
    {
        let mut m = h.mock.write().await;
        m.products
            .iter_mut()
            .find(|p| p.id == "pkg-gpt-100m-30d")
            .unwrap()
            .enabled = false;
    }
    let (st2, body2) = h
        .send_signed_webhook(json!({
            "order_code": code2,
            "paid_amount_vnd": total2,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-unavail"
        }))
        .await;
    assert_eq!(st2, StatusCode::OK);
    assert_eq!(body2["result"]["status"], "needs_admin_action");
    assert_eq!(body2["result"]["last_error_reason"], "PRODUCT_UNAVAILABLE");
}

// ============================================================================
// Case 4: INSUFFICIENT_BALANCE (quote shortfall_usd & purchase rejection)
// ============================================================================
#[tokio::test]
async fn test_04_insufficient_balance_quote_and_purchase() {
    let h = TestHarness::new().await;
    let (customer_id, cust_cookie) = h.login(DEMO_CUSTOMER_EMAIL, DEMO_CUSTOMER_PASSWORD).await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    // Drop balance below package cost (~8.63 USD)
    h.mock.write().await.balance_usd = 2.0;

    // Admin quote exposes shortfall_usd
    let (st, _, admin_q) = h
        .send(
            Method::POST,
            "/api/products/pkg-gpt-100m-30d/quote",
            Some(&admin_cookie),
            Some(json!({ "quantity": 1 })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(admin_q["can_buy"], false);
    assert_eq!(admin_q["reason"], "INSUFFICIENT_BALANCE");
    assert!(admin_q["admin_quote"]["shortfall_usd"].as_f64().unwrap() > 6.0);

    // Customer quote shows can_buy=false WITHOUT exposing admin_quote/shortfall_usd
    let (st, _, cust_q) = h
        .send(
            Method::POST,
            "/api/products/pkg-gpt-100m-30d/quote",
            Some(&cust_cookie),
            Some(json!({ "quantity": 1 })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(cust_q["can_buy"], false);
    assert!(cust_q.get("admin_quote").is_none());

    // Now restore balance to allow checkout, then drop balance before payment webhook
    h.mock.write().await.balance_usd = 100.0;
    let order = h.checkout_single(&cust_cookie, "pkg-gpt-100m-30d", 1).await;
    let order_code = order["order_code"].as_str().unwrap().to_string();
    let retail_total = order["retail_total_vnd"].as_i64().unwrap();

    h.mock.write().await.balance_usd = 0.5;
    let (st, body) = h
        .send_signed_webhook(json!({
            "order_code": order_code,
            "paid_amount_vnd": retail_total,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-low-bal"
        }))
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(body["result"]["status"], "needs_admin_action");
    assert_eq!(body["result"]["last_error_reason"], "INSUFFICIENT_BALANCE");
}

// ============================================================================
// Case 5: Duplicate & concurrent webhooks -> strictly 1 upstream POST /orders
// ============================================================================
#[tokio::test]
async fn test_05_duplicate_and_concurrent_webhooks_single_upstream_order() {
    let h = TestHarness::new().await;
    let (customer_id, cust_cookie) = h.login(DEMO_CUSTOMER_EMAIL, DEMO_CUSTOMER_PASSWORD).await;

    let order = h.checkout_single(&cust_cookie, "pkg-gpt-50m-30d", 1).await;
    let order_code = order["order_code"].as_str().unwrap().to_string();
    let retail_total = order["retail_total_vnd"].as_i64().unwrap();

    let p1 = json!({
        "order_code": order_code,
        "paid_amount_vnd": retail_total,
        "buyer_user_id": customer_id,
        "provider_tx_id": "tx-concurrent-1"
    });
    let p2 = json!({
        "order_code": order_code,
        "paid_amount_vnd": retail_total,
        "buyer_user_id": customer_id,
        "provider_tx_id": "tx-concurrent-2"
    });

    // Fire 2 simultaneous webhooks concurrently
    let ((st1, b1), (st2, b2)) =
        tokio::join!(h.send_signed_webhook(p1.clone()), h.send_signed_webhook(p2));
    assert_eq!(st1, StatusCode::OK);
    assert_eq!(st2, StatusCode::OK);

    let processed_count = [
        b1["result"]["processed"].as_bool().unwrap(),
        b2["result"]["processed"].as_bool().unwrap(),
    ]
    .iter()
    .filter(|&&v| v)
    .count();
    assert_eq!(processed_count, 1, "exactly one concurrent webhook must own purchase");
    assert_eq!(
        h.mock.read().await.post_orders_calls.len(),
        1,
        "upstream POST /orders must be called exactly once"
    );

    // Third sequential duplicate webhook
    let (st3, b3) = h.send_signed_webhook(p1).await;
    assert_eq!(st3, StatusCode::OK);
    assert_eq!(b3["result"]["idempotent_duplicate"], true);
    assert_eq!(h.mock.read().await.post_orders_calls.len(), 1);
}

// ============================================================================
// Case 6: 5xx/disconnect after debit reconciliation & 404 ORDER_NOT_FOUND safe retry
// ============================================================================
#[tokio::test]
async fn test_06_disconnect_5xx_reconciliation_and_404_safe_retry() {
    let h = TestHarness::new().await;
    let (customer_id, cust_cookie) = h.login(DEMO_CUSTOMER_EMAIL, DEMO_CUSTOMER_PASSWORD).await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    // --- Part A: 500 right AFTER debit -> payment-status paid -> by-request delivers with ZERO double-charge ---
    let order_a = h.checkout_single(&cust_cookie, "pkg-gpt-50m-30d", 2).await;
    let code_a = order_a["order_code"].as_str().unwrap().to_string();
    let total_a = order_a["retail_total_vnd"].as_i64().unwrap();
    let bal_before_a = h.mock.read().await.balance_usd;

    h.mock
        .write()
        .await
        .order_faults
        .push_back(MockOrderFault::FailAfterDebit500);

    let (st, wb) = h
        .send_signed_webhook(json!({
            "order_code": code_a,
            "paid_amount_vnd": total_a,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-500-after-debit"
        }))
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(wb["result"]["status"], "pending_reconciliation");
    assert_eq!(h.mock.read().await.post_orders_calls.len(), 1);
    let bal_after_debit_a = h.mock.read().await.balance_usd;
    assert!(bal_after_debit_a < bal_before_a, "mock debited before 500");

    // Admin reconciles -> fetches payment-status (paid) -> fetches keys by-request -> delivered!
    let (st, _, rec_a) = h
        .send(
            Method::POST,
            &format!("/api/admin/orders/{code_a}/reconcile"),
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rec_a["order"]["status"], "delivered");
    // ZERO additional POST /orders and ZERO double-charge!
    assert_eq!(h.mock.read().await.post_orders_calls.len(), 1);
    assert_eq!(h.mock.read().await.balance_usd, bal_after_debit_a);

    let (st, _, cust_detail_a) = h
        .send(
            Method::GET,
            &format!("/api/orders/{code_a}"),
            Some(&cust_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(cust_detail_a["order"]["keys"].as_array().unwrap().len(), 2);

    // --- Part B: Truncated body after debit -> pending_reconciliation -> reconcile delivers ---
    let order_b = h.checkout_single(&cust_cookie, "pkg-gpt-50m-30d", 1).await;
    let code_b = order_b["order_code"].as_str().unwrap().to_string();
    let total_b = order_b["retail_total_vnd"].as_i64().unwrap();
    h.mock
        .write()
        .await
        .order_faults
        .push_back(MockOrderFault::TruncatedBodyAfterDebit);
    let (_, wb_b) = h
        .send_signed_webhook(json!({
            "order_code": code_b,
            "paid_amount_vnd": total_b,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-trunc-after-debit"
        }))
        .await;
    assert_eq!(wb_b["result"]["status"], "pending_reconciliation");
    let calls_before_rec_b = h.mock.read().await.post_orders_calls.len();
    let (st, _, rec_b) = h
        .send(
            Method::POST,
            &format!("/api/admin/orders/{code_b}/reconcile"),
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rec_b["order"]["status"], "delivered");
    assert_eq!(h.mock.read().await.post_orders_calls.len(), calls_before_rec_b);

    // --- Part C: 500 BEFORE debit -> 404 ORDER_NOT_FOUND -> safe retry with EXACT SAME UUID & 5 fields ---
    let order_c = h.checkout_single(&cust_cookie, "pkg-gpt-100m-30d", 1).await;
    let code_c = order_c["order_code"].as_str().unwrap().to_string();
    let total_c = order_c["retail_total_vnd"].as_i64().unwrap();

    let calls_start_c = h.mock.read().await.post_orders_calls.len();
    h.mock
        .write()
        .await
        .order_faults
        .push_back(MockOrderFault::FailBeforeDebit500);

    let (_, wb_c) = h
        .send_signed_webhook(json!({
            "order_code": code_c,
            "paid_amount_vnd": total_c,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-500-before-debit"
        }))
        .await;
    assert_eq!(wb_c["result"]["status"], "pending_reconciliation");

    let (st, _, rec_c) = h
        .send(
            Method::POST,
            &format!("/api/admin/orders/{code_c}/reconcile"),
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rec_c["order"]["status"], "delivered");

    let calls = h.mock.read().await.post_orders_calls.clone();
    assert_eq!(calls.len(), calls_start_c + 2);
    let first_try = &calls[calls_start_c];
    let second_try = &calls[calls_start_c + 1];
    assert_eq!(
        first_try, second_try,
        "retry after 404 ORDER_NOT_FOUND MUST reuse exact same UUID & all 5 fields"
    );

    // --- Part D: ORDER_CONFLICT -> manual_reconciliation_required ---
    let order_d = h.checkout_single(&cust_cookie, "pkg-gpt-50m-30d", 1).await;
    let code_d = order_d["order_code"].as_str().unwrap().to_string();
    let total_d = order_d["retail_total_vnd"].as_i64().unwrap();
    h.mock
        .write()
        .await
        .order_faults
        .push_back(MockOrderFault::HttpError {
            status: 409,
            reason: "ORDER_CONFLICT".to_string(),
            message: "Conflict test".to_string(),
            retry_after_secs: None,
        });
    let (_, wb_d) = h
        .send_signed_webhook(json!({
            "order_code": code_d,
            "paid_amount_vnd": total_d,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-conflict"
        }))
        .await;
    assert_eq!(wb_d["result"]["status"], "manual_reconciliation_required");
    assert_eq!(wb_d["result"]["last_error_reason"], "ORDER_CONFLICT");
}

// ============================================================================
// Case 7: HTTP 429 with Retry-After & HTTP 410 halts automatic delivery
// ============================================================================
#[tokio::test]
async fn test_07_http_429_retry_after_and_http_410_halts_delivery() {
    let h = TestHarness::new().await;
    let (customer_id, cust_cookie) = h.login(DEMO_CUSTOMER_EMAIL, DEMO_CUSTOMER_PASSWORD).await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    // --- Part A: HTTP 429 with Retry-After: 1 ---
    let order_429 = h.checkout_single(&cust_cookie, "pkg-gpt-50m-30d", 1).await;
    let code_429 = order_429["order_code"].as_str().unwrap().to_string();
    let total_429 = order_429["retail_total_vnd"].as_i64().unwrap();

    h.mock
        .write()
        .await
        .order_faults
        .push_back(MockOrderFault::HttpError {
            status: 429,
            reason: "RATE_LIMITED".to_string(),
            message: "Too many requests".to_string(),
            retry_after_secs: Some(1),
        });

    let t0 = Instant::now();
    let (st, wb) = h
        .send_signed_webhook(json!({
            "order_code": code_429,
            "paid_amount_vnd": total_429,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-429"
        }))
        .await;
    let elapsed = t0.elapsed();
    assert_eq!(st, StatusCode::OK);
    assert_eq!(wb["result"]["status"], "delivered");
    assert!(
        elapsed.as_millis() >= 900,
        "must wait per Retry-After header (elapsed {}ms)",
        elapsed.as_millis()
    );
    let calls = h.mock.read().await.post_orders_calls.clone();
    assert_eq!(calls.len(), 2);
    assert_eq!(calls[0], calls[1]);

    // --- Part B: HTTP 410 halts automatic delivery; only admin can inspect active keys ---
    let order_410 = h.checkout_single(&cust_cookie, "pkg-gpt-50m-30d", 1).await;
    let code_410 = order_410["order_code"].as_str().unwrap().to_string();
    let total_410 = order_410["retail_total_vnd"].as_i64().unwrap();

    h.mock
        .write()
        .await
        .order_faults
        .push_back(MockOrderFault::FailAfterDebit500);

    let (_, wb_410) = h
        .send_signed_webhook(json!({
            "order_code": code_410,
            "paid_amount_vnd": total_410,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-410"
        }))
        .await;
    assert_eq!(wb_410["result"]["status"], "pending_reconciliation");

    // Mark the newly created upstream order as HTTP 410 Gone
    let req_id_410 = h
        .mock
        .read()
        .await
        .post_orders_calls
        .last()
        .unwrap()
        .request_id
        .clone();
    h.mock.write().await.gone_orders.insert(req_id_410);

    // Admin reconciles -> encounters HTTP 410 on key read -> halts automatic delivery
    let (st, _, rec_410) = h
        .send(
            Method::POST,
            &format!("/api/admin/orders/{code_410}/reconcile"),
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rec_410["order"]["status"], "delivery_halted_gone");

    // Customer view MUST NOT receive keys
    let (st, _, cust_view) = h
        .send(
            Method::GET,
            &format!("/api/orders/{code_410}"),
            Some(&cust_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(cust_view["order"]["delivery_halted"], true);
    assert!(cust_view["order"].get("keys").is_none());

    // Customer cannot access admin active-keys endpoint
    let (st, _, _) = h
        .send(
            Method::GET,
            &format!("/api/admin/orders/{code_410}/active-keys"),
            Some(&cust_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Admin panel CAN inspect remaining valid keys
    let (st, _, active_keys) = h
        .send(
            Method::GET,
            &format!("/api/admin/orders/{code_410}/active-keys"),
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(active_keys["delivery_halted"], true);
    assert_eq!(active_keys["upstream_active_keys"].as_array().unwrap().len(), 1);
}

// ============================================================================
// Case 8: Order view & admin endpoint RBAC permissions
// ============================================================================
#[tokio::test]
async fn test_08_order_view_and_admin_rbac_permissions() {
    let h = TestHarness::new().await;
    let (_, cust_a_cookie) = h
        .register("alice@apigpt.local", "Password123!", "Alice")
        .await;
    let (_, cust_b_cookie) = h
        .register("bob@apigpt.local", "Password123!", "Bob")
        .await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    let order_a = h.checkout_single(&cust_a_cookie, "pkg-gpt-50m-30d", 1).await;
    let code_a = order_a["order_code"].as_str().unwrap().to_string();

    // Simulate payment for Customer A
    let (st, _, _) = h
        .send(
            Method::POST,
            &format!("/api/orders/{code_a}/simulate-payment"),
            Some(&cust_a_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);

    // Customer B CANNOT view Customer A's order -> 403
    let (st, _, _) = h
        .send(
            Method::GET,
            &format!("/api/orders/{code_a}"),
            Some(&cust_b_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Customer B's order list is empty
    let (st, _, b_list) = h
        .send(Method::GET, "/api/orders", Some(&cust_b_cookie), None)
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(b_list["orders"].as_array().unwrap().len(), 0);

    // Admin endpoints reject unauthenticated with 401 and customer with 403
    let admin_endpoints = [
        "/api/admin/balance",
        "/api/admin/overview",
        "/api/admin/products",
        "/api/admin/orders",
        "/api/admin/supplier/orders",
        "/api/admin/wallet/transactions",
        "/api/admin/keys",
        "/api/admin/refunds",
    ];
    for ep in admin_endpoints {
        let (st_anon, _, _) = h.send(Method::GET, ep, None, None).await;
        assert_eq!(st_anon, StatusCode::UNAUTHORIZED, "anon on {ep}");

        let (st_cust, _, _) = h.send(Method::GET, ep, Some(&cust_a_cookie), None).await;
        assert_eq!(st_cust, StatusCode::FORBIDDEN, "customer on {ep}");

        let (st_adm, _, _) = h.send(Method::GET, ep, Some(&admin_cookie), None).await;
        assert_eq!(st_adm, StatusCode::OK, "admin on {ep}");
    }
}

// ============================================================================
// Case 9: Refund permission check (customer -> 403)
// ============================================================================
#[tokio::test]
async fn test_09_refund_permission_check() {
    let h = TestHarness::new().await;
    let (_, cust_cookie) = h.login(DEMO_CUSTOMER_EMAIL, DEMO_CUSTOMER_PASSWORD).await;

    let (st, _, _) = h
        .send(
            Method::GET,
            "/api/admin/keys/9007199254740993",
            Some(&cust_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    let (st, _, _) = h
        .send(
            Method::POST,
            "/api/admin/refunds",
            Some(&cust_cookie),
            Some(json!({
                "key_id": "9007199254740993",
                "expected_tokens_used": 90_000_000,
                "expected_refund_vnd": 22_000,
                "expected_mode": "auto",
                "reason": "Customer attempt",
                "confirmed": true
            })),
        )
        .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    assert_eq!(h.mock.read().await.post_refunds_calls.len(), 0);
}

// ============================================================================
// Case 10: Refund cancel / unconfirmed -> rejected with 0 upstream calls
// ============================================================================
#[tokio::test]
async fn test_10_refund_unconfirmed_and_invalid_reason_zero_upstream_calls() {
    let h = TestHarness::new().await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    // confirmed: false
    let (st, _, body) = h
        .send(
            Method::POST,
            "/api/admin/refunds",
            Some(&admin_cookie),
            Some(json!({
                "key_id": "9007199254740993",
                "expected_tokens_used": 90_000_000,
                "expected_refund_vnd": 22_000,
                "expected_mode": "auto",
                "reason": "Chưa xác nhận",
                "confirmed": false
            })),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["reason"], "REFUND_CONFIRMATION_REQUIRED");
    assert_eq!(h.mock.read().await.post_refunds_calls.len(), 0);

    // Reason containing full API key rejected
    let (st, _, body) = h
        .send(
            Method::POST,
            "/api/admin/refunds",
            Some(&admin_cookie),
            Some(json!({
                "key_id": "9007199254740993",
                "expected_tokens_used": 90_000_000,
                "expected_refund_vnd": 22_000,
                "expected_mode": "auto",
                "reason": "Hoàn cho khóa sk-secret1234567890",
                "confirmed": true
            })),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["reason"], "SENSITIVE_DATA_IN_REASON");
    assert_eq!(h.mock.read().await.post_refunds_calls.len(), 0);

    // Reason > 300 chars rejected
    let long_reason = "a".repeat(301);
    let (st, _, _) = h
        .send(
            Method::POST,
            "/api/admin/refunds",
            Some(&admin_cookie),
            Some(json!({
                "key_id": "9007199254740993",
                "expected_tokens_used": 90_000_000,
                "expected_refund_vnd": 22_000,
                "expected_mode": "auto",
                "reason": long_reason,
                "confirmed": true
            })),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(h.mock.read().await.post_refunds_calls.len(), 0);
}

// ============================================================================
// Case 11: Refund quote changed (409 REFUND_CHANGED)
// ============================================================================
#[tokio::test]
async fn test_11_refund_quote_changed_409() {
    let h = TestHarness::new().await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    // Fetch current quote for 9007199254740993 (90M used -> 22,000 VND)
    let (st, _, quote) = h
        .send(
            Method::GET,
            "/api/admin/keys/9007199254740993",
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(quote["tokens_used"], 90_000_000);
    assert_eq!(quote["refund_vnd"], 22_000);

    // Key accumulates additional usage before confirmation
    {
        let mut m = h.mock.write().await;
        let k = m
            .keys
            .iter_mut()
            .find(|k| k.key_id == "9007199254740993")
            .unwrap();
        k.tokens_used = 95_000_000;
    }

    // Submit with stale quote -> 409 REFUND_CHANGED with updated quote in details
    let (st, _, err) = h
        .send(
            Method::POST,
            "/api/admin/refunds",
            Some(&admin_cookie),
            Some(json!({
                "key_id": "9007199254740993",
                "expected_tokens_used": 90_000_000,
                "expected_refund_vnd": 22_000,
                "expected_mode": "auto",
                "reason": "Hoàn phần còn lại",
                "confirmed": true
            })),
        )
        .await;
    assert_eq!(st, StatusCode::CONFLICT);
    assert_eq!(err["error"]["reason"], "REFUND_CHANGED");
    assert_eq!(err["error"]["details"]["tokens_used"], 95_000_000);
    assert_eq!(err["error"]["details"]["refund_vnd"], 11_000);
}

// ============================================================================
// Case 12: Refund duplicate / 409 REFUND_CONFLICT & interruption recovery
// ============================================================================
#[tokio::test]
async fn test_12_refund_duplicate_conflict_and_interruption_recovery() {
    let h = TestHarness::new().await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    // Part A: Duplicate same request_id + 409 REFUND_CONFLICT on mutated payload
    let req_uuid = new_uuid_v4();
    let payload = json!({
        "request_id": req_uuid,
        "key_id": "9007199254740999",
        "expected_tokens_used": 0,
        "expected_refund_vnd": 220_000,
        "expected_mode": "auto",
        "reason": "Hoàn khóa chưa sử dụng",
        "confirmed": true
    });

    let (st1, _, r1) = h
        .send(Method::POST, "/api/admin/refunds", Some(&admin_cookie), Some(payload.clone()))
        .await;
    assert_eq!(st1, StatusCode::OK);
    assert_eq!(r1["refund"]["status"], "approved");

    // Exact same request_id & payload -> idempotent return, no extra upstream mutation
    let (st2, _, r2) = h
        .send(Method::POST, "/api/admin/refunds", Some(&admin_cookie), Some(payload))
        .await;
    assert_eq!(st2, StatusCode::OK);
    assert_eq!(r2["refund"]["refund_id"], r1["refund"]["refund_id"]);

    // Same request_id with DIFFERENT reason -> 409 REFUND_CONFLICT
    let (st_conflict, _, err_conflict) = h
        .send(
            Method::POST,
            "/api/admin/refunds",
            Some(&admin_cookie),
            Some(json!({
                "request_id": req_uuid,
                "key_id": "9007199254740999",
                "expected_tokens_used": 0,
                "expected_refund_vnd": 220_000,
                "expected_mode": "auto",
                "reason": "Lý do khác gây xung đột",
                "confirmed": true
            })),
        )
        .await;
    assert_eq!(st_conflict, StatusCode::CONFLICT);
    assert_eq!(err_conflict["error"]["reason"], "REFUND_CONFLICT");

    // Part B: Interruption BEFORE upstream record -> reconcile retries with EXACT SAME UUID
    let calls_before = h.mock.read().await.post_refunds_calls.len();
    h.mock
        .write()
        .await
        .refund_faults
        .push_back(MockRefundFault::FailBeforeRecord500);

    let (st_fail, _, err_fail) = h
        .send(
            Method::POST,
            "/api/admin/refunds",
            Some(&admin_cookie),
            Some(json!({
                "key_id": "9007199254740993",
                "expected_tokens_used": 90_000_000,
                "expected_refund_vnd": 22_000,
                "expected_mode": "auto",
                "reason": "Khôi phục sau gián đoạn",
                "confirmed": true
            })),
        )
        .await;
    assert_eq!(st_fail, StatusCode::BAD_GATEWAY);
    assert_eq!(err_fail["error"]["reason"], "REFUND_PENDING_RECONCILIATION");
    let persisted_req_id = err_fail["error"]["details"]["request_id"]
        .as_str()
        .unwrap()
        .to_string();

    // Reconcile retries with the EXACT SAME UUID
    let (st_rec, _, rec_body) = h
        .send(
            Method::POST,
            &format!("/api/admin/refunds/{persisted_req_id}/reconcile"),
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st_rec, StatusCode::OK);
    assert_eq!(rec_body["refund"]["status"], "approved");
    assert_eq!(rec_body["refund"]["request_id"], persisted_req_id);

    let calls = h.mock.read().await.post_refunds_calls.clone();
    assert_eq!(calls.len(), calls_before + 2);
    assert_eq!(calls[calls_before].request_id, calls[calls_before + 1].request_id);
    assert_eq!(calls[calls_before].key_id, calls[calls_before + 1].key_id);

    // Part C: Interruption AFTER upstream records -> reconcile syncs WITHOUT another POST /refunds
    let (cust_id, cust_cookie) = h.login(DEMO_CUSTOMER_EMAIL, DEMO_CUSTOMER_PASSWORD).await;
    let ord = h.checkout_single(&cust_cookie, "pkg-gpt-50m-30d", 1).await;
    let _ = h
        .send_signed_webhook(json!({
            "order_code": ord["order_code"],
            "paid_amount_vnd": ord["retail_total_vnd"],
            "buyer_user_id": cust_id,
            "provider_tx_id": "tx-for-refund-c"
        }))
        .await;
    let fresh_key_id = h.mock.read().await.keys[0].key_id.clone();

    h.mock
        .write()
        .await
        .refund_faults
        .push_back(MockRefundFault::FailAfterRecord500);
    let calls_before_c = h.mock.read().await.post_refunds_calls.len();

    let (st_c, _, err_c) = h
        .send(
            Method::POST,
            "/api/admin/refunds",
            Some(&admin_cookie),
            Some(json!({
                "key_id": fresh_key_id,
                "expected_tokens_used": 0,
                "expected_refund_vnd": 120_000,
                "expected_mode": "auto",
                "reason": "Gián đoạn sau khi đã duyệt",
                "confirmed": true
            })),
        )
        .await;
    assert_eq!(st_c, StatusCode::BAD_GATEWAY);
    let req_id_c = err_c["error"]["details"]["request_id"]
        .as_str()
        .unwrap()
        .to_string();

    let (st_rec_c, _, rec_c) = h
        .send(
            Method::POST,
            &format!("/api/admin/refunds/{req_id_c}/reconcile"),
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st_rec_c, StatusCode::OK);
    assert_eq!(rec_c["refund"]["status"], "approved");
    assert_eq!(rec_c["refund"]["wallet_reconciled"], true);
    // Did NOT re-POST /refunds since upstream already had it!
    assert_eq!(h.mock.read().await.post_refunds_calls.len(), calls_before_c + 1);
}

// ============================================================================
// Case 13: Refund pending (mode: review -> status: pending)
// ============================================================================
#[tokio::test]
async fn test_13_refund_pending_review_mode() {
    let h = TestHarness::new().await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    let (st, _, quote) = h
        .send(
            Method::GET,
            "/api/admin/keys/9007199254740994",
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(quote["mode"], "review");
    assert_eq!(quote["eligible"], true);
    assert_eq!(quote["refund_vnd"], 120_000);

    let (st, _, resp) = h
        .send(
            Method::POST,
            "/api/admin/refunds",
            Some(&admin_cookie),
            Some(json!({
                "key_id": "9007199254740994",
                "expected_tokens_used": 0,
                "expected_refund_vnd": 120_000,
                "expected_mode": "review",
                "reason": "Gửi duyệt hoàn tiền thủ công",
                "confirmed": true
            })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(resp["refund"]["status"], "pending");
    assert_eq!(resp["refund"]["mode"], "review");

    // Key quote now reflects pending_id and ineligible
    let (st, _, after_q) = h
        .send(
            Method::GET,
            "/api/admin/keys/9007199254740994",
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(after_q["status"], "pending");
    assert_eq!(after_q["eligible"], false);
    assert_eq!(after_q["pending_id"], resp["refund"]["refund_id"]);
}

// ============================================================================
// Case 14: Refund rejected (status: rejected)
// ============================================================================
#[tokio::test]
async fn test_14_refund_rejected() {
    let h = TestHarness::new().await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    h.mock.write().await.reject_next_review_refund = true;

    let (st, _, resp) = h
        .send(
            Method::POST,
            "/api/admin/refunds",
            Some(&admin_cookie),
            Some(json!({
                "key_id": "9007199254740994",
                "expected_tokens_used": 0,
                "expected_refund_vnd": 120_000,
                "expected_mode": "review",
                "reason": "Yêu cầu bị từ chối kiểm thử",
                "confirmed": true
            })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(resp["refund"]["status"], "rejected");
    assert!(resp["refund"]["reject_reason"].as_str().is_some());

    let (st, _, list) = h
        .send(
            Method::GET,
            "/api/admin/refunds?page=1&status=rejected",
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(list["items"].as_array().unwrap().len(), 1);
    assert_eq!(list["items"][0]["status"], "rejected");
}

// ============================================================================
// Case 15: Refund approved / auto revocation + wallet & order reconciliation
// ============================================================================
#[tokio::test]
async fn test_15_refund_approved_auto_revocation_and_reconciliation() {
    let h = TestHarness::new().await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    let bal_before = h.mock.read().await.balance_usd;
    let (st, _, quote) = h
        .send(
            Method::GET,
            "/api/admin/keys/9007199254740993",
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(quote["mode"], "auto");
    assert_eq!(quote["refund_vnd"], 22_000);
    let expected_usd = quote["refund_usd"].as_f64().unwrap();

    let (st, _, resp) = h
        .send(
            Method::POST,
            "/api/admin/refunds",
            Some(&admin_cookie),
            Some(json!({
                "key_id": "9007199254740993",
                "expected_tokens_used": 90_000_000,
                "expected_refund_vnd": 22_000,
                "expected_mode": "auto",
                "reason": "Thu hồi và hoàn 10% còn lại",
                "confirmed": true
            })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(resp["refund"]["status"], "approved");
    assert_eq!(resp["refund"]["wallet_reconciled"], true);
    assert!(resp["refund"]["wallet_tx_id"].as_str().is_some());
    assert_eq!(resp["refund"]["order_refunded_count"], 1);
    assert_eq!(resp["refund"]["order_refunded_vnd"], 22_000);

    let bal_after = h.mock.read().await.balance_usd;
    assert!((bal_after - (bal_before + expected_usd)).abs() < 1e-6);

    // Wallet transactions contain matching resell_refund entry
    let (st, _, txs) = h
        .send(
            Method::GET,
            "/api/admin/wallet/transactions?page=1",
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert!(txs["items"].as_array().unwrap().iter().any(|t| {
        t["type"] == "resell_refund"
            && t["order_id"] == "11111111-1111-4111-8111-111111111101"
            && t["amount_vnd"] == 22_000
    }));

    // Key is now revoked/refunded
    let (st, _, after_q) = h
        .send(
            Method::GET,
            "/api/admin/keys/9007199254740993",
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(after_q["status"], "refunded");
    assert_eq!(after_q["eligible"], false);
}

// ============================================================================
// Case 16: REFUND_DISABLED, REFUND_UNAVAILABLE, full-key search 400, large string key_id
// ============================================================================
#[tokio::test]
async fn test_16_refund_disabled_unavailable_search_guard_and_large_key_id() {
    let h = TestHarness::new().await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    // 1. Pro-rata math verification: 0% used -> 100%, 90% used -> 10%, 100% used -> 0%
    assert_eq!(compute_prorata_refund(0, 100_000_000, 220_000, 8.62745098), (220_000, 8.62745098));
    assert_eq!(compute_prorata_refund(90_000_000, 100_000_000, 220_000, 8.62745098), (22_000, 0.8627451));
    assert_eq!(compute_prorata_refund(100_000_000, 100_000_000, 220_000, 8.62745098), (0, 0.0));

    // 2. Large key_id "9007199254740993" preserved strictly as JSON String (never JS-unsafe int)
    let (st, _, keys_list) = h
        .send(
            Method::GET,
            "/api/admin/keys?page=1&status=all&search=993A",
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    let items = keys_list["items"].as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert!(items[0]["key_id"].is_string(), "key_id MUST serialize as JSON String");
    assert_eq!(items[0]["key_id"].as_str().unwrap(), "9007199254740993");

    // 3. Full-key search rejected with HTTP 400 on both /keys and /refunds
    let (st_k, _, err_k) = h
        .send(
            Method::GET,
            "/api/admin/keys?page=1&status=all&search=sk-mock-seed-0001-993A",
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st_k, StatusCode::BAD_REQUEST);
    assert_eq!(err_k["error"]["reason"], "FULL_KEY_SEARCH_FORBIDDEN");

    let (st_r, _, err_r) = h
        .send(
            Method::GET,
            "/api/admin/refunds?page=1&status=all&search=sk-mock-seed-0001-993A",
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st_r, StatusCode::BAD_REQUEST);
    assert_eq!(err_r["error"]["reason"], "FULL_KEY_SEARCH_FORBIDDEN");

    // 4. REFUND_DISABLED (403)
    let (st_dis, _, err_dis) = h
        .send(
            Method::POST,
            "/api/admin/refunds",
            Some(&admin_cookie),
            Some(json!({
                "key_id": "9007199254740998",
                "expected_tokens_used": 5_000_000,
                "expected_refund_vnd": 0,
                "expected_mode": "disabled",
                "reason": "Kiểm thử chế độ tắt hoàn tiền",
                "confirmed": true
            })),
        )
        .await;
    assert_eq!(st_dis, StatusCode::FORBIDDEN);
    assert_eq!(err_dis["error"]["reason"], "REFUND_DISABLED");

    // 5. REFUND_UNAVAILABLE (409) for modified key, redeem top-up key, and exhausted key
    for (kid, tokens) in [
        ("9007199254740995", 25_000_000_i64),
        ("9007199254740996", 15_000_000_i64),
        ("9007199254740997", 100_000_000_i64),
    ] {
        let (st_u, _, err_u) = h
            .send(
                Method::POST,
                "/api/admin/refunds",
                Some(&admin_cookie),
                Some(json!({
                    "key_id": kid,
                    "expected_tokens_used": tokens,
                    "expected_refund_vnd": 0,
                    "expected_mode": "auto",
                    "reason": "Kiểm thử khóa không đủ điều kiện",
                    "confirmed": true
                })),
            )
            .await;
        assert_eq!(st_u, StatusCode::CONFLICT, "key {kid}: {err_u}");
        assert_eq!(err_u["error"]["reason"], "REFUND_UNAVAILABLE");
    }

    // 6. RESELL_KEY_NOT_FOUND (404)
    let (st_nf, _, err_nf) = h
        .send(
            Method::GET,
            "/api/admin/keys/9999999999999999",
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st_nf, StatusCode::NOT_FOUND);
    assert_eq!(err_nf["error"]["reason"], "RESELL_KEY_NOT_FOUND");

    // 7. Custom retail pricing override reflected in customer catalog & admin margin
    let (st_p, _, p_upd) = h
        .send(
            Method::PUT,
            "/api/admin/products/pkg-gpt-50m-30d/price",
            Some(&admin_cookie),
            Some(json!({ "retail_vnd": 180_000 })),
        )
        .await;
    assert_eq!(st_p, StatusCode::OK);
    assert_eq!(p_upd["product"]["retail_vnd"], 180_000);
    assert_eq!(p_upd["product"]["margin_vnd"], 60_000);

    let (st_c, _, cust_prod) = h
        .send(Method::GET, "/api/products/pkg-gpt-50m-30d", None, None)
        .await;
    assert_eq!(st_c, StatusCode::OK);
    assert_eq!(cust_prod["product"]["retail_vnd"], 180_000);
}

// ============================================================================
// Bonus Case 17: Cart flow, ORDER_KEYS_UNAVAILABLE, and bounded 404 retry cap
// ============================================================================
#[tokio::test]
async fn test_17_cart_checkout_keys_unavailable_and_retry_cap() {
    let h = TestHarness::new().await;
    let (customer_id, cust_cookie) = h.login(DEMO_CUSTOMER_EMAIL, DEMO_CUSTOMER_PASSWORD).await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    // 1. Cart CRUD -> checkout from cart clears cart
    let (st, _, cart) = h
        .send(
            Method::POST,
            "/api/cart/items",
            Some(&cust_cookie),
            Some(json!({ "product_id": "pkg-gpt-50m-30d", "quantity": 1 })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(cart["total_items"], 1);

    let (st, _, cart) = h
        .send(
            Method::PATCH,
            "/api/cart/items/pkg-gpt-50m-30d",
            Some(&cust_cookie),
            Some(json!({ "quantity": 2 })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(cart["total_items"], 2);
    assert_eq!(cart["total_retail_vnd"], 330_000);

    let (st, _, chk) = h
        .send(
            Method::POST,
            "/api/orders/checkout",
            Some(&cust_cookie),
            Some(json!({ "use_cart": true })),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED);
    let cart_order_code = chk["orders"][0]["order_code"].as_str().unwrap().to_string();
    let cart_order_total = chk["orders"][0]["retail_total_vnd"].as_i64().unwrap();

    // Cart is now empty
    let (st, _, empty_cart) = h.send(Method::GET, "/api/cart", Some(&cust_cookie), None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(empty_cart["total_items"], 0);

    // 2. ORDER_KEYS_UNAVAILABLE -> manual_reconciliation_required
    h.mock
        .write()
        .await
        .order_faults
        .push_back(MockOrderFault::HttpError {
            status: 409,
            reason: "ORDER_KEYS_UNAVAILABLE".to_string(),
            message: "Keys temporarily unavailable".to_string(),
            retry_after_secs: None,
        });
    let (st, wb) = h
        .send_signed_webhook(json!({
            "order_code": cart_order_code,
            "paid_amount_vnd": cart_order_total,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-keys-unavail"
        }))
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(wb["result"]["status"], "manual_reconciliation_required");
    assert_eq!(wb["result"]["last_error_reason"], "ORDER_KEYS_UNAVAILABLE");

    // 3. Bounded retry cap (max_purchase_retries = 3) on persistent 500 + 404 ORDER_NOT_FOUND
    let ord = h.checkout_single(&cust_cookie, "pkg-gpt-50m-30d", 1).await;
    let code = ord["order_code"].as_str().unwrap().to_string();
    let total = ord["retail_total_vnd"].as_i64().unwrap();

    {
        let mut m = h.mock.write().await;
        m.order_faults.push_back(MockOrderFault::FailBeforeDebit500);
        m.order_faults.push_back(MockOrderFault::FailBeforeDebit500);
        m.order_faults.push_back(MockOrderFault::FailBeforeDebit500);
    }

    // Attempt 1 via webhook
    let (_, wb1) = h
        .send_signed_webhook(json!({
            "order_code": code,
            "paid_amount_vnd": total,
            "buyer_user_id": customer_id,
            "provider_tx_id": "tx-retry-cap"
        }))
        .await;
    assert_eq!(wb1["result"]["status"], "pending_reconciliation");

    // Attempt 2 & 3 via reconcile after 404 ORDER_NOT_FOUND
    let (_, _, r2) = h
        .send(
            Method::POST,
            &format!("/api/admin/orders/{code}/reconcile"),
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(r2["order"]["purchase_attempts"], 2);

    let (_, _, r3) = h
        .send(
            Method::POST,
            &format!("/api/admin/orders/{code}/reconcile"),
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(r3["order"]["purchase_attempts"], 3);

    // 4th attempt hits max_purchase_retries cap -> manual_reconciliation_required (no 4th upstream call!)
    let calls_before_4 = h.mock.read().await.post_orders_calls.len();
    let (_, _, r4) = h
        .send(
            Method::POST,
            &format!("/api/admin/orders/{code}/reconcile"),
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(r4["order"]["status"], "manual_reconciliation_required");
    assert_eq!(r4["order"]["last_error_reason"], "MAX_RETRIES_EXCEEDED");
    assert_eq!(h.mock.read().await.post_orders_calls.len(), calls_before_4);
}

// ============================================================================
// Case 18: GET /api/me/keys & GET /api/me/dashboard (RBAC + 410 exclusion)
// ============================================================================
#[tokio::test]
async fn test_18_me_keys_and_dashboard_rbac_and_410_exclusion() {
    let h = TestHarness::new().await;

    // Unauthenticated requests to all 4 new endpoints must return 401
    for (method, path, body) in [
        (Method::GET, "/api/me/keys", None),
        (Method::GET, "/api/me/dashboard", None),
        (
            Method::PATCH,
            "/api/auth/profile",
            Some(json!({ "full_name": "Anon User" })),
        ),
        (
            Method::POST,
            "/api/auth/change-password",
            Some(json!({ "current_password": "a", "new_password": "NewPassword123!" })),
        ),
    ] {
        let (st, _, _) = h.send(method, path, None, body).await;
        assert_eq!(st, StatusCode::UNAUTHORIZED, "unauth on {path}");
    }

    let (cust_a_id, cust_a_cookie) = h
        .register("console-a@apigpt.local", "Password123!", "Khách Hàng A")
        .await;
    let (_, cust_b_cookie) = h
        .register("console-b@apigpt.local", "Password123!", "Khách Hàng B")
        .await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    // 1. Delivered order 1: 50M / 30d x 2 (330,000 VND, 100M tokens)
    let ord1 = h.checkout_single(&cust_a_cookie, "pkg-gpt-50m-30d", 2).await;
    let (st, _, _) = h
        .send(
            Method::POST,
            &format!("/api/orders/{}/simulate-payment", ord1["order_code"].as_str().unwrap()),
            Some(&cust_a_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);

    // 2. Delivered order 2: 100M / 90d x 1 (350,000 VND, 100M tokens)
    let ord2 = h.checkout_single(&cust_a_cookie, "pkg-gpt-100m-90d", 1).await;
    let (st, _, _) = h
        .send(
            Method::POST,
            &format!("/api/orders/{}/simulate-payment", ord2["order_code"].as_str().unwrap()),
            Some(&cust_a_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);

    // 3. Unpaid order (must not appear in /api/me/keys or delivered counts)
    let _ord3_unpaid = h.checkout_single(&cust_a_cookie, "pkg-gpt-50m-30d", 1).await;

    // 4. Paid order that hits HTTP 410 delivery halt (must be EXCLUDED from /api/me/keys & total_keys)
    let ord4 = h.checkout_single(&cust_a_cookie, "pkg-gpt-50m-30d", 1).await;
    let code4 = ord4["order_code"].as_str().unwrap().to_string();
    let total4 = ord4["retail_total_vnd"].as_i64().unwrap();
    h.mock
        .write()
        .await
        .order_faults
        .push_back(MockOrderFault::FailAfterDebit500);
    let (_, _) = h
        .send_signed_webhook(json!({
            "order_code": code4,
            "paid_amount_vnd": total4,
            "buyer_user_id": cust_a_id,
            "provider_tx_id": "tx-console-410"
        }))
        .await;
    let req_id_410 = h
        .mock
        .read()
        .await
        .post_orders_calls
        .last()
        .unwrap()
        .request_id
        .clone();
    h.mock.write().await.gone_orders.insert(req_id_410);
    let (st, _, rec4) = h
        .send(
            Method::POST,
            &format!("/api/admin/orders/{code4}/reconcile"),
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(rec4["order"]["status"], "delivery_halted_gone");

    // Verify GET /api/me/keys for Customer A
    let (st, _, keys_a) = h
        .send(Method::GET, "/api/me/keys", Some(&cust_a_cookie), None)
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(keys_a["gpt_base_url"], GPT_BASE_URL);
    assert_eq!(keys_a["total"], 3);
    let items_a = keys_a["items"].as_array().unwrap();
    assert_eq!(items_a.len(), 3);
    for item in items_a {
        assert_eq!(item["status"], "active");
        assert!(item["id"].is_string());
        let raw = item["key_value"].as_str().unwrap();
        let masked = item["masked_key"].as_str().unwrap();
        let last4 = item["last4"].as_str().unwrap();
        assert_eq!(last4.len(), 4);
        assert!(raw.ends_with(last4));
        assert!(masked.contains("..."));
        assert!(masked.ends_with(last4));
        assert_ne!(masked, raw);
        assert_ne!(item["order_code"].as_str().unwrap(), code4);
    }

    // Customer B must NEVER see Customer A's keys
    let (st, _, keys_b) = h
        .send(Method::GET, "/api/me/keys", Some(&cust_b_cookie), None)
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(keys_b["total"], 0);
    assert!(keys_b["items"].as_array().unwrap().is_empty());

    // Verify GET /api/me/dashboard for Customer A
    let (st, _, dash_a) = h
        .send(Method::GET, "/api/me/dashboard", Some(&cust_a_cookie), None)
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(dash_a["stats"]["total_orders"], 4);
    assert_eq!(dash_a["stats"]["delivered_orders"], 2);
    assert_eq!(dash_a["stats"]["pending_orders"], 2);
    assert_eq!(dash_a["stats"]["total_keys"], 3);
    assert_eq!(dash_a["stats"]["total_millions_tokens"], 200);
    assert_eq!(dash_a["stats"]["total_spent_vnd"], 330_000 + 350_000 + total4);

    let daily = dash_a["daily_series"].as_array().unwrap();
    assert_eq!(daily.len(), 7);
    let today_pt = daily.last().unwrap();
    assert_eq!(today_pt["orders_count"], 4);
    assert_eq!(today_pt["keys_count"], 3);
    assert_eq!(today_pt["millions_tokens"], 200);

    let breakdown = dash_a["package_breakdown"].as_array().unwrap();
    assert_eq!(breakdown.len(), 2);
    assert_eq!(breakdown[0]["validity_days"], 30);
    assert_eq!(breakdown[0]["label"], "30 ngày");
    assert_eq!(breakdown[0]["keys_count"], 2);
    assert_eq!(breakdown[0]["millions_tokens"], 100);
    assert_eq!(breakdown[0]["spent_vnd"], 330_000);
    assert_eq!(breakdown[1]["validity_days"], 90);
    assert_eq!(breakdown[1]["label"], "90 ngày");
    assert_eq!(breakdown[1]["keys_count"], 1);
    assert_eq!(breakdown[1]["millions_tokens"], 100);
    assert_eq!(breakdown[1]["spent_vnd"], 350_000);

    let recent = dash_a["recent_orders"].as_array().unwrap();
    assert_eq!(recent.len(), 4);
    assert!(!dash_a.to_string().contains("wholesale_vnd"));

    // Verify Customer B dashboard is completely isolated
    let (st, _, dash_b) = h
        .send(Method::GET, "/api/me/dashboard", Some(&cust_b_cookie), None)
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(dash_b["stats"]["total_orders"], 0);
    assert_eq!(dash_b["stats"]["total_keys"], 0);
    assert!(dash_b["recent_orders"].as_array().unwrap().is_empty());
}

// ============================================================================
// Case 19: PATCH /api/auth/profile & POST /api/auth/change-password
// ============================================================================
#[tokio::test]
async fn test_19_profile_update_and_change_password() {
    let h = TestHarness::new().await;
    let (_, cookie) = h
        .register("profile@apigpt.local", "OldPassword123!", "Nguyễn Văn A")
        .await;

    // Invalid full_name (< 2 chars) -> 400 VALIDATION_ERROR
    let (st, _, err) = h
        .send(
            Method::PATCH,
            "/api/auth/profile",
            Some(&cookie),
            Some(json!({ "full_name": " A " })),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(err["error"]["reason"], "VALIDATION_ERROR");

    // Invalid full_name (> 80 chars) -> 400 VALIDATION_ERROR
    let (st, _, err) = h
        .send(
            Method::PATCH,
            "/api/auth/profile",
            Some(&cookie),
            Some(json!({ "full_name": "X".repeat(81) })),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(err["error"]["reason"], "VALIDATION_ERROR");

    // Valid profile update trims and persists
    let (st, _, upd) = h
        .send(
            Method::PATCH,
            "/api/auth/profile",
            Some(&cookie),
            Some(json!({ "full_name": "  Trần Minh Quân  " })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(upd["user"]["full_name"], "Trần Minh Quân");

    let (st, _, me) = h.send(Method::GET, "/api/auth/me", Some(&cookie), None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(me["user"]["full_name"], "Trần Minh Quân");

    // Wrong current_password -> 400 INVALID_CREDENTIALS
    let (st, _, err) = h
        .send(
            Method::POST,
            "/api/auth/change-password",
            Some(&cookie),
            Some(json!({
                "current_password": "WrongPassword999!",
                "new_password": "NewPassword456!"
            })),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(err["error"]["reason"], "INVALID_CREDENTIALS");

    // Short new_password (< 8 chars) -> 400 VALIDATION_ERROR
    let (st, _, err) = h
        .send(
            Method::POST,
            "/api/auth/change-password",
            Some(&cookie),
            Some(json!({
                "current_password": "OldPassword123!",
                "new_password": "short"
            })),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(err["error"]["reason"], "VALIDATION_ERROR");

    // Valid password change -> 200 { ok: true }
    let (st, _, ok_body) = h
        .send(
            Method::POST,
            "/api/auth/change-password",
            Some(&cookie),
            Some(json!({
                "current_password": "OldPassword123!",
                "new_password": "NewPassword456!"
            })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ok_body["ok"], true);

    // Login with old password must now fail (401)
    let (st_old, _, _) = h
        .send(
            Method::POST,
            "/api/auth/login",
            None,
            Some(json!({
                "email": "profile@apigpt.local",
                "password": "OldPassword123!"
            })),
        )
        .await;
    assert_eq!(st_old, StatusCode::UNAUTHORIZED);

    // Login with new password succeeds (200)
    let (_, new_cookie) = h.login("profile@apigpt.local", "NewPassword456!").await;
    assert!(!new_cookie.is_empty());
}

#[tokio::test]
async fn test_20_production_hardening_and_admin_bootstrap() {
    // 1. validate_production rejects insecure production config
    let insecure_cfg = AppConfig {
        resell_api_base_url: "https://api.infinityapi.pro/api/v1/resell-api".to_string(),
        resell_token: SecretString::new(""),
        resell_mock_mode: false,
        resell_timeout_secs: 15,
        resell_connect_timeout_secs: 5,
        resell_rate_limit_rps: 1200,
        database_url: "sqlite::memory:".to_string(),
        app_secret: SecretString::new("dev-only-insecure-app-secret-change-in-production"),
        payment_webhook_secret: SecretString::new("short"),
        allow_payment_simulation: true,
        port: 8080,
        cors_origin: "https://gpt.empirex.org".to_string(),
        max_purchase_retries: 3,
        retry_backoff_ms: 1000,
        cookie_secure: true,
        admin_email: None,
        admin_password: None,
        admin_name: "Admin".to_string(),
    };
    let errs = insecure_cfg
        .validate_production()
        .expect_err("insecure prod config must fail validation");
    assert_eq!(errs.len(), 4);

    // Valid production config passes
    let valid_cfg = AppConfig {
        resell_token: SecretString::new("ctv_live_token_example_for_validation_test"),
        app_secret: SecretString::new("a".repeat(64)),
        payment_webhook_secret: SecretString::new("b".repeat(64)),
        allow_payment_simulation: false,
        ..insecure_cfg
    };
    assert!(valid_cfg.validate_production().is_ok());

    // 2. Production DB without ADMIN_EMAIL/PASSWORD never seeds weak demo accounts
    let empty_prod_pool = api_gpt_backend::db::init_db("sqlite::memory:", false, None)
        .await
        .expect("init empty prod db");
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&empty_prod_pool)
        .await
        .expect("count users");
    assert_eq!(count, 0, "production DB must not seed demo accounts");

    // 3. Production DB with ADMIN_EMAIL/PASSWORD bootstraps only that admin
    let bootstrapped_pool = api_gpt_backend::db::init_db(
        "sqlite::memory:",
        false,
        Some(("boss@empirex.org", "StrongProdPass123!", "Chủ Shop")),
    )
    .await
    .expect("init bootstrapped prod db");
    let users: Vec<(String, String)> =
        sqlx::query_as("SELECT email, role FROM users ORDER BY email")
            .fetch_all(&bootstrapped_pool)
            .await
            .expect("fetch users");
    assert_eq!(
        users,
        vec![("boss@empirex.org".to_string(), "admin".to_string())]
    );
}

#[tokio::test]
async fn test_21_mock_admin_controls_and_review_refund_resolution() {
    let h = TestHarness::new().await;
    let (_, customer_cookie) = h.login(DEMO_CUSTOMER_EMAIL, DEMO_CUSTOMER_PASSWORD).await;
    let (_, admin_cookie) = h.login(DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD).await;

    // Customer cannot access /api/admin/mock/state -> 403
    let (st, _, _) = h
        .send(Method::GET, "/api/admin/mock/state", Some(&customer_cookie), None)
        .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // Admin fetches live mock state
    let (st, _, state) = h
        .send(Method::GET, "/api/admin/mock/state", Some(&admin_cookie), None)
        .await;
    assert_eq!(st, StatusCode::OK);
    assert!(state["balance_usd"].as_f64().unwrap() > 0.0);
    assert!(state["products"].as_array().unwrap().len() >= 5);

    // Queue an order fault and verify snapshot lists it, then clear
    let (st, _, after_fault) = h
        .send(
            Method::POST,
            "/api/admin/mock/order-fault",
            Some(&admin_cookie),
            Some(json!({ "fault": "price_changed" })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(after_fault["queued_order_faults"].as_array().unwrap().len(), 1);

    let (st, _, after_clear) = h
        .send(
            Method::POST,
            "/api/admin/mock/order-fault",
            Some(&admin_cookie),
            Some(json!({ "fault": "clear" })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(after_clear["queued_order_faults"].as_array().unwrap().len(), 0);

    // Adjust mock wallet balance to $10.00
    let (st, _, after_bal) = h
        .send(
            Method::POST,
            "/api/admin/mock/balance",
            Some(&admin_cookie),
            Some(json!({ "balance_usd": 10.0 })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert!((after_bal["balance_usd"].as_f64().unwrap() - 10.0).abs() < 1e-6);

    // Submit a review-mode refund (seeded key 9007199254740994), then approve it via mock control
    let (st, _, quote) = h
        .send(
            Method::GET,
            "/api/admin/keys/9007199254740994",
            Some(&admin_cookie),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(quote["mode"], "review");

    let (st, _, created_ref) = h
        .send(
            Method::POST,
            "/api/admin/refunds",
            Some(&admin_cookie),
            Some(json!({
                "key_id": "9007199254740994",
                "expected_tokens_used": quote["tokens_used"],
                "expected_refund_vnd": quote["refund_vnd"],
                "expected_mode": "review",
                "reason": "Kiểm thử duyệt hoàn tiền review qua Mock Lab",
                "confirmed": true
            })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    let refund_id = created_ref["refund"]["refund_id"]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(created_ref["refund"]["status"], "pending");

    let (st, _, approved) = h
        .send(
            Method::POST,
            &format!("/api/admin/mock/refunds/{refund_id}/review"),
            Some(&admin_cookie),
            Some(json!({ "action": "approve" })),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(approved["refund"]["status"], "approved");
    assert!(approved["state"]["balance_usd"].as_f64().unwrap() > 10.0);

    // Reset restores seeded balance
    let (st, _, reset_state) = h
        .send(Method::POST, "/api/admin/mock/reset", Some(&admin_cookie), None)
        .await;
    assert_eq!(st, StatusCode::OK);
    assert!(reset_state["balance_usd"].as_f64().unwrap() > 100.0);
}
