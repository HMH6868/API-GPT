use std::fmt;

pub const DEFAULT_RESELL_API_BASE_URL: &str = "https://api.infinityapi.pro/api/v1/resell-api";
pub const GPT_BASE_URL: &str = "https://api.infinityapi.pro/v1";

/// Wrapper for secrets that guarantees they are never exposed via `Debug` or `Display`.
#[derive(Clone, PartialEq, Eq)]
pub struct SecretString(String);

impl SecretString {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    pub fn expose(&self) -> &str {
        &self.0
    }

    pub fn is_empty(&self) -> bool {
        self.0.trim().is_empty()
    }
}

impl fmt::Debug for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

impl fmt::Display for SecretString {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

#[derive(Clone, Debug)]
pub struct AppConfig {
    pub resell_api_base_url: String,
    pub resell_token: SecretString,
    pub resell_mock_mode: bool,
    pub resell_timeout_secs: u64,
    pub resell_connect_timeout_secs: u64,
    pub resell_rate_limit_rps: u32,
    pub database_url: String,
    pub app_secret: SecretString,
    pub payment_webhook_secret: SecretString,
    pub allow_payment_simulation: bool,
    pub port: u16,
    pub cors_origin: String,
    pub max_purchase_retries: u32,
    pub retry_backoff_ms: u64,
    pub cookie_secure: bool,
    pub admin_email: Option<String>,
    pub admin_password: Option<SecretString>,
    pub admin_name: String,
}

impl AppConfig {
    pub fn from_env() -> Self {
        let resell_token_raw = std::env::var("RESELL_TOKEN").unwrap_or_default();
        let resell_token = SecretString::new(resell_token_raw.trim().to_string());

        let resell_mock_mode = match std::env::var("RESELL_MOCK_MODE") {
            Ok(val) => parse_bool(&val, resell_token.is_empty()),
            Err(_) => resell_token.is_empty(),
        };

        let resell_api_base_url = std::env::var("RESELL_API_BASE_URL")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_RESELL_API_BASE_URL.to_string())
            .trim_end_matches('/')
            .to_string();

        let resell_timeout_secs = std::env::var("RESELL_TIMEOUT_SECS")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(15);

        let resell_connect_timeout_secs = std::env::var("RESELL_CONNECT_TIMEOUT_SECS")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .filter(|&v| v > 0)
            .unwrap_or_else(|| resell_timeout_secs.min(5));

        let resell_rate_limit_rps = std::env::var("RESELL_RATE_LIMIT_RPS")
            .ok()
            .and_then(|v| v.parse::<u32>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(1200);

        let database_url = std::env::var("DATABASE_URL")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "sqlite://data/shop.db?mode=rwc".to_string());

        let app_secret_raw = std::env::var("APP_SECRET")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "dev-only-insecure-app-secret-change-in-production".to_string());

        let payment_webhook_secret_raw = std::env::var("PAYMENT_WEBHOOK_SECRET")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                "dev-only-insecure-webhook-secret-change-in-production".to_string()
            });

        let allow_payment_simulation = match std::env::var("ALLOW_PAYMENT_SIMULATION") {
            Ok(val) => parse_bool(&val, resell_mock_mode),
            Err(_) => resell_mock_mode,
        };

        let port = std::env::var("PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(8080);

        let cors_origin = std::env::var("CORS_ORIGIN")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "http://localhost:3000".to_string());

        let max_purchase_retries = std::env::var("MAX_PURCHASE_RETRIES")
            .ok()
            .and_then(|v| v.parse::<u32>().ok())
            .filter(|&v| v > 0)
            .unwrap_or(3);

        let retry_backoff_ms = std::env::var("RETRY_BACKOFF_MS")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(1000);

        let cookie_secure = std::env::var("COOKIE_SECURE")
            .ok()
            .map(|v| parse_bool(&v, false))
            .unwrap_or(false);

        let admin_email = std::env::var("ADMIN_EMAIL")
            .ok()
            .map(|v| v.trim().to_ascii_lowercase())
            .filter(|v| !v.is_empty());

        let admin_password = std::env::var("ADMIN_PASSWORD")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .map(SecretString::new);

        let admin_name = std::env::var("ADMIN_NAME")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "Quản trị viên CTV".to_string());

        Self {
            resell_api_base_url,
            resell_token,
            resell_mock_mode,
            resell_timeout_secs,
            resell_connect_timeout_secs,
            resell_rate_limit_rps,
            database_url,
            app_secret: SecretString::new(app_secret_raw),
            payment_webhook_secret: SecretString::new(payment_webhook_secret_raw),
            allow_payment_simulation,
            port,
            cors_origin,
            max_purchase_retries,
            retry_backoff_ms,
            cookie_secure,
            admin_email,
            admin_password,
            admin_name,
        }
    }

    /// Strict production startup guard when `RESELL_MOCK_MODE=false`.
    pub fn validate_production(&self) -> Result<(), Vec<String>> {
        if self.resell_mock_mode {
            return Ok(());
        }

        let mut issues = Vec::new();
        if self.resell_token.is_empty() {
            issues.push("RESELL_TOKEN must be configured when RESELL_MOCK_MODE=false".to_string());
        }
        if self.allow_payment_simulation {
            issues.push(
                "ALLOW_PAYMENT_SIMULATION must be false when RESELL_MOCK_MODE=false".to_string(),
            );
        }
        let app_sec = self.app_secret.expose();
        if app_sec.len() < 32 || app_sec.starts_with("dev-only-insecure-") {
            issues.push(
                "APP_SECRET must be a strong random secret (>= 32 chars) in production".to_string(),
            );
        }
        let wh_sec = self.payment_webhook_secret.expose();
        if wh_sec.len() < 32 || wh_sec.starts_with("dev-only-insecure-") {
            issues.push(
                "PAYMENT_WEBHOOK_SECRET must be a strong random secret (>= 32 chars) in production"
                    .to_string(),
            );
        }
        if issues.is_empty() {
            Ok(())
        } else {
            Err(issues)
        }
    }
}

fn parse_bool(val: &str, default: bool) -> bool {
    match val.trim().to_ascii_lowercase().as_str() {
        "1" | "true" | "yes" | "on" => true,
        "0" | "false" | "no" | "off" => false,
        _ => default,
    }
}
