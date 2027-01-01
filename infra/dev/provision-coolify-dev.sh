#!/usr/bin/env bash
# provision-coolify-dev.sh — create the Astrolabio DEV Coolify application
# (SPEC §10.10 fixed dev slot behind dev-astrolabio.samamba.dev; catalog CO-4).
#
# PREREQUISITES (owner, before running for real):
#   1. Q5 token widening: the `github-actions` Coolify API token is currently
#      scoped to the PROD app only (DEPLOY §8 step 4). Temporarily widen its
#      resource scope so it can CREATE a new application and write that app's
#      env vars. Discovery GETs below also need the token's `read` ability on
#      applications/projects (with a Deploy+Write-only token they return
#      403 {"message":"Missing required permissions: read"}; the servers list
#      may still 403 — the script falls back to the prod app's
#      destination.server.uuid). Or pass COOLIFY_PROJECT_UUID /
#      COOLIFY_SERVER_UUID explicitly (see Overrides).
#   2. CF Access headers are REQUIRED on every call (Gate 1): the script
#      sends CF-Access-Client-Id / CF-Access-Client-Secret from LOCAL-REFS.md
#      (SC_CLIENT_ID / SC_CLIENT_SECRET) or the environment. It never prints
#      credential values.
#   3. The dev tunnel route (CF-10, owner-managed — the scoped CF token has
#      NO tunnel scope) must exist before the first deploy, or the dev host
#      will not resolve. Creating the app itself does not need the route.
#
# API SHAPE (Coolify v4.7.13, verified in source 2027-01-01): there is NO
# bare POST /api/v1/applications route. Creation is
# POST /api/v1/applications/public (build_pack=dockerfile, public repo —
# SamambaMan/astrolabio is public) with required fields project_uuid,
# server_uuid, environment_name|environment_uuid, git_repository,
# git_branch, build_pack. Env vars are set afterwards via
# PATCH /api/v1/applications/{uuid}/envs/bulk {"data":[{key,value,...}]}.
# The 201 create response is {"uuid": ..., "domains": ...}.
#
# Settings below mirror DEPLOY §1/§7 exactly (the prod app's recipe):
# dockerfile build pack, /backend/Dockerfile, base /, target prod, port
# 8000, branch main, https:// domains with HTTP→HTTPS redirect DISABLED
# (is_force_https_enabled=false — mandatory with the tunnel, DEPLOY §7),
# no volumes, DATA_DIR unset.
#
# Usage:
#   provision-coolify-dev.sh [--dry-run]
# --dry-run: builds and prints both payloads (secret values redacted),
# best-effort discovery only — sends NO creating/writing calls.
#
# Overrides (environment): COOLIFY_URL, COOLIFY_PROJECT_UUID,
# COOLIFY_SERVER_UUID, COOLIFY_DESTINATION_UUID,
# COOLIFY_ENVIRONMENT_NAME (default: production),
# PROD_APP_UUID (default: COOLIFY_APP_UUID from LOCAL-REFS), APP_NAME (default: astrolabio-dev),
# GIT_REPOSITORY (default: SamambaMan/astrolabio — same shorthand the prod app stores),
# LOCAL_REFS_FILE (default: <repo-root>/LOCAL-REFS.md).

set -euo pipefail

DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    -h|--help) sed -n '2,45p' "$0"; exit 0 ;;
    *) echo "unknown argument: $arg (try --dry-run)" >&2; exit 2 ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
LOCAL_REFS_FILE="${LOCAL_REFS_FILE:-$REPO_ROOT/LOCAL-REFS.md}"
ENV_FILE="${ENV_FILE:-$REPO_ROOT/.env}"

# uuid comes from env or LOCAL-REFS (COOLIFY_APP_UUID=) — never from this file
PROD_APP_UUID="${PROD_APP_UUID:-$(grep -E '^COOLIFY_APP_UUID=' "$LOCAL_REFS_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2-)}"
APP_NAME="${APP_NAME:-astrolabio-dev}"
GIT_REPOSITORY="${GIT_REPOSITORY:-https://github.com/SamambaMan/astrolabio}"
COOLIFY_ENVIRONMENT_NAME="${COOLIFY_ENVIRONMENT_NAME:-production}"
DEV_DOMAIN="https://dev-astrolabio.samamba.dev"

WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

