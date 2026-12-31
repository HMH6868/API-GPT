use uuid::Uuid;

use crate::error::AppError;

pub const ALLOWED_KEY_STATUSES: &[&str] = &[
    "all",
    "unused",
    "active",
    "exhausted",
    "expired",
    "pending",
    "refunded",
    "unavailable",
];

pub const ALLOWED_REFUND_STATUSES: &[&str] = &["all", "pending", "approved", "rejected"];

/// Redacts sensitive tokens, Bearer credentials, and full API keys (`sk-...`) from logs/errors.
pub fn redact_sensitive(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        // Redact "Bearer <token>" (case-insensitive)
        if i + 7 <= chars.len() {
            let prefix: String = chars[i..i + 7].iter().collect();
            if prefix.eq_ignore_ascii_case("bearer ") {
                out.push_str("Bearer [REDACTED]");
                i += 7;
                while i < chars.len()
                    && !chars[i].is_whitespace()
                    && chars[i] != '"'
                    && chars[i] != '\''
                    && chars[i] != ','
                {
                    i += 1;
                }
                continue;
            }
        }

        // Redact full API keys starting with "sk-"
        if i + 3 <= chars.len()
            && (chars[i] == 's' || chars[i] == 'S')
            && (chars[i + 1] == 'k' || chars[i + 1] == 'K')
            && chars[i + 2] == '-'
        {
            let start = i;
            let mut j = i + 3;
            while j < chars.len()
                && (chars[j].is_ascii_alphanumeric() || chars[j] == '_' || chars[j] == '-')
            {
                j += 1;
            }
            if j - start >= 10 {
                out.push_str("sk-[REDACTED]");
                i = j;
                continue;
            }
        }

        out.push(chars[i]);
        i += 1;
    }

    out
}

/// Checks if text contains a full API key pattern such as `sk-...`.
pub fn contains_full_api_key(input: &str) -> bool {
    let lower = input.to_ascii_lowercase();
    if let Some(idx) = lower.find("sk-") {
        let rest = &lower[idx + 3..];
        let token_len = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
            .count();
        if token_len >= 6 {
            return true;
        }
    }
    lower.contains("bearer ")
}

/// Validates integer quantity strictly in `1..=min(max_quantity, 100)`.
pub fn validate_quantity(quantity: i64, max_quantity: i64) -> Result<i64, AppError> {
    let cap = max_quantity.clamp(0, 100);
    if cap < 1 {
        return Err(AppError::bad_request(
            "PRODUCT_UNAVAILABLE",
            "Gói khóa hiện không cho phép đặt mua",
        ));
    }
    if quantity < 1 || quantity > cap {
        return Err(AppError::bad_request(
            "INVALID_QUANTITY",
            format!("Số lượng phải là số nguyên từ 1 đến {cap}"),
        ));
    }
    Ok(quantity)
}

/// Validates `status` filter for `GET /keys`.
pub fn validate_key_status(status: &str) -> Result<String, AppError> {
    let normalized = status.trim().to_ascii_lowercase();
    let effective = if normalized.is_empty() {
        "all".to_string()
    } else {
        normalized
    };
    if ALLOWED_KEY_STATUSES.contains(&effective.as_str()) {
        Ok(effective)
    } else {
        Err(AppError::bad_request(
            "INVALID_STATUS",
            "Trạng thái lọc khóa không hợp lệ",
        ))
    }
}

/// Validates `status` filter for `GET /refunds`.
pub fn validate_refund_status(status: &str) -> Result<String, AppError> {
    let normalized = status.trim().to_ascii_lowercase();
    let effective = if normalized.is_empty() {
        "all".to_string()
    } else {
        normalized
    };
    if ALLOWED_REFUND_STATUSES.contains(&effective.as_str()) {
        Ok(effective)
    } else {
        Err(AppError::bad_request(
            "INVALID_STATUS",
            "Trạng thái lọc hoàn tiền không hợp lệ",
        ))
    }
}

