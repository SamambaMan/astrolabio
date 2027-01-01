# Development Environment Plan — DRAFT for owner review (2027-01-01)

**Status: DRAFT — not approved, not SPEC.** Review in the morning; approve,
amend, or reject; approved parts become a SPEC §10/§11 amendment + implementation.

---

## 1. The problem (evidence from yesterday)

v2.0 → v2.4 in ~24 hours. Every fix was: code → guard → tag → Coolify build →
**production deploy** → owner's phone test → next fix. Consequences:

- **Production is the test rig.** Your phone is the only place to see changes,
  so every iteration ships to all users.
- **Version spam.** Tags stopped meaning "release" and started meaning
  "I pressed deploy again." Release history loses signal.
- **No safe experimentation.** Anything risky (bigger refactors) is scary
  because the only preview target is live.

Root cause is not discipline — it's **no staging tier**. The fix is a second
deployment target, not more process.

## 2. Proposed model — three tiers

```
tier 1  LOCAL       Mac: compose dev profile / Vite HMR (exists today,
                    underused) — fastest loop, desktop only
tier 2  STAGING     new Coolify app on same LXC, auto-deploys from main,
                    phone-reachable URL — the new default test target
tier 3  PRODUCTION  tag-only (unchanged) — but tags become PACK releases
```

**Cadence rule (the actual fix for "versioning too much"):**

- `main` = integration. Push → CI gates → **staging auto-deploys**. All
  iteration happens here, untagged. You test on staging with your phone.
- **Tags only when you declare a pack ready** ("ship it") — one tag, one
  production deploy, one changelog batch grouped as a release. Between packs,
  production sits stable on the last tag while main keeps moving.
- Hotfix path unchanged: urgent fix → straight to main → tag immediately.

**Git model: trunk-based (recommended).** No `develop` branch, no gitflow
ceremony: main is the integration branch (CI already runs on it), staging
tracks main, tags cut from main. A `develop` branch is the alternative if you
want prod-code isolation stronger than "prod = tags" — more ceremony, and
hotfixes get awkward. My call: trunk.

## 3. Work breakdown

### A. Staging app (owner clicks + I document) — the core
1. Coolify → new application, same repo, **build from branch `main`** (not a
   tag), same Dockerfile/target `prod`, env vars copied from the prod app
   (geocoder key etc.), separate port.
2. Subdomain decision (see §4, D1): `staging.astrolabio.samamba.dev`.
3. Tunnel: **add a route to the existing tunnel** (per DEPLOY §7 doctrine —
   "add subdomains, never tunnels"). I draft the route; owner applies (or it
   lands in INFRA Phase 1 — see §5).
4. Auto-deploy trigger: GitHub webhook → Coolify (push to main). Owner adds
   webhook (or I generate the `deploy-staging.yml` reusing the existing
   3-gate API pattern — but staging is public read-only, it does NOT need the
   Access/WAF gates; webhook is simpler. D2 below).

### B. Staging must not poison SEO (small code change, SPEC'd)
Staging serves the same robots.txt (allow-all) → Google could index a
duplicate. Fix: `STAGING=1` env var → frontend serves `noindex` meta +
`Disallow: /` robots.txt (tiny backend/SPA change, i18n-free, test-pinned).
Alternative: Cloudflare transform rule on the staging host adds
`X-Robots-Tag: noindex` at the edge (zero code, but lives in CF config —
which INFRA Phase 1 will own anyway). **Recommend: edge rule** (D3).

### C. Release-cadence policy (SPEC amendment)
- §10.9 gains: "Tags mark **releases**, not iterations. Owner declares pack
  ready → tag → prod. Changelog rows stay per-change (append-only history);
  release notes = the batch between tags."
- Next tag after approval: **v3.0** (signals the new era; v2.x was the
  sky-strip story) — or v2.5 if you prefer continuity (D4).

### D. Local/LAN phone preview (optional, cheap)
`npm run dev -- --host` + phone on same Wi-Fi → `http://<mac-ip>:5173`.
Tier-1 loop for pure-frontend tweaks without any deploy. 10 minutes to make
painless; nice-to-have, not core.

### E. What stays untouched
- CI (already gates every main push) ✓
- Prod deploy.yml (tag-gated, 3-gate chain) ✓ — staging adds a *parallel*
  path, never touches this one
- SPEC §11 workflow (coordinator → dev → test → guard) ✓
- `share.ts`, identifier hygiene, guard ritual ✓

## 4. Decision menu (answer in the morning)

| # | Question | Options | My recommendation |
|---|---|---|---|
| D1 | Staging subdomain | `staging.astrolabio.samamba.dev` · obscure word (hook-host style) · none (IP/localhost) | **`staging.`** — it must be *disallowed* to crawlers anyway, so no secrecy needed |
| D2 | Auto-deploy trigger | GitHub push webhook → Coolify · `deploy-staging.yml` API job on push to main | **webhook** (no new secrets, Coolify native) |
| D3 | Staging de-indexing | edge `X-Robots-Tag: noindex` transform rule (zero code) · app-level `STAGING=1` robots/meta (code + tests) | **edge rule**; moves into INFRA contract later |
| D4 | Next tag | `v3.0` (new era) · `v2.5` (continuity) | **v3.0** |
| D5 | Local LAN preview worth doing? | yes · skip | yes, cheap |
| D6 | Tag from now on | only on your "ship pack" call (this whole plan) | — that's the plan |

