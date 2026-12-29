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
| 2 | 2026-12-29 | Chart wheel → sector selection | Ophiuchus appears selected on open; clicking any other sector does not visibly clear it (both look selected) | Style collision: state was correct (initial `null`, single-value toggle) but Ophiuchus' permanent gold brand emphasis was visually near-identical to the gold selection style (`ChartWheel.tsx` `sectorToneClass`). Owner ruling after first fix attempt: **no special treatment at all** — Ophiuchus is a sign like any other | v1 fix separated hues (cyan selection vs gold emphasis) — **superseded by owner ruling**; v2 removed ALL Ophiuchus special-casing (class branches, `data-emphasis`, print pale-amber rule, "labelled sector" copy in both locales) — all 13 sectors share identical default styling; invariants locked in tests (uniform classes, `data-emphasis` absent, zero/one selection); verified headless-Chrome screenshots on screen + print PDF | **Fixed (2026-12-29, owner verified)** |
