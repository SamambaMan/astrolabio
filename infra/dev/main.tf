# Dev-environment infrastructure (SPEC §10.10; owner decisions 2027-01-01:
# Q3 = WAF rule under Tofu; Q5 = Coolify dev app via API script).
#
# In scope here: the hook-host WAF custom rule (imported, CF-12) and the new
# dev-host noindex response-header transform rule (CF-11).
#
# Deliberately NOT managed here:
#   - Tunnel route for dev-astrolabio.samamba.dev (CF-10): owner-managed.
#     The scoped CF_API_TOKEN has NO tunnel permission (verified 2027-01-01),
#     so the route stays a manual dashboard action — documented only.
#   - DNS records (auto-created by tunnel routes), Cloudflare Access
#     applications/policies, and zone settings — untouched by this slice.

# Zone lookup by name (samamba.dev). Zone Read is in the token's scopes.
data "cloudflare_zone" "this" {
  filter = {
    name = var.zone_name
  }
}

# ── CF-12: hook-host WAF custom rule (IMPORTED from the live zone) ──────────
#
# Existing ruleset (kind=zone, phase=http_request_firewall_custom):
#   ruleset id 8dcd427125dc406c8c6fc9c40cdf869b, name "default", version 4
#   single rule id 3512b9c165ad43259792a85d17117480, description
#   "filter-deploy-coolify", action Block.
# Import (provider v5.30.0 syntax; rules come inline with the ruleset):
#   tofu import cloudflare_ruleset.hook_host_waf \
#     'zones/<ZONE_ID>/8dcd427125dc406c8c6fc9c40cdf869b'
# (<ZONE_ID> = data.cloudflare_zone.this.id; never hard-code secrets here —
# the zone id itself is not secret-classified.)
#
# The expression below is byte-faithful to the live rule EXCEPT:
#   1. it additionally allows PATCH /api/v1/applications/<dev_app_uuid>
#      (SPEC §10.10 dev pipeline — same 2-call pattern as prod §10.9), and
#   2. it uses the VERIFIED prod uuid (var.prod_app_uuid, 24 chars, matches
#      the COOLIFY_APP_UUID GitHub variable). The live expression carried a
#      25-char prod uuid with a stray trailing "i" — harmless only because
#      the rule is currently disabled (see enabled below); enabling it as-is
#      would have blocked the prod branch PATCH. The plan diff therefore
#      shows the stray character being removed alongside the dev clause.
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
        "(http.request.uri.path eq \"/api/v1/applications/${var.prod_app_uuid}\" and http.request.method eq \"PATCH\") or ",
        "(http.request.uri.path eq \"/api/v1/applications/${var.dev_app_uuid}\" and http.request.method eq \"PATCH\")",
        ")",
      ])
    }
  ]
}

# ── CF-11: dev-host noindex response-header transform (NEW) ─────────────────
#
# Recon (2027-01-01): the zone has NO http_response_headers_transform
# ruleset, so this creates one. SPEC §10.10: the dev preview host must never
# be indexed (duplicate content) — edge X-Robots-Tag: noindex on dev_host.
# Provider shape (v5.30.0): phase http_response_headers_transform, action
# "rewrite", action_parameters.headers = { <name> = { operation, value } }.
resource "cloudflare_ruleset" "dev_noindex" {
  zone_id     = data.cloudflare_zone.this.id
  name        = "dev-noindex"
  description = "SPEC 10.10: dev preview host must never be indexed."
  phase       = "http_response_headers_transform"
  kind        = "zone"

  rules = [
    {
      description = "dev-astrolabio noindex (SPEC 10.10)"
      action      = "rewrite"
      enabled     = true
      expression  = "http.host eq \"${var.dev_host}\""
      action_parameters = {
        headers = {
          "X-Robots-Tag" = {
            operation = "set"
            value     = "noindex"
          }
        }
      }
    }
  ]
}
