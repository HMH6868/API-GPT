pub mod auth;
pub mod config;
pub mod db;
pub mod error;
pub mod mock_resell;
pub mod models;
pub mod rate_limit;
pub mod resell_client;
pub mod routes;
pub mod services;
pub mod validation;

use std::sync::Arc;
use std::time::Duration;

use axum::http::{HeaderValue, Method, Request};
use axum::routing::{get, patch, post, put};
use axum::Router;
use sqlx::SqlitePool;
use tower_http::compression::CompressionLayer;
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;

use crate::config::{AppConfig, SecretString};
use crate::mock_resell::{spawn_mock_resell_server, MockResellServer};
use crate::rate_limit::RateLimiter;
use crate::resell_client::ResellClient;

#[derive(Clone)]
pub struct AppState {
    pub config: AppConfig,
    pub db: SqlitePool,
    pub resell: ResellClient,
    pub env_token_configured: bool,
    pub mock_server: Option<MockResellServer>,
}

impl AppState {
    /// Initializes DB, optional internal Mock Resell server, shared global rate limiter,
    /// and `ResellClient` from `AppConfig`.
    pub async fn initialize(config: AppConfig) -> Result<Self, String> {
        let admin_bootstrap = config
            .admin_email
            .as_deref()
            .zip(config.admin_password.as_ref().map(|p| p.expose()))
            .map(|(email, pass)| (email, pass, config.admin_name.as_str()));

        let db = db::init_db(&config.database_url, config.resell_mock_mode, admin_bootstrap)
            .await
            .map_err(|e| format!("Failed to initialize SQLite DB: {e}"))?;

        let env_token_configured = !config.resell_token.is_empty();

        let (base_url, effective_token, mock_server) = if config.resell_mock_mode {
            let mock_tok = if config.resell_token.is_empty() {
                "mock-local-dev-token".to_string()
            } else {
                config.resell_token.expose().to_string()
            };
            let mock = spawn_mock_resell_server(mock_tok.clone()).await;
            (mock.base_url.clone(), SecretString::new(mock_tok), Some(mock))
        } else {
            (
                config.resell_api_base_url.clone(),
                config.resell_token.clone(),
                None,
            )
        };

        let rate_limiter = Arc::new(RateLimiter::new(config.resell_rate_limit_rps));
        let resell = ResellClient::new(
            base_url,
            effective_token,
            Duration::from_secs(config.resell_connect_timeout_secs),
            Duration::from_secs(config.resell_timeout_secs),
            rate_limiter,
        )?;

        Ok(Self {
            config,
            db,
            resell,
            env_token_configured,
            mock_server,
        })
    }
}

