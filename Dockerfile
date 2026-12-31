# ==============================================================================
# API-GPT — Production Multi-Stage Dockerfile (Rust Axum + Next.js Standalone)
# Deployable as a single Dokploy Application exposing port 3000.
# Mount a persistent volume at /app/data to preserve SQLite shop.db.
# ==============================================================================

# ------------------------------------------------------------------------------
# Stage 1: Build Rust Axum Backend (release)
# ------------------------------------------------------------------------------
FROM rust:1-bookworm AS backend-builder

WORKDIR /src/backend

COPY backend/Cargo.toml backend/Cargo.lock ./
COPY backend/src ./src

RUN cargo build --release --bin api-gpt-backend

# ------------------------------------------------------------------------------
# Stage 2: Build Next.js Frontend (standalone)
# ------------------------------------------------------------------------------
FROM node:22-bookworm-slim AS frontend-builder

WORKDIR /src/frontend

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend/ ./

ENV BACKEND_URL=http://127.0.0.1:8080
ENV NEXT_TELEMETRY_DISABLED=1

RUN npm run build

# ------------------------------------------------------------------------------
# Stage 3: Minimal Production Runtime (Backend :8080 + Frontend :3000)
# ------------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

RUN mkdir -p /app/data /app/frontend

COPY --from=backend-builder /src/backend/target/release/api-gpt-backend /app/api-gpt-backend
COPY --from=frontend-builder /src/frontend/.next/standalone /app/frontend
COPY --from=frontend-builder /src/frontend/.next/static /app/frontend/.next/static
COPY --from=frontend-builder /src/frontend/public /app/frontend/public
COPY docker/entrypoint.sh /app/entrypoint.sh

RUN sed -i 's/\r$//' /app/entrypoint.sh && chmod +x /app/entrypoint.sh

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV BACKEND_PORT=8080
ENV FRONTEND_PORT=3000
ENV DATABASE_URL=sqlite:///app/data/shop.db?mode=rwc

VOLUME ["/app/data"]

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1

ENTRYPOINT ["/app/entrypoint.sh"]
