# Astrolabio Infrastructure Contract

**Status: DRAFT v0.4 — NOT APPROVED (v1 scope).** No infrastructure code
beyond the owner-approved dev slice (`infra/dev/`, §11 rows 0.2–0.4) — no
bootstrap scripts, no `verify.sh` — may be written until the owner reviews
and approves this document. Same rule as
`SPEC.md`: contract first, code second.

**Purpose:** turn the hand-built production stack (built 2026-12-29 by owner
clicks + assistant guidance) into a **rebuild system** — a description of the
environment that can recreate it from scratch, plus the gates that prove the
recreation worked.

**Governing rules carried over from SPEC:**

- **Identifier hygiene (§10.7):** no secret, token, account id, or
  management-plane hostname appears in any tracked file. Sensitive values live
  only in gitignored `LOCAL-REFS.md`. The `guard` agent's sweep extends to
  every file type introduced by this contract (`.tf`, `.sh`, this document).
  The hook hostname is secret-by-policy (certificate-transparency logs are
  public): it appears here **only** as the placeholder `<HOOK_HOST>`.
- **Premises are inputs, not outputs** (owner decision, 2026-12-30): the
  rebuild assumes Proxmox, Coolify, Cloudflare, GitHub, and GCP exist. It
  does not rebuild them; it documents them.

---

## 1. Premises, scope, non-scope

### 1.1 Premises (fixed inputs — the rebuild never questions these)

| # | Premise | What the contract assumes | Rebuilt by this system? |
|---|---|---|---|
| P1 | **Proxmox** host exists and works | owner can create an LXC from it (documented step 0) | No — documented only |
| P2 | **Coolify** is the deployment platform | installer is public and version-pinnable; app config restorable | Install scripted; config restored/created |
| P3 | **Cloudflare** owns zone `samamba.dev` | a scoped API token can recreate everything in the zone | Yes — Phase 1 (IaC core) |
| P4 | **GitHub** hosts the app repo | workflows are already code; environment secrets re-enterable from checklist | Mostly done already |
| P5 | **GCP** geocoder account exists | key re-creatable per `docs/GCP.md` | Documented runbook exists |

### 1.2 In scope (v1 = Phases 0–2)

1. **This contract** (Phase 0).
2. **Cloudflare layer as code** (Phase 1): tunnel, routes, DNS, Access
   service token + application + policy, WAF custom rule, zone settings
   (HSTS, Always-HTTPS, nosniff transform, cache TTL).
3. **Import of existing resources** (Phase 2): code is written against
   reality — `plan` must show **zero changes** against the live stack before
   the code is trusted.
4. **`verify.sh`** (Phase 2): post-apply / post-rebuild assertion suite —
   the infra analogue of `check_agpl.py`.

### 1.3 Out of scope (v1 non-goals — each is a decision, not an oversight)

- **Proxmox automation** (P1 is a premise; `bpg/proxmox` provider possible
  later, never required).
- **Host bootstrap script + Coolify config recovery** (Phase 3 — gated on
  decision **D1**, Coolify backup, being enabled first).
- **GCP as Terraform** (runbook suffices; `google` provider optional later).
- **Full auto-apply from CI** (v1 applies are manual and reviewed; CI only
  *plans*).
- **Rehearsal of the full rebuild on a sandbox subdomain** (Phase 5 — after
  v1 proves stable).

---

## 2. Resource catalog

Every manual action from the 2026-12-29 build day, one row. "Sensitive
values" names the holder (`LOCAL-REFS.md` key), never the value.

