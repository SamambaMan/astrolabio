# Deploying Astrolabio (Coolify + Compose)

Container-first delivery (SPEC §10.1): one Dockerfile (`backend/Dockerfile`),
three targets (`prod` | `dev` | `test`), one Compose file (`compose.yaml`).
The same `prod` image runs locally and on Coolify — Coolify is the primary
deploy target, and the image is platform-neutral (binds `0.0.0.0:$PORT`,
`/healthz`, env-var config, no local-disk assumptions, no platform files).

---

## 0. Flow overview — development → CI → preview → release

Every trigger, every player. Only public hostnames and tracked placeholders
appear here; management-plane hosts, uuids and ports live exclusively in
`LOCAL-REFS.md` (identifier hygiene, SPEC §10.7).

```mermaid
flowchart TB
    subgraph AGENTS["OpenCode agents (SPEC §11)"]
        COORD["coordinator<br/>branches · pushes · merges"]
        EVAL["pr-evaluator<br/>gates + SPEC + code review<br/>verdict posted as PR comment"]
        RESP["pr-responder<br/>triages PR comments →<br/>dispatches dev/test crew"]
    end

    subgraph GITHUB["GitHub (protected main: PR + 4 CI checks)"]
        PR["Pull request"]
        CI["ci.yml — 4 checks<br/>backend · oracle · frontend · image"]
        PDNS["preview-dns.yml<br/>exact per-PR DNS record,<br/>deleted on close"]
        MERGE["squash merge<br/>(one PR = one story)"]
        TAG["deploy.yml<br/>trigger: tag vM.M ONLY"]
    end

    subgraph EDGE["Cloudflare edge"]
        WAF{"WAF custom rule (Gate 2)<br/>host-scoped · exactly 3 patterns:<br/>release PATCH · release deploy POST ·<br/>PR webhook POST"}
        BLOCK["everything else → 403<br/>(console, API, admin GETs)"]
        DNSRECORD["dev-&lt;pr&gt;.samamba.dev<br/>CNAME → tunnel (proxied, Universal SSL)"]
    end

    subgraph COOLIFY["Coolify"]
        PREV["preview deployment<br/>per PR branch · auto-cleanup on close<br/>X-Robots-Tag: noindex (native)"]
        PROD["production app<br/>builds the tag's pinned commit<br/>(git_branch stays main)"]
    end

    SITE["https://astrolabio.samamba.dev"]

    COORD -->|"branch + push"| PR
    PR --> CI
    PR -->|"opened / synchronize / closed"| PDNS
    PDNS -->|"CF API: create / delete"| DNSRECORD
    PR -->|"pull_request webhook (HMAC)"| WAF
    WAF -->|"pattern 3: allowed"| PREV
    PREV -->|"preview URL in PR body"| COORD
    EVAL -->|"ACCEPT / REQUEST-CHANGES"| PR
    RESP -->|"pushed fixes"| PR
    PR -->|"owner approves"| MERGE
    MERGE -->|"closed event"| PDNS
    MERGE -->|"closed event"| PREV
    PDNS -.->|"record deleted"| GONE["teardown:<br/>record + preview gone"]
    PREV -.->|"auto-cleanup"| GONE
    MERGE -->|"push to main (no deploy)"| CI
    OWNER["Owner"] -->|"git tag"| TAG
    TAG -->|"patterns 1+2: PATCH + deploy POST"| WAF
    WAF -->|"allowed"| PROD
    PROD --> SITE
    WAF -.-> BLOCK
```

**Reading the chart:** left-to-right = one PR's life (open → CI + DNS +
preview → evaluate/comment loop → squash → both sides self-destruct);
bottom = the only path to production (a version tag, through two of the
three WAF patterns). Pushes to `main` run CI but deploy nothing (SPEC
§10.9); previews are never indexed and never touch prod.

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

`.env.example` documents the app's runtime variables (compose-only vars like
`IMAGE_TAG` keep their defaults). Never commit a real `.env`.

### Build and release

1. Coolify builds from git using `backend/Dockerfile`, target `prod`,
   context `/`. The `data` stage downloads `de440.bsp` (~120 MB) from NAIF
   and verifies all datasets against `SHA256SUMS`; the final `prod` stage
   re-runs `scripts/fetch_data.py --verify` and `scripts/fetch_stars.py --verify`
   **offline** after copying everything into place. The frontend is built
   inside the same Dockerfile (Node stage) — one service, no separate
   frontend image.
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
  data/                   # constbnd.dat, chiron.csv, stars_bsc5.csv, de440.bsp, SHA256SUMS, LICENSE
  scripts/fetch_data.py   # build-time/CI only (never run at app runtime)
  scripts/fetch_stars.py  # build-time only (verify; never run at app runtime)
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

