#!/bin/sh
set -eu

mkdir -p /app/data

BACKEND_PORT="${BACKEND_PORT:-8080}"
FRONTEND_PORT="${FRONTEND_PORT:-3000}"
export DATABASE_URL="${DATABASE_URL:-sqlite:///app/data/shop.db?mode=rwc}"
export BACKEND_URL="http://127.0.0.1:${BACKEND_PORT}"

echo "[api-gpt] Starting Rust Axum backend on 127.0.0.1:${BACKEND_PORT}..."
PORT="${BACKEND_PORT}" /app/api-gpt-backend &
BACKEND_PID=$!

FRONTEND_PID=""

cleanup() {
  echo "[api-gpt] Shutting down..."
  if [ -n "${FRONTEND_PID}" ] && kill -0 "${FRONTEND_PID}" 2>/dev/null; then
    kill -TERM "${FRONTEND_PID}" 2>/dev/null || true
  fi
  if kill -0 "${BACKEND_PID}" 2>/dev/null; then
    kill -TERM "${BACKEND_PID}" 2>/dev/null || true
  fi
  wait || true
}

trap cleanup INT TERM

# Wait for backend health endpoint before starting Next.js
READY=0
for i in $(seq 1 30); do
  if ! kill -0 "${BACKEND_PID}" 2>/dev/null; then
    echo "[api-gpt] Backend exited prematurely during startup." >&2
    wait "${BACKEND_PID}" || true
    exit 1
  fi
  if curl -fsS "http://127.0.0.1:${BACKEND_PORT}/api/health" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 1
done

if [ "${READY}" -ne 1 ]; then
  echo "[api-gpt] Backend healthcheck timed out after 30s." >&2
  cleanup
  exit 1
fi

echo "[api-gpt] Starting Next.js frontend on 0.0.0.0:${FRONTEND_PORT}..."
PORT="${FRONTEND_PORT}" HOSTNAME="0.0.0.0" node /app/frontend/server.js &
FRONTEND_PID=$!

# Keep container alive only while both processes stay healthy
while kill -0 "${BACKEND_PID}" 2>/dev/null && kill -0 "${FRONTEND_PID}" 2>/dev/null; do
  sleep 2
done

echo "[api-gpt] A service process exited unexpectedly; stopping container." >&2
cleanup
exit 1
