use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use rand_core::OsRng;
use axum::extract::FromRequestParts;
use axum::http::header::{COOKIE, SET_COOKIE};
use axum::http::request::Parts;
use axum::http::HeaderValue;
use chrono::Utc;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use sqlx::Row;
use subtle::ConstantTimeEq;

use crate::error::AppError;
use crate::models::UserPublic;
use crate::AppState;

type HmacSha256 = Hmac<Sha256>;

pub const SESSION_COOKIE_NAME: &str = "apigpt_session";
const SESSION_TTL_SECS: i64 = 60 * 60 * 24 * 7; // 7 days

pub fn hash_password(password: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = Argon2::default();
    argon2
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| e.to_string())
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

pub fn sign_hmac_hex(secret: &str, payload: &[u8]) -> String {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key size");
    mac.update(payload);
    hex::encode(mac.finalize().into_bytes())
}

pub fn verify_hmac_hex(secret: &str, payload: &[u8], provided_hex: &str) -> bool {
    let cleaned = provided_hex
        .trim()
        .strip_prefix("sha256=")
        .unwrap_or(provided_hex.trim());
    let Ok(provided_bytes) = hex::decode(cleaned) else {
        return false;
    };
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key size");
    mac.update(payload);
    let expected = mac.finalize().into_bytes();
    if expected.len() != provided_bytes.len() {
        return false;
    }
    expected.as_slice().ct_eq(&provided_bytes).into()
}

/// Format: `<user_id>.<exp_unix>.<hmac_hex>`
pub fn create_session_token(user_id: &str, app_secret: &str) -> String {
    let exp = Utc::now().timestamp() + SESSION_TTL_SECS;
    let payload = format!("{user_id}.{exp}");
    let sig = sign_hmac_hex(app_secret, payload.as_bytes());
    format!("{payload}.{sig}")
}

pub fn verify_session_token(token: &str, app_secret: &str) -> Option<String> {
    let parts: Vec<&str> = token.split('.').collect();
    if parts.len() != 3 {
        return None;
    }
    let user_id = parts[0];
    let exp: i64 = parts[1].parse().ok()?;
    let sig = parts[2];
    if Utc::now().timestamp() > exp {
        return None;
    }
    let payload = format!("{user_id}.{exp}");
    if !verify_hmac_hex(app_secret, payload.as_bytes(), sig) {
        return None;
    }
    Some(user_id.to_string())
}

pub fn build_session_cookie(token: &str, secure: bool) -> HeaderValue {
    let secure_attr = if secure { "; Secure" } else { "" };
    let val = format!(
        "{SESSION_COOKIE_NAME}={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={SESSION_TTL_SECS}{secure_attr}"
    );
    HeaderValue::from_str(&val).expect("valid cookie header")
}

pub fn build_clear_session_cookie(secure: bool) -> HeaderValue {
    let secure_attr = if secure { "; Secure" } else { "" };
    let val = format!(
        "{SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0{secure_attr}"
    );
    HeaderValue::from_str(&val).expect("valid cookie header")
}

pub fn set_cookie_header(headers: &mut axum::http::HeaderMap, value: HeaderValue) {
    headers.append(SET_COOKIE, value);
}

fn extract_cookie(parts: &Parts, name: &str) -> Option<String> {
    let raw = parts.headers.get(COOKIE)?.to_str().ok()?;
    for segment in raw.split(';') {
        let trimmed = segment.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            if k.trim() == name {
                return Some(v.trim().to_string());
            }
        }
    }
    None
}

async fn load_user_from_parts(
    parts: &Parts,
    state: &AppState,
) -> Result<Option<UserPublic>, AppError> {
    let Some(token) = extract_cookie(parts, SESSION_COOKIE_NAME) else {
        return Ok(None);
    };
    let Some(user_id) = verify_session_token(&token, state.config.app_secret.expose()) else {
        return Ok(None);
    };

    let row = sqlx::query(
        "SELECT id, email, full_name, role, created_at FROM users WHERE id = ?",
    )
    .bind(&user_id)
    .fetch_optional(&state.db)
    .await?;

    Ok(row.map(|r| UserPublic {
        id: r.get("id"),
        email: r.get("email"),
        full_name: r.get("full_name"),
        role: r.get("role"),
        created_at: r.get("created_at"),
    }))
}

#[derive(Debug, Clone)]
pub struct OptionalUser(pub Option<UserPublic>);

impl FromRequestParts<AppState> for OptionalUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        Ok(OptionalUser(load_user_from_parts(parts, state).await?))
    }
}

#[derive(Debug, Clone)]
pub struct AuthUser(pub UserPublic);

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        match load_user_from_parts(parts, state).await? {
            Some(user) => Ok(AuthUser(user)),
            None => Err(AppError::unauthorized(
                "Vui lòng đăng nhập để tiếp tục",
            )),
        }
    }
}

#[derive(Debug, Clone)]
pub struct AdminUser(pub UserPublic);

impl FromRequestParts<AppState> for AdminUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let user = match load_user_from_parts(parts, state).await? {
            Some(u) => u,
            None => {
                return Err(AppError::unauthorized(
                    "Vui lòng đăng nhập bằng tài khoản quản trị viên",
                ))
            }
        };
        if user.role != "admin" {
            return Err(AppError::forbidden(
                "ADMIN_ONLY",
                "Chỉ quản trị viên / chủ shop mới có quyền truy cập chức năng này",
            ));
        }
        Ok(AdminUser(user))
    }
}
