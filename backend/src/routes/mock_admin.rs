use axum::extract::{Path, State};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::AdminUser;
use crate::error::AppError;
use crate::mock_resell::{
    parse_order_fault, parse_refund_fault, round8, MockResellServer, MockStateSnapshot,
};
use crate::AppState;

fn require_mock_server(state: &AppState) -> Result<&MockResellServer, AppError> {
    state.mock_server.as_ref().ok_or_else(|| {
        AppError::not_found(
            "MOCK_MODE_DISABLED",
            "Phòng test Mock chỉ khả dụng khi RESELL_MOCK_MODE=true",
        )
    })
}

pub async fn get_mock_state(
    State(state): State<AppState>,
    _admin: AdminUser,
) -> Result<Json<MockStateSnapshot>, AppError> {
    let mock = require_mock_server(&state)?;
    let data = mock.state.read().await;
    Ok(Json(data.snapshot(&mock.base_url)))
}

#[derive(Debug, Deserialize)]
pub struct FaultBody {
    pub fault: String,
}

pub async fn queue_order_fault(
    State(state): State<AppState>,
    _admin: AdminUser,
    Json(body): Json<FaultBody>,
) -> Result<Json<MockStateSnapshot>, AppError> {
    let mock = require_mock_server(&state)?;
    let mut data = mock.state.write().await;

    if body.fault.eq_ignore_ascii_case("clear") {
        data.order_faults.clear();
    } else if let Some(fault) = parse_order_fault(&body.fault) {
        data.order_faults.push_back(fault);
    } else {
        return Err(AppError::bad_request(
            "INVALID_MOCK_FAULT",
            "Mã lỗi giả lập đơn hàng không hợp lệ",
        ));
    }

    Ok(Json(data.snapshot(&mock.base_url)))
}

pub async fn queue_refund_fault(
    State(state): State<AppState>,
    _admin: AdminUser,
    Json(body): Json<FaultBody>,
) -> Result<Json<MockStateSnapshot>, AppError> {
    let mock = require_mock_server(&state)?;
    let mut data = mock.state.write().await;

    if body.fault.eq_ignore_ascii_case("clear") {
        data.refund_faults.clear();
    } else if let Some(fault) = parse_refund_fault(&body.fault) {
        data.refund_faults.push_back(fault);
    } else {
        return Err(AppError::bad_request(
            "INVALID_MOCK_FAULT",
            "Mã lỗi giả lập hoàn tiền không hợp lệ",
        ));
    }

    Ok(Json(data.snapshot(&mock.base_url)))
}

#[derive(Debug, Deserialize)]
pub struct SetBalanceBody {
    pub balance_usd: f64,
}

pub async fn set_mock_balance(
    State(state): State<AppState>,
    _admin: AdminUser,
    Json(body): Json<SetBalanceBody>,
) -> Result<Json<MockStateSnapshot>, AppError> {
    if !body.balance_usd.is_finite() || body.balance_usd < 0.0 || body.balance_usd > 1_000_000.0 {
        return Err(AppError::bad_request(
            "VALIDATION_ERROR",
            "Số dư USD giả lập phải trong khoảng 0 đến 1,000,000",
        ));
    }
    let mock = require_mock_server(&state)?;
    let mut data = mock.state.write().await;
    data.balance_usd = round8(body.balance_usd);
    Ok(Json(data.snapshot(&mock.base_url)))
}

#[derive(Debug, Deserialize)]
pub struct UpdateMockProductBody {
    pub product_id: String,
    pub wholesale_vnd: Option<i64>,
    pub stock: Option<i64>,
    pub enabled: Option<bool>,
    pub available: Option<bool>,
}

pub async fn update_mock_product(
    State(state): State<AppState>,
    _admin: AdminUser,
    Json(body): Json<UpdateMockProductBody>,
) -> Result<Json<MockStateSnapshot>, AppError> {
    let mock = require_mock_server(&state)?;
    let mut data = mock.state.write().await;

    let prod = data
        .products
        .iter_mut()
        .find(|p| p.canonical_id() == body.product_id)
        .ok_or_else(|| AppError::not_found("PRODUCT_NOT_FOUND", "Không tìm thấy gói giả lập"))?;

    if let Some(w) = body.wholesale_vnd {
        if w <= 0 {
            return Err(AppError::bad_request(
                "VALIDATION_ERROR",
                "Giá nhập wholesale_vnd phải lớn hơn 0",
            ));
        }
        prod.wholesale_vnd = w;
    }
    if let Some(s) = body.stock {
        prod.stock = s.max(0);
        if body.available.is_none() {
            prod.available = prod.stock > 0;
        }
    }
    if let Some(e) = body.enabled {
        prod.enabled = e;
    }
    if let Some(a) = body.available {
        prod.available = a;
    }

    Ok(Json(data.snapshot(&mock.base_url)))
}

#[derive(Debug, Deserialize)]
pub struct ToggleGoneBody {
    pub gone: bool,
}

pub async fn toggle_mock_order_gone(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<String>,
    Json(body): Json<ToggleGoneBody>,
) -> Result<Json<MockStateSnapshot>, AppError> {
    let mock = require_mock_server(&state)?;
    let mut data = mock.state.write().await;

    let matched = data
        .orders
        .iter()
        .find(|o| o.id == id || o.request_id == id)
        .map(|o| (o.id.clone(), o.request_id.clone()));

    if body.gone {
        data.gone_orders.insert(id.clone());
        if let Some((oid, rid)) = matched {
            data.gone_orders.insert(oid);
            data.gone_orders.insert(rid);
        }
    } else {
        data.gone_orders.remove(&id);
        if let Some((oid, rid)) = matched {
            data.gone_orders.remove(&oid);
            data.gone_orders.remove(&rid);
        }
    }

    Ok(Json(data.snapshot(&mock.base_url)))
}

#[derive(Debug, Deserialize)]
pub struct ReviewRefundBody {
    pub action: String,
    pub reject_reason: Option<String>,
}

pub async fn review_mock_refund(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<String>,
    Json(body): Json<ReviewRefundBody>,
) -> Result<Json<Value>, AppError> {
    let approve = match body.action.trim().to_ascii_lowercase().as_str() {
        "approve" => true,
        "reject" => false,
        _ => {
            return Err(AppError::bad_request(
                "VALIDATION_ERROR",
                "action phải là 'approve' hoặc 'reject'",
            ));
        }
    };

    let mock = require_mock_server(&state)?;
    let mut data = mock.state.write().await;

    let refund = data
        .resolve_pending_refund(&id, approve, body.reject_reason)
        .map_err(|msg| AppError::bad_request("REFUND_REVIEW_FAILED", msg))?;

    Ok(Json(json!({
        "refund": refund,
        "state": data.snapshot(&mock.base_url)
    })))
}

pub async fn reset_mock_state(
    State(state): State<AppState>,
    _admin: AdminUser,
) -> Result<Json<MockStateSnapshot>, AppError> {
    let mock = require_mock_server(&state)?;
    let mut data = mock.state.write().await;
    data.reset();
    Ok(Json(data.snapshot(&mock.base_url)))
}
