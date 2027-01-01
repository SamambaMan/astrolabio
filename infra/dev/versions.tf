# Dev-environment IaC (SPEC §10.10, docs/INFRA.md §5/§7/§9).
#
# Tooling decisions (INFRA §9): OpenTofu + official Cloudflare provider,
# local state under infra/ (gitignored like .env — state may contain secrets).
#
# Provider version is pinned exactly to the release whose documentation was
# fetched for this code (2027-01-01):
#   - Registry: https://registry.terraform.io/providers/cloudflare/cloudflare
#     (v5.30.0 → docs/resources/ruleset)
#   - Source docs used for resource/import/auth shapes:
#     https://raw.githubusercontent.com/cloudflare/terraform-provider-cloudflare/v5.30.0/docs/resources/ruleset.md
#     https://raw.githubusercontent.com/cloudflare/terraform-provider-cloudflare/v5.30.0/docs/index.md
# Resource used below: `cloudflare_ruleset`
#   import: terraform import cloudflare_ruleset.<name> 'zones/<zone_id>/<ruleset_id>'
# Auth: provider reads CLOUDFLARE_API_TOKEN from the environment — never put
# the token in any .tf/.tfvars file.

terraform {
  required_version = ">= 1.6"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "5.30.0"
    }
  }
}

provider "cloudflare" {
  # api_token intentionally unset: CLOUDFLARE_API_TOKEN env var (INFRA §4).
}
