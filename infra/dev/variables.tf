# Variables for the dev-environment slice (SPEC §10.10).
#
# Copy terraform.tfvars.example → terraform.tfvars (gitignored) and fill in
# real values locally. NEVER commit a filled tfvars file (INFRA §4/§5).

variable "zone_name" {
  type        = string
  default     = "samamba.dev"
  description = "Cloudflare zone name. Resolved to a zone_id via the cloudflare_zone data source."
}

variable "hook_host" {
  type        = string
  description = "Obscure hook hostname (Coolify release API host). SECRET-BY-POLICY (SPEC §10.7, INFRA §4): lives only in gitignored terraform.tfvars / LOCAL-REFS.md, never in git. Placeholder in terraform.tfvars.example is <HOOK_HOST>."

  validation {
    condition     = length(var.hook_host) > 0
    error_message = "hook_host must be set (see terraform.tfvars.example)."
  }
}

variable "dev_host" {
  type        = string
  default     = "dev-astrolabio.samamba.dev"
  description = "Dev preview hostname (SPEC §10.10). Publicly known — no secrecy requirement."
}

variable "prod_app_uuid" {
  type        = string
  description = "Production Coolify application UUID (24 chars; matches the COOLIFY_APP_UUID GitHub variable). Supplied by local terraform.tfvars (gitignored) — no default, no literal in code."

  validation {
    condition     = can(regex("^[A-Za-z0-9]+$", var.prod_app_uuid))
    error_message = "prod_app_uuid must be a plain alphanumeric Coolify uuid (it is interpolated into a WAF expression)."
  }
}

variable "dev_app_uuid" {
  type        = string
  description = "Dev Coolify application UUID, created by provision-coolify-dev.sh. Required; placeholder <DEV_APP_UUID> until the app exists. Interpolated into the WAF expression."

  validation {
    condition     = can(regex("^[A-Za-z0-9]+$", var.dev_app_uuid))
    error_message = "dev_app_uuid must be a plain alphanumeric Coolify uuid (it is interpolated into a WAF expression)."
  }
}
