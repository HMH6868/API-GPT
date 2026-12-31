use axum::extract::State;
use axum::Json;

use crate::config::GPT_BASE_URL;
use crate::models::HealthResponse;
use crate::AppState;

pub async fn health_check(State(state): State<AppState>) -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok".to_string(),
        mock_mode: state.config.resell_mock_mode,
        token_configured: state.env_token_configured,
        allow_payment_simulation: state.config.allow_payment_simulation,
        gpt_base_url: GPT_BASE_URL.to_string(),
    })
}
