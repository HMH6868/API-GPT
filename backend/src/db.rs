use std::path::Path;
use std::str::FromStr;

use chrono::Utc;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::SqlitePool;

use crate::auth::hash_password;
use crate::validation::new_uuid_v4;

pub const DEMO_ADMIN_EMAIL: &str = "admin@apigpt.local";
pub const DEMO_ADMIN_PASSWORD: &str = "Admin123!";
pub const DEMO_CUSTOMER_EMAIL: &str = "customer@apigpt.local";
pub const DEMO_CUSTOMER_PASSWORD: &str = "Customer123!";

pub async fn init_db(
    database_url: &str,
    mock_mode: bool,
    admin_bootstrap: Option<(&str, &str, &str)>,
) -> Result<SqlitePool, sqlx::Error> {
    // Ensure parent directory exists for file-backed SQLite databases.
    if let Some(path_part) = database_url.strip_prefix("sqlite://") {
        let clean = path_part.split('?').next().unwrap_or(path_part);
        if clean != ":memory:" && !clean.is_empty() {
            if let Some(parent) = Path::new(clean).parent() {
                if !parent.as_os_str().is_empty() {
                    let _ = std::fs::create_dir_all(parent);
                }
            }
        }
    }

    let is_memory = database_url.contains(":memory:");

    let options = SqliteConnectOptions::from_str(database_url)?
        .create_if_missing(true)
        .foreign_keys(true)
        .busy_timeout(std::time::Duration::from_secs(5))
        .journal_mode(if is_memory {
            SqliteJournalMode::Memory
        } else {
            SqliteJournalMode::Wal
        })
        .synchronous(SqliteSynchronous::Normal);

    let max_connections = if is_memory { 1 } else { 10 };

    let pool = SqlitePoolOptions::new()
        .max_connections(max_connections)
        .connect_with(options)
        .await?;

    run_migrations(&pool).await?;
    if mock_mode {
        seed_demo_accounts_if_empty(&pool).await?;
    } else {
        bootstrap_production_admin_if_empty(&pool, admin_bootstrap).await?;
    }

    Ok(pool)
}

