use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::Json;
use chrono::Utc;
use serde::Deserialize;
use serde_json::json;
use sqlx::Row;

use crate::auth::{
    build_clear_session_cookie, build_session_cookie, create_session_token, hash_password,
    set_cookie_header, verify_password, AuthUser, OptionalUser,
};
use crate::error::AppError;
use crate::models::UserPublic;
use crate::validation::new_uuid_v4;
use crate::AppState;

#[derive(Debug, Deserialize)]
pub struct RegisterInput {
    pub email: String,
    pub password: String,
    pub full_name: String,
}

#[derive(Debug, Deserialize)]
pub struct LoginInput {
    pub email: String,
    pub password: String,
}

pub async fn register(
    State(state): State<AppState>,
    Json(input): Json<RegisterInput>,
) -> Result<impl IntoResponse, AppError> {
    let email = input.email.trim().to_ascii_lowercase();
    let full_name = input.full_name.trim();

    if email.is_empty() || !email.contains('@') || email.len() > 200 {
        return Err(AppError::bad_request(
            "INVALID_EMAIL",
            "Địa chỉ email không hợp lệ",
        ));
    }
    if full_name.is_empty() || full_name.chars().count() > 120 {
        return Err(AppError::bad_request(
            "INVALID_NAME",
            "Họ tên không hợp lệ (1–120 ký tự)",
        ));
    }
    if input.password.len() < 8 || input.password.len() > 128 {
        return Err(AppError::bad_request(
            "INVALID_PASSWORD",
            "Mật khẩu phải từ 8 đến 128 ký tự",
        ));
    }

    let existing: Option<String> = sqlx::query_scalar("SELECT id FROM users WHERE email = ?")
        .bind(&email)
        .fetch_optional(&state.db)
        .await?;
    if existing.is_some() {
        return Err(AppError::conflict(
            "EMAIL_EXISTS",
            "Email này đã được đăng ký tài khoản",
            None,
        ));
    }

    let id = new_uuid_v4();
    let now = Utc::now().to_rfc3339();
    let hash = hash_password(&input.password)
        .map_err(|_| AppError::internal("Không thể mã hóa mật khẩu"))?;

    sqlx::query(
        "INSERT INTO users (id, email, password_hash, full_name, role, created_at) VALUES (?, ?, ?, ?, 'customer', ?)",
    )
    .bind(&id)
    .bind(&email)
    .bind(&hash)
    .bind(full_name)
    .bind(&now)
    .execute(&state.db)
    .await?;

    let user = UserPublic {
        id: id.clone(),
        email,
        full_name: full_name.to_string(),
        role: "customer".to_string(),
        created_at: now,
    };

    let token = create_session_token(&id, state.config.app_secret.expose());
    let mut headers = HeaderMap::new();
    set_cookie_header(
        &mut headers,
        build_session_cookie(&token, state.config.cookie_secure),
    );

    Ok((StatusCode::CREATED, headers, Json(json!({ "user": user }))))
}

pub async fn login(
    State(state): State<AppState>,
    Json(input): Json<LoginInput>,
) -> Result<impl IntoResponse, AppError> {
    let email = input.email.trim().to_ascii_lowercase();
    if email.is_empty() || input.password.is_empty() {
        return Err(AppError::bad_request(
            "INVALID_CREDENTIALS",
            "Vui lòng nhập đầy đủ email và mật khẩu",
        ));
    }

    let row = sqlx::query(
        "SELECT id, email, password_hash, full_name, role, created_at FROM users WHERE email = ?",
    )
    .bind(&email)
    .fetch_optional(&state.db)
    .await?;

    let Some(r) = row else {
        return Err(AppError::unauthorized("Email hoặc mật khẩu không đúng"));
    };

    let hash: String = r.get("password_hash");
    if !verify_password(&input.password, &hash) {
        return Err(AppError::unauthorized("Email hoặc mật khẩu không đúng"));
    }

    let user = UserPublic {
        id: r.get("id"),
        email: r.get("email"),
        full_name: r.get("full_name"),
        role: r.get("role"),
        created_at: r.get("created_at"),
    };

    let token = create_session_token(&user.id, state.config.app_secret.expose());
    let mut headers = HeaderMap::new();
    set_cookie_header(
        &mut headers,
        build_session_cookie(&token, state.config.cookie_secure),
    );

    Ok((StatusCode::OK, headers, Json(json!({ "user": user }))))
}

pub async fn logout(State(state): State<AppState>) -> impl IntoResponse {
    let mut headers = HeaderMap::new();
    set_cookie_header(
        &mut headers,
        build_clear_session_cookie(state.config.cookie_secure),
    );
    (StatusCode::OK, headers, Json(json!({ "ok": true })))
}

pub async fn me(OptionalUser(user): OptionalUser) -> Json<serde_json::Value> {
    Json(json!({ "user": user }))
}

#[derive(Debug, Deserialize)]
pub struct UpdateProfileInput {
    pub full_name: String,
}

pub async fn update_profile(
    State(state): State<AppState>,
    AuthUser(mut user): AuthUser,
    Json(input): Json<UpdateProfileInput>,
) -> Result<Json<serde_json::Value>, AppError> {
    let trimmed = input.full_name.trim();
    let char_count = trimmed.chars().count();
    if !(2..=80).contains(&char_count) {
        return Err(AppError::bad_request(
            "VALIDATION_ERROR",
            "Họ tên phải từ 2 đến 80 ký tự",
        ));
    }

    sqlx::query("UPDATE users SET full_name = ? WHERE id = ?")
        .bind(trimmed)
        .bind(&user.id)
        .execute(&state.db)
        .await?;

    user.full_name = trimmed.to_string();
    Ok(Json(json!({ "user": user })))
}

#[derive(Debug, Deserialize)]
pub struct ChangePasswordInput {
    pub current_password: String,
    pub new_password: String,
}

pub async fn change_password(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Json(input): Json<ChangePasswordInput>,
) -> Result<Json<serde_json::Value>, AppError> {
    let row = sqlx::query("SELECT password_hash FROM users WHERE id = ?")
        .bind(&user.id)
        .fetch_optional(&state.db)
        .await?;

    let Some(r) = row else {
        return Err(AppError::unauthorized("Tài khoản không tồn tại"));
    };

    let current_hash: String = r.get("password_hash");
    if !verify_password(&input.current_password, &current_hash) {
        return Err(AppError::bad_request(
            "INVALID_CREDENTIALS",
            "Mật khẩu hiện tại không chính xác",
        ));
    }

    if input.new_password.len() < 8 || input.new_password.len() > 128 {
        return Err(AppError::bad_request(
            "VALIDATION_ERROR",
            "Mật khẩu mới phải từ 8 đến 128 ký tự",
        ));
    }

    let new_hash = hash_password(&input.new_password)
        .map_err(|_| AppError::internal("Không thể mã hóa mật khẩu mới"))?;

    sqlx::query("UPDATE users SET password_hash = ? WHERE id = ?")
        .bind(&new_hash)
        .bind(&user.id)
        .execute(&state.db)
        .await?;

    Ok(Json(json!({ "ok": true })))
}