# ── Credential loading (grep-based; values are NEVER echoed) ────────────────
load_from_local_refs() {
  # $1 = variable name in LOCAL-REFS.md (env-style NAME=value lines)
  local name="$1" value=""
  if [ -f "$LOCAL_REFS_FILE" ]; then
    value="$(grep -E "^${name}=" "$LOCAL_REFS_FILE" | tail -n 1 | cut -d= -f2- \
      | tr -d '\r' | sed -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//" || true)"
  fi
  printf '%s' "$value"
}

require_cred() {
  # $1 = shell var name (already loaded), $2 = display name
  if [ -z "${!1:-}" ]; then
    echo "ERROR: missing credential $2 — set it in the environment or in $LOCAL_REFS_FILE (never committed)." >&2
    exit 1
  fi
}

COOLIFY_API_TOKEN="${COOLIFY_API_TOKEN:-}"
[ -n "$COOLIFY_API_TOKEN" ] || COOLIFY_API_TOKEN="$(load_from_local_refs COOLIFY_API_TOKEN)"
require_cred COOLIFY_API_TOKEN COOLIFY_API_TOKEN

SC_CLIENT_ID="${SC_CLIENT_ID:-${CF_ACCESS_CLIENT_ID:-}}"
[ -n "$SC_CLIENT_ID" ] || SC_CLIENT_ID="$(load_from_local_refs SC_CLIENT_ID)"
[ -n "$SC_CLIENT_ID" ] || SC_CLIENT_ID="$(load_from_local_refs CF_ACCESS_CLIENT_ID)"
require_cred SC_CLIENT_ID SC_CLIENT_ID/CF_ACCESS_CLIENT_ID

SC_CLIENT_SECRET="${SC_CLIENT_SECRET:-${CF_ACCESS_CLIENT_SECRET:-}}"
[ -n "$SC_CLIENT_SECRET" ] || SC_CLIENT_SECRET="$(load_from_local_refs SC_CLIENT_SECRET)"
[ -n "$SC_CLIENT_SECRET" ] || SC_CLIENT_SECRET="$(load_from_local_refs CF_ACCESS_CLIENT_SECRET)"
require_cred SC_CLIENT_SECRET SC_CLIENT_SECRET/CF_ACCESS_CLIENT_SECRET

COOLIFY_URL="${COOLIFY_URL:-}"
if [ -z "$COOLIFY_URL" ]; then
  HOOK_HOST_VALUE="${HOOK_HOST:-}"
  [ -n "$HOOK_HOST_VALUE" ] || HOOK_HOST_VALUE="$(load_from_local_refs HOOK_HOST)"
  if [ -n "$HOOK_HOST_VALUE" ]; then
    COOLIFY_URL="https://${HOOK_HOST_VALUE}"
  fi
fi
require_cred COOLIFY_URL "COOLIFY_URL (or HOOK_HOST in LOCAL-REFS.md)"
COOLIFY_URL="${COOLIFY_URL%/}"

# ── Geocoder key: repo-root .env if present, else warn-and-skip ─────────────
GEOCODER_KEY=""
if [ -f "$ENV_FILE" ]; then
  GEOCODER_KEY="$(grep -E '^GOOGLE_GEOCODER_API_KEY=' "$ENV_FILE" | tail -n 1 | cut -d= -f2- \
    | tr -d '\r' | sed -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//' || true)"
fi
if [ -z "$GEOCODER_KEY" ]; then
  echo "WARNING: GOOGLE_GEOCODER_API_KEY not found in $ENV_FILE — skipping it (app runs without; /api/geocode returns 502 upstream_unavailable, DEPLOY §1)." >&2
fi

# ── HTTP helper: always prints the response body; on HTTP failure the body is
# still printed (--fail-with-body lesson) and the caller decides ─────────────
api_request() {
  # $1 = method, $2 = path, $3 = optional JSON file to POST/PATCH
  local method="$1" path="$2" data_file="${3:-}"
  if [ -n "$data_file" ]; then
    curl -sS --fail-with-body -X "$method" \
      -H "Authorization: Bearer $COOLIFY_API_TOKEN" \
      -H "CF-Access-Client-Id: $SC_CLIENT_ID" \
      -H "CF-Access-Client-Secret: $SC_CLIENT_SECRET" \
      -H "Accept: application/json" -H "Content-Type: application/json" \
      --data @"$data_file" \
      "${COOLIFY_URL}${path}"
  else
    curl -sS --fail-with-body -X "$method" \
      -H "Authorization: Bearer $COOLIFY_API_TOKEN" \
      -H "CF-Access-Client-Id: $SC_CLIENT_ID" \
      -H "CF-Access-Client-Secret: $SC_CLIENT_SECRET" \
      -H "Accept: application/json" \
      "${COOLIFY_URL}${path}"
  fi
}