/// Validates `search` parameter for `GET /keys` and `GET /refunds`:
/// ONLY empty string, 4-char alphanumeric suffix, or canonical UUID.
/// Explicitly rejects full API keys (`sk-...`) or arbitrary queries with HTTP 400.
pub fn validate_key_or_refund_search(search: &str) -> Result<String, AppError> {
    let trimmed = search.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }

    if contains_full_api_key(trimmed) {
        return Err(AppError::bad_request(
            "FULL_KEY_SEARCH_FORBIDDEN",
            "Không được nhập khóa API đầy đủ vào ô tìm kiếm. Chỉ nhập 4 ký tự cuối hoặc mã UUID.",
        ));
    }

    // 4-char suffix (alphanumeric only, no dashes/spaces)
    if trimmed.len() == 4 && trimmed.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Ok(trimmed.to_string());
    }

    // Canonical hyphenated UUID
    if trimmed.len() == 36 && Uuid::parse_str(trimmed).is_ok() {
        return Ok(trimmed.to_ascii_lowercase());
    }

    Err(AppError::bad_request(
        "INVALID_SEARCH_QUERY",
        "Từ khóa tìm kiếm chỉ chấp nhận rỗng, 4 ký tự cuối của khóa hoặc mã UUID hợp lệ.",
    ))
}

/// Validates `key_id` as a non-empty string (never converted to JS-unsafe float/number).
pub fn validate_key_id(key_id: &str) -> Result<String, AppError> {
    let trimmed = key_id.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return Err(AppError::bad_request(
            "INVALID_KEY_ID",
            "Mã key_id không hợp lệ",
        ));
    }
    if contains_full_api_key(trimmed) {
        return Err(AppError::bad_request(
            "INVALID_KEY_ID",
            "Không được truyền khóa API đầy đủ vào key_id",
        ));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(AppError::bad_request(
            "INVALID_KEY_ID",
            "Mã key_id chứa ký tự không hợp lệ",
        ));
    }
    Ok(trimmed.to_string())
}

/// Validates refund reason: trimmed 1..=300 chars and must NOT contain full API keys.
pub fn validate_refund_reason(reason: &str) -> Result<String, AppError> {
    let trimmed = reason.trim();
    let char_count = trimmed.chars().count();
    if char_count == 0 || char_count > 300 {
        return Err(AppError::bad_request(
            "INVALID_REFUND_REASON",
            "Lý do hoàn tiền phải từ 1 đến 300 ký tự",
        ));
    }
    if contains_full_api_key(trimmed) {
        return Err(AppError::bad_request(
            "SENSITIVE_DATA_IN_REASON",
            "Không được đưa khóa API đầy đủ vào lý do hoàn tiền",
        ));
    }
    Ok(trimmed.to_string())
}

/// Generates a lowercase hyphenated UUID v4 string.
pub fn new_uuid_v4() -> String {
    Uuid::new_v4().hyphenated().to_string().to_ascii_lowercase()
}

/// Masks a raw API key (`sk-abc...1234`) into `sk-****1234`.
pub fn mask_api_key(raw: &str) -> String {
    let chars: Vec<char> = raw.chars().collect();
    if chars.len() <= 4 {
        return "****".to_string();
    }
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    format!("sk-****{suffix}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_search_validation() {
        assert_eq!(validate_key_or_refund_search("").unwrap(), "");
        assert_eq!(validate_key_or_refund_search("A1b2").unwrap(), "A1b2");
        let id = new_uuid_v4();
        assert_eq!(validate_key_or_refund_search(&id).unwrap(), id);
        assert!(validate_key_or_refund_search("sk-proj-1234567890abcdef").is_err());
        assert!(validate_key_or_refund_search("12345").is_err());
        assert!(validate_key_or_refund_search("abc").is_err());
    }

    #[test]
    fn test_redact_sensitive() {
        let s = "Failed auth Bearer super_secret_token_123 and key sk-inf-abcdef1234567890!";
        let r = redact_sensitive(s);
        assert!(!r.contains("super_secret_token_123"));
        assert!(!r.contains("abcdef1234567890"));
        assert!(r.contains("Bearer [REDACTED]"));
        assert!(r.contains("sk-[REDACTED]"));
    }

    #[test]
    fn test_large_key_id_preserved() {
        assert_eq!(
            validate_key_id("9007199254740993").unwrap(),
            "9007199254740993"
        );
    }
}
