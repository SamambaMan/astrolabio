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
# "filter-deploy-coolify", action Block, **enabled = false** (Gate 2 is
# currently OFF — owner decision whether to enable; plan first, §7).

# Import (provider v5.30.0 syntax; rules come inline with the ruleset):
#   tofu import cloudflare_ruleset.hook_host_waf \
#     'zones/<ZONE_ID>/8dcd427125dc406c8c6fc9c40cdf869b'
# (<ZONE_ID> = data.cloudflare_zone.this.id; never hard-code secrets here —
# the zone id itself is not secret-classified.)
#
# The expression below is byte-faithful to the live rule EXCEPT it uses
#   the VERIFIED prod uuid (var.prod_app_uuid, 24 chars, matches
#   (matches the COOLIFY_APP_UUID GitHub variable). The live expression
#   carried a 25-char prod uuid with a stray trailing "i" — harmless only
#   because the rule is currently disabled (see enabled below); enabling it
#   as-is would have blocked the prod branch PATCH. The plan diff therefore
#   shows the stray character being removed. (The designed dev-PATCH clause
#   was dropped pre-apply — SPEC §10.10 v2 removed the dev app.)
#
# `enabled = false` preserves the live state exactly as imported (verified
# 2027-01-01: the rule exists but is disabled, so Gate 2 currently passes
# everything through to Access + the Coolify token). Flipping it to true is
# a separate, deliberate owner action — do it only with the corrected
# expression above and after reading the plan.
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
      enabled     = false # preserved from live import — see comment above
      expression = join("", [
        "http.host eq \"${var.hook_host}\" and not (",
        "(http.request.uri.path eq \"/api/v1/deploy\" and http.request.method eq \"POST\") or ",
        "(http.request.uri.path eq \"/api/v1/applications/${var.prod_app_uuid}\" and http.request.method eq \"PATCH\")",
        ")",
      ])
    }
  ]
}