The `data` stage depends only on `scripts/fetch_data.py`, `scripts/fetch_stars.py`,
`data/SHA256SUMS`, and the three committed data files (`constbnd.dat`, `chiron.csv`,
`stars_bsc5.csv`), so the ~120 MB `de440.bsp` layer is cached across all code changes. `.dockerignore`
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

---

## 8. Tag-gated releases (SPEC §10.9) — setup & operation

**Rule: `main` pushes never deploy. Only version tags (`vM.M`, e.g.
`v1.0`) release to production.**

> **`<HOOK_HOST>`** below = the hostname you choose for the hook —
> prefer an **obscure, non-dictionary subdomain** (the management plane
> must never be guessable; certificate-transparency logs are public).
> **The real value lives only in the gitignored `LOCAL-REFS.md`, never in
> this file or any commit** (identifier-hygiene rule, §10.7).

The trigger chain:

```
git tag v1.2 && git push origin v1.2
  → GitHub Actions (.github/workflows/deploy.yml, on: push tags v*)
  → step 0: git ls-remote (peel ^{}) → tag resolves to its commit sha
            (no checkout; annotated + lightweight tags both handled)
  → call 1: PATCH https://<HOOK_HOST>/api/v1/applications/<uuid>
            body {"git_commit_sha":"<sha>"}   (Write ability)
  → call 2: POST  https://<HOOK_HOST>/api/v1/deploy?uuid=<uuid>
                                    (Deploy ability)
      both with headers: Authorization: Bearer <Coolify token>
                         CF-Access-Client-Id/Secret  <Access service token>
  (Why this shape: Coolify's deploy API has NO git-ref parameter — uuid
  and `tag` are mutually exclusive, and `tag` means a Coolify resource
  LABEL, not a git ref (verified in v4.7.13 source). So the release pins
  the COMMIT, never the branch: `git_branch` stays `main` forever —
  Coolify matches PR-webhook previews on `where('git_branch',
  base_branch)`, so moving it to the tag (the pre-1.43 flow) silently
  dropped the next PR's preview webhook. The commit is snapshotted into
  the deployment queue during call 1→2 (no race, no restore step), and
  the build runs `git clone -b main` + checkout of the pinned sha —
  verified in a live deployment log.)
  → Gate 1: Cloudflare Access — service-token policy ONLY (no human login)
  → Gate 2: WAF custom rule — the deploy POST and the commit PATCH pass
            (release patterns; plus GitHub's PR-webhook POST for previews, §10.10),
            all else blocked at edge
  → Gate 3: Coolify API token (Bearer, Deploy + Write abilities)
  → Tunnel (host loopback) → Coolify builds the pinned commit → prod
```

### One-time setup (owner, ~15 min)

> **No remote panel access — ever.** This host exists only for the
> pair of release endpoints; there is no human login on it (not even for you). The Coolify
> panel stays exactly as private as it is today (LAN/SSH). The tunnel
> route reaches the panel over **host loopback** (`127.0.0.1`), which
> works regardless of the panel's bind address — your live app route
> already proves cloudflared reaches host loopback.

> **Order matters:** the gates (Access, WAF) must exist *before* the
> tunnel route — certificate-transparency logs surface new hostnames
> within minutes, and the route must never exist unprotected.

1. **Cloudflare Access (Gate 1)** — one.dash.cloudflare.com → **Zero
   Trust → Access controls → Service credentials → Service Tokens** →
   Create Service Token (name `github-actions`, duration: non-expiring)
   → copy **Client ID** + **Client Secret** (shown once) → then
   **Access controls → Applications** → Add → **Self-hosted** → domain
   `<HOOK_HOST>`:
   - **Only** policy: Include → **Service token** → select it.
     ⚠️ Policy **Action = `Service Auth`**, NOT `Allow` (Cloudflare warns:
     Allow with only service-token selectors would demand an identity
     provider — Service Auth authenticates machine clients by token).
   - **Do NOT add an email/identity policy** — that would create a human
     login path to the panel. Service-token-only means every browser gets
     403, permanently.

