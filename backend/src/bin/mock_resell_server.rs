use std::net::SocketAddr;
use std::sync::Arc;

use tokio::net::TcpListener;
use tokio::sync::RwLock;
use tracing_subscriber::EnvFilter;

use api_gpt_backend::mock_resell::{build_mock_router, MockResellData, SharedMockResellState};

#[tokio::main]
async fn main() {
    let _ = dotenvy::dotenv();
    let _ = dotenvy::from_filename("../.env");

    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("mock_resell_server=info,api_gpt_backend=info")),
        )
        .init();

    let port: u16 = std::env::var("MOCK_RESELL_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(9090);

    let token = std::env::var("MOCK_RESELL_TOKEN")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "mock_ctv_secret_token_123".to_string());

    let state: SharedMockResellState = Arc::new(RwLock::new(MockResellData::new(token)));
    let app = build_mock_router(state);

    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = TcpListener::bind(addr)
        .await
        .expect("Failed to bind standalone Mock InfinityAPI Resell server");

    tracing::info!(
        listen = %addr,
        resell_base_url = %format!("http://{addr}/api/v1/resell-api"),
        control_url = %format!("http://{addr}/_mock/state"),
        "Standalone Mock InfinityAPI Resell server ready (zero real purchases/refunds)"
    );

    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
            tracing::info!("Stopping standalone Mock InfinityAPI Resell server");
        })
        .await
        .expect("Mock server exited with error");
}
