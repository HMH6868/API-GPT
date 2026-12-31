use std::net::SocketAddr;

use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

use api_gpt_backend::config::AppConfig;
use api_gpt_backend::{build_app, AppState};

#[tokio::main]
async fn main() {
    // Load .env from current dir or workspace root if present (without overriding existing env vars)
    let _ = dotenvy::dotenv();
    let _ = dotenvy::from_filename("../.env");

    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("api_gpt_backend=info,tower_http=info")),
        )
        .init();

    let config = AppConfig::from_env();
    if !config.resell_mock_mode {
        if let Err(issues) = config.validate_production() {
            for issue in &issues {
                tracing::error!("Production configuration error: {issue}");
            }
            std::process::exit(1);
        }
    }
    let port = config.port;
    let mock_mode = config.resell_mock_mode;

    let state = AppState::initialize(config)
        .await
        .expect("Failed to initialize application state");

    tracing::info!(
        port,
        mock_mode,
        token_configured = state.env_token_configured,
        rate_limit_rps = state.config.resell_rate_limit_rps,
        timeout_secs = state.config.resell_timeout_secs,
        "Starting API-GPT Rust backend"
    );

    if mock_mode {
        tracing::info!(
            mock_upstream = %state.resell.base_url(),
            "Running with internal Mock InfinityAPI Resell server (zero real API calls)"
        );
    }

    let app = build_app(state);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = TcpListener::bind(addr)
        .await
        .expect("Failed to bind TCP listener");

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
        .expect("Axum server exited with error");
}

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("Shutdown signal received, stopping server gracefully");
}