json_get_any() {
  # $1 = JSON text, $2.. = dotted paths to try; prints first non-empty value
  local json_text="$1"; shift
  PATHS_CSV="$(IFS=,; echo "$*")" JSON_TEXT="$json_text" python3 - <<'PYEOF'
import json, os
try:
    data = json.loads(os.environ["JSON_TEXT"])
except Exception:
    data = {}
for path in os.environ["PATHS_CSV"].split(","):
    cur = data
    ok = True
    for part in path.split("."):
        if isinstance(cur, dict) and part in cur:
            cur = cur[part]
        else:
            ok = False
            break
    if ok and cur not in (None, ""):
        print(cur)
        break
PYEOF
}

# ── Discovery (best-effort; needs token `read` ability or env overrides) ────
PROJECT_UUID="${COOLIFY_PROJECT_UUID:-}"
# LOCAL-REFS fallback: the single-app response shape omits project_uuid for
# all-resources tokens (observed 2027-01-01), and /projects is ambiguous on
# multi-project instances — record the known project locally instead.
[ -n "$PROJECT_UUID" ] || PROJECT_UUID="$(load_from_local_refs COOLIFY_PROJECT_UUID)"
SERVER_UUID="${COOLIFY_SERVER_UUID:-}"
DESTINATION_UUID="${COOLIFY_DESTINATION_UUID:-}"

if [ -z "$PROJECT_UUID" ] || [ -z "$SERVER_UUID" ] || [ -z "$DESTINATION_UUID" ]; then
  if [ -z "$PROD_APP_UUID" ]; then
    echo "ERROR: PROD_APP_UUID not set and COOLIFY_APP_UUID missing from LOCAL-REFS.md — cannot discover server/destination." >&2
    exit 1
  fi
  echo "Discovery: GET prod application $PROD_APP_UUID (server/destination)..." >&2
  if prod_body="$(api_request GET "/api/v1/applications/${PROD_APP_UUID}")"; then
    [ -n "$PROJECT_UUID" ] || PROJECT_UUID="$(json_get_any "$prod_body" project_uuid project.uuid)"
    # NOTE: destination.uuid is the Docker destination, NOT the server.
    # The server uuid lives at destination.server.uuid (verified 2027-01-01).
    [ -n "$SERVER_UUID" ] || SERVER_UUID="$(json_get_any "$prod_body" server_uuid destination.server.uuid)"
    [ -n "$DESTINATION_UUID" ] || DESTINATION_UUID="$(json_get_any "$prod_body" destination.uuid)"
  else
    echo "WARNING: prod-app lookup failed (body below) — token likely lacks the read ability; continuing with env overrides/placeholders." >&2
    printf '%s\n' "$prod_body" >&2
  fi
fi

if [ -z "$PROJECT_UUID" ]; then
  echo "Discovery: GET /api/v1/projects (single-project instance assumption)..." >&2
  if projects_body="$(api_request GET "/api/v1/projects")"; then
    PROJECT_UUID="$(PROJECTS_JSON="$projects_body" python3 - <<'PYEOF'
import json, os
try:
    data = json.loads(os.environ["PROJECTS_JSON"])
except Exception:
    data = []
items = data if isinstance(data, list) else data.get("data", []) if isinstance(data, dict) else []
if len(items) == 1 and isinstance(items[0], dict):
    print(items[0].get("uuid", "") or "")
PYEOF
)"
    [ -n "$PROJECT_UUID" ] || echo "WARNING: could not uniquely determine project_uuid (zero or multiple projects) — set COOLIFY_PROJECT_UUID." >&2
  else
    echo "WARNING: projects lookup failed; set COOLIFY_PROJECT_UUID explicitly." >&2
    printf '%s\n' "$projects_body" >&2
  fi
fi

if [ -z "$SERVER_UUID" ]; then
  echo "Discovery: GET /api/v1/servers (single-server instance assumption)..." >&2
  if servers_body="$(api_request GET "/api/v1/servers")"; then
    SERVER_UUID="$(SERVERS_JSON="$servers_body" python3 - <<'PYEOF'
import json, os
try:
    data = json.loads(os.environ["SERVERS_JSON"])
except Exception:
    data = []
items = data if isinstance(data, list) else data.get("data", []) if isinstance(data, dict) else []
if len(items) == 1 and isinstance(items[0], dict):
    print(items[0].get("uuid", "") or "")