async fn run_migrations(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    let schema = r#"
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            full_name TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('customer', 'admin')),
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS product_pricing (
            product_id TEXT PRIMARY KEY,
            custom_retail_vnd INTEGER NOT NULL CHECK(custom_retail_vnd > 0),
            updated_by TEXT,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS cart_items (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            product_id TEXT NOT NULL,
            quantity INTEGER NOT NULL CHECK(quantity >= 1 AND quantity <= 100),
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, product_id)
        );

        CREATE TABLE IF NOT EXISTS orders (
            id TEXT PRIMARY KEY,
            order_code TEXT NOT NULL UNIQUE,
            buyer_user_id TEXT NOT NULL REFERENCES users(id),
            product_id TEXT NOT NULL,
            product_name TEXT NOT NULL,
            request_id TEXT NOT NULL UNIQUE,
            millions INTEGER NOT NULL,
            validity_days INTEGER NOT NULL,
            quantity INTEGER NOT NULL,
            wholesale_vnd INTEGER NOT NULL,
            unit_retail_vnd INTEGER NOT NULL,
            retail_total_vnd INTEGER NOT NULL,
            status TEXT NOT NULL,
            payment_tx_id TEXT,
            paid_amount_vnd INTEGER,
            paid_at TEXT,
            supplier_order_id TEXT,
            debited_usd REAL,
            purchase_attempts INTEGER NOT NULL DEFAULT 0,
            last_error_reason TEXT,
            last_error_message TEXT,
            retry_after_at TEXT,
            refunded_count INTEGER NOT NULL DEFAULT 0,
            refunded_vnd INTEGER NOT NULL DEFAULT 0,
            delivered_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_orders_buyer ON orders(buyer_user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_orders_supplier_id ON orders(supplier_order_id);

        CREATE TABLE IF NOT EXISTS order_keys (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
            key_index INTEGER NOT NULL,
            api_key TEXT NOT NULL,
            masked_key TEXT NOT NULL,
            created_at TEXT NOT NULL,
            UNIQUE(order_id, key_index)
        );

        CREATE TABLE IF NOT EXISTS payment_webhooks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            order_code TEXT NOT NULL,
            provider_tx_id TEXT NOT NULL,
            paid_amount_vnd INTEGER NOT NULL,
            buyer_user_id TEXT NOT NULL,
            received_at TEXT NOT NULL,
            UNIQUE(order_code, provider_tx_id)
        );

        CREATE TABLE IF NOT EXISTS refund_requests (
            request_id TEXT PRIMARY KEY,
            admin_user_id TEXT NOT NULL REFERENCES users(id),
            key_id TEXT NOT NULL,
            supplier_refund_id TEXT,
            supplier_order_id TEXT,
            masked_key TEXT,
            expected_tokens_used INTEGER NOT NULL,
            expected_refund_vnd INTEGER NOT NULL,
            expected_mode TEXT NOT NULL,
            reason TEXT NOT NULL,
            status TEXT NOT NULL,
            actual_mode TEXT,
            amount_vnd INTEGER,
            amount_usd REAL,
            reject_reason TEXT,
            last_error_reason TEXT,
            last_error_message TEXT,
            attempts INTEGER NOT NULL DEFAULT 0,
            wallet_tx_id TEXT,
            wallet_reconciled INTEGER NOT NULL DEFAULT 0,
            order_refunded_count INTEGER,
            order_refunded_vnd INTEGER,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_refund_requests_key ON refund_requests(key_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_refund_requests_status ON refund_requests(status, created_at DESC);
    "#;

    for stmt in schema.split(';') {
        let trimmed = stmt.trim();
        if !trimmed.is_empty() {
            sqlx::query(trimmed).execute(pool).await?;
        }
    }

    Ok(())
}

async fn seed_demo_accounts_if_empty(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(pool)
        .await?;

    if count > 0 {
        return Ok(());
    }

    let now = Utc::now().to_rfc3339();
    let admin_hash =
        hash_password(DEMO_ADMIN_PASSWORD).map_err(|e| sqlx::Error::Protocol(e.to_string()))?;
    let customer_hash =
        hash_password(DEMO_CUSTOMER_PASSWORD).map_err(|e| sqlx::Error::Protocol(e.to_string()))?;

    sqlx::query(
        "INSERT INTO users (id, email, password_hash, full_name, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)",
    )
    .bind(new_uuid_v4())
    .bind(DEMO_ADMIN_EMAIL)
    .bind(admin_hash)
    .bind("Quản trị viên CTV")
    .bind(&now)
    .execute(pool)
    .await?;

    sqlx::query(
        "INSERT INTO users (id, email, password_hash, full_name, role, created_at) VALUES (?, ?, ?, ?, 'customer', ?)",
    )
    .bind(new_uuid_v4())
    .bind(DEMO_CUSTOMER_EMAIL)
    .bind(customer_hash)
    .bind("Khách hàng Mẫu")
    .bind(&now)
    .execute(pool)
    .await?;

    tracing::info!("Seeded default demo accounts (admin & customer)");
    Ok(())
}

async fn bootstrap_production_admin_if_empty(
    pool: &SqlitePool,
    admin_bootstrap: Option<(&str, &str, &str)>,
) -> Result<(), sqlx::Error> {
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(pool)
        .await?;

    if count > 0 {
        return Ok(());
    }

    let Some((email, password, full_name)) = admin_bootstrap else {
        tracing::warn!(
            "Production database has no users yet; demo accounts are NOT seeded when RESELL_MOCK_MODE=false. Set ADMIN_EMAIL and ADMIN_PASSWORD (>= 8 chars) to bootstrap an initial admin account."
        );
        return Ok(());
    };

    let clean_email = email.trim().to_ascii_lowercase();
    if !clean_email.contains('@') || password.len() < 8 {
        tracing::warn!(
            "Skipping production admin bootstrap: ADMIN_EMAIL must be valid and ADMIN_PASSWORD must be at least 8 characters."
        );
        return Ok(());
    }

    let now = Utc::now().to_rfc3339();
    let admin_hash =
        hash_password(password).map_err(|e| sqlx::Error::Protocol(e.to_string()))?;

    sqlx::query(
        "INSERT INTO users (id, email, password_hash, full_name, role, created_at) VALUES (?, ?, ?, ?, 'admin', ?)",
    )
    .bind(new_uuid_v4())
    .bind(&clean_email)
    .bind(admin_hash)
    .bind(full_name)
    .bind(&now)
    .execute(pool)
    .await?;

    tracing::info!(admin_email = %clean_email, "Bootstrapped initial production admin account");
    Ok(())
}