pub fn build_app(state: AppState) -> Router {
    let cors_origin = state.config.cors_origin.clone();
    let cors = if let Ok(origin_val) = cors_origin.parse::<HeaderValue>() {
        CorsLayer::new()
            .allow_origin(origin_val)
            .allow_credentials(true)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::PATCH,
                Method::DELETE,
                Method::OPTIONS,
            ])
            .allow_headers([
                axum::http::header::CONTENT_TYPE,
                axum::http::header::AUTHORIZATION,
                axum::http::header::ACCEPT,
                axum::http::header::HeaderName::from_static("x-webhook-signature"),
            ])
    } else {
        CorsLayer::permissive()
    };

    Router::new()
        // Health
        .route("/api/health", get(routes::health::health_check))
        // Auth
        .route("/api/auth/register", post(routes::auth::register))
        .route("/api/auth/login", post(routes::auth::login))
        .route("/api/auth/logout", post(routes::auth::logout))
        .route("/api/auth/me", get(routes::auth::me))
        .route("/api/auth/profile", patch(routes::auth::update_profile))
        .route(
            "/api/auth/change-password",
            post(routes::auth::change_password),
        )
        // Customer Console (/api/me/*)
        .route("/api/me/keys", get(routes::me::list_my_keys))
        .route("/api/me/dashboard", get(routes::me::get_my_dashboard))
        // Customer catalog & quotes
        .route("/api/products", get(routes::catalog::list_products))
        .route(
            "/api/products/{product_id}",
            get(routes::catalog::get_product),
        )
        .route(
            "/api/products/{product_id}/quote",
            post(routes::catalog::quote_product),
        )
        // Cart
        .route(
            "/api/cart",
            get(routes::cart::get_cart).delete(routes::cart::clear_cart),
        )
        .route("/api/cart/items", post(routes::cart::add_cart_item))
        .route(
            "/api/cart/items/{product_id}",
            patch(routes::cart::update_cart_item).delete(routes::cart::remove_cart_item),
        )
        // Orders & Webhooks
        .route("/api/orders/checkout", post(routes::orders::checkout))
        .route("/api/orders", get(routes::orders::list_my_orders))
        .route(
            "/api/orders/{order_code}",
            get(routes::orders::get_order_detail),
        )
        .route(
            "/api/orders/{order_code}/simulate-payment",
            post(routes::orders::simulate_payment),
        )
        .route("/api/webhooks/payment", post(routes::orders::payment_webhook))
        // Admin (RBAC enforced via AdminUser extractor)
        .route("/api/admin/balance", get(routes::admin::get_balance))
        .route("/api/admin/overview", get(routes::admin::get_overview))
        .route(
            "/api/admin/products",
            get(routes::admin::list_admin_products),
        )
        .route(
            "/api/admin/products/{product_id}/price",
            put(routes::admin::update_product_price),
        )
        .route("/api/admin/orders", get(routes::admin::list_admin_orders))
        .route(
            "/api/admin/orders/{order_code}/reconcile",
            post(routes::admin::reconcile_admin_order),
        )
        .route(
            "/api/admin/orders/{order_code}/active-keys",
            get(routes::admin::get_order_active_keys),
        )
        .route(
            "/api/admin/supplier/orders",
            get(routes::admin::list_supplier_orders),
        )
        .route(
            "/api/admin/supplier/orders/{id}",
            get(routes::admin::get_supplier_order),
        )
        .route(
            "/api/admin/wallet/transactions",
            get(routes::admin::list_wallet_transactions),
        )
        .route("/api/admin/keys", get(routes::admin::list_keys))
        .route("/api/admin/keys/{key_id}", get(routes::admin::get_key_quote))
        .route(
            "/api/admin/refunds",
            post(routes::admin::create_refund).get(routes::admin::list_refunds),
        )
        .route(
            "/api/admin/refunds/{request_id}/reconcile",
            post(routes::admin::reconcile_refund),
        )
        // Admin Interactive Mock Lab controls (404 when RESELL_MOCK_MODE=false)
        .route("/api/admin/mock/state", get(routes::mock_admin::get_mock_state))
        .route(
            "/api/admin/mock/order-fault",
            post(routes::mock_admin::queue_order_fault),
        )
        .route(
            "/api/admin/mock/refund-fault",
            post(routes::mock_admin::queue_refund_fault),
        )
        .route(
            "/api/admin/mock/balance",
            post(routes::mock_admin::set_mock_balance),
        )
        .route(
            "/api/admin/mock/product",
            post(routes::mock_admin::update_mock_product),
        )
        .route(
            "/api/admin/mock/orders/{id}/gone",
            post(routes::mock_admin::toggle_mock_order_gone),
        )
        .route(
            "/api/admin/mock/refunds/{id}/review",
            post(routes::mock_admin::review_mock_refund),
        )
        .route(
            "/api/admin/mock/reset",
            post(routes::mock_admin::reset_mock_state),
        )
        .layer(CompressionLayer::new())
        .layer(cors)
        .layer(
            TraceLayer::new_for_http().make_span_with(|request: &Request<_>| {
                // Log method and path only — never query strings, headers, tokens, or API keys
                tracing::info_span!(
                    "http_request",
                    method = %request.method(),
                    path = %request.uri().path(),
                )
            }),
        )
        .with_state(state)
}
