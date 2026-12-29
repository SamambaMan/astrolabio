#!/bin/sh
# Dev container entrypoint (SPEC §10.3): one container runs both the backend
# (`uvicorn --reload`) and the Vite dev server (HMR). Vite proxies /api and
# /healthz to the backend inside this container (SPEC §10.4).
set -eu

BACKEND_PID=""
VITE_PID=""

cleanup() {
    [ -n "$VITE_PID" ] && kill "$VITE_PID" 2>/dev/null || true
    [ -n "$BACKEND_PID" ] && kill "$BACKEND_PID" 2>/dev/null || true
}
trap cleanup TERM INT EXIT

cd /app/backend

# Keep the venv in sync with the bind-mounted lockfile (fast no-op when current).
uv sync --frozen --group dev

.venv/bin/uvicorn astrolabio.api.app:app \
    --host 0.0.0.0 --port 8000 \
    --reload --reload-dir /app/backend/src &
BACKEND_PID=$!

# Ordering: wait for backend /healthz before starting Vite (SPEC §10.3).
i=0
until .venv/bin/python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz', timeout=2)" 2>/dev/null; do
    i=$((i + 1))
    if [ "$i" -ge 60 ]; then
        echo "dev_entrypoint: backend did not become healthy" >&2
        exit 1
    fi
    sleep 1
done

cd /app/frontend
if [ ! -d node_modules/vite ]; then
    npm ci --no-audit --no-fund
fi
npm run dev -- --host 0.0.0.0 --port 5173 &
VITE_PID=$!

wait "$VITE_PID"