| ID | Resource | How it exists today | Target state | Sensitive values |
|---|---|---|---|---|
| CF-1 | Zone `samamba.dev` | pre-existing (P3) | premise — not managed | — |
| CF-2 | Tunnel `astrolabio-coolify` (Docker connector) | dashboard | IaC (Phase 1) | tunnel token → `CLOUDFLARE_TUNNEL_TOKEN` (rotating, D4) |
| CF-3 | Tunnel routes: `astrolabio.samamba.dev` → `http://127.0.0.1:80`; `<HOOK_HOST>` → `http://127.0.0.1:<PANEL_PORT>` | dashboard | IaC (Phase 1) | `<HOOK_HOST>` never in git |
| CF-4 | DNS CNAMEs (auto-created by routes, proxied → origin IP never exposed) | auto | IaC (comes with CF-3) | — |
| CF-5 | Access service token `github-actions` (non-expiring) | dashboard, shown once | IaC-created (secret lands in **state**) | → `SC_CLIENT_ID` / `SC_CLIENT_SECRET` |
| CF-6 | Access self-hosted application on `<HOOK_HOST>` + **single Service Auth policy** (no identity/human policy — never one) | dashboard | IaC (Phase 1) | — |
| CF-7 | WAF custom rule — exactly three requests survive (deploy POST, prod PATCH, GitHub PR webhook POST) on `<HOOK_HOST>` (§3.4) | dashboard | IaC (Phase 1) | expression references `<APP_UUID>` |
| CF-8 | Zone settings: Always Use HTTPS, HSTS, `X-Content-Type-Options` transform rule, Browser Cache TTL | dashboard | IaC (Phase 1, §3.1) | — |
| CF-9 | Accepted residuals: Min TLS at CF default; no XFO / Referrer-Policy | owner decision 2026-12-29 | documented, deliberately not managed | — |
| CF-10 | **Tunnel wildcard route** `*.samamba.dev` → Coolify proxy `http://127.0.0.1:80` (owner-edited 2027-01-01 — single-label hostnames are the free-TLS constraint; inert unless DNS points here) | owner-managed manual (scoped CF token has **no tunnel scope**); earlier two-level route `*.dev-astrolabio.*` replaced same day | documented only — deliberately **not** IaC-managed | — |
| CF-13 | **Per-PR preview DNS records**: exact `dev-<pr>.samamba.dev` CNAME → tunnel (proxied), created on opened/synchronize/reopened and deleted on closed | `preview-dns.yml` (repo secret `CF_API_TOKEN`, DNS:Edit scope sufficient) — wildcard DNS explicitly rejected by owner (exposure) | GitHub Actions (tracked workflow) | — |
| CF-11 | ~~Dev noindex transform rule~~ **OBSOLETE (2027-01-01):** Coolify sends `X-Robots-Tag: noindex` natively on every preview domain (SPEC §10.10 v2) — Tofu resource removed **pre-apply**; never existed on the zone | — | — | — |
| CF-12 | Hook-host WAF rule (CF-7): allows deploy POST + prod-app PATCH + GitHub PR webhook POST on `<HOOK_HOST>`, blocks all else (§3.4) | dashboard-created; **imported** into Tofu 2027-01-01 (`infra/dev/`; disabled at import; **enabled 2027-01-01** by owner + webhook pattern added) | Tofu-managed (manual apply, §7) | `<HOOK_HOST>` never in git  — code expression re-expressed via `var.prod_app_uuid`: **corrects the live rule typo (25-char prod uuid, stray trailing `i` — was harmless while disabled at import)**; the dev-PATCH clause was designed then dropped same day when SPEC §10.10 v2 removed the dev app (never applied) |
| HX-1 | Proxmox host | pre-existing (P1) | premise — documented step 0 only | — |
| HX-2 | Single LXC (≥ **4 GB RAM** — raised from 1 GB after build OOM, exit 137) | manual | Phase 3 script (v1: runbook row) | host details → `LOCAL-REFS.md` |
| HX-3 | Docker + Coolify via community helper script | manual, unpinned | Phase 3: **pinned-version** script (v1: runbook row + version pin recorded) | — |
| HX-4 | cloudflared one-click service in Coolify (holds tunnel token) | dashboard | Phase 3 (v1: runbook row) | tunnel token |
| CO-1 | Coolify API access enabled + token (`Deploy`+`Write` abilities) | panel | checklist-recreated (tokens never in code) | → `COOLIFY_API_TOKEN` |
| CO-2 | Astrolabio application settings (build pack, target `prod`, ports, domains, env) | panel | **normative source stays `DEPLOY.md` §1/§7** — this contract references, does not duplicate | `GOOGLE_GEOCODER_API_KEY` |
| CO-3 | Coolify configuration backup (its DB + `/data`) | **not enabled** | **gap D1** — enable to R2/S3; Phase 3 depends on it | backup credentials |
| CO-4 | ~~Dev Coolify application~~ **SUPERSEDED (2027-01-01):** script-created (`POST /applications/public`), live for hours, then SPEC §10.10 v2 moved previews onto the prod app — **pending deletion after first green preview**; `provision-coolify-dev.sh` removed (git history keeps its four live-run lessons: description charset, URL-shaped git_repository, project discovery, env-response leak) | — | delete after cutover | was: `GOOGLE_GEOCODER_API_KEY` (runtime) |
| GH-1 | GitHub environment `AstrolabioSecrets` (4 secrets + 1 variable) | dashboard | checklist / `gh` script (Phase 4) | → `LOCAL-REFS.md` |
| GH-2 | `deploy.yml` + `ci.yml` | already code ✅ | nothing to do | — |
| GP-1 | GCP project, Geocoding API, restricted key | dashboard + `GCP.md` | documented runbook (exists) | `LOCAL-REFS.md` |

