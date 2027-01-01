# Outputs (non-secret identifiers only — hook_host is never output).

output "zone_id" {
  description = "Cloudflare zone id resolved from var.zone_name."
  value       = data.cloudflare_zone.this.id
}

output "hook_host_waf_ruleset_id" {
  description = "Imported hook-host WAF ruleset id (CF-12)."
  value       = cloudflare_ruleset.hook_host_waf.id
}

output "hook_host_waf_rule_id" {
  description = "Imported filter-deploy-coolify rule id."
  value       = cloudflare_ruleset.hook_host_waf.rules[0].id
}


