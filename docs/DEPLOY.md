# Deploying Astrolabio (Coolify + Compose)

Container-first delivery (SPEC §10.1): one Dockerfile (`backend/Dockerfile`),
three targets (`prod` | `dev` | `test`), one Compose file (`compose.yaml`).
The same `prod` image runs locally and on Coolify — Coolify is the primary
deploy target, and the image is platform-neutral (binds `0.0.0.0:$PORT`,
`/healthz`, env-var config, no local-disk assumptions, no platform files).

---

## 1. Coolify settings (reproducible from this page alone)

Create one application in Coolify pointing at the git repository and use:

| Setting | Value |
|---|---|
| **Build Pack** | Dockerfile |
| **Dockerfile Location** | `/backend/Dockerfile` |
| **Base Directory / Build Context** | `/` (repository root) |
| **Build Target** | `prod` |
| **Ports Exposes** | the value of `PORT` — set env `PORT` (default **8000**). The app listens on `0.0.0.0:$PORT`. If you prefer another exposed port, set `PORT` to that same number. |
| **Health Check** | HTTP `GET /healthz` (same port), expected **200** with `{"status":"ok"}`; interval 30 s, timeout 5 s, start period 10 s. The prod image also ships a `HEALTHCHECK` doing the same. |
| **Environment Variables** | `PORT` (optional, default `8000`; must match the exposed port), `GOOGLE_GEOCODER_API_KEY` (optional secret — see below), `GEOCODE_RATE_LIMIT_PER_SECOND` (optional, default `10`), `WEB_CONCURRENCY` (optional, default `1`). |
| **`DATA_DIR`** | **Not needed — leave unset.** The baked data at `/app/backend/data` is found by the code's path-derived default (see §3). Setting it is only an override. |
| **Persistent Volumes** | **None.** The app is stateless; ephemeris data is baked into the image; there is no database or upload storage. |
| **Logging** | stdout/stderr only (gunicorn `--access-logfile - --error-logfile -`). No log files. |
| **Build-time network** | Required: PyPI (uv), npm registry (frontend build), and `naif.jpl.nasa.gov` (DE440 download during build). |
| **Runtime network** | None required (offline-proof). Outbound HTTPS is used only for `maps.googleapis.com` when a geocoder key is configured. |

### Environment variables

- `GOOGLE_GEOCODER_API_KEY` — **optional**, server-side only (SPEC §10.7).
  Without it the app runs normally; `GET /api/geocode` returns
  `502 upstream_unavailable` and the UI falls back to manual lat/lon entry.
  Set it in Coolify's env vars; it is injected at runtime and **never baked
  into the image** (`.env` is excluded by `.dockerignore`). Never put it in
  frontend code, logs, or committed files (see `docs/GCP.md`).
- `PORT` — optional, default `8000`. The process binds `0.0.0.0:$PORT`.
  Set Coolify's exposed port to the same value.
- `WEB_CONCURRENCY` — optional, default `1` (gunicorn workers). See the
  resource note in §5 before increasing.
- `GEOCODE_RATE_LIMIT_PER_SECOND` — optional, default `10`.
- `DATA_DIR` — **not needed** with the default layout. Documented in
  `.env.example` only as an override.
- Dev-only compose vars (not for Coolify): `DEV_BACKEND_PORT` (default
  `8001`), `DEV_FRONTEND_PORT` (default `5174`), `IMAGE_TAG` (default
  `latest`).

`.env.example` documents every variable. Never commit a real `.env`.

### Build and release

1. Coolify builds from git using `backend/Dockerfile`, target `prod`,
   context `/`. The `data` stage downloads `de440.bsp` (~120 MB) from NAIF
   and verifies all datasets against `SHA256SUMS`; the final `prod` stage
   re-runs `scripts/fetch_data.py --verify` **offline** after copying
   everything into place. The frontend is built inside the same Dockerfile
   (Node stage) — one service, no separate frontend image.