PYEOF
)"
    if [ -n "$SERVER_UUID" ]; then
      echo "Discovery: using the instance's single server." >&2
    else
      echo "WARNING: could not uniquely determine server_uuid (zero or multiple servers) — set COOLIFY_SERVER_UUID." >&2
    fi
  else
    echo "WARNING: servers lookup failed; set COOLIFY_SERVER_UUID explicitly." >&2
    printf '%s\n' "$servers_body" >&2
  fi
fi

[ -n "$PROJECT_UUID" ] || PROJECT_UUID="<PROJECT_UUID>"
[ -n "$SERVER_UUID" ] || SERVER_UUID="<SERVER_UUID>"

# ── Payloads (python3 builds JSON from env vars; secrets never via argv) ────
export PAY_PROJECT_UUID="$PROJECT_UUID"
export PAY_SERVER_UUID="$SERVER_UUID"
export PAY_DESTINATION_UUID="$DESTINATION_UUID"
export PAY_ENV_NAME="$COOLIFY_ENVIRONMENT_NAME"
export PAY_APP_NAME="$APP_NAME"
export PAY_GIT_REPOSITORY="$GIT_REPOSITORY"
export PAY_DOMAIN="$DEV_DOMAIN"
export PAY_GEOCODER="$GEOCODER_KEY"
export PAY_OUT_DIR="$WORKDIR"

python3 - <<'PYEOF'
import json, os

workdir = os.environ["PAY_OUT_DIR"]

create_payload = {
    "project_uuid": os.environ["PAY_PROJECT_UUID"],
    "server_uuid": os.environ["PAY_SERVER_UUID"],
    "environment_name": os.environ["PAY_ENV_NAME"],
    "name": os.environ["PAY_APP_NAME"],
    # health_check_enabled: false — Coolify's own healthcheck shells out to
    # curl/wget INSIDE the container; the prod image has neither (it ships a
    # python-based Docker HEALTHCHECK instead). First live run rolled back a
    # healthy container as "unhealthy" for 395s until this matched prod
    # reality (health_check_enabled=false — the actual prod setting, which
    # docs/DEPLOY.md §1 wrongly describes as enabled).
    "description": "Astrolabio dev preview slot (SPEC 10.10) - latest PR wins, NOT production.",
    "git_repository": os.environ["PAY_GIT_REPOSITORY"],
    "git_branch": "main",
    "build_pack": "dockerfile",
    "dockerfile_location": "/backend/Dockerfile",
    "base_directory": "/",
    "dockerfile_target_build": "prod",
    "ports_exposes": "8000",
    "domains": os.environ["PAY_DOMAIN"],
    # Mandatory with the tunnel: HTTP->HTTPS redirect must stay DISABLED
    # (tunnel->proxy hop is HTTP; a redirect loops — DEPLOY §7).
    "is_force_https_enabled": False,
    # Deploys are driven by the GitHub workflow 2-call pattern (SPEC 10.10),
    # never by push webhooks — mirrors prod (DEPLOY §8 step 6).
    "is_auto_deploy_enabled": False,
    "is_preview_deployments_enabled": False,
    # Creation only; first deploy happens via workflow/owner after the
    # tunnel route (CF-10) and WAF apply (CF-12) are in place.
    "instant_deploy": False,
    "health_check_enabled": false,
    "health_check_path": "/healthz",
    "health_check_method": "GET",
    "health_check_return_code": 200,
    "health_check_interval": 30,
    "health_check_timeout": 5,
    "health_check_start_period": 10,
}
if os.environ.get("PAY_DESTINATION_UUID") and not os.environ["PAY_DESTINATION_UUID"].startswith("<"):
    create_payload["destination_uuid"] = os.environ["PAY_DESTINATION_UUID"]
with open(os.path.join(workdir, "create.json"), "w") as fh:
    json.dump(create_payload, fh, indent=2)

# Runtime-only env (is_buildtime=false: secrets are never --build-arg, §10.7).
# DATA_DIR deliberately unset (DEPLOY §1). No volumes exist for this app.
env_data = [
    {"key": "PORT", "value": "8000", "is_runtime": True, "is_buildtime": False},
    {"key": "WEB_CONCURRENCY", "value": "1", "is_runtime": True, "is_buildtime": False},
    {"key": "GEOCODE_RATE_LIMIT_PER_SECOND", "value": "10", "is_runtime": True, "is_buildtime": False},
]
if os.environ.get("PAY_GEOCODER"):
    env_data.append({
        "key": "GOOGLE_GEOCODER_API_KEY",
        "value": os.environ["PAY_GEOCODER"],
        "is_runtime": True,
        "is_buildtime": False,
        "comment": "Runtime only (DEPLOY 7); sourced from repo-root .env by provision-coolify-dev.sh",
    })
