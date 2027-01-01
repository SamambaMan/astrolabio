# syntax=docker/dockerfile:1
#
# Astrolabio multi-stage image (SPEC §10.1):
#   base -> builder -> prod | dev | test
# plus a Node stage that builds the frontend inside this same Dockerfile
# (no separate frontend image) and a data stage that fetches/verifies the
# vendored ephemeris data early so the ~120 MB layer caches across code edits.
#
# Build context: repository root. Dockerfile: backend/Dockerfile.
#   docker build -f backend/Dockerfile --target prod -t astrolabio/web:latest .
#
# Image layout preserves the repository shape at /app:
#   /app/backend/{src,data,scripts,tests,pyproject.toml,uv.lock,.venv}
#   /app/frontend/dist
# so the path-derived defaults in the code resolve without any env override:
#   astrolabio/ephemeris.py: DEFAULT_DATA_DIR = parents[2]/data -> /app/backend/data
#   api/settings.py:         BACKEND_DIR = parents[3] -> /app/backend, REPO_ROOT -> /app
#   api/app.py:              SPA served from REPO_ROOT/frontend/dist
# uv installs the project editable by default, pointing the venv at
# /app/backend/src (same absolute path in builder and prod).

ARG PYTHON_IMAGE=python:3.12.16-slim-bookworm
ARG NODE_IMAGE=node:26.15.1-bookworm-slim
ARG UV_IMAGE=ghcr.io/astral-sh/uv:0.12.10

# --------------------------------------------------------------------------
# uv binary provider (pinned uv version, official copy pattern)
# --------------------------------------------------------------------------
FROM ${UV_IMAGE} AS uv-bin

# --------------------------------------------------------------------------
# frontend-builder: builds the SPA (frontend/dist) with pinned Node LTS
# --------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# --------------------------------------------------------------------------
# data: fetch + verify the vendored sky data (the only build-time network
# step for data; depends ONLY on scripts/fetch_data.py + scripts/fetch_stars.py
# + data/SHA256SUMS + the three small committed data files so this ~120 MB
# layer is cached across all code changes). de440.bsp is gitignored and fetched here (SPEC §5/§10.1).
# --------------------------------------------------------------------------
FROM ${PYTHON_IMAGE} AS data
WORKDIR /app/backend
COPY backend/scripts/fetch_data.py backend/scripts/fetch_stars.py scripts/
COPY backend/data/SHA256SUMS backend/data/constbnd.dat backend/data/chiron.csv backend/data/stars_bsc5.csv backend/data/LICENSE data/
RUN python scripts/fetch_data.py \
    && python scripts/fetch_data.py --verify \
    && python scripts/fetch_stars.py --verify

# --------------------------------------------------------------------------
# base: Python 3.12 runtime + pinned uv binary
# --------------------------------------------------------------------------
FROM ${PYTHON_IMAGE} AS base
COPY --from=uv-bin /uv /uvx /bin/
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    PATH="/app/backend/.venv/bin:${PATH}"
WORKDIR /app

# --------------------------------------------------------------------------
# builder: runtime-only dependency sync (default deps; NO dev, NO oracle)
# --------------------------------------------------------------------------
FROM base AS builder
WORKDIR /app/backend
COPY backend/pyproject.toml backend/uv.lock backend/.python-version ./
COPY backend/src ./src
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev

# --------------------------------------------------------------------------
# prod: gunicorn + uvicorn workers, non-root, data baked in, offline-ready.
# pyswisseph (AGPL oracle) can NEVER be installed here: the oracle group is
# only requested in the test stage, and the build asserts it is unimportable.
# --------------------------------------------------------------------------
FROM base AS prod
LABEL org.opencontainers.image.title="astrolabio" \
      org.opencontainers.image.description="Astronomically accurate natal charts over the 13 real IAU ecliptic constellations (AGPL test oracle never shipped)"

RUN groupadd --system --gid 10001 astrolabio \
    && useradd --system --uid 10001 --gid astrolabio --create-home --home-dir /home/astrolabio astrolabio