2. Start the service; point the health check at `/healthz`.
3. That's it — no volumes, no migrations, no runtime downloads.

---

## 2. Local workflows (Compose)

`compose.yaml` is the single image-management interface (SPEC §10.3).
Build context is the repo root; Dockerfile is `backend/Dockerfile`.

```sh
# Production image (default profile) — byte-identical to what Coolify builds
docker compose build                      # target prod -> astrolabio/web:latest

# Run it locally (default port 8000; use PORT to avoid a busy port)
PORT=8080 docker compose up -d
curl -s localhost:8080/healthz            # {"status":"ok"}
curl -s localhost:8080/api/capabilities
curl -s localhost:8080/                  # SPA index.html (served by FastAPI)
PORT=8080 docker compose down

# Test profile: full suite INCLUDING the AGPL oracle (-m oracle)
docker compose --profile test build       # target test (compiles pyswisseph)
docker compose --profile test run --rm test

# Dev profile: backend uvicorn --reload + Vite HMR in ONE container
docker compose --profile dev build        # target dev
docker compose --profile dev up app-dev   # only the dev service (recommended)
#   Vite:    http://localhost:5174  (container :5173; proxies /api + /healthz)
#   Backend: http://localhost:8001  (container :8000)
# or, if :8000 is free:  docker compose --profile dev up
docker compose --profile dev down
```

Notes:

- **Compose profile semantics:** `docker compose --profile dev up` also
  starts the default `web` service (services without `profiles` are always
  enabled). To run *only* the dev container, name it
  (`up app-dev`), or set `PORT=8080` so `web` does not take host `:8000`.
  The dev defaults use host ports `8001`/`5174` so they never collide with a
  local backend on `:8000` or Vite on `:5173`.
- **Dev layout:** source is bind-mounted (`./backend`, `./frontend`); named
  volumes hold the container-native `.venv`, `node_modules`, the uv/npm
  caches, and the baked `backend/data` (seeded from the image, so dev works
  even on a fresh clone where host `backend/data` lacks `de440.bsp`). The
  entrypoint runs `uv sync --frozen --group dev`, starts
  `uvicorn --reload`, waits for `/healthz`, then starts Vite with
  `VITE_API_PROXY_TARGET=http://127.0.0.1:8000` (ordering, SPEC §10.3).
- **Test profile:** needs network at build time (apt `build-essential` +
  PyPI to compile the `pyswisseph` sdist — it ships no wheels in `uv.lock`)
  and at test time (the test fixture downloads the Swiss Ephemeris `.se1`
  files into the `swisseph-ephe` named volume; they are never shipped).
  The default command clears pytest's default `addopts` so the oracle tests
  run too: `pytest -o addopts= -q`.
- **`docker compose build` builds the default profile (`web`).** Build the
  other targets with `--profile dev build` / `--profile test build`.

---

## 3. Image layout (why the path defaults just work)

The image preserves the repository shape under `/app`:

```text
/app/backend/
  .venv/                  # uv venv; project installed editable -> /app/backend/src
  src/astrolabio/         # pure core + thin FastAPI adapter
  data/                   # constbnd.dat, chiron.csv, de440.bsp, SHA256SUMS, LICENSE
  scripts/fetch_data.py   # build-time/CI only (never run at app runtime)
  pyproject.toml, uv.lock, .python-version
/app/frontend/dist/       # SPA built in the Node stage; served by FastAPI same-origin
```

Because the code derives paths from `__file__`:

- `astrolabio/ephemeris.py`: `DEFAULT_DATA_DIR = Path(__file__).parents[2] / "data"`
  → `/app/backend/data`.
- `astrolabio/api/settings.py`: `BACKEND_DIR = parents[3]` → `/app/backend`;
  `REPO_ROOT = BACKEND_DIR.parent` → `/app`.
- `astrolabio/api/app.py`: serves the SPA from `REPO_ROOT/frontend/dist`
  → `/app/frontend/dist`.