---

## 3. Desired state (normative)

Values below are the **target** — Phase 2 import must reproduce them exactly;
any mismatch means the contract or reality is wrong and gets fixed before
apply.

### 3.1 Cloudflare zone settings

| Setting | Value |
|---|---|
| Always Use HTTPS | **On** (`http://` → 301) |
| HSTS | `max-age=15552000; includeSubDomains; preload` (180 days; wizard default `0` = disabled — must be explicit) |
| Transform rule | `X-Content-Type-Options: nosniff` on all responses |
| Browser Cache TTL | 4 hours — **overrides origin headers today**; decision **D2** whether to switch to "Respect Origin Headers" (would honor the app's `no-cache` index.html / `immutable` assets set in `app.py`, BUG #3 fix) |
| Min TLS version | CF default (accepted residual, CF-9) |
| XFO / Referrer-Policy | not set (accepted residual, CF-9) |

### 3.2 Tunnel and routes

- Tunnel name: `astrolabio-coolify`, connector type **Docker**.
- Route 1: `astrolabio.samamba.dev` → `http://127.0.0.1:80` (Coolify proxy;
  one route serves any future app — add subdomains, never tunnels).
- Route 2: `<HOOK_HOST>` → `http://127.0.0.1:<PANEL_PORT>` (host loopback —
  works regardless of panel bind address).
- **Order rule:** CF-6 (Access) and CF-7 (WAF) must exist **before** route 2
  is created — CT logs surface new hostnames within minutes; the hook must
  never exist unprotected.

### 3.3 Cloudflare Access

- Service token: name `github-actions`, duration **non-expiring**.
- One self-hosted application on `<HOOK_HOST>`.
- Exactly one policy: Include → Service token → **Action = `Service Auth`**
  (⚠️ never `Allow` — that would demand an IdP).
- **Never** add an email/identity policy: browsers must get 403 permanently.

### 3.4 WAF custom rule (exact expression, placeholders only)

```text
http.host eq "<HOOK_HOST>" and not ((http.request.uri.path eq "/api/v1/deploy" and http.request.method eq "POST") or (http.request.uri.path eq "/api/v1/applications/<APP_UUID>" and http.request.method eq "PATCH") or (http.request.uri.path eq "/webhooks/source/github/events/manual" and http.request.method eq "POST"))
> As-code since 2027-01-01 (`infra/dev/main.tf`, CF-12): the expression is Tofu-owned — `var.prod_app_uuid` corrects the live rule's typo'd 25-char uuid (the designed dev-PATCH clause was dropped the same day, pre-apply, when SPEC §10.10 v2 removed the dev app). **Reactivated 2027-01-01** (owner): `enabled=true`, webhook pattern added (previews), typo corrected — live-verified: GET/console → edge 403, webhook → 200, deploy+PATCH patterns → origin.
```

- Action: **Block**. The `http.host` condition is mandatory (rules are
  zone-wide; without it the rule would block the production site too).
- Result: exactly three requests survive on `<HOOK_HOST>` (release deploy POST, prod app PATCH, GitHub PR webhook POST — added 2027-01-01 for previews); panel UI, `/login`,
  all other API paths die at the edge.

### 3.5 Host, Coolify, application

- Application settings: **normative source = `DEPLOY.md` §1 + §7** (single
  source of truth; this contract does not duplicate that table).
- Host floor: **4 GB RAM** (lesson: 1 GB → frontend build OOM, exit 137).
- Coolify version: pin explicitly at Phase 3 time (today: helper-script
  install, version recorded in `LOCAL-REFS.md` — **D5 gap**: unpinned).

---

## 4. Secrets contract

**Rule: code holds references and placeholders; values live in holders;
state may transiently contain provider-generated secrets and is protected
as a secret file (§5).**

| Secret | Holder today | Holder after IaC | Consumer | In any tracked file? |
|---|---|---|---|---|
| Cloudflare API token (new, scoped: Zone DNS:edit + Tunnel + Access + WAF:edit — nothing else) | does not exist yet | env var locally / GitHub secret later | OpenTofu (Phase 1+) | **No** |
| Tunnel token `CLOUDFLARE_TUNNEL_TOKEN` | `LOCAL-REFS.md` (rotation pending, **D4**) | generated by IaC → state | Coolify cloudflared service | No |
| Access service token id/secret | `LOCAL-REFS.md` + GitHub env | created by IaC → **state** (shown once at creation — provider cannot read it back) | GitHub `deploy.yml` | No |
| Coolify API token | `LOCAL-REFS.md` + GitHub env | unchanged (checklist-managed, **never** in code) | `deploy.yml` | No |
| `GOOGLE_GEOCODER_API_KEY` | `.env` / Coolify env | unchanged | app runtime | No |
| GCP key, billing/account ids | `LOCAL-REFS.md` / `GCP.md` | unchanged | owner | No |

---

## 5. State contract

- OpenTofu state lives under `infra/` (`.terraform/`, `*.tfstate`,
  `*.tfstate.backup`) and is **gitignored exactly like `.env`** — state
  contains secrets (§4).
- **State loss procedure:** state is reproducible — re-run `import` against
  the live stack (the code + the cloud are the truth; state is a cache).
  Losing it costs an import run, not an outage. No remote-state backend in
  v1 (single operator, local state, backed up by the same machine hygiene
  as `LOCAL-REFS.md`); revisit if a second operator appears.
- State is never edited by hand; corrections go through code.

---

## 6. Rebuild runbook (cold start — "the 90-minute story")

Each step ends with a **gate**; a failed gate stops the rebuild.

| # | Step | Type | Gate |
|---|---|---|---|
| 0 | Create LXC on Proxmox (≥ 4 GB RAM), install Docker, run **pinned** Coolify installer | manual (P1) + script (Phase 3) | Coolify panel answers on LAN |
| 1 | Restore Coolify configuration backup (D1) | script/checklist (Phase 3) | app present with settings per `DEPLOY.md` §1/§7 |
| 2 | Create scoped CF API token (checklist) → export → `tofu apply` | IaC (Phase 1) | `plan` → 0 to add; apply succeeds |
| 3 | Create Coolify API token + cloudflared tunnel token entry (checklist) | checklist | `/api/v1/deploy` reachable through hook host |
| 4 | Recreate GitHub environment secrets/vars (checklist / `gh` script) | checklist (Phase 4) | `deploy.yml` dry dispatch passes auth |
| 5 | Push release tag `vX.X` → pipeline builds and ships | existing automation | Actions green + Coolify deployment green |
| 6 | Run `verify.sh` (§8) | automated | **all assertions pass** |
| 7 | CF purge + hard refresh check (BUG #3 lesson) | manual | site serves current bundle |

---

## 7. Change workflow (same discipline as app code)

```text
edit THIS contract  →  agent regenerates/edits infra code  →  fmt + validate (lint)
  →  tofu plan  →  human reads the diff  →  apply (manual, v1)
  →  verify.sh  →  guard (identifier sweep over new file types)  →  commit
```

- **Contract and code never diverge silently:** a change to desired state
  starts here; a discovered drift starts as a contract question ("is reality
  wrong or is the contract wrong?").
- **CI (Phase 1 target):** `fmt`/`validate`/`plan` (read-only token) on PRs —
  no Tofu job exists yet (the gap noted in SPEC §12 row 1.39); **apply is
  never automatic in v1**.

---

## 8. Verification (`verify.sh` — the infra test suite)

| # | Assertion | Catches |
|---|---|---|
| V1 | `https://astrolabio.samamba.dev/` → 200, serves current index | tunnel/proxy/DNS breakage |
| V2 | Response carries `strict-transport-security: max-age=15552000; includeSubDomains; preload` | HSTS drift (incl. the wizard-`0` trap) |
| V3 | Response carries `x-content-type-options: nosniff` | transform-rule drift |
| V4 | Browser to `https://<HOOK_HOST>/` → **403** (Access) | Access policy loss — *the* security invariant |
| V5 | Non-deploy path/method on `<HOOK_HOST>` → blocked at edge (WAF) | WAF rule drift |
| V6 | Tunnel connector healthy (CF dashboard/API) | cloudflared down |
| V7 | `GET /healthz` → 200 `{"status":"ok"}` | app down |
| V8 | `POST /api/chart` → 200, 12 bodies | functional end-to-end |
| V9 | `GET /api/geocode` behaves per key presence | geocoder config drift |

Run: after every apply (§7), after every rebuild (§6 step 6), and on a
weekly scheduled CI plan (drift detection, report-only).

---

## 9. Tooling decisions (ADR-style)

| Decision | Choice | Rejected alternatives + why |
|---|---|---|
| IaC tool | **OpenTofu** + official Cloudflare provider | Terraform (equivalent language; chose the open-source fork); Pulumi (second programming context, no gain at this scale); Ansible (imperative config mgmt, weak cloud-API story, no plan diffs); plain scripts (no state → no drift detection) |
| CF coverage | provider covers zone settings, tunnel, DNS, Access, WAF, transform rules | dashboard clicks (status quo — the problem being solved) |
| Host layer | documented runbook in v1; pinned bootstrap script in Phase 3 | Terraforming Proxmox (premise P1; low risk, high effort) |
| Coolify config | `DEPLOY.md` normative + D1 backup restore; API-scripted where API allows | treating Coolify as source of truth (it's a click-tool; not declarative) |
| Secrets | holders only (§4), state protected (§5) | committing `.tfvars` with values (violates §10.7) |
| Apply model | manual + reviewed plan in v1 | auto-apply (premature; drift review builds trust first) |
| Location | `infra/` in this repo | separate repo (split later if lifecycle diverges — `git subtree` away) |
| First code slice (2027-01-01) | `infra/dev/` — OpenTofu WAF import (CF-12) + dev noindex transform (CF-11) + Coolify dev-app script (CO-4) | tunnel route in Tofu (CF-10 stays owner-managed: the scoped token has no tunnel scope) |

---

## 10. Open decisions & gaps (owner)

| ID | Item | Status |
|---|---|---|
| D1 | Enable Coolify configuration backup → R2/S3 (**gates Phase 3**) | not started |
| D2 | CF Browser Cache TTL → "Respect Origin Headers"? (honors BUG #3 origin headers) | offered, undecided |
| D3 | Gate releases on CI green (`deploy.yml` needs `ci.yml`)? | offered, undecided |
| D4 | Rotate pasted `CLOUDFLARE_TUNNEL_TOKEN` (Coolify → cloudflared regenerate) | pending |
| D5 | Coolify installer version currently unpinned | fix at Phase 3 |
| D6 | Proxmox automation | deferred by decision (P1 premise) |
| D7 | Split `infra/` into its own repo? | deferred; revisit after v1 |

---

## 11. History

| Ver | Date | Change |
|---|---|---|
| 0.1 | 2026-12-30 | Initial draft (Phases 0–2 scope) — **awaiting owner approval** |
| 0.2 | 2027-01-01 | **First code slice (owner-approved dev scope):** `infra/dev/` — Tofu (cloudflare 5.30.0) managing CF-11 dev noindex transform + CF-12 hook-host WAF rule (imported, typo-corrected, dev-PATCH clause added, `enabled=false` preserved), `provision-coolify-dev.sh` for CO-4 (Coolify API `POST /applications/public`, DEPLOY §1/§7 settings, `--dry-run`), catalog rows CF-10..12 + CO-4. Tunnel route owner-managed (CF token has no tunnel scope). Plan: 1 add + 1 change, no apply yet. |
| 0.3 | 2027-01-01 | **C-migration (native previews):** catalog reflects SPEC §10.10 v2 — CF-10 becomes the wildcard route (exact route removed by owner), CF-11 obsolete (Coolify-native preview noindex), CF-12 loses the never-applied dev clause (typo fix retained), CO-4 superseded (dev app pending deletion; provision script removed, lessons in git history). Tofu revised **before any apply** — first apply now carries only the WAF typo correction. |
| 0.4 | 2027-01-01 | **Gate 2 reactivated (owner):** CF-12 `enabled=true`, expression = three patterns (deploy POST + prod PATCH + GitHub PR webhook POST), typo-corrected uuid — applied via Tofu (`0 to add, 1 to change`) and live-probed: API GET/console → edge **403**, webhook → 200, deploy/PATCH patterns reach origin. Admin API reads via the hook host are now edge-blocked by design (panel UI / pipeline logs instead); the management-plane hostname (LOCAL-REFS-only) stays owner-closed 503; admin = local `webserver`. Forensic: `data.cloudflare_zone` block accidentally dropped in C-migration commit 1ef0a20, restored (CI does not validate Tofu — gap noted). |
