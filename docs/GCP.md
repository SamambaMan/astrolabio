# Google Cloud setup — Geocoder proxy (SPEC §10.7, decision Q8)

One GCP project, one API, one key. The key is **server-side only** and lives in
`.env` (git-ignored) as `GOOGLE_GEOCODER_API_KEY`.

> **ToS reminder:** Google's geocoding terms restrict caching/persistence of
> results. The backend does **no** caching (SPEC §10.7). Don't add any without
> re-reading the current terms.

## 1. Authenticate (owner only, interactive)

```sh
gcloud auth login            # opens a browser
gcloud auth list             # should show your account, ACTIVE
```

## 2. Project

```sh
gcloud projects list         # existing project?
# if none:
gcloud projects create <astrolabio-project-id> --name="Astrolabio"
gcloud config set project <astrolabio-project-id>
```

⚠️ **Billing must be enabled** on the project — Google requires it for Maps
Platform APIs (Console → Billing). There is a monthly free tier for Geocoding.

## 3. Enable the Geocoding API

```sh
gcloud services enable geocoding.googleapis.com
```

## 4. Create the API key

**Console (recommended):** https://console.cloud.google.com/apis/credentials
→ *Create Credentials* → *API key*.

Restrictions (defense in depth):
- **API restriction:** Geocoding API only.
- **Application restriction:** IP-address if you have a stable egress IP
  (Coolify host). Skip if the egress IP varies — a wrong IP restriction breaks
  the proxy silently. (Referrer restrictions do NOT apply: this key is used
  server-side, never by the browser.)

**CLI (used successfully 2026-12-29):**

```sh
gcloud services api-keys create \
  --display-name=astrolabio-geocoder \
  --api-target=service=geocoding-backend.googleapis.com \
  --project=<project-id>
# note: the service id in the catalog is geocoding-backend.googleapis.com
# (NOT geocoding.googleapis.com — that name fails with SERVICE_CONFIG_NOT_FOUND)
```

## 5. Configure locally

```sh
cp .env.example .env         # if not present
# edit .env:
GOOGLE_GEOCODER_API_KEY=<your key>
```

`.env` must never be committed (`.gitignore`; SPEC §10.6).

## 6. Verify

Direct against Google:

```sh
curl -s "https://maps.googleapis.com/maps/api/geocode/json?address=Sao+Paulo&key=$GOOGLE_GEOCODER_API_KEY" | head -20
# expect "status": "OK" and results[0].formatted_address
```

Through the app (local backend on `:8000`):

```sh
curl -s "http://localhost:8000/api/geocode?address=Sao+Paulo"
# 200 with results; without a key: 502 upstream_unavailable (SPEC §10.7)
```

## 7. Production (Coolify)

Set `GOOGLE_GEOCODER_API_KEY` in the Coolify service env vars (UI or its `.env`).
The key is injected at runtime — never baked into the image (§10.1/§10.6).

## Status

- [x] gcloud installed (`/opt/homebrew/bin/gcloud`) and authenticated (owner account)
- [x] project created: **`<project-id redacted — locally: gcloud config get-value project>`** (number `<redacted>`) — dedicated project per §10.7
- [x] Geocoding API enabled (`geocoding-backend.googleapis.com`)
- [x] key created: display name `astrolabio-geocoder`, uid `<key-uid redacted — see gcloud services api-keys list>`, API-restricted to geocoding only;
      stored in local `.env` as `GOOGLE_GEOCODER_API_KEY` (git-ignored; **never** record the key value in docs)
- [x] **billing enabled** — attached 2026-12-29: account `<billing-account-id redacted>` (`gcloud billing accounts list`), `billingEnabled: true` (the two older accounts remain closed; owner decision whether to close/delete them)
- [x] verified: direct Google curl `status: OK` **and** through the app proxy `GET /api/geocode` → HTTP 200 with contract-shaped results (2026-12-29)
- [x] Coolify env var set (2026-12-29, first production deploy — runtime-only, never build-time; live-verified through the edge, `docs/DEPLOY.md` §7)