uv installs the project editable by default, so the venv points at
`/app/backend/src` (the same absolute path in the builder and final stages).
Result: **no `DATA_DIR` env var is needed**, zero code changes, and the same
layout works in prod, dev, and test.

The `data` stage depends only on `scripts/fetch_data.py`, `data/SHA256SUMS`,
and the two committed data files (`constbnd.dat`, `chiron.csv`), so the
~120 MB `de440.bsp` layer is cached across all code changes. `.dockerignore`
excludes `.git`, `node_modules`, `frontend/dist`, `backend/data/*.bsp`,
caches/venvs, `.env` and `LOCAL-REFS.md` (identifier hygiene, SPEC §10.7) —
so `de440.bsp` is always fetched at build time (Coolify builds from git,
where it does not exist).

### Offline proof

The prod image works with no network at all (data is baked in):

```sh
docker run --rm --network=none --name astro-offline -e PORT=8081 astrolabio/web:latest &
# inside the container (no port mapping is possible with --network=none):
docker exec astro-offline python -c \
  "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8081/healthz').read().decode())"
# POST /api/chart via docker exec likewise returns 200 with 12 bodies.
docker rm -f astro-offline
```

Verified 2026-12-29: healthz 200, SPA `/` 200, `POST /api/chart` 200 with 12
bodies (`meta.frame = ecliptic_of_date`) under `--network=none`.

---

## 4. AGPL containment (SPEC §10.1, §10.5-4)

pyswisseph (Swiss Ephemeris, AGPLv3) is a **test-only** oracle. It appears
only in the `test` Dockerfile target (`uv sync --group dev --group oracle`,
plus `build-essential` in that stage only to compile its sdist). The `prod`
target uses `uv sync --frozen --no-dev` (runtime deps only; the `oracle`
group is never requested) and asserts at build time that
`import swisseph` fails.

Runnable assertion (for the pre-commit guard or CI):

```sh
python backend/scripts/check_agpl.py astrolabio/web:latest
# -> OK: astrolabio/web:latest cannot import swisseph (AGPL containment holds)
```

One-liner equivalent — **must fail** with `ModuleNotFoundError: No module
named 'swisseph'` (non-zero exit):

```sh
docker run --rm --entrypoint python astrolabio/web:latest -c "import swisseph"
```

The script also sanity-checks `import astrolabio.api.app` in the same
offline container and exits 0 only when containment holds. `DOCKER=podman`
overrides the CLI; `ASTROLABIO_PROD_IMAGE` overrides the image.

---

## 5. Resource note (measured 2026-12-29, prod image)

Measured on the local prod image after serving real `POST /api/chart`
requests (DE440 is loaded lazily per worker on first use):

| Configuration | `docker stats` MEM USAGE | Sum of `/proc/*/VmRSS` |
|---|---|---|
| 1 worker (default) | **82.7 MB** | master ~31 MB + worker ~84 MB |
| 2 workers | **141.4 MB** | master ~31 MB + 2 × ~84 MB |

Each gunicorn worker loads its own copy of the DE440 kernel on its first
chart request (~+52 MB over an idle worker). The 120 MB `de440.bsp` file is
also read into the shared page cache (shared across workers/containers on
the host).

Guidance: **256 MB** RAM is comfortable for the default 1-worker container;
allow **~512 MB** if you raise `WEB_CONCURRENCY=2`. Start with the default
`WEB_CONCURRENCY=1` (the app is CPU-light per request, and FastAPI/Skyfield
work is short) and raise it only if concurrent chart load requires it.

---

## 6. What was verified (2026-12-29, Podman + Compose v5.8.1)

