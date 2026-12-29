# Bug Register — Astrolabio

**Scope (DECIDED 2026-12-29):** bugs found by the **project owner during manual
testing/usage only**. Issues found by agents (tests, reviews, escalations) do
NOT belong here — they are recorded in `docs/SPEC.md` changelog/escalations per
§11.2. This file is the human's ground truth about what actually broke in the
running product.

**Process:** owner finds a bug → adds a row (next `#`) with symptom →
coordinator routes the fix to the right agent → owner verifies → `Status`
flipped to `Fixed (date)`. Never rewrite history: add rows, update Status.

| # | Date found | Where (page/endpoint/area) | Symptom | Root cause | Fix | Status |
|---|---|---|---|---|---|---|
| 1 | 2026-12-29 | Chart wheel → click a sector → description/tooltip | Description shows the raw i18next placeholder `{{year}}` instead of the actual year | `WheelTooltip.tsx:124` called `t('wheel.tooltip.sectorHint')` without the `year` interpolation variable (i18next leaves placeholders literal when the var is missing). Audit found a second instance: `BirthInputPanel.tsx` `renderError('input.errors.yearRange')` missing `{min, max}` | Pass `year` at both call sites; added class-wide guards: all-keys interpolation test (no `{{` ever renders, both locales) + sector-click regression test + year-range error test; full audit of all 34 placeholder keys (no other sites) | **Fix ready — awaiting owner verification** |
