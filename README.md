# ✦ Astrolabio

[![CI](https://github.com/SamambaMan/astrolabio/actions/workflows/ci.yml/badge.svg)](https://github.com/SamambaMan/astrolabio/actions/workflows/ci.yml)
[![Release](https://github.com/SamambaMan/astrolabio/actions/workflows/deploy.yml/badge.svg)](https://github.com/SamambaMan/astrolabio/actions/workflows/deploy.yml)

**A natal chart tool that refuses to lie about the sky.**

Mainstream astrology software draws you 12 tidy 30° slices of zodiac and calls
it a day. The real sky never got the memo. Astrolabio computes your chart from
**actual IAU constellation boundaries** — 13 unequal, year-shifting sectors
including **Ophiuchus**, the uninvited guest of the zodiac — using JPL's DE440
ephemeris, arcsecond-grade positions, and a stubborn commitment to showing you
*why* every number is what it is.

> *"The Sun is in Scorpius for about six days and you people just… skipped
> it?"* — Astrolabio, probably.

## What it does

- 🌌 **13 real constellation sectors** on the chart wheel — boundaries from the
  official IAU 1930 (Delporte) dataset, unequal, recomputed per year. Ophiuchus
  is just one of them, exactly like the others. Scorpius really is a sliver —
  that's not a bug, that's the sky.
- 🔭 **Real ephemeris** — Skyfield + JPL DE440 (1550–2649 supported), apparent
  geocentric positions, proper ΔT, retrograde flags. Cross-checked in CI against
  an independent Swiss Ephemeris oracle (dev-only; the shipped artifact stays
  permissively licensed).
- 🏠 **Houses that don't cheat** — Placidus, Koch, Regiomontanus, Campanus,
  Equal, self-implemented spherical astronomy (±0.05′ vs. the industry oracle).
- ✨ **Major aspects** with honest orbs, dignities (Ophiuchus: `domicile: none`
  — we don't invent traditions), and **true constellations for every body** —
  Mars in Cetus? If the sky says so, the chart says so.
- 📊 **A provenance panel on every chart** — frame, ΔT, ephemeris mode,
  computation time. If a number can't explain itself, we don't show it.
- 🌐 **Bilingual UI** (English / Português), dark observatory theme, single
  screen, keyboard-accessible wheel.
- 🧭 **No timezone field** — type an address (or coordinates), press
  *Compute*, and the time zone is derived server-side from where/when the
  sky was. The provenance panel always tells you exactly which zone was
  used.

## Quickstart

Prerequisites: [`uv`](https://docs.astral.sh/uv/), Node LTS (see
`frontend/.nvmrc`), and that's it. Prefer containers? `docker compose up --build`
serves the whole app (prod image, SPA included) on **http://localhost:8000** —
skip everything below.

```sh
# 1. Fetch the sky (≈120 MB DE440 + boundaries + Chiron table; checksummed)
cd backend && uv run python scripts/fetch_data.py && cd ..

# 2. Backend — FastAPI on :8000
cd backend
uv sync --group dev
uv run uvicorn astrolabio.api.app:app --port 8000

# 3. Frontend — Vite on :5173 (proxies /api to :8000)
cd ../frontend
npm install
npm run dev
```

Open **http://localhost:5173**, type a birth date, press *Compute*. Hover the
wheel, click sectors, switch languages, inspect the provenance panel. For
geocoded address search, see `docs/GCP.md` (one API key, server-side only).

## Tests & gates

```sh
# Backend — default suite never touches the AGPL oracle
cd backend
uv run ruff check . && uv run ruff format --check . && uv run mypy src
uv run pytest                       # 245 tests

# Oracle accuracy suite (Swiss Ephemeris as independent judge; dev-only)
uv sync --group dev --group oracle
uv run pytest -m oracle             # 27 tests, incl. all 13 ingresses × sample years

# Frontend
cd frontend
npm run lint && npm run typecheck && npm run test && npm run build
```

Every push to `main` runs all of the above (plus `gen:api` freshness and
builds of **all three** Dockerfile targets with an AGPL-containment probe)
in CI — `.github/workflows/ci.yml`, zero secrets.

## Repository map

```text
docs/SPEC.md        ← the law of the land: accuracy doctrine, decisions, workflow
docs/DEPLOY.md      ← production runbook: Coolify, Cloudflare gates, tag-gated releases
docs/BUGS.md        ← human-found bugs only (agents log elsewhere, on purpose)
docs/GCP.md         ← Google Geocoder setup runbook
backend/openapi.yaml← the API contract (single source of truth; types are generated from it)
backend/src/        ← pure calculation core (web-free) + thin FastAPI adapter
backend/data/       ← vendored sky data (small files committed; DE440 fetched + SHA256-pinned)
frontend/src/       ← Vite + React + TS + Tailwind; generated API types; i18n en/pt-BR
compose.yaml + backend/Dockerfile ← multi-stage containers (prod/dev/test; AGPL containment enforced)
.github/workflows/  ← ci.yml (quality gates, main pushes + PRs) + deploy.yml (tag → production) + preview-dns.yml (per-PR preview DNS)
.opencode/agents/   ← the crew: architect, devs, testers, engineer, guard, PR evaluator + responder
```

## How this thing gets built (yes, with AI agents)

This project runs a **contract-first agentic workflow** (SPEC §11): an
*architect* agent drafts the OpenAPI contract → backend and frontend agents
build in parallel against it → an *engineer* agent breaks any impasse by
refactoring the contract → test agents gate every milestone → a read-only
*guard* agent scans before every commit (secrets, license containment, data
policy, failing gates). Humans find the bugs that matter; they go in
`docs/BUGS.md` with root cause and fix. The spec is versioned and approved
before any code exists — and every decision is traceable in its changelog.

## Status

**Live in production** at [astrolabio.samamba.dev](https://astrolabio.samamba.dev)
— served from the owner's own infrastructure through a Cloudflare Tunnel with
zero open ports (`docs/DEPLOY.md`). Every push to `main` runs the full gate
suite in CI; **production only ships from `vM.M` tags** through a three-gate
release pipeline (Cloudflare Access service token → host-scoped WAF → Coolify
API — `docs/DEPLOY.md` §8). Accuracy targets aren't marketing — they're test
assertions.

## Documentation

| Doc | What's inside |
|---|---|
| [`docs/SPEC.md`](docs/SPEC.md) | Full specification: accuracy doctrine, algorithms, decision log, standards, workflow |
| [`docs/DEPLOY.md`](docs/DEPLOY.md) | Production runbook: infrastructure, gates, release process, live-deploy record |
| [`docs/BUGS.md`](docs/BUGS.md) | Bug register (human-found, append-only) |
| [`docs/GCP.md`](docs/GCP.md) | Google Cloud geocoder setup, step by step |
| [`docs/INFRA.md`](docs/INFRA.md) | Infrastructure rebuild contract (DRAFT — OpenTofu/Cloudflare as code) |
| [`docs/DEV-ENV-PLAN.md`](docs/DEV-ENV-PLAN.md) | Development-environment plan (DRAFT, owner review) |
| [`backend/openapi.yaml`](backend/openapi.yaml) | The API contract |

*License: to be chosen at first release — until then, all rights reserved
default applies. The shipped runtime stack (Skyfield, FastAPI, React…) is
permissively licensed; the AGPL test oracle never ships.*