2. **WAF custom rule (Gate 2)** — **managed as code since 2027-01-01**
   (`infra/dev/main.tf`, catalog CF-12; the dashboard create-path below is
   the historical/manual reference):
   - Expression (substitute `<HOOK_HOST>` and `<APP_UUID>`; the live rule
     carried a typo'd 25-char app uuid — stray trailing `i`, harmless only
     while disabled — corrected in code at reactivation):
     `http.host eq "<HOOK_HOST>" and not ((http.request.uri.path eq "/api/v1/deploy" and http.request.method eq "POST") or (http.request.uri.path eq "/api/v1/applications/<APP_UUID>" and http.request.method eq "PATCH") or (http.request.uri.path eq "/webhooks/source/github/events/manual" and http.request.method eq "POST"))`
   - Action: **Block** · **Enabled 2027-01-01** (owner: "console and API
     must be closed again and open given our patterns alone").
   - ⚠️ The `http.host` condition is **mandatory**: Custom Rules are
     zone-wide, and without it this rule would block
     `astrolabio.samamba.dev` (your whole site) too.
   - Exactly **three** requests survive on this host: the deploy POST, the
     app commit-PATCH (release calls), and **GitHub's PR webhook POST**
     (preview deployments, SPEC §10.10 v2) — panel UI, `/login`, every
     other API path (including admin GETs) dies at the edge as 403;
     Coolify is unreachable and un-fingerprintable from the internet.
     Admin reads: panel UI, or the pipeline logs. The separate management-plane
     hostname (LOCAL-REFS only) stays owner-closed with a 503 (leave as
     is) — FQDNs are for integrations; admin goes via `webserver` on the
     local network.

3. **Tunnel route (the hook)** — Cloudflare → Networking → Tunnels →
   your tunnel → Routes → Add route (Published Application):
   subdomain = your obscure `<HOOK_HOST>` word, domain `samamba.dev`,
   service `http://127.0.0.1:<PORT>` where `<PORT>` is the Coolify panel
   port. (Auto-creates the DNS CNAME; delete any pre-existing record for
   that name first. Record hostname+port in `LOCAL-REFS.md`.)

4. **Coolify API (Gate 3)** — panel (v4.7.13 paths):
   - **Settings → Advanced → API access** → **Enabled** (the API-token
     page shows a red "API access is turned off" callout until you do)
   - **Keys & Tokens → API Tokens** → Create: name `github-actions`,
     expiry `Never`, abilities **`Deploy` + `Write`** ☑ (Write is needed
     by the commit-PATCH call; scope Resources to the Astrolabio app for
     least privilege) → copy the token (shown once)
   - Leave the API IP allowlist empty (Access + WAF are the gates).

5. **GitHub credentials — environment-scoped:** Settings →
   **Environments** → create (or rename to) **`AstrolabioSecrets`**
   (no protection rules — releases must not require approval), then
   inside that environment's **Secrets** / **Variables** pages:
   - Secrets: `COOLIFY_URL`=`https://<HOOK_HOST>`,
     `COOLIFY_API_TOKEN`=<token from 4>,
     `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET`=<from 1>
   - Variables: `COOLIFY_APP_UUID`=<your app's UUID from its Coolify URL>
   - The workflow declares `environment: AstrolabioSecrets` —
     repo-level secrets are NOT read by this pipeline.

6. **Kill push-deploys:** GitHub → Settings → **Webhooks** → delete the
   old Coolify webhook (it never fired — Coolify was LAN-only); Coolify →
   app → **Advanced** → "Deploy on push (webhooks)" → **Disabled**.

### Operating it

```sh
git tag v1.0 && git push origin v1.0      # release
# watch: GitHub → Actions → "deploy-release" → then Coolify → app → Deployments
```

Rollback = redeploy any older tag: re-run the workflow for that tag
(the pipeline resolves its sha, PATCHes `git_commit_sha`, then POSTs uuid-only), or pick a
previous deployment in the Coolify UI's history and redeploy it.

### Troubleshooting

| Symptom | Cause |
|---|---|
| Action fails **403** | Access rejected it — service-token headers/secret wrong, or the service-token policy missing |
| Action fails **401** | Coolify token wrong/expired, or API disabled (step 4) |
| Commit-PATCH (pin) step fails **403** | token lacks the **Write** ability (step 4), or the WAF rule blocks PATCH (step 2 expression) |
| Old error `400 "You can only use uuid or tag, not both"` | a pre-fix workflow sent `?uuid&tag` — the pipeline now PATCHes `git_commit_sha` then POSTs uuid-only |
| Preview 503 after a release; webhook delivery "OK" but no deployment | `git_branch` was left on the tag — Coolify's PR-webhook matching (`where('git_branch', base_branch)`) found no app and dropped it (incident 2027-01-01). Fix: PATCH `git_branch` back to `main` (admin API via `webserver`), then close/reopen the PR to re-fire the webhook. The pipeline no longer moves `git_branch` (SPEC §10.9), so this should not recur. |
| Action fails **404** | `COOLIFY_APP_UUID` wrong (check the app's Coolify URL) |
| Action succeeds but wrong code | tag pushed before the workflow file existed — retag after this lands on `main` |
| Any browser to `<HOOK_HOST>` gets 403 | **correct by design** — no human login exists there |
| Action fails with CF error 1027/1035 or plain 403 before Coolify answers | WAF rule (step 2) or Access (step 1) rejected the request — check service-token headers and the rule expression |
| `curl: (6) could not resolve` from CI | tunnel route/DNS not created yet (step 3) |