with open(os.path.join(workdir, "envs.json"), "w") as fh:
    json.dump({"data": env_data}, fh, indent=2)

# Redacted print helpers (dry-run + preflight echo)
print("--- create payload (POST /api/v1/applications/public) ---")
print(json.dumps(create_payload, indent=2))
redacted = {"data": [
    {**e, "value": "<redacted>"} if e["key"] == "GOOGLE_GEOCODER_API_KEY" else e
    for e in env_data
]}
print("--- env payload (PATCH /api/v1/applications/<uuid>/envs/bulk) ---")
print(json.dumps(redacted, indent=2))
PYEOF

if [ "$DRY_RUN" -eq 1 ]; then
  echo "DRY-RUN: no creating/writing calls sent. (Discovery GETs above, if any, were read-only.)"
  if [ "$PROJECT_UUID" = "<PROJECT_UUID>" ] || [ "$SERVER_UUID" = "<SERVER_UUID>" ]; then
    echo "NOTE: project_uuid/server_uuid unresolved — real run needs token read ability or COOLIFY_PROJECT_UUID/COOLIFY_SERVER_UUID overrides."
  fi
  exit 0
fi

# ── Real run preflight ───────────────────────────────────────────────────────
if [ "$PROJECT_UUID" = "<PROJECT_UUID>" ] || [ "$SERVER_UUID" = "<SERVER_UUID>" ]; then
  echo "ERROR: project_uuid/server_uuid unresolved. Grant the token the read ability (and widen its resource scope, Q5) or set COOLIFY_PROJECT_UUID / COOLIFY_SERVER_UUID. Refusing to POST with placeholders." >&2
  exit 1
fi

echo "Creating dev application (POST /api/v1/applications/public)..."
if ! create_body="$(api_request POST "/api/v1/applications/public" "$WORKDIR/create.json")"; then
  echo "ERROR: application creation failed. Coolify response body:" >&2
  printf '%s\n' "$create_body" >&2
  exit 1
fi
printf '%s\n' "$create_body"
DEV_APP_UUID="$(json_get_any "$create_body" uuid)"
if [ -z "$DEV_APP_UUID" ]; then
  echo "ERROR: creation returned no uuid — see body above. App may exist; check the Coolify UI before retrying (domain conflicts return 409)." >&2
  exit 1
fi
echo "Created dev application uuid: $DEV_APP_UUID"


# Redact secret-shaped values from Coolify env responses before printing —
# the API echoes value/real_value in plaintext (leaked once, 2027-01-01; fixed).
redact_env_body() {
  python3 -c '
import json, re, sys
try:
    data = json.load(sys.stdin)
except Exception:
    sys.stdin.seek(0) if False else None
    print("<unparseable response>"); sys.exit(0)
items = data if isinstance(data, list) else [data]
for item in items:
    if isinstance(item, dict) and re.search(r"SECRET|TOKEN|KEY|PASSWORD", str(item.get("key", "")), re.I):
        item["value"] = "<redacted>"
        item["real_value"] = "<redacted>"
print(json.dumps(data))
'
}

echo "Setting env vars (PATCH /api/v1/applications/$DEV_APP_UUID/envs/bulk)..."
if ! env_body="$(api_request PATCH "/api/v1/applications/${DEV_APP_UUID}/envs/bulk" "$WORKDIR/envs.json")"; then
  echo "ERROR: env bulk-set failed. Coolify response body:" >&2
  printf '%s\n' "$env_body" | redact_env_body >&2
  echo "The application EXISTS (uuid above); re-run only the env step manually via the same endpoint, do not recreate the app." >&2
  exit 1
fi
printf '%s\n' "$env_body" | redact_env_body

cat <<EOF
Done. Next (owner):
  1. GitHub AstrolabioSecrets variable COOLIFY_DEV_APP_UUID=$DEV_APP_UUID
  2. infra/dev/terraform.tfvars: dev_app_uuid="$DEV_APP_UUID"  (then review 'tofu plan'; apply is manual — INFRA §7)
  3. Ensure tunnel route CF-10 exists (dev host -> http://127.0.0.1:80) before first deploy.
  4. First deploy via the deploy-dev workflow (SPEC 10.10) or Coolify UI — instant_deploy is off by design.
EOF