WORKDIR /app/backend

# Baked data first (large, cache-friendly), then code.
COPY --from=data --chown=astrolabio:astrolabio /app/backend/data ./data
COPY --from=builder --chown=astrolabio:astrolabio /app/backend/.venv ./.venv
COPY --chown=astrolabio:astrolabio backend/pyproject.toml backend/uv.lock backend/.python-version ./
COPY --chown=astrolabio:astrolabio backend/src ./src
COPY --chown=astrolabio:astrolabio backend/scripts/fetch_data.py backend/scripts/fetch_stars.py ./scripts/
COPY --from=frontend-builder --chown=astrolabio:astrolabio /app/frontend/dist /app/frontend/dist

# Offline integrity check (SPEC §10.6 "verified at build") + AGPL boundary
# assertion (SPEC §10.1/§10.5-4): prod must NOT be able to import swisseph.
RUN .venv/bin/python scripts/fetch_data.py --verify \
    && .venv/bin/python scripts/fetch_stars.py --verify \
    && ! .venv/bin/python -c "import swisseph" 2>/dev/null

USER astrolabio
ENV PORT=8000 \
    WEB_CONCURRENCY=1
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ.get('PORT', '8000'), timeout=3)"

# gunicorn with uvicorn workers (SPEC §10.1); binds 0.0.0.0:$PORT (platform contract).
CMD ["sh", "-c", "exec gunicorn astrolabio.api.app:app --bind 0.0.0.0:${PORT:-8000} --workers ${WEB_CONCURRENCY:-1} --worker-class uvicorn.workers.UvicornWorker --access-logfile - --error-logfile - --timeout 120"]

# --------------------------------------------------------------------------
# dev: backend `uvicorn --reload` + Vite dev server (HMR) in one container.
# Source is bind-mounted by compose; named volumes hold uv/npm caches,
# backend/.venv, backend/data (baked) and frontend/node_modules.
# --------------------------------------------------------------------------
FROM base AS dev
# Node runtime copied from the pinned node image; both are Debian bookworm,
# but the slim Python base lacks Node's shared libraries (libatomic1 etc.).
RUN apt-get update \
    && apt-get install -y --no-install-recommends libatomic1 libstdc++6 libgcc-s1 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=frontend-builder /usr/local /usr/local
WORKDIR /app/backend
COPY backend/pyproject.toml backend/uv.lock backend/.python-version ./
COPY backend/src ./src
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --group dev
COPY --from=data /app/backend/data ./data
COPY backend/scripts/fetch_data.py backend/scripts/fetch_stars.py backend/scripts/dev_entrypoint.sh ./scripts/
COPY backend/tests ./tests
COPY backend/openapi.yaml ./openapi.yaml
COPY frontend/package.json frontend/package-lock.json /app/frontend/
RUN cd /app/frontend && npm ci --no-audit --no-fund
COPY frontend/ /app/frontend/
RUN chmod +x /app/backend/scripts/dev_entrypoint.sh
ENV PORT=8000
EXPOSE 8000 5173
CMD ["/app/backend/scripts/dev_entrypoint.sh"]

# --------------------------------------------------------------------------
# test: the ONLY target where the AGPL oracle (pyswisseph) may appear.
# pyswisseph 2.10.3.2 ships only an sdist (uv.lock), so a C toolchain is
# installed here and ONLY here to build it.
# --------------------------------------------------------------------------
FROM base AS test
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY backend/pyproject.toml backend/uv.lock backend/.python-version ./
COPY backend/src ./src
COPY backend/tests ./tests
COPY backend/scripts ./scripts
COPY backend/openapi.yaml ./openapi.yaml
COPY --from=data /app/backend/data ./data
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --group dev --group oracle
RUN .venv/bin/python scripts/fetch_data.py --verify \
    && .venv/bin/python scripts/fetch_stars.py --verify
# Default command: full suite INCLUDING the oracle tests (default addopts
# excludes `-m oracle`; clearing addopts runs everything).
CMD ["pytest", "-o", "addopts=", "-q"]
