# infra/dev — Cloudflare zone configuration for Astrolabio (docs/INFRA.md).
#
# SPEC §10.10 v2 (2027-01-01): previews ride Coolify NATIVE preview
# deployments on the wildcard tunnel route `*.dev-astrolabio.samamba.dev`
# (owner-managed — this token has no tunnel scope; exact dev route removed
# the same day). The original dev-scope resources are gone:
#   - CF-11 dev noindex transform  -> Coolify sends the header natively
#   - dev-PATCH WAF clause          -> no dev app (never applied)
#   - provision script / dev app    -> superseded, deleted (git history)
#
# What remains: **CF-12, the hook-host WAF rule** (SPEC §10.9 Gate 2),
# imported from the live zone and corrected here. Live state 2027-01-01:
# one rule, id 3512b9c165ad43259792a85d17117480, description
# "filter-deploy-coolify", action Block, **enabled = true** (Gate 2
# REACTIVATED 2027-01-01 by owner — three patterns, see below).

# NOTE (2027-01-01 forensic): the `data "cloudflare_zone"` block was
# accidentally dropped by an over-eager edit during the C-migration
# (commit 1ef0a20) and only surfaced at the next validate — CI does not
# validate Tofu. Restored here; keep this block.

data "cloudflare_zone" "this" {
  filter = {
    name = var.zone_name
  }
}

# Import (provider v5.30.0 syntax; rules come inline with the ruleset):
#   tofu import cloudflare_ruleset.hook_host_waf \
#     'zones/<ZONE_ID>/8dcd427125dc406c8c6fc9c40cdf869b'
# (<ZONE_ID> = data.cloudflare_zone.this.id; never hard-code secrets here —
# the zone id itself is not secret-classified.)
#
# The expression went through three states today (2027-01-01):
#   1. IMPORT baseline (live, disabled): carried a 25-char prod uuid with
#      a stray trailing "i" — harmless only while the rule stayed disabled;
#      enabling as-is would have blocked the prod branch PATCH.
#   2. C-migration: uuid corrected via var.prod_app_uuid (the designed
#      dev-PATCH clause was dropped pre-apply — §10.10 v2 removed the dev
#      app) — shipped disabled.
#   3. REACTIVATION (this change): enabled = true + the PR-webhook pattern
#      added (SPEC §10.10 v2 previews would otherwise die at the edge).
#      Plan after apply = "No changes": code IS the live state now.
#
# Gate 2 REACTIVATED 2027-01-01 (owner: "the coolify console and api must
# be closed again and open given our patterns alone"). The rule was imported
# disabled; the expression now carries the corrected uuid (above) plus the
# preview-webhook pattern — without it, GitHub's pull_request deliveries
# (SPEC §10.10 v2 previews) would die at the edge. Surviving patterns,
# exactly three:
#   1. POST /api/v1/deploy                          (release pipeline, §10.9)
#   2. PATCH /api/v1/applications/<prod uuid>       (release branch switch)
#   3. POST /webhooks/source/github/events/manual   (GitHub PR webhooks)
# Everything else on this host — panel console, every GET, every other API
# path — is blocked at the edge (origin still requires the Bearer token as
# a second layer). The separate management-plane hostname (LOCAL-REFS
# only) stays owner-closed with a 503 (leave as is); admin access goes via
# the local network name `webserver` — FQDNs are for integrations only.
#
# The http.host condition is MANDATORY (DEPLOY §8): custom rules are
# zone-wide; without it this rule would block the public site too.
resource "cloudflare_ruleset" "hook_host_waf" {
  zone_id = data.cloudflare_zone.this.id
  name    = "default"
  phase   = "http_request_firewall_custom"
  kind    = "zone"

  rules = [
    {
      description = "filter-deploy-coolify"
      action      = "block"
      enabled     = true # Gate 2 active since 2027-01-01 (owner directive)
      expression = join("", [
        "http.host eq \"${var.hook_host}\" and not (",
        "(http.request.uri.path eq \"/api/v1/deploy\" and http.request.method eq \"POST\") or ",
        "(http.request.uri.path eq \"/api/v1/applications/${var.prod_app_uuid}\" and http.request.method eq \"PATCH\") or ",
        "(http.request.uri.path eq \"/webhooks/source/github/events/manual\" and http.request.method eq \"POST\")",
        ")",
      ])
    }
  ]
}