## 5. Synergy with INFRA contract

The staging tunnel route + edge noindex rule are exactly **INFRA Phase 1
material** (Cloudflare-as-code, `docs/INFRA.md` §2 catalog). Two options:
build staging route manually now (fast) and backfill into the INFRA catalog,
or accelerate INFRA Phase 1 to cover it first (cleaner, slower). Recommend:
**manual now, backfill** — staging unblocks you today; INFRA imports reality
anyway (its Phase 2 is literally "import, plan must show zero").

## 6. Sequencing (my proposed order for tomorrow)

1. Owner reviews this doc → answers D1–D5 (5 answers, ~2 min)
2. SPEC §10.9 cadence amendment + §7.x staging-noindex decision (if D3 =
   app-level) → commit
3. Owner: Coolify staging app + webhook + tunnel route (I provide exact
   steps/values, ~15 min of clicks — same shape as DEPLOY.md §8)
4. Push a trivial change → verify staging auto-deploys → you test on phone
5. From then on: iterate on staging, tag when you say "pack ready"
6. Optional (D5): LAN preview wiring
7. Backfill staging resources into `docs/INFRA.md` §2 catalog

**Cost estimate:** one extra Coolify app (~85 MB RAM — LXC has headroom),
one subdomain, zero new gates, zero changes to the prod pipeline.

## 7. Open risks (honest list)

- **Same LXC, two apps:** staging + prod share the 4 GB box. Prod is
  stateless/light; headroom is fine (measured ~85 MB/prod container), but a
  staging build (frontend compile) runs while prod serves — the v1.3 OOM was
  a *build* on a 1 GB box; box is 4 GB now, and builds are Coolify-side.
  Acceptable; revisit if builds feel slow.
- **Staging env secrets:** geocoder key duplicated into staging env — fine
  (same key, same billing), noted in INFRA catalog later.
- **"main is always deployable to prod-adjacent"** — staging can be broken
  by design; never tag a red pack (CI green = tag candidate, your eyes =
  ship decision).

---

## Spike result (2027-01-01) — Coolify native previews: FEASIBLE-WITH-CAVEATS

Full evidence report (v4.7.13 source + docs + issues) → adopted as **SPEC
§10.10 v2**. Summary: repository webhook (no GitHub App) triggers per-PR
preview deployments on the **same prod app**; URL first shaped `{{pr_id}}.dev-astrolabio.samamba.dev`,
corrected the same day after the TLS lesson to the final
**`dev-{{pr_id}}.samamba.dev`** (one label under the apex — Universal SSL
covers `*.samamba.dev` only; exact per-PR DNS via `preview-dns.yml`,
changelog 1.40) via the owner-created **wildcard** tunnel route (exact dev route removed);
auto-cleanup on merge/close; **native preview noindex** (Coolify sends the
header); prod untouched (separate container/network/env).

- **D1 resolved implicitly:** subdomain = `dev-{{pr_id}}.samamba.dev` (final shape after the same-day TLS lesson — one label under the apex).
- **D2 resolved:** GitHub repository webhook (Pull requests, HMAC secret).
- **D3 resolved:** noindex is Coolify-native (edge transform rule never needed).
- **Fixed-slot model (this plan's original tier-2) retired same day** — see
  SPEC §10.10 v2 + changelog 1.38.
- Caveats on record: #13038 (close-while-down leak), #13103 (no auto DNS —
  wildcard route covers us), #9064 (no concurrency cap — single server),
  `watch_paths` must stay unset, preview env group needs seeding.
- Effort: owner ~1h clicks · coordinator ~2–3h · one working day total.
- D4 (next tag) answered: **v3.0** shipped 2027-01-01. D5/D6 (LAN preview,
  cadence) still open for owner.

## Cutover executed (2027-01-01)

All setup done via API by the coordinator (owner delegated the clicks):
Coolify app PATCH (webhook secret + `is_preview_deployments_enabled` +
`{{pr_id}}.dev-astrolabio.samamba.dev` template — later amended to the final
`dev-{{pr_id}}.samamba.dev` after the TLS lesson, changelog 1.40) · GitHub repository
webhook (`pull_request`, HMAC secret in LOCAL-REFS — note: GitHub's API
now rejects `name: "webhook"`, omit the field) · preview env group seeded
(geocoder key) · repo secret `CF_API_TOKEN` set for preview-dns.yml ·
preview deployments enabled with **Repository members only** access ·
PR #3 merged (squash) · **dev app DELETED after the first green preview** ·
end-to-end cycle verified on PRs #4/#5 (preview resolved with
`X-Robots-Tag: noindex, nofollow`, merge → DNS record and container both
auto-destroyed).