| Check | Result |
|---|---|
| `docker compose build` (prod) | PASS — data fetched + verified at build |
| `PORT=8080 docker compose up -d` → `/healthz`, `/api/capabilities`, `/`, `POST /api/chart` | PASS — 200s; chart returned 12 bodies |
| Prod with `--network=none` → `/healthz`, `/`, `POST /api/chart` | PASS — offline-ready |
| AGPL containment (`check_agpl.py` + raw import probe) | PASS — `ModuleNotFoundError: No module named 'swisseph'` |
| `docker compose --profile test run --rm test` | PASS — 226 passed (incl. 27 oracle) |
| `docker compose --profile dev up` (app-dev: uvicorn + Vite) | PASS — both alive, Vite on 5174, `/api` proxy 200 |
| Host gates: ruff check, ruff format --check, mypy src, pytest | PASS — 199 passed, 27 deselected |

---

## 7. Live deployment record (2026-12-29 — first production deploy)

**Architecture:** `visitor → Cloudflare edge (HTTPS) → cloudflared tunnel
(outbound only, zero open ports) → Coolify proxy (127.0.0.1:80) → app
container :8000`. Site: **https://astrolabio.samamba.dev** (zone
`samamba.dev`, DNS = auto-created CNAME `<tunnel-id>.cfargotunnel.com`,
proxied — origin IP never exposed).

### Exact Coolify settings used (as the UI presented them)

| Setting | Value |
|---|---|
| Build pack | Dockerfile |
| Base Directory | `/` |
| Dockerfile Location | `backend/Dockerfile` |
| **Docker build stage target** | `prod` (field lives on the app's General page and only renders when build pack = Dockerfile) |
| Ports Exposes | `8000` |
| Domains | `https://astrolabio.samamba.dev`, **Redirect HTTP to HTTPS = Disabled** — mandatory with the tunnel (tunnel→proxy hop is HTTP; a redirect loops) |
| Environment | `GOOGLE_GEOCODER_API_KEY`: **Runtime = available, Build time = "Not available during build"** (build-time marking made Coolify pass it as `--build-arg` → BuildKit `SecretsUsedInArgOrEnv` warning; runtime-only is the contract, §10.7) |

**Tunnel:** Zero Trust → Networking → Tunnels → `astrolabio-coolify`
(Docker connector) → token stored in the Coolify **Cloudflared** one-click
service → one route `astrolabio.samamba.dev` → `http://127.0.0.1:80` (the
Coolify proxy — one route serves any future app; add subdomains, not
tunnels).

### Edge security (Cloudflare)

- Always Use HTTPS: **On** (`http://` → 301)
- HSTS: **`max-age=15552000; includeSubDomains; preload`** (180 days; the
  CF HSTS wizard's Max Age field silently defaults to `0` = "disable HSTS"
  — set it explicitly)
- Transform rule: `X-Content-Type-Options: nosniff`
- **Accepted residuals (owner decision, 2026-12-29):** `X-Frame-Options`
  and `Referrer-Policy` not set; Min TLS left at CF default (assumed 1.2);
  FastAPI `/docs` + `/openapi.json` left enabled (the contract is public
  in the repo anyway).

### Verification & penetration test (2026-12-29, owner-authorized, non-destructive)

Full chain live-checked: `/` (SPA) · `/healthz` · `/api/capabilities` ·
`/api/geocode` (live Google) · `POST /api/chart` (12 bodies,
`de440_apparent`) — all 200 through edge+tunnel+proxy.

Probe results: path traversal ×6 variants blocked (no file content ever
served — `.env`/`.git`/`openapi.yaml` fall back to `index.html`); input
edges clean (no stack traces / path leaks); strict schema rejects extra
fields; no CORS headers, no cookies; unknown `Host` → CF 403; geocoder
rate limit enforced at 10/s (Google bill capped by construction); TLSv1.3
with valid edge cert. Load test: **1,700 requests up to 60 concurrent →
0 failures**, graceful queueing, healthy after; sustained ceiling
**~21–22 chart computations/s** (single gunicorn worker; raise
`WEB_CONCURRENCY` only if the LXC has RAM headroom — +~84 MB/worker,
§5). Coolify gotchas hit: domain/redirect changes apply **only after
redeploy**; `too many redirects` = the HTTP→HTTPS redirect being on
somewhere (domain row *or* instance settings).
