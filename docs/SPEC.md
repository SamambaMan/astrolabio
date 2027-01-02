# ASTROLABIO — Product & Technical Specification

**Status:** **APPROVED** (2026-12-29; changelog current at **v1.40** — see §12). Implementation in progress per §11 workflow; live in production since 2026-12-29 (§12 row 1.16), releases through **`v3.0`**, CI gates + per-PR previews active (§10.5, §10.10).
**Process:** Every change to this document is logged in §12. Decisions are marked `DECIDED`, proposals `PROPOSED`, unresolved items `OPEN` (see §9).

---

## 1. Vision & Accuracy Doctrine

Astrolabio is an astronomically accurate natal chart tool. Its defining property:

> **Every astronomical claim it makes is true of the real sky**, even when this contradicts the conventions of mainstream astrology software.

### 1.1 What we deviate from (deliberately)

| Mainstream astrology convention | Astrolabio |
|---|---|
| Zodiac = 12 equal 30° segments (tropical) or 12 equal segments from a star (sidereal + ayanāṃśa) | Zodiac = **13 real IAU constellations** along the ecliptic, with their **real, unequal, year-varying boundaries and durations** |
| Ophiuchus ignored | Ophiuchus included (Sun transits ≈ Nov 29 – Dec 18) |
| Sign boundaries at fixed 0°, 30°, 60°, … | Sign boundaries = real constellation boundary crossings on the ecliptic, recomputed per year |
| Static tabulated dates | Ingress dates computed live from the ephemeris (they shift yearly due to apsidal precession) |

### 1.2 What we keep (deliberately)

- **Houses** — horizon-based divisions of the local sky; they are already astronomical (no zodiac convention involved).
- **Aspects** — angular separations between bodies; pure geometry on the ecliptic, no convention involved.
- **Dignities** — a mapping layer over the constellations (see Q3, §9).

These are computed on real ephemeris positions and real geometry. We only reject the parts that are *arbitrary conventions*, not the parts that are *mathematics*.

### 1.3 Accuracy doctrine

1. **Newest JPL solution:** positions come from **Skyfield + JPL DE440** — a newer, strictly more accurate ephemeris than the DE431 basis of professional astrology software (sub-arcsecond class).
2. **Frame consistency is mandatory.** Any coordinate comparison (Sun vs. constellation boundary) must happen in a *single* reference frame/epoch — mixing epochs is the classic silent bug in this domain (error up to ~1.4°/century of RA, i.e. degrees over decades). See §3.1.
3. **Time is rigorous:** all computations in Terrestrial Time (TT); conversions from UTC via Skyfield's ΔT model. Ingress instants are reported in the user's wall-clock zone.
4. **Precision budget** (see §4): positions to arcsecond class; ingress instants to ≤ 1 minute; durations to ≤ 1 minute.
5. **Independent verification:** every result cross-checked against a second, independent implementation (Swiss Ephemeris via pyswisseph — dev/CI only) and against published astronomical sources where available.

---

## 2. Definitions & Terminology

| Term | Definition used in this project |
|---|---|
| **Body / point** | Sun, Moon, planets, lunar node — anything with a computed ecliptic position. |
| **Position (λ, β)** | Geocentric **apparent** ecliptic **longitude (λ)** and **latitude (β)**, referred to the **true ecliptic of date** (i.e. including light-time, aberration, and nutation — Skyfield's standard apparent position). |
| **Constellation (sky region)** | One of the 88 IAU-defined regions bounded by the official 1930 (Delporte) boundary polylines. |
| **Constellation (of a body)** | The IAU constellation whose sky region contains the body's *direction in space* (its apparent position transformed into the boundary dataset's frame — §3.1). |
| **Ecliptic constellation / "the 13"** | The 13 constellations whose regions the ecliptic passes through: Aries, Taurus, Gemini, Cancer, Leo, Virgo, Libra, **Scorpius** (brief graze, corrected v1.1), **Ophiuchus**, Sagittarius, Capricornus, Aquarius, Pisces — the 12 traditional + Ophiuchus. |
| **Sign (astrolabio meaning)** | An ecliptic constellation — *not* a 30° segment. A "sign position" is a constellation name + angular degree within that constellation's ecliptic span. |
| **Ingress (ingress instant)** | The instant a body crosses a constellation boundary into the next constellation. For the Sun: the moment the Sun enters a constellation. |
| **Duration** | Elapsed time between a constellation's Sun-ingress and the next constellation's Sun-ingress in the same year. Not constant year to year (§3.4). |
| **Chart** | A natal chart: computed positions of all v1 bodies, Ascendant/MC, house cusps, aspects, and constellation placements for a birth instant + location. |
| **Frame / epoch** | Reference equator/equinox a coordinate is referred to (B1875, J2000, or "of date"). Never compare coordinates from different frames (§3.1). |

**Not used in this project:** "sign" in the 30° tropical sense; ayanāṃśa; any symbolic zodiac offset.

---

## 3. Technical Domain Model

### 3.1 Coordinate frames & epochs — the critical rule

The Delporte (1930) boundary lines are defined as fixed directions on the celestial sphere, originally in the **B1875** equatorial frame (DECIDED: we vendor the **B1875 rendition**, §5.1/§5).

The Sun's position is naturally computed in the **equinox-of-date** frame.

⚠️ **Comparing of-date coordinates against B1875 boundary lines without transformation is wrong** and produces errors growing ~1.4°/century in RA — it would shift apparent ingress dates by days.

**Rule (DECIDED):** the body's apparent equatorial position (of date) is **precessed into the B1875 frame** with a full precession rotation matrix (Meeus, *Astronomical Algorithms* ch. 21 — not the low-accuracy approximation), then classified against the rectilinear B1875 boundary grid. One frame, one transform, applied identically in production and tests. (The inverse formulation — precessing boundary vertices to date — must agree within the §4 precision budget and is itself a test.)

**Why B1875 simplifies everything:** in B1875, boundaries are exact lines of constant RA/dec ⇒ classification reduces to Bill Gray's recommended algorithm: *find the nearest boundary segment due north of the point within its RA range* (plus documented edge cases: 0h/24h seam, Ursa Minor & Octans enclosing the poles). No spherical point-in-polygon needed.

**Known, accepted approximations:**
- Boundary stars' **proper motion** is ignored (boundaries are treated as fixed in space). Over the tool's lifetime this is a milliarcsecond-to-arcsecond class effect — orders of magnitude below our budget.
- Nutation is included (apparent positions); precession uses the full IAU 1976/2006 model as implemented by Skyfield's `precession`/frame transforms.

### 3.2 Ephemeris requirements

| Item | Requirement |
|---|---|
| Primary engine | **Skyfield** (MIT) + **JPL DE440** binary ephemeris |
| Position mode | Apparent geocentric ecliptic **of date** (light-time, aberration, nutation included) — Skyfield's standard apparent position path |
| Time scale | Julian Day in **TT**; ΔT handled by Skyfield's built-in `delta_t` model; wall-clock conversion via `zoneinfo` |
| Speeds | Finite-difference or analytic velocities (Skyfield) — used for retrograde flags and sanity tests |
| Ephemeris files | DE440 binary vendored (§5); **Chiron: vendored Horizons-derived table** (§5.1) |
| Dev/CI oracle | **pyswisseph (AGPL) as a dev-only test dependency** — never shipped, never part of the served path; used to cross-check positions and house cusps in CI (§4). Legal note: AGPL obligations attach to distributed/served software; this dependency stays outside the shipped artifact. |
| Cross-check sources | JPL Horizons (spot checks), published equinox/perihelion instants |

**Why apparent positions matter here:** aberration (≈20.5″ for the Sun) + nutation (±17″ in longitude) shift the Sun by ≈ 0.3′ ≈ **~8 minutes of time** along the ecliptic. Our ingress budget is ≤ 1 minute, so these effects are *not* optional.

### 3.3 The constellation layer (13 signs)

**Data:** the official IAU 1930 constellation boundary dataset (public domain) as a polyline list per constellation, in **B1875 equatorial coordinates** (DECIDED: VizieR VI/49 via Bill Gray's `constbnd.dat`, §5.1/§5). All 88 constellations are loaded — not only the 13 — because:

> **Planets deviate from the ecliptic** (Moon ±5°, Mercury ±7°, Pluto up to ±17°). A planet at high ecliptic latitude may lie in a constellation the ecliptic never touches (e.g. Serpens, Aquila, Scutum near the Ophiuchus region). Its *true* constellation must be determined from the full boundary set.

**Classification algorithm (Sun or any body):**
1. Compute body's apparent geocentric direction → unit vector.
2. Transform to B1875 via full precession rotation (§3.1 Rule).
3. Classify: nearest-boundary-to-the-north test on the rectilinear B1875 grid, with the 0h/24h seam and pole-enclosing constellations handled explicitly (§3.1).

**Wheel display caveat:** the chart wheel's 13 sectors are bounded by the **ecliptic longitudes at which the ecliptic itself crosses each boundary** (i.e. the Sun's path sectors). A planet inside sector X on the wheel may, at nonzero ecliptic latitude, actually be in neighboring constellation Y — the wheel is a Sun-path projection; the positions table always shows the **true** constellation (§7, §9-Q1).

### 3.4 Ingress & duration computation

**Ingress of the Sun into constellation C:**

1. **Coarse scan:** evaluate the Sun's constellation classification on a coarse grid (e.g. every 6 hours over the year) to bracket the transition `f(t): classification(t) ≠ C → classification(t) == C`.
2. **Refine:** root-find the exact boundary-crossing instant within the bracket using a robust method (Brent / bisection) on a **smooth scalar** — the signed great-circle angular distance from the Sun to the specific boundary segment crossed (identified from the coarse step).
3. **Terminate** when the bracket width < precision budget (target: ≤ 0.5 s in TT → reportable to ≤ 1 min in wall-clock after ΔT and tz handling).

**Durations:** `duration(C, year) = ingress(C_next, year) − ingress(C, year)`.

**Year-to-year variation (expected, must be demonstrated in tests):**
- Perihelion precession (~1.7°/century) shifts ingress dates by hours per decade.
- Durations are dominated by the **real, unequal constellation spans** (corrected 2026-12-29 after implementation: e.g. 2026 spans — Scorpius ≈6.5 d shortest, Sagittarius ≈32.8 d, Gemini ≈29.2 d, Cancer ≈21.0 d). Orbital eccentricity modulates the Sun's **speed per degree** (fastest near perihelion ≈ early Jan, slowest near aphelion ≈ early Jul), which shifts boundary crossings *within* each span — so durations vary year to year, but are **not** ordered "shortest near perihelion" (the original prose conflated span length with orbital speed; the real sky wins).

**Deliverables of this layer:** per-year table of all 13 ingress instants + durations; API queryable for any year in the supported range: **1550–2649** (v1.3 correction: the vendored DE440 kernel ends **2650-01-25**, so 2649 is the last *full* supported year — §5/§5.1; charts are additionally bounded to instants ≤ 2649-12-31 23:59 UTC).

**Boundary cases:**
- A body *on* a boundary (β/λ within ε): classify by the instant's side; documented tolerance ε = 1″.
- Ingress exactly during a leap second / day rollover: all math in JD/TT, wall-clock conversion last.

### 3.5 The chart layer (astrology)

All inputs are v1 body positions (λ, β) + observer location + instant.

**3.5.1 Angles**
- **Ascendant (Asc):** intersection of ecliptic with eastern horizon, apparent, of date.
- **Midheaven (MC):** ecliptic point on the observer's meridian.
- Computed by **our own spherical-astronomy implementation** (DECIDED §9-Q6): local sidereal time from Skyfield's Earth rotation, mean obliquity of date + nutation, standard Asc/MC formulas; Placidus etc. per §3.5.2. Testable against pyswisseph `swe_houses` as dev oracle.

**3.5.2 House systems (v1)** — all **self-implemented** (no astrology library in the shipped stack):
- **Placidus** (time-proportional; primary).
- **Koch**, **Regiomontanus**, **Campanus** (quadrant alternatives).
- **Equal** (12 × 30° from Asc — kept for comparison; it is a convention, flagged as such in the UI).
- **Whole Sign:** **DROPPED** (DECIDED §9-Q2 — undefined under 13 unequal constellations).

House cusps are horizon/astronomy-based; the *zodiac does not enter into them*. Each cusp λ is simply labeled with its constellation (§3.3) for display.

**3.5.3 Aspects** — **DECIDED (Q4): major aspects only** in v1.
- Angular separation on the ecliptic: `Δ = |λ₁ − λ₂| mod 360`, folded to ≤ 180°. Uses real longitudes — no zodiac convention involved.
- v1 set & orbs (server-configurable, exposed in API `meta`): conjunction 0° (orb 8°), sextile 60° (4°), square 90° (6°), trine 120° (6°), opposition 180° (8°). Minor aspects → v2.
- Aspects between planets and house angles included.

**3.5.4 Dignities**
- Traditional rulership mapping must be re-expressed over **13 constellations**: the 12 traditional rulerships cover Aries…Pisces; **Ophiuchus has no traditional domicile** — see **Q3 (§9)**.
- v1 scope — **PROPOSED:** domicile/exaltation tables for the 12 traditional constellations + explicit `domicile: none` for Ophiuchus; triplicity/term/face deferred (Q5).

**3.5.5 Bodies (v1)** — **DECIDED (Q5, corrected v1.1): 12 bodies** — Sun, Moon, Mercury, Venus, Mars, Jupiter, Saturn, Uranus, Neptune, Pluto, True Lunar Node, **Chiron** (vendored Horizons table, coverage 1600–2500 — see §5; outside that span the API returns `chiron: null` + reason, never an extrapolated value).

### 3.6 Birth data model

```text
BirthInput {
  datetime_local: "2026-03-15T14:30:00"   # wall clock as entered
  # tz / utc_offset_seconds: at most one, both optional (0.5.0) —
  # neither present -> zone derived from lat/lon at chart time (§7.11 v3)
  tz: "America/Sao_Paulo"                   # IANA zone (zoneinfo), DST-aware
  # OR fixed offset for historical zones without rules
  latitude: -23.5505                        # decimal degrees
  longitude: -46.6333
  altitude_m: 760                           # v2: topocentric Moon; v1 stored but unused
}
```

- Time-zone rules resolved with Python `zoneinfo` (IANA database). Ambiguous/nonexistent local times (DST fold/gap) — **DECIDED (Q7):** resolve to the **earlier offset** and return `ambiguous: true`; the UI shows a warning banner with a one-click override to the later offset.
- Coordinates may be supplied directly, or resolved from an address via **Google Geocoding API (DECIDED Q8)**: server-side proxy endpoint holds the key (env var, never committed); results are **not persisted** (Google ToS caching restriction); UI always permits manual lat/lon entry and falls back to city-level centroid data if geocoding is unavailable.

---

## 4. Accuracy Targets & Verification Strategy

| Quantity | Target | Cross-check |
|---|---|---|
| Planet/Moon/Node λ | ≤ 1″ vs. swisseph dev oracle (DE431-derived) | CI test |
| Sun λ | ≤ 1″ vs. swisseph oracle | CI test |
| Asc / MC / house cusps | ≤ 0.5′ vs. swisseph `swe_houses` (dev oracle) | CI test |
| Sun ingress instants | ≤ 60 s vs. swisseph-based independent computation | CI test, all 13 × sample years |
| Ingress instants vs. published sources | ≤ 1 day (published dates are date-granular; ΔT/rounding differences); equinox instants ≤ 1 min vs. published values | Test with cited sources (§5) |
| Frame-consistency equality (precess-to-B1875 vs. inverse) | ≤ 1 s | CI test |
| Durations | ≤ 60 s vs. independent computation | CI test |
| Chart round-trip (API → JSON) | exact float round-trip | Unit tests |

**Independent oracle:** pyswisseph (Swiss Ephemeris, DE431-derived — a *different* implementation and data lineage from Skyfield/DE440), used **dev/CI-only and never shipped** (§3.2); plus published astronomical sources (equinox/perihelion instants). Catches code bugs, frame errors, and ephemeris-data problems.

**Published-source spot checks (to cite in tests):** IAU/Ophiuchus transit dates as reported by reputable astronomical sources; NOAA/equinox-arrival times for sanity — **corrected 2026-12-29:** the vernal equinox is Sun λ = 0°, which in the *real* sky falls inside **Pisces** (not Aries — the IAU Aries constellation begins ~Apr 19); the equinox instant must match published values to ≤ 1 min, while the Aries-constellation ingress is checked separately against published April transit dates (±1 day).

**Test matrix (draft):**
1. Positions: 12 bodies × 20 instants (1600–2500 for Chiron-constrained instants; 1600–2600 otherwise, incl. extremes of ΔT behavior) vs. swisseph oracle.
2. Ingress: all 13 constellations × years {1600, 1900, 1950, 2000, 2026, 2050, 2100, 2600} vs. swisseph oracle.
3. Known constants: equinox instants, perihelion date, planetary conjunctions with published times.
4. Frame consistency (precess-to-B1875 vs. inverse, §3.1).
5. Property tests: durations sum to the year length; exactly one ingress per constellation per year; classification is total and single-valued on the ecliptic.
6. Houses: Asc/MC vs. manual spherical-astronomy formulas.

---

## 5. Data Requirements

| Dataset | Use | Sourcing status |
|---|---|---|
| IAU 1930 (Delporte) constellation boundaries, all 88, **B1875** | Sky regions (§3.3) | **DECIDED (Q6b):** VizieR VI/49 via `Bill-Gray/constbnd` (`constbnd.dat`, documented, Serpens/Ophiuchus fix) — vendored; provenance + license recorded in `data/LICENSE` |
| JPL **DE440** binary ephemeris | Primary positions. **Exact vendored span: JD 2287184.5–2688976.5 = 1549-12-30 → 2650-01-25 UTC** (measured from the file, v1.3 — the JPL headline "1549–2650" overstates the tail; hence supported years **1550–2649**, §3.4/§6.1-1) | Vendored (`de440.bsp`, 119.8 MB); fetched only by the pinned, checksummed bootstrap script, never at runtime, never committed (exceeds hosting file limits) |
| Chiron position table | Chiron (Q5) | **Vendored 2026-12-29, regenerated v1.3** (`chiron.csv`, monthly points): JPL Horizons quantity 31 (geocentric apparent ecliptic of date — matches §3.2), solution JPL#171 (data arc 1599-12-10 → 2500-12-31), coverage instants **1600-01-01 → 2500-12-31 UTC** with true-JD(0h) labels (v1.3 fixed a +0.5-day label bug in the bootstrap script; loader no longer applies a correction). Out-of-table → `chiron_unavailable_reason` (§6.1-11). Full provenance in file header + `data/LICENSE`. |
| Yale Bright Star Catalog subset (mag ≤ 5) | Sky-strip stars (§7.14-4) | **Vendored 2026-12-31** (`stars_bsc5.csv`, **1,630 stars** — 272 with proper names; HR number, name, mag, J2000 FK5 RA/Dec): VizieR V/50 via `scripts/fetch_stars.py`, `SHA256SUMS`-pinned, committed like `chiron.csv`; provenance in `data/LICENSE` |
| ΔT model | Time scale | Skyfield built-in (`delta_t`) |
| IANA time zones | Wall-clock conversion | Python `zoneinfo` (stdlib) |
| swisseph `.se1` ephemeris files | Dev/CI oracle only | Downloaded at test time, not shipped (§3.2) |

All shipped data is vendored into the repo (no runtime network dependency).

### 5.1 Verified research findings (2026-12-28, sources fetched directly)

**Ephemeris engine candidates:**

| | **pyswisseph** (Swiss Ephemeris) | **Skyfield + JPL DE440** | **astronomy-engine** |
|---|---|---|---|
| License | **AGPLv3** (dual: AGPL *or* paid "Swiss Ephemeris Professional License" — official swisseph docs, verified) | MIT (library); JPL ephemeris data freely usable | MIT |
| Accuracy basis | DE431-derived, sub-arcsecond (the de-facto astrology standard) | **DE440** — newest JPL solution, strictly newer/better than DE431 | analytic/interpolated, arcsecond-class claims |
| Houses (Placidus/Koch/…) | **built-in** (`swe_houses`) | must be implemented by us (pure spherical astronomy) | must be implemented by us |
| Chiron | asteroid file, separate download (astro.com asteroid sets, short files 1500–2099) | **not available** — DE440 contains planets + Moon only | not available |
| Python 3.14 | ⚠️ wheels only up to CPython 3.11 (PyPI, verified); last release Jun 2023; sdist must compile — **build risk unverified** | pure Python, no build step | C extension / pure python port; unverified |
| Data files (verified sizes) | `sepl_18.se1` 865 KB + `semo_18.se1` 1.3 MB per time slice, from official github `aloistr/swisseph/ephe` | DE440 binary ≈ 30 MB *(size to verify at download)* | none |
| Coverage (claimed) | 13201 BC – AD 17191 | 19th–21st c. for DE440 *(exact span to verify)*; DE441 for deep history | *(to verify)* |

**Licensing implications (the real Q6 issue):**
- Choosing Swiss Ephemeris ⇒ **the entire Astrolabio project must be AGPL-compatible** (its docs explicitly require the developer to place "his or her whole software project under the AGPL"), or we purchase the Professional License. AGPL §13 additionally requires exposing source to network users of the service.
- Using swisseph **only as a CI/dev-time test oracle** (never shipped or served) does not by itself impose obligations on shipped code — but this distinction should be confirmed with legal review if the project is ever commercialized.
- Skyfield/astronomy-engine keep the stack MIT; the cost is implementing house systems ourselves (well-documented iterative spherical astronomy, testable against swisseph values as a dev oracle).

**Chiron under a non-swisseph engine (candidate solution):** generate a small Chiron position table **once** from JPL Horizons (DE441-based, arcsecond accuracy), vendor it with full provenance (query parameters, date, citation), interpolate in-process. Offline guarantee preserved; no license contamination. Alternative: JPL SBDB Kepler elements (smaller, lower accuracy — to evaluate).

**Constellation boundary data (verified):**
- Canonical source: **VizieR catalog VI/49** — the official IAU 1930 (Delporte) boundary data as distributed by NSSDC/CDS, in **both B1875.0 and J2000.0** renditions.
- Best-engineered transcription: **github.com/Bill-Gray/constbnd** (`constbnd.dat` + `constbnd.txt` documentation) — sub-milliarcsecond digits, corrected the *known Serpens/Ophiuchus border mismatch* present in the original data, includes "opposite constellation" labels per segment.
- **B1875 file decided** (per constbnd.txt): boundaries are perfectly rectilinear (RA/Dec grid lines) in B1875 ⇒ classification reduces to a simple "nearest boundary to the north" ray test (Bill Gray's recommended algorithm) instead of spherical polygon containment; we then apply one precession rotation to bring the body's of-date position into B1875 (§3.1 Rule).
- Data licensing: the 1930 boundary definitions are IAU facts (public domain); VizieR/CD distribution terms to be cited in `data/LICENSE` when vendoring.

**Milestone-1 implementation findings (2026-12-29):**
- **DE440 file edge (measured):** the vendored kernel spans JD 2287184.5–2688976.5 = **1549-12-30 → 2650-01-25 UTC** — the advertised "1549–2650" overstates the tail ⇒ supported years **1550–2649** (§3.4, §6.1-1).
- **Skyfield 1.55.0 pitfall:** accessing `Time.P`/`Time.N` before `Time.M` caches the precession matrix as an instance attribute and breaks later `t.M` (`TypeError: ndarray not callable`). Core avoids `t.P`/`t.N` (uses `compute_precession(t.tdb)`); **milestone-2 adapter must do the same** on shared `Time` objects.
- **Bootstrap JD label incident (fixed v1.3):** `fetch_data.py`'s `gregorian_jd()` emitted JD-at-noon labels (+0.5 day) in `chiron.csv`; loader compensated, then the script was fixed and the table regenerated with true 0h-JD labels (no runtime correction). Lesson recorded: regeneration must re-pin `SHA256SUMS`.

---

## 6. Architecture & API Contract (draft)

**Style:** Python package `astrolabio` (pure calculation core, **zero web dependencies**) + thin FastAPI adapter. The core must be importable and testable without a server. *Repo-level packaging, Docker/Compose/deployment layout: see §10.1 (authoritative tree); this is the internal module tree only.*

```text
astrolabio/                      # repo root
├── docs/
│   └── SPEC.md                  # this document
├── backend/
│   ├── pyproject.toml
│   ├── src/astrolabio/
│   │   ├── ephemeris.py         # Skyfield/DE440 wrapper: positions, ΔT, modes (§3.2)
│   │   ├── boundaries.py        # constbnd B1875 load + precession transform + north-ray classification (§3.1, §3.3)
│   │   ├── ingresses.py         # Sun ingress root-finding + durations (§3.4)
│   │   ├── houses.py            # self-implemented Asc/MC + Placidus/Koch/Regio/Campanus/Equal (§3.5.1–3.5.2)
│   │   ├── chiron.py            # vendored Horizons-derived Chiron table + interpolation (§5)
│   │   ├── stars.py             # vendored Yale BSC subset + epoch rotation (§7.14)
│   │   ├── birth.py             # birth input resolution: tz/offset, DST flags (§3.6)
│   │   ├── aspects.py           # aspect detection (§3.5.3)
│   │   ├── dignities.py         # rulership tables, Ophiuchus `domicile: none` (§3.5.4)
│   │   ├── chart.py             # natal chart assembly (facade)
│   │   ├── model.py             # dataclasses / pydantic models (§3.6)
│   │   └── api/                 # thin FastAPI adapter (app, settings, geocode, schemas)
│   ├── data/                    # vendored: constbnd.dat, de440.bsp, chiron table, star catalog, LICENSE
│   └── tests/                   # §4 test matrix (swisseph = dev-only oracle)
└── frontend/                    # web UI (§7)
```

**API (draft, OpenAPI via FastAPI):**

```text
POST /api/chart
  → { birth: BirthInput, house_system: "placidus", ... }
  → Chart {
      bodies:  [{ name, longitude, latitude, speed, constellation, degree_in_constellation, retrograde }],
      angles:  { asc, mc, ... },
      houses:  [{ cusp_longitude, constellation, ruler }],
      aspects: [{ body_a, body_b, type, angle, separation, orb, applying }],
      dignities:{ ... },
      meta:    { delta_t, ephemeris_mode, frame, computed_at }
    }

GET  /api/ingress?year=2026
  → { year, ingresses: [{ constellation, ingress_local, ingress_utc, duration_days, duration_hms }] }

GET  /api/constellations   # static: 13 ecliptic constellations + boundary metadata
```

- JSON longitudes in **degrees, of date, 0–360**, plus explicit `frame: "ecliptic_of_date"` in `meta`.
- Every response carries `meta.frame`, `meta.delta_t`, `meta.ephemeris_mode` — **no silent ambiguity about what a number means** (accuracy doctrine §1.3).

### 6.1 Contract ratifications (v1.1 — from the contract-first review, 2026-12-29)

The architect's draft review surfaced ambiguities; these are the coordinator's ratified resolutions (the contract `backend/openapi.yaml` is the machine source of truth for all of them):

1. **Supported year range: 1550–2649 everywhere** (v1.3: corrected from 2650 — the kernel ends 2650-01-25, §5; chart resolved-instant must be ≤ 2649-12-31 23:59 UTC; ingress `year` param). Range-edge rule: at year 2649 the **only** null duration/span is **Sagittarius-2649** (last, December entry) — its next ingress, Capricornus ~Jan 20 2650, is beyond supported coverage even though the kernel runs to 2650-01-25; never extrapolated. (Capricornus-2649 is NOT null: Aquarius-2649, Feb 2649, is in range — contract v0.3.1.) Errors map to `year_out_of_range`.
2. **Time zone input is XOR (amended 2026-12-29, contract 0.5.0 / §7.11 v3):** *at most* one of `tz` (IANA name) or `utc_offset_seconds` (seconds, not minutes — preserves sub-minute historical LMT offsets; bounds ±12/14 h) may be present — both → 422; **neither → the zone is derived server-side from lat/lon** (tzfpy resolver at chart time), resolver miss → 400 `timezone_unresolved`. The form has no timezone input at all (§7.1); an explicit value is honored verbatim (share links rely on it). Proleptic Gregorian for pre-1582 dates.
3. **DST states are split:** `ambiguous` (fold) and `nonexistent` (gap) are distinct flags — both default to the earlier offset; override via `offset_preference: earlier|later` (Q7, refined).
4. **Vocabulary:** `ephemeris_mode = "de440_apparent"`; `speed` = signed °/day; aspect fields = `angle` (exact) + `separation` + `orb` (deviation) + `applying`; orbs are fixed (Q4) and disclosed in `meta.aspect_orbs` / capabilities — no per-request orb config; aspects require **at least one body participant** (angle-to-angle excluded).
5. **Machine identifiers:** snake_case everywhere (`true_node`, `canes_venatici`); Serpens Caput/Cauda are one region `serpens` (one IAU constellation).
6. **`degree_in_constellation`** is projection-based (offset within the sector containing the projected longitude) while `constellation` stays the TRUE constellation (Q1) — UI must not conflate the two.
7. **`meta` exemptions:** `/healthz` (dependency-free, §10.1) and error bodies carry no `meta`; multi-instant/static responses evaluate `meta.delta_t` at `computed_at`, while ingress entries carry their own authoritative `delta_t`.
8. **Defaults:** `house_system` omitted ⇒ `placidus` (§3.5.2 primary); ingress `year` is required; `duration_hms` format `"<d>d HH:MM:SS"`.
9. **Extras beyond §6's draft list (needed by §7):** `GET /api/capabilities` (year bounds + selector lists + orbs — frontend never hardcodes); `ResolvedBirth` echo; `BodyPosition.house`; `ChartResponse.constellation_sectors[]` (wheel geometry); ingress `tz` param; geocode `language` param (BCP 47).
10. **Geocode proxy semantics:** GET; empty `results` = 200 no-match; upstream failure = 502 `upstream_unavailable`; `Cache-Control: no-store`; no persistence (Q8). Rate limiting to be considered by backend (holds a paid key).
11. **Chiron coverage:** out-of-table requests get `chiron_unavailable_reason` (§5); coverage = exact table instants **1600-01-01 00:00 → 2500-12-31 00:00 UTC** (v1.3: table tail extended to close the Dec-2500 gap; the loader enforces the exact bound, never extrapolates), reported to clients as UTC years 1600–2500 in capabilities.
12. **No auth/rate-limiting in v1** (consistent with §7 non-goals) except the geocode-proxy consideration above.
13. **Polar houses (not in contract):** Placidus/Koch are undefined inside the polar circles — ratified: fall back to **Porphyry** for those cases (standard convention; swisseph errors there). Documented in code; UI unaffected (cusps remain numbers).
14. **FastAPI's generated `/openapi.json` is NOT the contract** — it mirrors the hand-authored `backend/openapi.yaml` structurally but is generated from the Pydantic wire models. `gen:api` and all contract tooling read `backend/openapi.yaml` only; never repoint them at FastAPI's docs without an explicit reconciliation task.

---

## 7. UI Specification (ratified v0.9 — single screen, wheel-centric)

**Layout (DECIDED):** one screen, no routing. Input panel + chart wheel are the
first view; tables live below/in collapsible panels. Enter data → chart renders
in place.

```text
┌──────────────────────────────────────────────────────────────┐
│ header: Astrolabio · language switch (§7.6) · About/Method  │
├──────────────┬───────────────────────────────────────────────┤
│ input panel  │                                               │
│ date/time    │              CHART WHEEL (SVG)                │
│ geocode      │   outer ring: 13 unequal constellation        │
│ lat/lon      │   sectors · inner ring: house cusps           │
│ house system │   bodies + Rx markers · aspect lines          │
│ [Compute]    │   hover tooltips · row↔wheel linking          │
│ DST banner   │                                               │
├──────────────┴───────────────────────────────────────────────┤
│ SKY STRIP (§7.14): ecliptic-longitude strip, full width │
│ gold territories · bodies · stars · drag to pan 360°    │
├──────────────┴───────────────────────────────────────────────┤
│ tabs: Positions table │ Ingress/duration table │ Provenance  │
└──────────────────────────────────────────────────────────────┘
```

**Elements (v1):**

1. **Chart input panel** — date/time, address search via Google geocoder
   (Q8) with **lat/lon fields directly below it** (order amended 2026-12-29,
   owner request), house system selector. **No timezone input of any kind**
   (§7.11 v3 — zone is derived server-side from coordinates at chart time);
   DST-ambiguity warning banner with one-click override (Q7) unchanged.
2. **Chart wheel** — the centerpiece:
   - Outer ring: **13 unequal constellation sectors** whose boundaries sit at the
     *real ecliptic longitudes of the boundary crossings for the chart's year* —
     visually unequal, Ophiuchus present and clearly labeled.
      **Owner decision (BUG #2, 2026-12-29):** Ophiuchus receives **no special visual treatment** — a sign like any other (no brand highlight or
      permanent emphasis; identity via its label/glyph like the other 12).
      Selection (cyan ring) is the only visual state on the wheel.
   - Inner ring: house cusps (12 sectors, system-dependent) — deliberately drawn
     as a *different* ring to make the distinction (real constellations vs.
     horizon geometry) explicit.
   - Bodies plotted at true λ with retrograde markers.
   - Aspect lines in the center.
   - **Hover:** tooltip per body — full details including its TRUE constellation
     (§3.3 caveat shown, not hidden: wheel sector ≠ true constellation at high
     ecliptic latitude).
   - **Linking (DECIDED):** hovering/clicking a positions-table row highlights
     the body on the wheel, and vice versa. No zoom/pan in v1 (v2 candidate).
3. **Positions table** — every body: λ, constellation, degree, speed/Rx,
   ecliptic latitude, house. Row hover ⇄ wheel highlight.
4. **Ingress/duration table** — 13 Sun ingresses + durations for a selected
   year, with year-over-year comparison (to *demonstrate* the variation, §3.4).
5. **Data provenance panel** — ΔT used, ephemeris mode, frame, computation
   timestamp (§6 `meta`), shown on every chart (accuracy doctrine made visible).
6. **About/Method view (DECIDED)** — a modal/section explaining the accuracy
   doctrine and *why* Astrolabio differs from mainstream software (§1.1 table
   is the seed content): 13 real constellations, unequal year-varying
   boundaries, Ophiuchus, no tropical 30° segments. Plus small inline
   annotations where the tool deviates from convention (e.g. a "why is this
   sector small?" hint on the wheel). Educational copy is part of the product's
   identity, not decoration.
7. **Screen footer (amended 2026-12-30, owner request)** — the existing
   credits line gains a second line: a **humorous call for feedback linking
   to GitHub Issues** (`https://github.com/SamambaMan/astrolabio/issues`,
   real `<a>` opening in a new tab, `rel="noopener noreferrer"`). Owner-
   chosen copy, both locales (i18n keys, parity tests apply):
   - en: *"Mercury retrograde is not an excuse. Found a bug or have a
     suggestion? Open an issue."*
   - pt-BR: *"Mercúrio retrógrado não é desculpa. Achou um bug ou tem uma
     sugestão? Abra uma issue."*
   Stays inside the existing footer element (already `data-print="hide"` —
   print output unchanged, §7.8).

**Theming (DECIDED):** dark observatory theme — near-black blue background,
light text, gold/cyan accents; the wheel SVG is designed for dark. Tailwind
palette tokens (dark as the only theme in v1; light theme = v2 candidate).

**Internationalization (DECIDED — §7.6):** the standard practice is an i18n
library with **JSON resource files** — one file per language, flat/nested keys,
looked up via a `t()` hook. The de-facto React standard is **react-i18next**
(mature, well-documented, AI-assistant-friendly, zero SSR concerns). v1 setup:

```text
frontend/src/locales/
├── en.json        # source language — keys written here first
└── pt-BR.json     # Brazilian Portuguese
```

- All UI strings are keys (`"chart.compute": "Compute"`) — no bare English in
  components; `useTranslation()` hook in each component.
- Language switch in the header; choice persisted in `localStorage`.
- Astronomical proper nouns (constellation names, body names) are data from the
  API, not UI strings — but their *labels* get localized via lookup tables.
- Dates/numbers formatted with `Intl.*` APIs (locale-aware for free).
- New languages = one new JSON file; no code changes.
- **v1 ships en + pt-BR** (both maintained in CI: a test asserts key parity
  between locale files).

**Accessibility floor (v1):** semantic HTML for tables/forms, keyboard focus
visible, tooltips reachable via focus not only hover, SVG wheel has an
`aria-label` + the positions table is its text equivalent (the table IS the
accessible representation of the wheel).

### 7.8 Print / PDF export (DECIDED Q9, 2026-12-29)

Browser print (`window.print()` + dedicated `@media print` stylesheet) — user
chooses "Save as PDF" in the print dialog. No libraries, no backend changes.

**Print layout requirements:**
- **Palette flip:** print uses a light theme (white bg, black text) — the dark
  observatory theme would otherwise strip to white-on-white (browsers drop
  backgrounds by default). The wheel gets a **print-safe palette**: dark/gold
  strokes on white, hairline weights, no fill-heavy glows.
- **Geometry:** `@page { size: A4; margin: 12mm }`; wheel sized in `mm`;
  `break-before: page` before the positions table; `break-inside: avoid` on
  table rows and the wheel block.
- **Panels:** input panel, buttons, tab chrome hidden; **all tab panels forced
  visible** (positions table prints regardless of active tab).
- **Provenance footer:** `position: fixed` → repeats on every printed page
  (Chrome): frame, ΔT, ephemeris mode, computed_at — the accuracy doctrine is
  on every page of the PDF.
- **Content (Q9):** birth data header, wheel, positions table (+ aspects list
  if it fits the page flow), provenance footer. Ingresses excluded.
- **i18n:** prints in the active UI language (en/pt-BR); `Intl` formatting
  already applies.
- **Chrome = reference renderer** (Cmd+P preview ≡ output). Firefox/Safari are
  best-effort. Owner verifies via print preview; deviations → `docs/BUGS.md`.
- **Entry point:** a "Print / Save as PDF" button in the header (near the
  language switch), keyboard-reachable.
- Tests: component test asserting the print button calls `window.print` and
  that print-palette CSS exists; visual verification is manual (no E2E in v1).

### 7.9 Social preview / Open Graph (DECIDED Q10, 2026-12-29)

Static share card — no dynamic images (charts have no shareable URLs; a
server-rendered wheel repeats Q9's rejected drift path).

- **Image:** `frontend/public/og.png`, exactly **1200×630**, generated by a
  committed regeneration script from a **screenshot of the real
  ChartWheel** (never a redrawn replica — geometry drift rule applies to
  OG art too) with brand typography: title "Astrolabio" + the §1
  tagline. Legible at ~300×157 (social thumbnail size). Dark theme.
- **Tags in `frontend/index.html`** (crawlers don't execute JS): `og:title`,
  `og:description`, `og:image` (**absolute** URL
  `https://astrolabio.samamba.dev/og.png`), `og:image:width/height`,
  `og:url`, `og:type=website`, `og:locale=en_US` (+`pt_BR` alternate),
  `twitter:card=summary_large_image`, `twitter:image`, `theme-color`,
  canonical link.
- **i18n:** crawler metadata is **English-only by design** (Q10) — not
  covered by the en/pt-BR parity tests; the rendered UI stays bilingual.
- **Tests:** index.html contains every required tag with the absolute
  image URL; `og.png` exists, is exactly 1200×630 (parsed from the PNG
  header), and stays under 500 KB.
- **Verification:** after deploy, `curl` the live head + a real share
  preview (Facebook Sharing Debugger / Slack) — owner confirms visually.

### 7.10 Shareable chart links (DECIDED Q11, 2026-12-29)

Frontend-only (no contract change): the chart POST already exists; the
link just hydrates the form and triggers the existing first-load compute.

- **URL form:** `https://astrolabio.samamba.dev/#c=<base64url-token>` —
  anchor transport by design: **birth data never reaches any server**
  (fragments are not sent in HTTP requests; Cloudflare/gunicorn logs stay
  clean of birth times/places).
- **Payload v1 (bit-packed, little-endian):** `version(4b)=1`,
  `tz_mode(1b)` · `days_since_1550-01-01(19b)` · `minute_of_day(11b)` ·
  `second(6b)` · `lat_µdeg int32` · `lon_µdeg int32` ·
  `house_system(3b)` · [if tz_mode=0: tz name as UTF-8 tail; if 1:
  `utc_offset_seconds int32` tail] → 14 or 18 fixed bytes + tail →
  **base64url** unpadded. Exact round-trip at µ-degree / second precision.
- **Decode & validate** against the same rules as the form (supported
  year range from capabilities, lat ±90, lon ±180, valid house system,
  non-empty tz / sane offset). **Any invalid, foreign-version, or
  malformed token → silently ignored** (app opens with defaults; never
  crash, never error-spam).
- **Share button (amended 2026-12-29 with §7.11 v3):** since the form no
  longer holds a timezone, the token's tz tail comes from the **last
  successful chart response's `ResolvedBirth.tz` / offset** (the zone the
  chart actually computed with — derived or hydrated). Fresh form state
  with no computed chart yet → button unavailable (there is no chart to
  share); after the first compute it behaves exactly as before — builds
  the token from form state + resolved zone, syncs
  `location.hash` (so copying the address bar manually also works), then
  copies to clipboard (`navigator.share` when available on mobile;
  graceful fallback when clipboard API unavailable). Confirmation feedback
  + a **privacy note** ("anyone with this link can see these birth
  details") — i18n keys in **both locales** (parity tests apply).
- **Hydration:** parse the hash synchronously during state initialization
  (before the first-load compute effect) so a pasted link fills every
  field and generates the chart automatically.
- **Tests:** encode→decode round-trip table (both tz modes, seconds,
  negative offsets, µ-degree coords, all 5 house systems); malformed
  tokens (wrong version, truncated, bad base64, out-of-range) → ignored;
  share button builds expected URL + syncs hash + copies; hydration test
  (render with `location.hash` → fields filled → chart request fired);
  i18n parity for the new keys.

### 7.11 Timezone derivation from coordinates — the field is gone (DECIDED Q12, 2026-12-29)

**Problem (owner-reported):** users don't think in timezones — they fill the
location and don't want to fill a second, abstract field. The geocoder already
gives correct coordinates; the zone should come from them.

- **Resolver:** backend-only `tzfpy` (MIT code, Rust core; bundled boundary
  data **ODbL** from timezone-boundary-builder — attribution in `data/LICENSE`,
  reviewed against AGPL containment at implementation). Pure function
  lat/lng → IANA zone name; **no network, no API, no city database** — the
  polygon dataset ships inside the package version (bump = lockfile upgrade).
- **UI v3 (amended 2026-12-29, owner: "i don't want it showing at all —
  this complicates user's life"; supersedes the v2 badge design from
  changelog 1.23):** the **entire timezone block leaves the form** — IANA
  input, fixed-offset input, mode selector, badge: all gone. The birth form
  is date/time → address search → lat/lon → house system (§7.1 layout
  amended: **lat/lon fields moved directly below the address-search block**,
  owner request). Timezone appears **only in Provenance** after compute
  (resolved zone + offset, as today). No override, no escape hatch, no
  edge-case field — ever.
- **Contract (bump 0.4.0 → 0.5.0):** `birth.tz` and
  `birth.utc_offset_seconds` become **both optional, still mutually
  exclusive** (at most one; both present → 422, as today — Pydantic model
  validation). **Neither
  present → backend derives the zone from `birth` lat/lon** at chart time
  using the same resolver, then proceeds exactly as if the user had typed
  it (DST rules, ambiguity flags, `ResolvedBirth` echo — all unchanged).
  One present → honored verbatim (share links carrying tz/offset hydrate
  into hidden state and are sent as-is — payload v1 keeps working).
- **Ocean/miss → reject:** chart request with coords no zone covers →
  **400, new error code `timezone_unresolved`** (additive enum entry) with
  i18n messages in **en + pt-BR** ("these coordinates have no timezone…").
  Never silently UTC, never a hidden field to fix it with.
- **Geocode `time_zone` field:** stays in contract v0.4.0+ (harmless
  additive info); the frontend no longer reads it — nothing to prefill
  into anymore.
- **Share codec: untouched** (owner decision — payload v1 keeps its tz tail;
  the codec stays pure/synchronous/offline). Hydrated tz/offset lives in
  hidden form state and reaches the API unchanged.
- **Accuracy caveat (documented, accepted):** lookup resolves against
  **current** zone boundaries — a birth in a place that changed zones since
  (e.g. Samoa 2011) resolves to the modern zone. Same limitation as Google's
  Time Zone API; owner accepted (rules maintenance is delegated to the
  tzfpy/IANA release cycle, never ours).
- **Failure mode:** resolver raises (not miss — miss is the 400 above) →
  treat as `timezone_unresolved`. Geocoding itself never fails because of
  this.
- **Tests:** backend — chart without tz derives and computes (fixture
  land coords), tz+offset both present → 422, ocean coords →
  `timezone_unresolved`, share-style payload with explicit tz still honored
  verbatim, resolver-exception → `timezone_unresolved`; frontend —
  **invariant: no tz/offset input exists anywhere in the form**, input
  order (address search before lat/lon), share hydration still computes,
  DST-banner override still works without the field, i18n parity for the
  new error key (en + pt-BR); full suites green.

**Non-goals for v1 UI:** transits overlay, progressions, synastry,
printing/PDF was a non-goal until Q9 scoped it — the §7.8 print stylesheet is
**shipped** (changelog 1.14). Accounts (Q5/§8),
zoom/pan, light theme remain non-goals.

---

### 7.12 Crawler & agent access — robots.txt + llms.txt (owner request, 2026-12-30)

**Goal (owner):** search engines **and** AI agents must be able to reach the
site and the API. Diagnosis (live probes, 2026-12-30): **nothing is blocked at
origin or edge** for any tested crawler UA (Googlebot, bingbot, GPTBot,
ClaudeBot, PerplexityBot, CCBot, Bytespider, Applebot… all 200 on `/` and on
the API, incl. `POST /api/chart`). Two real gaps found, one incident
explained:

- **`/robots.txt` was not ours** — served by the Cloudflare edge
  (content-signals boilerplate, *zero directives*, absent from repo/image/git
  history; origin 404s every other missing `.txt`). Harmless (no directives =
  nothing disallowed) but uncontrolled and directive-less.
- **No `llms.txt`** — no machine-readable "here is my API" surface for LLM
  agents.
- **Incident:** in-browser Gemini fetch reported
  `URL_FETCH_STATUS_GOOGLE_EXTENDED_OPT_OUT`; root cause was Cloudflare's
  AI-scraper blocking, **allowed by the owner in the CF dashboard** (2026-12-30).
  Origin robots.txt was never the cause.

**Decisions:**

1. **`frontend/public/robots.txt`** (ships to dist root via Vite): wildcard
   `User-agent: *` + `Allow: /`, **zero `Disallow`**, explicit `Allow` groups
   for the major AI crawler tokens — including **`Google-Extended`** (the
   Gemini/Vertex grounding fetch token from the incident) — so the intent is
   durable at origin regardless of edge defaults. **No `Sitemap:` line until
   `sitemap.xml` exists** (never reference a 404).
2. **`frontend/public/llms.txt`** — [llmstxt.org](https://llmstxt.org)
   format (H1 + blockquote summary + sections): points agents at
   `/openapi.json`, `/docs`, and each endpoint with example calls. **English
   only** — crawler metadata, same parity exemption as §7.9.
3. **CORS stays off (owner decision, 2026-12-30):** no
   `Access-Control-Allow-Origin`. Browser-context agents remain unable to call
   the API cross-origin; server-side agents (the normal case) are unaffected.
   Revisit only on owner request.
4. **Prerendering/SSR rejected for v1:** the indexable content is the landing
   copy (already in `index.html` meta); charts are user-input-dependent and
   have no crawlable URLs (§7.10 fragments). Build-time Chromium (prerender)
   or a Node SSR runtime would double the runtime model for near-zero gain —
   the agent surface is the API + `llms.txt`. Revisit only with evidence of
   crawlers failing on the shell. **(Amended same day by §7.13: meta tags
   alone proved to be ~25 words — the pitch itself is now injected as static
   HTML; prerender/SSR still rejected.)**
5. **Serving & caching:** both files ride the existing `serve_spa`
   (`Cache-Control: no-cache`). Cloudflare's zone Browser Cache TTL (4 h)
   overrides origin headers — **after the first deploy: purge the CF cache and
   verify origin's copy wins over the edge default** (the open question the
   diagnosis could not answer from outside).
6. **Tests:** `frontend/src/crawler.test.ts` — files exist at `public/`,
   wildcard allow + zero Disallow, `Google-Extended` group present, no
   `Sitemap:` line while `public/sitemap.xml` is absent, llms.txt shape +
   absolute-https links only.

### 7.13 Static landing copy — the page must contain words (DECIDED, 2026-12-30)

**Problem (measured 2026-12-30):** the shipped HTML shell contains **0
indexable words** in `<body>` (head metadata ≈ 25). All rich copy
(`about.intro`, 88 constellation keys…) lives in the JS bundle and renders
only behind a modal click. JS-SPA indexing is second-wave (Google renders JS
but queues it days–weeks behind the HTML fetch; non-JS AI crawlers never see
it). Owner decision, superseding the "do nothing" reading of §7.12-4: **the
page needs its pitch in the HTML.** Amends §7.12 decision 4 — prerendering
and SSR stay rejected; this is the cheap path that renders *content* instead
of *form labels* (a prerender of the initial route would capture ~40 words of
form chrome, not the pitch).

**Decisions:**

1. **Build-time injection, single source.** A committed Vite
   `transformIndexHtml` plugin (dev + prod symmetric — §10.4) replaces an
   `<!--seo-pitch-->` placeholder inside `#root` in `index.html` with static
   HTML built from **`src/locales/en.json`** — the *same keys the UI renders*
   (`about.title` as `<h1>`, `about.intro` as `<p>`), so injected copy and
   rendered copy cannot drift apart: there is one source and tests compare
   against it. English only (crawler metadata, §7.9 parity exemption).
2. **The app keeps the copy after mount.** `createRoot().render()` wipes
   `#root`'s children on mount — by design here: the static English block is
   replaced by the localized render. The prose lives in the **existing footer
   element** (`data-print="hide"`, print unaffected) as a paragraph via
   `t('about.intro')` — already exists in **both** locales → **no new i18n
   keys**. The header brand is already an `<h1>` (unchanged — preflight keeps
   styling identical), so the post-mount DOM retains a heading. UX effect:
   en users see no change; pt-BR users see English for the duration of the
   first paint (accepted — same class of flash as any SSR/CSR boundary).
3. **`sitemap.xml`:** `frontend/public/sitemap.xml`, one `<url><loc>` for the
   single screen, **no `<lastmod>`** (no per-build churn for a URL that never
   changes). `robots.txt` gains the matching `Sitemap:` line — and the
   §7.12 test inverts: it now *requires* both (never reference a 404 was the
   rule; the file now exists).
4. **Charts stay non-crawlable** (§7.10 privacy design untouched) — this
   section makes the *pitch* indexable, never chart URLs.
5. **Search Console = owner follow-up (instructions, not code):** create the
   property, verify via the **HTML `<meta>` tag** method (owner-provided token
   in `index.html` `<head>`, 2026-12-30 — chosen over the file method; both
   are public by design: the proof must be readable to count, and it grants
   Search Console dashboard access only, never site or control-plane access);
   then submit the sitemap. Bing Webmaster optional.
6. **Tests:** plugin unit test (placeholder → injected, output contains the
   exact `en.json` strings), `index.html` carries the placeholder pre-build,
   footer pitch asserted rendered in both locales, `sitemap.xml` exists +
   well-formed, `robots.txt` has the `Sitemap:` line pointing at it.

### 7.14 Sky strip — "the sky that night" (DECIDED Q13, 2026-12-31)

**Goal (owner):** teach *"a planet in a constellation"* physically — the
solar plane as the image's literal centerline, the 13 territories it crosses,
the bodies standing in them. Owner: *"our solar system is a plane, almost
flat… most people don't even know what 'Gemini in the sun' means. And they
should!"* Style source of truth: `docs/design/sky-strip-mockup.html`
(committed; owner reviewed live iterations: star glow halved, planet
tints + albedo glow, Moon detached).

**Decisions:**

1. **Projection:** ecliptic-longitude strip — X = λ 0–360° (wraps), Y =
   ecliptic latitude ±40°, **the dashed gold centerline IS the plane**.
   Static snapshot of the birth instant — **no automatic motion, ever**
   (owner: no star movement, no play button).
2. **Variant B territories + hand-authored zodiac stick lines
   (amended 2026-12-31, owner post-v2.0):** the official 1930
   boundaries as gold bands tiling the ecliptic — **all 13** signs,
   full 360° (the mockup's window happened to show ARIES… VIRGO) —
   with dashed dividers, **plus figure lines for the 13 signs** — owner:
   *"there are no lines for the signs constellations as we have seen in
   the mockup."* Lines = **our own rendition**, committed as
   `src/sky/zodiacLines.ts` (name-keyed segments resolved against the
   vendored BSC — no third-party figure dataset, no license hunt;
   missing names drop their segment, reported, never guessed).
   Lines are `data-selectable` — clicking a line selects its
   constellation (3-way sync). **Off-plane figures stay excluded**
   (stars + dim label only — no folklore lines outside the gold).
3. **Bodies:** plotted from the **existing chart response** (λ/β of date —
   no new ephemeris work). Style: tinted disc + thin glow. **Hue = curated
   apparent-color constants** (Mercury `#9ca3af`, Venus `#fff4d6`, Mars
   `#e8703a`, Jupiter `#f5e6c8`, Saturn `#ecd9a0`, Uranus `#a8e6e0`,
   Neptune `#7aa8ff`, Moon `#e2e8f0`); **glow = published geometric
   albedo**, deliberately thin: `7 + albedo·9` (Venus 0.69 ≈ 13px,
   Mercury 0.14 ≈ 8px); **Moon exempt — fixed 16px** (satellite, own
   class; albedo 0.14 made it vanish — owner). Sun: golden, larger,
   special gradient. **Textures rejected** (invisible at 7px, asset
   drift). Tint + albedo documented in Provenance.
4. **Stars — new vendored dataset (§5 decision):** **Yale Bright Star
   Catalog subset, magnitude ≤ 5** (**measured: 1,630 stars**, 272 with
   proper names — SPEC's initial ~400–500 estimate was low; contract
   never pinned count) as CSV beside `chiron.csv`, same playbook: fetch
   script, `SHA256SUMS`, `backend/data/LICENSE`, provenance row. Positions
   rotated J2000 → birth epoch (precession machinery §3.3 exists) →
   ecliptic of date. Star style: radius `(6.5 − mag) · 1.55 + 1.2`,
   glow `r · 1.7 + 4` (mockup-final: halved per owner), ice-blue halo.
5. **Selection — one state, three surfaces (owner: "map and sky behavior
   reflect one on another"):** single selection store shared by **wheel ↔
   sky strip ↔ positions table** (3-way sync). Entity = **body |
   constellation**. **Click = persistent** selection (highlights
   everywhere; extends the existing wheel↔row pattern) · **hover = local
   tooltip preview only**, no cross-view effect · Esc / outside-click
   clears.
6. **Layout:** three vertical sections — (1) header + form + wheel
   **unchanged**, (2) **sky strip full-width middle section** (owner:
   "below the user info form and the map"), (3) tabs
   (positions/ingress/provenance) below, as today.
7. **Pan:** manual drag only to traverse the 360° wrap. No arrows, no
   autoplay.
8. **Moon honesty (owner-approved copy, on-image footnote + Provenance):**
   *"Moon shown from geocentric position — may differ up to ~1° in
   altitude from the naked-eye view."* — §8 topocentric-Moon non-goal
   unchanged.
9. **Print:** `data-print="hide"` v1 (print output unchanged, §7.8).
10. **Contract:** architect decides response shape (chart-response
    extension vs. new endpoint); stars + epoch-rotated boundaries are
    backend-served data.
11. **i18n:** all new UI strings (labels, tooltips, footnote) — en +
    pt-BR parity tests apply.

12. **Phone selection fix (post-v2.0, owner report "cannot select the
    sun or the planets"):** tap-jitter ≥4px was read as a drag → click
    suppressed → tiny body discs (r7) unselectable while huge bands
    survived. Fix: invisible hit circles (r≈16) on every body + drag
    suppress threshold 4px → **10px** (still far below any real pan).

13. **Density + wrap fix (post-v2.1, owner):** (a) *"star density is
    still big — draw only the constellations"*: the strip renders **only
    figure-endpoint stars** (endpoints of resolved zodiac segments) —
    the field-star carpet is dropped; bodies unchanged. (b) The wrap
    bug (*"half a constellation on the left joins with a line across to
    the right"*): figure lines wrapped each endpoint independently —
    a short segment could land one endpoint left of the window and the
    other right of it, drawing a false full-width line. Fix: unwrap
    segment endpoints **as a pair** (second endpoint positioned by the
    segment's shortest angular delta from the first), draw inside the
    viewport clip — invariant: **no rendered line spans more than its
    true angular length** (property-tested, incl. pan positions and the
    0/360 seam). Stars keep single-copy placement; missing-at-edge stars
    are the correct clip behavior, not a bug.

14. **Info panel + auto-anchor (v2.3, owner):** (a) a small **ⓘ button
    on the strip header** toggles an inline "how to read this" panel —
    5 approved bullets (ecliptic plane · 13 IAU territories = real
    zodiac · "Mars in Gemini" = physically in front of that territory ·
    star size = brightness · click = 3-way highlight), en + pt-BR,
    inside the strip section (inherits `data-print="hide"`). (b) **Auto
    share-anchor:** after every successful chart response the app writes
    `#c=<token>` via `history.replaceState` (token from
    `shareValuesFromChart` + the existing encoder) — refresh survives
    the chart (owner: "handy when users press refresh"). replaceState
    only (no history spam); load-with-anchor recomputes then rewrites
    the same token; privacy unchanged (fragment never leaves the
    browser, §7.10); **`share.ts` stays frozen** — read-only use.

15. **Selection display = no boxes (post-v2.3, owner; star box removed
    2027-01-01):** the tooltip box over the strip hides the sky on tap.
    Rules: **constellation selected → no label at all** (the gold band is
    already the legend); **body selected → plain text name at the
    bottom-left corner** of the strip, no box, no background panel.
    Body/constellation/star hover-tooltip boxes all removed (tap = hover
    on touch; the star box was the last one and covered the map on the
    phone): **star tapped/hovered → plain text `name · magnitude` at the
    same bottom-left corner**, stacking above the selected body name when
    both are shown. Desktop hover on bands/bodies shows nothing —
    selection is the feedback.

### 7.15 Borderless sections — the box layer goes away (owner, 2027-01-01)

Owner: "too many lines … more slick and continuous, markdown reading
like, titles separate sections well enough" (testing on the phone).
**Iteration 1 = section chrome only, no restructure:**

- The four page sections (input panel, wheel, sky strip, tabs) lose
  their card frame entirely: **no border, no rounded corners, no panel
  background, no shadow** (`cardClass` deleted). Section headings +
  vertical rhythm (`gap-5` / `mt-5` / `mt-6`) are the separators.
- **Section horizontal padding removed** — content spans the full
  `main` gutter (`px-4` phone / `sm:px-6`): the lateral-space win the
  owner asked for.
- **Tabs:** the strip keeps ONE hairline (`border-b`) as its section
  line; the active tab is gold text with a 2px gold underline on that
  line — the folder-tab box (owner: "the bottom table/tabs gets an
  extra tab even") is gone. Tab panels: horizontal padding dropped,
  vertical kept.
- **Out of scope this iteration (kept as-is):** inner content frames —
  table scroll frames, the sky map frame, inputs/buttons, About modal,
  provenance cards, the wheel-caption rule.
- **Print: unaffected** — §7.8 already forces `#chart-wheel` and
  `[data-testid='data-tabs']` border/background/padding to none; those
  resets become no-ops.

## 8. Non-Goals (v1)

- Transits, secondary progressions, solar arcs (v2 candidate).
- Horary, electional, mundane techniques.
- Asteroids (Chiron, Vesta, …) — require additional ephemeris files (v2).
- Topocentric Moon / altitude corrections (model field reserved, §3.6).
- Geocoding provider integration inside the core **calculation** API (the Q8 Google Geocoding proxy lives in the FastAPI adapter layer only — core stays zero-web-dep, §6; ratified v1.1).
- Any symbolic zodiac (tropical 30°, sidereal ayanāṃśa) — *permanently excluded* by the accuracy doctrine; a "conventional signs" comparison view could only ever be an explicitly labeled educational extra (not v1).

---

## 9. Decision Log (formerly open questions — all resolved 2026-12-28)

> **All questions decided (2026-12-28):** Q1 = A (true constellation), Q2 = A (drop Whole Sign), Q3 = A (`domicile: none`), Q4 = **B (major aspects only)**, Q5 = **B** (10 planets + True Node + **Chiron**), Q6 = **A + dev-oracle note** (MIT stack: Skyfield + DE440, self-implemented houses, Chiron table from Horizons, swisseph as CI-only oracle), Q6b = **A** (constbnd.dat, B1875), Q7 = **A** (earlier offset + flag + UI warning), Q8 = **Google Geocoder first, manual/centroid fallback** (pending API key — see row). **Spec ready for approval review.**

| # | Question | Options | Recommendation |
|---|---|---|---|
| **Q1** | **"Sign" for off-ecliptic bodies.** Moon/Mercury/Pluto can sit in constellations the ecliptic never crosses (Serpens, Aquila…). What is their sign? | A) their **true** IAU constellation (all 88), wheel sector caveat shown · B) project to ecliptic and force one of the 13 | **DECIDED: A** — honesty over tidiness; wheel remains a Sun-path projection |
| **Q2** | **Whole Sign houses** under 13 constellations: "whole sign from Asc" is undefined when signs are unequal and 13, not 12. | A) drop Whole Sign; keep Placidus/Koch/Regiomontanus/Campanus + Equal · B) redefine as "whole constellation" → 13 houses (breaks 12-house scheme) · C) Equal only as convention-flagged fallback | **DECIDED: A** — revisit "constellation houses" as an experiment later |
| **Q3** | **Ophiuchus dignity/rulership.** No traditional domicile exists. | A) explicit `domicile: none` (honest) · B) assign Jupiter (some modern writers) · C) skip dignities in v1 | **DECIDED: A** — flag as absent, don't invent; table extensible |
| **Q4** | **Aspect set & orbs** (§3.5.3 proposal): major 5 with stated orbs + 3 minor? Orbs fixed or configurable? | A) majors + 3 minor, server-configurable · B) majors only · C) larger minor set (150, 135, 30, 45, 15…) | **DECIDED: B** — conjunction 8°, sextile 4°, square 6°, trine 6°, opposition 8°; orbs in API `meta`; minor aspects → v2 |
| **Q5** | **v1 bodies:** include True Node? Chiron? Part of Fortune? | A) 10 planets/luminaries + True Node · B) A + Chiron (needs asteroid file) · C) A + PoF (needs Sun/Moon + Asc formula choice — itself a convention) | **DECIDED: B** — **12 bodies** (10 planets/luminaries + True Node + Chiron) via vendored Horizons table; PoF → v2 |
| **Q6** | **Ephemeris engine + license posture** (findings in §5.1): Swiss Ephemeris is **AGPL/paid dual-license** and has Python 3.14 build risk; Skyfield+DE440 is MIT but requires self-implemented houses and a vendored Horizons-derived Chiron table. | A) **MIT stack:** Skyfield + DE440, implement houses, vendor Chiron table from Horizons · B) **AGPL stack:** pyswisseph + se-files (accept AGPL for the whole project) · C) Swiss Ephemeris **Professional License** (paid) if proprietary future is planned · D) MIT stack + swisseph as dev-only test oracle | **DECIDED: A + D's oracle arrangement** — DE440 > DE431 accuracy, permissive license, zero build risk; swisseph cross-checks us in CI only. *Revisit C if commercialization is ever intended.* |
| **Q6b** | **Boundary dataset source** (§5.1): | A) VizieR VI/49 via Bill Gray `constbnd.dat` (**B1875** rendition, rectilinear + known-error fix) · B) J2000 rendition (curved, more complex) · C) other transcription | **DECIDED: A** — simplest algorithm, documented provenance, official data |
| **Q7** | **DST-ambiguous local times** (§3.6): earlier offset (flagged) vs. ask-the-user via UI? | A) API resolves earlier + `ambiguous: true`; UI warns · B) API rejects ambiguous input | **DECIDED: A** — warning banner with one-click override to later offset |
| **Q8** | **Geocoding:** UI city search — provider API vs. offline dataset vs. manual coords? | A) **Google Geocoding API first** (needs key + billing; note Google ToS restricts caching results — geocoded places must not be persisted server-side beyond policy) · B) offline cities dataset · C) manual coords only | **DECIDED: A with fallback chain** — try Google Geocoder for address→lat/lon; UI always allows manual lat/lon entry and shows city-level centroid as fallback when geocoding fails/unavailable. Offline dataset remains a v1.1 option. *Blocked on: user-supplied Google Cloud API key (env var, never committed).* |
| **Q9** | **PDF export approach + content** (§7.8): how should chart printing/PDF work (formerly a v1 non-goal), and what does it contain? | A) print stylesheet + `window.print()` · B) client-side jsPDF + svg2pdf · C) server-side Playwright `POST /api/export/pdf` · D) Python (WeasyPrint/ReportLab) | **DECIDED: A** — browser print + `@media print` yields decent vector-quality PDF from the existing single-screen layout (print palette flip, `@page` A4, fixed repeating provenance footer, panels forced visible). Zero new deps; foundation reusable if C is ever wanted. **D rejected**: re-implements the wheel in Python → geometry drift. **Content: wheel + positions tables** (+ birth data + provenance footer; ingresses excluded). Chrome = reference renderer, owner verifies via print preview. |
| **Q10** | **Social preview (Open Graph)** — how should shared links look? | A) static branded card (1200×630) in `frontend/public/` · B) dynamic per-chart OG images (server-rendered) · C) no image, text-only card | **DECIDED: A** — B is impossible today (charts have no shareable URLs; server-rendering the wheel repeats Q9's rejected drift path), C looks lame. The card shows the **real ChartWheel** (screenshot of the actual component — the no-drift rule applies to OG art too), composed once at 1200×630, committed as PNG + regeneration script. Static tags in `index.html` (crawlers don't run JS) → **English copy only** (crawler metadata, exempt from en/pt-BR parity tests); `og:image` = absolute prod URL. |
| **Q11** | **Shareable chart links** — how do users share the exact chart they're looking at? | A) server-side `/<userhash>` short links (stored mapping) · B) anchor `#c=<token>` with client-side encoded payload · C) plain readable query params in the anchor | **DECIDED: B** — A rejected: requires server-side storage of birth records (violates the stateless/no-DB doctrine §10.1, GDPR-shaped liability, geocoder ToS) and "hash" implies one-way (impossible to reconstruct) — it would be a reversible encoding anyway. C rejected by owner: wants a compact opaque-looking token. **Payload v1:** bit-packed 14 bytes (mode flag, days-since-1550, minutes+seconds of day, µ-degree lat/lon int32, house-system enum, tz XOR utc-offset) + tz name as UTF-8 tail → **base64url** (`A-Za-z0-9-_`, ~40 chars) → `#c=<token>`. Anchor transport = **birth data never reaches any server log** (fragments aren't sent over HTTP; CF/gunicorn never see it). Version nibble for future migration; invalid/foreign tokens are ignored gracefully (defaults stay). |
| **Q12** | **Timezone field confusion** — users fill location and don't want to fill a timezone too; can the zone be derived from geocoded coordinates? | A) Google Time Zone API (2nd upstream call, billed) · B) offline lat/lng→zone lookup in backend · C) UX copy only, no derivation · D) drop tz from share payload & derive client-side | **DECIDED: B + derive-at-chart-time, field removed (v3, 2026-12-29)** — offline `tzfpy` (MIT code / ODbL data, polygons ship in the package = zero data maintenance). **The timezone block is gone from the form entirely** (owner: "i don't want it showing at all" — supersedes the v2 badge design of changelog 1.23): `birth.tz`/`utc_offset_seconds` both become optional-but-mutually-exclusive in contract 0.5.0, neither → backend derives the zone from lat/lon at chart time; resolver miss → 400 `timezone_unresolved` (en + pt-BR), never silent UTC. Zone visible only in Provenance. Geocode `time_zone` stays in contract, frontend no longer reads it. Input order amended: lat/lon below address search (§7.1). D rejected by owner after review (payload v1 keeps its tz tail — codec stays offline/pure; hydrated tz travels invisibly). A rejected: extra call + billing + failure mode for no accuracy gain (Google uses current boundaries too). Accuracy caveat + failure modes in §7.11. |
| **Q13** | **Sky view to teach "planet in a constellation"** — how do users *see* the solar plane and the 13 territories? | A) round planisphere (horizon rim, zenith center) · B) rectangular ecliptic-longitude strip · C) stick-figure pictures · D) animated sky | **DECIDED: B with IAU boundary territories (owner, 2026-12-31)** — projected in ecliptic coords the plane becomes the literal horizontal centerline; gold bands = the 13 territories it crosses, off-plane = stars + dim label. C rejected (folklore data, no IAU definition, license hunt); A rejected (teaches horizon, not plane); D rejected (owner: no star movement, static only). Full design: §7.14 — 3-way selection sync (wheel ↔ sky ↔ table), middle-section layout, drag-pan, print-hide, Yale BSC star catalog (new vendored data), planet tint + albedo-glow style, Moon geocentric footnote. Mockup: `docs/design/sky-strip-mockup.html`. |

---

## 10. Project Standards (tooling & delivery)

> Ratified as part of spec review. Principles: **container-first delivery** (the same image runs locally and in production), **uv for Python**, **Compose as the single image-management interface**, and a **minimal-but-solid frontend** (the maintainer is not a frontend specialist — tooling must be boring and default-heavy).

### 10.1 Repository layout & packaging (Heroku-friendly structure, Coolify deployment)

```text
astrolabio/
├── compose.yaml                # ← the one tool for build/run/test (§10.3)
├── .dockerignore               # build-context hygiene: no .env/LOCAL-REFS.md/*.bsp (§10.6/§10.7)
├── .env.example                # documented env vars; real .env never committed
├── .gitignore                  # (version control initialized by the project owner, not by the agent)
├── docs/
│   ├── SPEC.md                 # this document
│   └── DEPLOY.md               # Coolify settings: Dockerfile path, build target, port, health URL, env vars (§10.1)
├── backend/
│   ├── pyproject.toml          # uv project; dependency groups §10.2
│   ├── uv.lock                 # committed — reproducible builds
│   ├── .python-version         # pinned by uv (lives with the uv project)
│   ├── Dockerfile              # multi-stage: base → builder → prod | dev | test
│   ├── src/astrolabio/         # pure core + FastAPI adapter (§6)
│   ├── data/                   # vendored: constbnd.dat, de440.bsp, chiron table, star catalog, LICENSE, SHA256SUMS
│   ├── scripts/fetch_data.py   # dev/CI bootstrap only — never runs at app runtime
│   ├── scripts/fetch_stars.py  # star-catalog bootstrap/verify (§7.14-4) — build/CI only
│   ├── scripts/check_agpl.py   # prod-image AGPL containment assertion (§10.5-4)
│   ├── scripts/dev_entrypoint.sh # compose dev target: uvicorn --reload + Vite (§10.3)
│   └── tests/
└── frontend/
    ├── package.json            # engines pinned (Node LTS), scripts: dev/build/lint/typecheck/test/gen:api
    ├── src/                    # Vite + React + TS (§10.4)
    └── dist/                   # build output → copied into backend prod image
    (frontend is built inside the backend Dockerfile multi-stage — no separate image)
```

**Delivery model — DECIDED (v0.7): portable container core; Coolify is the primary deploy target; "Heroku-friendly" is a *structural constraint*, not a deployment path.**

- **App contract (platform-neutral):** the `Dockerfile` targets + `compose.yaml` + `$PORT` binding (listen `0.0.0.0`) + `/healthz` + env-var config + no local-disk assumptions. This contract is simultaneously (a) the Coolify build input and (b) the "Heroku-friendly structure" requirement — the image would run on Heroku/Fly/Railway/Cloud Run unchanged, but **no platform-specific files are committed for any of them** (no `heroku.yml`, no `Procfile`, no deploy scripts).
- **Coolify deploy path:** Coolify builds from git — pointing it at `backend/Dockerfile`, **build target `prod`**, exposing the app port and setting `/healthz` as the health check (all configured in the Coolify UI, nothing in the repo). The frontend is built inside that same Dockerfile (multi-stage) ⇒ one Coolify service, zero extra wiring.
- **No platform-specific hacks in app code:** no addons/local-disk/logplex assumptions; stdout logging; config strictly via env vars; stateless.
- Process command: `gunicorn` with `uvicorn` workers (graceful, production-grade; `uvicorn --reload` only in the `dev` target).
- A `/healthz` endpoint (no deps, constant-time) for health checks (Coolify, and Heroku-style release checks if ever needed).
- All ephemeris data **baked into the image** at build time — deterministic deploys, no post-deploy downloads, offline doctrine preserved.
- Implementation note: a short `docs/DEPLOY.md` records the exact Coolify settings (file path, target, port, health URL, required env vars) so the deploy is reproducible from documentation alone.

**AGPL boundary rule:** the `test` image target is the *only* place pyswisseph may appear. The `prod` target must never contain it (§3.2) — enforced by separate Dockerfile stages and a CI assertion (`pip check`-style test that the prod image cannot import `swisseph`).

### 10.2 Python tooling (uv)

- **uv** owns: Python version pin, dependency resolution, lockfile (`uv.lock` committed), virtualenv, command running.
- Dependency groups:
  - default/runtime: `fastapi`, `uvicorn`/`gunicorn`, `skyfield`, `pydantic`(+`pydantic-settings`) — nothing else.
  - `dev`: `ruff`, `mypy`, `pytest`, `pytest-cov`, `httpx` (FastAPI TestClient), `openapi-typescript` coordination.
  - `oracle`: `pyswisseph` — **test-only, never in prod image** (§10.1).
- Standard commands (documented in README; CI runs the frozen/`--check` variants):
  - `uv sync --group dev` · `uv run ruff check .` · `uv run ruff format .` · `uv run mypy src` · `uv run pytest`
- Lint/format: **ruff** only (replaces flake8/isort/black). Type checking: **mypy** on `src/` (moderate strictness — `disallow_untyped_defs` on, ecosystem pragmatism over pedantry).
- Tests: **pytest**; accuracy tests (§4) gated behind the `oracle` group and marked (`@pytest.mark.oracle`) so the default suite runs without AGPL deps.

### 10.3 Compose as the image-management tooling

Single `compose.yaml`, three services via **profiles** — every workflow is `docker compose --profile X up`:

| Profile | Service | Target | Purpose |
|---|---|---|---|
| *(default)* | `web` | `prod` | Build & run the production image locally (port `$PORT` mapping, `.env` via `env_file`) — byte-identical to what Coolify builds |
| `dev` | `app-dev` | `dev` | Backend `uvicorn --reload` + Vite dev server (HMR), source bind-mounted, named volumes for `uv`/`npm` caches |
| `test` | `test` | `test` | Full suite incl. `oracle` group — the AGPL boundary is enforced by image target, not discipline |

- Images tagged `astrolabio/web:<git-sha-or-latest>`; `docker compose build` is the only build command anyone needs to remember.
- No docker-compose v1 syntax; Compose Specification (`compose.yaml`).
- `depends_on` + healthcheck for ordering; frontend dev server proxies `/api` to the backend (§10.4).

### 10.4 Frontend standards (pragmatic defaults — no bikeshedding)

The goal: **boring, overwhelmingly-documented tooling** so AI assistance and any future contributor immediately works well.

- **Stack: Vite + React + TypeScript.**
  - Vite = fastest zero-config-ish dev server; React = the largest ecosystem and the best AI-assistant coverage; TS catches API-shape mistakes at compile time.
  - No state library in v1 (React context/props suffice). **CSS: Tailwind CSS (DECIDED v0.6)** — pragmatic for a maintainer who is not a frontend specialist: consistent spacing/typography defaults, no design-system authoring burden; the chart-wheel SVG itself stays hand-authored (Tailwind covers chrome/layout, not wheel geometry).
  - React **function components + hooks only**; no class components, no Redux, no Next.js (we are not an SSR app — FastAPI serves static files).
- **API types are generated, never hand-written:** `npm run gen:api` runs `openapi-typescript` against the hand-authored contract `backend/openapi.yaml` → `src/api/schema.ts` (never against FastAPI's generated schema — §6.1-14). CI fails if generated types are stale. This is the contract between §6 backend and UI.
- **Quality gates (lightweight):** ESLint (typescript-eslint + react-hooks rules, *default configs*) + Prettier; `tsc --noEmit` typecheck; **Vitest** only for pure logic (wheel geometry, orb math, date/label formatting) — component smoke tests with Testing Library; **no E2E in v1** (Playwright is a v2 candidate).
- **Dev/prod request symmetry:** in dev, Vite proxies `/api` → backend; in prod the built `dist/` is served by FastAPI (SPA fallback) ⇒ **same-origin, zero CORS configuration in production** (CORS exists only for the dev proxy edge case, restricted to localhost).
- Pinned Node LTS via `engines` + `.nvmrc` (single source: `.nvmrc`, mirrored in `package.json`).

### 10.5 Quality gates & CI (**implemented 2026-12-30** — `.github/workflows/ci.yml`, live on every push to main and every PR against it)

Pipeline (GitHub Actions or equivalent), all runnable locally via compose `test` profile:
1. `ruff check` + `ruff format --check` + `mypy`
2. `pytest` (default suite) and `pytest -m oracle` (separate job — downloads `.se1` files, never ships them)
3. frontend: `lint` + `typecheck` + `test` + `build` + `format:check` + `gen:api` freshness check
4. `docker build` of **all three** targets (`prod` first, then `dev`, `test`) + **AGPL-containment assertion** (prod image must fail `import swisseph`)

### 10.6 Secrets & data integrity

- Secrets (Google Geocoder key) via env vars only; `.env.example` documents the runtime variables; `.env` git-ignored.
- Vendored data carries a `SHA256SUMS` manifest verified at build; provenance citations in `data/LICENSE` (§5).
- `scripts/fetch_data.py` and `scripts/fetch_stars.py` are the *only* network-touching data tools, run manually and at image build (`fetch_data.py` also in CI) — never by the running app.

### 10.7 Google Cloud integration — Geocoder proxy (Q8, specified 2026-12-29)

**Scope: exactly one GCP API, one env var, one proxy endpoint.** No other GCP service is used anywhere in the project (no GCP auth in app, no Cloud SQL, no secret manager — secrets are env vars, §10.6).

| Item | Decision |
|---|---|
| GCP project | Owned by the project owner; id recorded in `docs/GCP.md` once created |
| API | **Geocoding API** (`geocoding.googleapis.com`) enabled on that project. *Note: Google requires billing enabled on the project for Maps Platform APIs* |
| Key | Server-side only: **`GOOGLE_GEOCODER_API_KEY`** env var. `.env` git-ignored; `.env.example` documents it. Never in frontend code, never in images, never in logs or API responses (contract: "detail text never leaks key/quota internals") |
| Endpoint | `GET /api/geocode` per contract (v0.3.0+) — lives in the **FastAPI adapter only**; the calculation core stays zero-web-dep (§6/§8) |
| Google ToS | Geocoding results must **not** be cached or persisted: v1 does **no** caching at all (every request → Google), no result storage, no analytics on results. In-process token-bucket rate limit (e.g. 10 rps) protects the paid key |
| Error mapping | No match → 200, empty `results`. Upstream error/timeout (5 s) **or missing key** → 502 `upstream_unavailable` (contract enum — no schema change; UI falls back to manual entry either way) |
| Fallback chain | Geocoder absent/failing → **manual lat/lon always available** (Q8, §7); offline city-centroid dataset remains a v1.1 option |
| Activation | Ships behind the interface from day one; endpoint is non-functional until the key exists (Q8 was never a spec blocker) |
| Runbook | `docs/GCP.md` — auth, project, API enablement, key creation, restrictions, verification |
| **Identifier hygiene (owner hard rule, 2026-12-29)** | **No GCP/account identifier may ever enter tracked files or git history** — project id/number, billing account ids, key uid, authed email. They live only in the gitignored root `LOCAL-REFS.md` (and `.env` for the key value); `docs/GCP.md` uses redacted placeholders. The `guard` agent BLOCKs staged content matching any value from `LOCAL-REFS.md` (§11.1). |

---

### 10.8 Bug register (human-found bugs only)

`docs/BUGS.md` records **only bugs found by the project owner in manual
testing/usage** — numbered rows with symptom, root cause, short fix
description, and status. Agent-found issues never go there (they live in the
SPEC changelog/escalations, §11.2). Owner reports → coordinator routes the fix
→ owner verifies → status updated. History is append-only.

### 10.9 Release process — tag-gated production deploys (DECIDED 2026-12-29)

**Production deploys happen only for version tags, never for `main`
pushes.** Owner convention: tags are `vM.M` (e.g. `v1.0`, `v1.1`).

Flow: `git tag v1.2 && git push origin v1.2` → GitHub Actions
(`.github/workflows/deploy.yml`, triggers on `push: tags: v*`, job
declares `environment: AstrolabioSecrets`) → local step: resolve the
tag to its commit sha (`git ls-remote`, peel `^{}` for annotated tags,
no checkout) → **two calls** through the
gates: `PATCH /api/v1/applications/<uuid>` setting `git_commit_sha=<sha>`
(Write ability; Coolify's deploy API has **no git-ref parameter** —
`uuid`+`tag` are mutually exclusive and `tag` means a Coolify resource
*label*, verified in v4.7.13 source; the commit is **snapshotted into
the deployment queue synchronously during the POST** and the build
checks it out after `git clone -b main`) →
`POST /api/v1/deploy?uuid=<uuid>` (Deploy ability) → Coolify builds
**that exact commit** → prod.

**`git_branch` stays `main` forever — releases never move it**
(incident 2027-01-01, changelog 1.43): Coolify matches PR-webhook
previews with `where('git_branch', base_branch)` (v4.7.13
`Webhook/Github.php`), so the old `git_branch=<tag>` flow left the app
on the tag after every release and the **next PR's preview webhook was
silently dropped** (HTTP 200, "nothing to do" — bit PR #10 after v3.1;
recovered by restoring `main` + close/reopen). A post-deploy branch
restore was rejected: `git_branch` is read at *build* time, so it would
race the queued job (and deployment-status polling to avoid the race is
WAF-blocked). The commit pin is race-free by construction and persists
between releases (a panel redeploy rebuilds the last release; the next
release overwrites it); PR previews pass their own head sha explicitly
and are unaffected. The WAF allows these two requests (plus GitHub's PR-webhook POST for previews, §10.10 — three patterns total, DEPLOY §8). `main` pushes do nothing
(the old push-to-deploy webhook is disabled/removed).

**Why GitHub can reach a LAN-only Coolify:** the call traverses a
Cloudflare Tunnel route (`<HOOK_HOST>` → loopback panel port; real hostname gitignored in `LOCAL-REFS.md`, never committed)
gated by **three independent controls**: (1) a Cloudflare Access
self-hosted application with a **service-token-only** policy (no human
login exists on this host — not even for the owner; browsers always get
403), (2) a **WAF custom rule** allowing the two release requests (`POST /api/v1/deploy` + `PATCH /api/v1/applications/<uuid>`) plus GitHub's PR-webhook POST (§10.10) and
blocking everything else at the edge (Coolify unreachable and
un-fingerprintable from the internet), (3) the Coolify API token
itself. **No remote panel access, ever** — the panel stays LAN/SSH-local;
the hook reaches it over host loopback via cloudflared (empirically
proven by the app's own route). The hostname is a non-dictionary
`<HOOK_HOST>` recorded only in gitignored `LOCAL-REFS.md` (CT logs are
public — management planes must not be discoverable).

**Credential inventory (names only; values live in GitHub
Secrets/variables + Coolify + Cloudflare, never in the repo — stored in
the GitHub **environment `AstrolabioSecrets`**; the workflow declares
`environment:`, so environment-scoped credentials are the ones read):**

| Where | Name | Purpose |
|---|---|---|
| GH secret | `COOLIFY_URL` | `https://<HOOK_HOST>` (value from `LOCAL-REFS.md`) |
| GH secret | `COOLIFY_API_TOKEN` | Coolify API token, **Deploy + Write** abilities (Write for the commit-PATCH; resource-scoped to the app) |
| GH secret | `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET` | Access service token (CI) |
| GH variable | `COOLIFY_APP_UUID` | target application UUID |

Setup steps, failure modes and rollback (redeploy a previous tag via the
same API/UI) are documented in `docs/DEPLOY.md` §8. Future: pre-tag CI
gates (§10.5 pipeline) can be added as a prerequisite job in the same
workflow.

### 10.10 Dev previews — Coolify native preview deployments (owner, 2027-01-01)

**v2 replaces the fixed-slot model the same day it shipped** (v1: single dev
app + `deploy-dev.yml` + `COOLIFY_DEV_APP_UUID` — merged in PR #1, then the
v4.7.13 source spike confirmed native previews are FEASIBLE-WITH-CAVEATS:
trigger, URL, lifecycle and noindex are all Coolify-native). One app, no
duplication, no drift (owner's reasoning: *"both apps are production apps"*).

- **Flow:** PR opened/`synchronize`/`reopened` → GitHub **repository webhook**
  (`pull_request` events, HMAC secret — no GitHub App needed) → Coolify's
  manual-webhook endpoint → preview deployment of the PR head on the **same
  prod app** → **`dev-{{pr_id}}.samamba.dev`** (URL template). One label
  under the apex is a hard constraint: Cloudflare Universal SSL covers only
  `samamba.dev` + `*.samamba.dev` — two-level preview hosts get no
  certificate (TLS handshake failure, proven 2027-01-01). DNS = **exact
  per-PR record created/deleted by `.github/workflows/preview-dns.yml`**
  via CF API (owner rejected wildcard DNS as too exposed); tunnel side =
  owner-edited wildcard route `*.samamba.dev` (inert unless DNS points at
  it). Owner eyeballs it on the phone →
  **merge/close → Coolify auto-cleans** the preview (containers, volumes,
  networks). Pushes to `main` deploy nothing; tags → prod unchanged (§10.9).
- **Noindex is native:** Coolify sends `X-Robots-Tag: noindex, nofollow` on every
  preview domain (`docker.php` label generation) — no edge transform rule.
- **No GitHub App:** manual repository webhook only ⇒ no auto PR comments —
  the coordinator posts the preview URL in the PR body. **`watch_paths` must
  stay unset** (without a GitHub App the file list is `[]` ⇒ every preview
  would be skipped). `[skip ci]`/`[skip cd]` in the PR title skips preview.
- **Preview env:** previews use the separate *Preview Deployment Environment
  Variables* group — seed `GOOGLE_GEOCODER_API_KEY` (the production-value
  fallback activates only when ≥1 preview runtime var exists). Host port
  mappings never apply to previews; prod container/network/domain untouched.
- **Retired with v1:** `.github/workflows/deploy-dev.yml`, variable
  `COOLIFY_DEV_APP_UUID`, the dev Coolify app (deleted after first green
  preview), the exact dev tunnel route (removed 2027-01-01), the planned WAF
  dev-PATCH clause and the dev noindex transform rule (**never applied** —
  Tofu revised pre-apply; CF-12 keeps only the typo correction), and
  `provision-coolify-dev.sh` (git history keeps its lessons).
- **Known caveats (v4.7.13):** #13038 (close-while-server-down can leak a
  preview — manual `DELETE …/previews/{id}`), #13103 (no auto DNS — we use
  the wildcard tunnel route), #9064 (no max-concurrent cap — close PRs
  promptly on the single server), no PR-comment integration without the
  GitHub App.

- **`main` protection (owner decision 2027-01-01):** PR + the four CI
  checks required, `enforce_admins` (owner included), no force-push, no
  deletions. Direct pushes to `main` end with this section; **tags stay
  direct** (releases remain owner-only, §10.9 untouched).
- **Setup: EXECUTED 2027-01-01** (owner delegated the clicks; coordinator
  did them via API — full record in `docs/DEV-ENV-PLAN.md` "Cutover
  executed"): webhook secret + GitHub repo webhook (Pull requests) ✓ ·
  Preview Deployments enabled (Repository members only) ✓ · URL template
  `dev-{{pr_id}}.samamba.dev` ✓ · repo secret `CF_API_TOKEN` (DNS:Edit) ✓
  · preview env group seeded ✓ · dev app deleted after first green
  preview ✓.
- **Verification: PASSED 2027-01-01** — test PR cycle: preview resolved at
  `https://dev-<pr>.samamba.dev` with `X-Robots-Tag: noindex, nofollow`,
  prod untouched, merge → DNS record **and** preview container both
  auto-destroyed (observed on PRs #4/#5).


## 11. Agentic Development Workflow (OpenCode orchestration)

> Ratified 2026-12-29. This session is the **coordinator**: it owns sequencing, milestone reporting to the user, and escalation; subagents own execution. All subagents run in OpenCode (`mode: subagent`), configured as Markdown files in `.opencode/agents/`.

### 11.1 Agent roster & model tiers

Tiers are assigned by **capability per responsibility**, not price. **Model IDs follow the active provider** — when the workspace provider changes (e.g. free tier → OpenCode Go, 2026-12-29), all nine `model:` fields are re-mapped to equivalent tiers on the new provider (the tier assignments below reflect the OpenCode Go catalog).

| Agent | Responsibility | Model (OpenCode Go) | Edit permissions |
|---|---|---|---|
| `architect` | Drafts & refactors the API contract from SPEC §6; sole initial contract author | `muse-ember-1.1#max` | Contract files + docs only; **denied** app code |
| `backend-dev` | Implements `backend/**` modules against the contract | `deepseek-v4.1-flash#high` | `backend/**` only; **denied** `frontend/**` and contract files |
| `backend-test` | Writes/runs pytest suites (incl. `oracle`-marked tests), coverage reports | `deepseek-v4.1-flash-fast#low` | `backend/tests/**` only; shell allowed (pytest, uv) |
| `frontend-dev` | Implements `frontend/**` against generated types | `deepseek-v4.1-flash#high` | `frontend/**` only; **denied** `backend/**` and contract files |
| `frontend-test` | lint + `tsc --noEmit` + vitest, component smoke tests | `hy4-flash#none` | Frontend test files only; shell allowed (npm scripts) |
| `guard` | **Read-only** pre-commit safety check: deny-list/secrets/PII scan, data & LFS policy, full gate suite, AGPL containment, `gen:api` freshness (added 2026-12-29) | `deepseek-v4.1-flash-fast#low` | **Denied all edits** and all spawns; read-only shell (`git status/diff`, gates, hashing) |
| `engineer` | Breaks contract impasses: refactors `openapi.yaml`, defines migration for both sides, cross-cutting fixes | `muse-ember-1.1#max` | Broad edit across backend + frontend + contract (only agent besides `architect` touching the contract) |
| `pr-evaluator` | **Read-only PR judge** (§11.6): runs gates, SPEC compliance, standards sweep, code review; posts `ACCEPT`/`REQUEST-CHANGES` as GitHub PR reviews on every head | `muse-ember-1.1#max` | **Denied all edits**; subagents allowed as verification helpers only (never fixers) |
| `pr-responder` | **PR iteration orchestrator** (§11.6): fetches owner/evaluator PR comments, classifies `[FIX · QUESTION · DESIGN · REJECT]`, dispatches dev/test agents, posts round summaries | `deepseek-v4.1-flash#high` | **Denied all edits** (dispatch-only); subagents allowed (devs + tests) |

**Tier rationale:** a bad contract multiplies across both sides ⇒ architecture and impasse-resolution get the strongest model; app code needs solid-but-not-frontier capability; test authoring/execution is the most mechanical and benefits most from speed.

### 11.2 Contract-first protocol

1. **Draft:** `architect` produces `backend/openapi.yaml` (machine source of truth; semantic notes as yaml comments — no companion MD, DECIDED) from SPEC §6. Coordinator reviews with the user before it becomes binding.
2. **Parallel build:** `backend-dev` implements endpoints against it; `frontend-dev` runs `npm run gen:api` (openapi-typescript → `src/api/schema.ts`) and builds against the generated types. Types are **derived, never hand-written** (§10.4).
3. **Impasse:** a dev subagent hits a disagreement or an uncovered requirement → escalates to the coordinator → coordinator spawns `engineer` with both sides' positions → `engineer` refactors `openapi.yaml` → both devs re-sync (backend: FastAPI routes follow; frontend: regenerate types). Contract changes are **always** engineer/architect-authored, never side-loaded by a dev.
4. **Gate:** `backend-test` / `frontend-test` must pass before a milestone is reported to the user.

### 11.3 Spawn topology

- Coordinator spawns `architect` first, then `backend-dev` and `frontend-dev` in parallel.
- **Devs may spawn their own test agents** for inner loops (DECIDED — subagent depth allows this; `subagent_depth` in config). Escalations and cross-side work still go through the coordinator.
- `engineer` is spawned only by the coordinator (never by a dev — it would be self-dealing on the contract).
- **Session/model stickiness (lesson 2026-12-29):** follow-up messages to a session created *before* a provider/model switch keep the old model (and its exhausted quota). After any provider change, **respawn fresh sessions** with a self-contained brief instead of resuming old ones.

### 11.4 Configuration artifacts (**created 2026-12-29 upon §11 approval**; `pr-evaluator`/`pr-responder` added 2027-01-01, §11.6)

```text
.opencode/
├── opencode.jsonc            # subagent_depth, default model, agent registry
└── agents/
    ├── architect.md
    ├── backend-dev.md
    ├── backend-test.md
    ├── frontend-dev.md
    ├── frontend-test.md
    ├── engineer.md
    ├── guard.md               # read-only pre-commit check (§11.1)
    ├── pr-evaluator.md        # read-only PR judge (§11.6)
    └── pr-responder.md        # PR iteration orchestrator (§11.6)
```

Frontmatter per agent: `description`, `mode: subagent`, `model`, `permissions` (edit/shell allow-deny per §11.1), `steps`, `color`. System prompt (body) references SPEC sections by number so agents read the authoritative source.

### 11.5 Codebase memory protocol (added 2026-12-29)

All agents (and the coordinator) use the **codebase-memory-mcp** knowledge graph as their primary code-navigation channel:

- **Index first, read second:** confirm/refresh the index at session start (`list_projects`/`index_status`, `index_repository` if missing); navigate via `search_graph` → `get_code_snippet` → `trace_path` instead of reading whole files.
- **Reindex eagerly:** indexing is cheap and quick — every agent reindexes after each unit of work it completes, as often as needed. A fresh index beats a stale reference.
- **Coverage honesty:** `check_index_coverage` before negative/exhaustive claims; read/grep fallback for anything outside graph coverage (configs, literals, uncommitted new code); if MCP is unavailable in a session, agents must say so rather than fake indexed evidence.
- Rationale: subagent sessions start with fresh context — graph lookups cost far fewer tokens than re-reading source, and eager reindexing keeps parallel agents consistent with each other's changes.

### 11.6 PR evaluation protocol (added 2027-01-01)

Two roles gate every pull request alongside the coordinator. **All PR-stage
communication happens as GitHub PR comments** (owner decision: traceability —
the PR is the single source of truth; chat relays are conveniences, the PR
comments are the record).

- **Loop:** coordinator creates branch → push → `gh pr create` (body: change
  summary + SPEC refs) → `pr-evaluator` reviews the head → posts
  `ACCEPT` or `REQUEST-CHANGES` (itemized `severity · file:line · fix`) →
  every PR head gets a Coolify preview deployment at `dev-<pr>.samamba.dev`
  (exact record from preview-dns.yml) in parallel (§10.10 — preview gates visibility, ACCEPT gates quality) → owner comments from the GitHub
  app → coordinator spawns `pr-responder` → it classifies and dispatches the
  crew → fixes land on the branch → push → evaluator re-reviews → repeat
  until `ACCEPT` + owner satisfied → owner approves/merges → the preview is
  auto-cleaned and `main` advances silently until the next tag (§10.10/§10.9). **Merge method = squash** (owner
  rule 2027-01-01): one PR = one feature story = **one commit** on `main`
  (repo settings enforce it: merge-commit and rebase disabled). The PR
  body is the story; the squash commit carries it.
- **Evaluator:** read-only judge (own model tier), fixes nothing, merges
  nothing, judges no UX taste (owner's domain); may spawn verification
  helpers only, never fixers; re-evaluates every head and verifies previous
  findings were actually fixed.
- **Responder:** dispatch-only (cheaper tier — judgment is classification,
  not design); never edits code itself, never exceeds comment scope;
  `[DESIGN]` comments **escalate to the coordinator** (SPEC amendment first);
  posts one round-summary comment per iteration.
- **`main` is protected** (PR + CI required — owner included; direct pushes
  to `main` end with this protocol). Tags stay direct (releases remain the
  owner's alone). Previews ride Coolify's native preview deployments (§10.10).


- **Deadlock rule (owner, 2027-01-01):** evaluator and responder must
  never force convergence — if the same finding survives two rounds, the
  readings contradict, or intent is ambiguous, **both post their
  positions as PR comments (`VERDICT: ESCALATE` / `ESCALATE`) and wait.**
  No blind paths: the owner decides.
---

## 12. Change Log

| Ver. | Date | Change |
|---|---|---|
| 0.1 | 2026-12-28 | Initial draft for review: accuracy doctrine, frames, constellation layer, ingresses, chart layer, API/UI drafts, open questions Q1–Q8. |
| 0.2 | 2026-12-28 | Q1, Q2, Q3, Q5 decided (true constellations; no Whole Sign; Ophiuchus `domicile: none`; bodies = 10 planets + True Node + Chiron). §5.1 added: verified license/accuracy/data findings for ephemeris engines and boundary sources; Q6 expanded into Q6/Q6b. |
| 0.3 | 2026-12-28 | **Q6 = MIT stack (Skyfield + DE440, self-implemented houses, swisseph dev-oracle only); Q6b = constbnd B1875.** Propagated: §1.3 doctrine, §3.1 frame rule (precess-to-B1875 + north-ray test), §3.2 engine table, §3.5 houses self-implemented, §4 oracle direction reversed (swisseph cross-checks us), §5 data table (DE440 span verified 1549–2650 from JPL), §6 module layout (`houses.py`, `chiron.py`). |
| 0.4 | 2026-12-28 | Q4 = **major aspects only**; Q7 = **earlier offset + `ambiguous` flag + UI warning**; Q8 = **Google Geocoder first** with manual/centroid fallback (blocked on API key). §9 converted to a full Decision Log — **all questions resolved; spec ready for approval review.** |
| 0.5 | 2026-12-28 | **§10 Project Standards added:** container-first Heroku delivery (container stack, `$PORT`, env-var config, data baked into image), multi-stage Dockerfile with **AGPL-containment enforcement** (pyswisseph only in `test` target), uv dependency groups, Compose profiles (`web`/`dev`/`test`) as the single image interface, frontend standards (Vite + React + TS, generated API types, plain CSS, no state lib), quality gates & secrets policy. Change Log renumbered to §11. |
| 0.6 | 2026-12-29 | **Coupling review:** Heroku model revised to *portable core + thin adapter* — **zero Heroku files in the repo**; deploy via Heroku Container Registry from one CI job/`scripts/deploy_heroku.sh` (no `heroku.yml`, no `Procfile`; git-push route documented as optional alternative). Frontend: **Tailwind CSS accepted** (v1). Version control initialization owned by the project owner. |
| 0.7 | 2026-12-29 | **Deploy target corrected: Coolify, not Heroku.** Heroku-friendliness retained as a *structural constraint* ($PORT, stateless, env-config, `/healthz`, data baked in) — satisfied automatically by the portable container core. No deploy scripts committed; Coolify configures `backend/Dockerfile` / target `prod` / port / health URL via its UI, recorded in `docs/DEPLOY.md`. `scripts/deploy_heroku.sh` removed from the tree. |
| 0.8 | 2026-12-29 | **§11 Agentic Development Workflow added:** six subagents (architect, backend/frontend dev+test, engineer) with capability-tiered model assignments, permission boundaries (devs can't touch each other's trees or the contract), contract-first protocol (`openapi.yaml` as sole source of truth, engineer-only refactors), spawn topology (devs may spawn their own test agents; engineer spawned only by coordinator). Change Log renumbered to §12. |
| 0.9 | 2026-12-29 | **§7 UI ratified:** single-screen wheel-centric layout (no routing), dark observatory theme, hover tooltips + table-row⇄wheel linking (no zoom in v1), About/Method view + inline deviation annotations (educational layer), **i18n via react-i18next with JSON resource files** (en + pt-BR in v1, key-parity test), accessibility floor (table = text equivalent of wheel). Agent config files created (§11.4). |
| **1.0** | 2026-12-29 | **SPEC APPROVED** — implementation authorized. Kickoff: architect drafts `backend/openapi.yaml` (§11.2); data acquisition (constbnd.dat, DE440, Chiron table) proceeds in parallel. |
| **1.1** | 2026-12-29 | **Contract-first review corrections:** §2 "13" enumeration fixed — **Scorpius added** (verified: the ecliptic crosses 13 constellations = 12 traditional + Ophiuchus); body count corrected to **12** (§3.5.5, §4, Q5); Chiron table **vendored** (10,812 monthly points, `SHA256SUMS` pinned) with verified coverage **1600–2500** → explicit null outside (§5); §8 geocoding non-goal reconciled (proxy = adapter layer); **§6.1 contract ratifications** added (12 items: tz XOR, DST flag split, vocab, identifiers, meta exemptions, defaults, contract extras). Data bootstrap `scripts/fetch_data.py` implemented (§5, §10.6). |
| **1.2** | 2026-12-29 | **§10.7 Google Cloud integration specified** + `docs/GCP.md` runbook + `.env.example`. Executed: GCP project `<id redacted>` created, Geocoding API enabled (catalog id `geocoding-backend.googleapis.com`), key `astrolabio-geocoder` created (API-restricted) and stored in local `.env`. **Open:** billing account closed — key returns `REQUEST_DENIED` until owner attaches an open billing account (§10.7). Frontend milestone 1 completed (all gates green, 85 tests). |
| **1.3** | 2026-12-29 | **Backend milestone 1 completed** (120 tests + 10 oracle, all gates green; 2026 transit dates match published IAU values, oracle ≤0.7″). **Coordinator decisions on its 5 escalated gaps:** (1) supported years **1550–2649** (kernel ends 2650-01-25 — measured); (2) `fetch_data.py` JD-label bug fixed + `chiron.csv` regenerated with true-JD labels; (3) Chiron table tail extended to 2500-12-31; (4) `meta.delta_t` = TT−UT1 wording (contract); (5) Skyfield `Time.P`/`Time.N` pitfall documented (§5.1). Contract bump to 0.3.0 routed to architect. |
| **1.4** | 2026-12-29 | **Gap fixes landed:** contract **0.3.0** (parsed + frontend types regenerated); `chiron.csv` regenerated — 10,813 rows, true-JD(0h) labels, tail extended to 2500-12-31, SHA re-pinned; `JD_LABEL_CORRECTION` removed; year bound **1550–2649** enforced end-to-end; all backend gates green (120 + 10 oracle). §11.3 gains the session/model-stickiness rule (respawn after provider switches). **Milestone 2 opened:** FastAPI adapter + remaining core (backend), live data-swap (frontend). |
| **1.5** | 2026-12-29 | **Frontend milestone 2 complete** (live data-swap, outage states, 121 tests, all gates green). Its contract review caught the mechanically-renumbered **edge-null defect** (Capricornus-2649 → correct: **Sagittarius-2649**, next ingress Capricornus ~Jan 20 2650 beyond supported coverage) → contract **0.3.1** (parsed, types regenerated), SPEC §6.1-1 corrected to match. |
| **1.6** | 2026-12-29 | **§11.5 Codebase memory protocol:** all six agent prompts gain mandatory codebase-memory-mcp usage (index at session start, `search_graph`/`get_code_snippet`/`trace_path` before file reads, **reindex after every unit of work**, `check_index_coverage` before negative claims, honest fallback when MCP is absent). |
| **1.7** | 2026-12-29 | **Backend milestone 2 complete** (core: ingresses/houses/aspects/dignities/birth/chart + FastAPI adapter; **199 tests + 27 oracle**, all gates green; oracle: ingress ≤60 s on 91/91, houses worst 0.048′ vs 0.5′ budget, equinox ~3 s). Its review corrected two SPEC prose errors (§4: equinox is λ=0 in **Pisces**, not "ingress into Aries"; §3.4: durations dominated by real constellation spans, not perihelion ordering) and ratified two behaviors (§6.1-13 polar Porphyry fallback; §6.1-14 FastAPI `/openapi.json` ≠ contract — `gen:api` reads the hand-authored yaml only). |
| **1.8** | 2026-12-29 | **`guard` agent added** (§11.1/§11.4): read-only pre-commit safety checker — deny-list + secrets/PII scan, data/LFS policy (unlisted >10 MB → owner decision; de440.bsp must stay excluded), full gate suite, AGPL containment, `gen:api` freshness, runtime-network audit. Trigger: coordinator before "ready to commit" milestones + on demand; no git hooks (git remains fully owner-operated). |
| **1.9** | 2026-12-29 | **§10.8 Bug register:** `docs/BUGS.md` created — append-only log of **human-found bugs only** (number, symptom, root cause, short fix, status); agent-found issues stay in changelog/escalations. Geocoder verified live end-to-end (billing attached; `docs/GCP.md` checklist complete except Coolify env var). |
| **1.10** | 2026-12-29 | **First release engineering pass:** BUG #1 fixed (`{{year}}` interpolation, + latent `{{min}}/{{max}}`, class-wide guards, 124 frontend tests). **Git initialized** — owner explicitly delegated local VCS to the coordinator (reversing §10.1 owner-only rule; `git push` remains denied in `opencode.jsonc`). `.gitignore` expanded (Python/uv + Node defaults + data exclusions), `README.md` added (playful+instructive), SPEC status header synced to v1.9, GCP.md billing/key ids redacted per owner. **`guard` pre-commit verdict: READY (0 BLOCK)** → root commit `3809b1d` (113 files). |
| **1.11** | 2026-12-29 | **GCP project id/number redacted** from all tracked files (owner decision — earlier redaction scope was too narrow). Root commit rewritten (amend + reflog expire + object prune): safe because no remote existed and nothing was ever pushed; the identifiers no longer exist anywhere in `.git`. |
| **1.12** | 2026-12-29 | **Identifier hygiene hard rule (§10.7):** gitignored root `LOCAL-REFS.md` created as the single home for GCP/account identifiers (project, billing accounts, key uid, authed email); SPEC/GCP.md carry only redacted placeholders; `guard` gains a BLOCK check that greps staged content against every `LOCAL-REFS.md` value + billing-id/`AIza` patterns. |
| **1.13** | 2026-12-29 | **Q9 decided: PDF export = print stylesheet (Approach A)** — new §7.8 specifies the print layout (palette flip, A4 geometry, forced-visible panels, repeating provenance footer, wheel+positions content, Chrome as reference renderer); Python approach rejected for wheel-drift. Formerly a §7/§8 non-goal → now scoped v2 work. |
| **1.14** | 2026-12-29 | **Q9 delivered — print/PDF shipped** (§7.8): print button, `@media print` stylesheet (A4, palette flip, fixed provenance footer, all panels forced visible), PrintChrome components, en+pt-BR keys; verified via generated PDFs (3 A4 pages, both locales); +9 tests → 134. **BUG #1 fixed** (i18next missing interpolation vars ×2 + all-keys guard test) and **BUG #2 fixed** (Ophiuchus: owner ruled no special treatment — all emphasis removed, uniform-styling invariant in tests) — #2 owner-verified, #1 pending. Spec-drift review items from guard cleared (status header, non-goals wording). |
| **1.15** | 2026-12-29 | **Milestone 3 complete — container delivery (§10.1/§10.3):** `backend/Dockerfile` (multi-stage `uv-bin`/`frontend-builder`/`data` → `base` → `builder` → `prod`\|`dev`\|`test`; frontend built inside; DE440 fetched+SHA-verified at build in an early cached layer; prod re-verifies offline and asserts `import swisseph` fails; non-root, gunicorn+uvicorn workers on `0.0.0.0:$PORT`, `/healthz` HEALTHCHECK), root `compose.yaml` (profiles `web`/`app-dev`/`test`), root `.dockerignore` (excludes `.env`/`LOCAL-REFS.md`/`*.bsp`), `backend/data/LICENSE` (provenance: constbnd no-license fact + CDS terms, NAIF DE440 rules, Horizons query params), `docs/DEPLOY.md` (Coolify runbook + measured RSS 82.7 MB @1 worker / 141.4 MB @2), `backend/scripts/check_agpl.py` (AGPL containment assertion). Verified on Podman+Compose: prod up, SPA served, chart 200, **offline (`--network=none`) pass**, test profile 226 (199+27 oracle), dev profile smoke, host gates green. Tree fix: `.python-version` documented at `backend/` (uv convention), `.dockerignore` added. |
| **1.16** | 2026-12-29 | **First production deploy — site live at https://astrolabio.samamba.dev** (owner's Proxmox/Coolify + Cloudflare Tunnel, zone samamba.dev; zero open ports, origin IP hidden). Full chain verified end-to-end (SPA, healthz, capabilities, live geocoder, chart w/ DE440 in prod image); geocoder key runtime-only (build-arg warning fixed). Edge hardening: Always-Use-HTTPS + HSTS 180 d + nosniff; accepted residuals recorded. Owner-authorized penetration test: **no exploitable findings** (traversal/input/CORS/host-header/rate-limit all pass); 1,700-req load test → 0 failures, ~21–22 charts/s single-worker ceiling. DEPLOY.md §7 = live settings record. |
| **1.17** | 2026-12-29 | **Q10 decided: social preview = static branded OG card** — new §7.9 specifies the 1200×630 card (screenshot of the real ChartWheel, no redrawn geometry), required `<meta>` tags in `frontend/index.html` with absolute `og:image` URL, English-only crawler metadata (exempt from i18n parity), PNG-header size/weight test invariants. Dynamic per-chart OG rejected (no shareable chart URLs; server-rendered wheel = Q9's rejected drift path). |
| **1.18** | 2026-12-29 | **Q11 decided: shareable chart links = anchor + bit-packed token (SPEC §7.10)** — `#c=<base64url>` payload v1 (14/18-byte bit-pack: date/time to the second, µ-degree coords, house system, tz XOR offset per §6.1); server-side `/<userhash>` rejected (stateless/no-DB doctrine, 'hash' is one-way anyway); anchor chosen so birth data never reaches CF/gunicorn logs. Share button (i18n ×2) + hash hydration of the existing first-load compute. Frontend-only, contract unchanged. |
| **1.19** | 2026-12-29 | **Release process decided: tag-gated prod deploys (SPEC §10.9)** — `main` pushes never deploy; version tags (`vM.M`) trigger `.github/workflows/deploy.yml` → Coolify `POST /api/v1/deploy?uuid&tag` through a Cloudflare Access-gated tunnel route (service-token headers) so LAN-only Coolify gains a CI path without binding a public port; push-to-deploy webhook retired. Credential inventory (names only) in §10.9, setup runbook + failure modes in DEPLOY.md §8. |
| **1.20** | 2026-12-29 | **Release credentials moved to GitHub environment `AstrolabioSecrets`** (owner decision) — the workflow job now declares `environment: AstrolabioSecrets`; secrets/variables live environment-scoped (renamed from an accidentally-created environment). DEPLOY §8 step 5 updated. No code/behavior change beyond credential scope. |
| **1.21** | 2026-12-29 | **Release pipeline corrected after first live failure (400):** v4.7.13 source verified — Coolify's deploy API has no git-ref parameter (`uuid`+`tag` mutually exclusive; `tag` = resource label), so the workflow now **PATCHes `git_branch` to the tag** (token abilities widened to Deploy+Write) then **POSTs uuid-only**; WAF widened to exactly those two requests (host-scoped, exact paths); `--fail-with-body` added so API error bodies surface (the blind spot that hid the 400 message); tag format validated `vM.M` pre-flight. DEPLOY §8 nav/paths corrected to actual v4.7.13 UI (Zero Trust → Access controls; zone → Security rules; Keys & Tokens → API Tokens; Settings → Advanced API access; policy action `Service Auth`). |
| **1.22** | 2026-12-29 | **Q12 decided (§7.11): timezone derivation from geocoded coordinates** — users don't want to fill a timezone after filling a location (owner-reported). Backend gains offline `tzfpy` lookup (MIT code, ODbL boundary data — polygons bundled in the package, zero data maintenance); `GET /api/geocode` results gain `time_zone: string|null` (additive contract bump); picking a result **prefills the visible, editable** tz field; `POST /api/chart` and the **share codec untouched** (owner: payload v1 keeps its tz tail). Rejected: Google Time Zone API (extra billed call, same current-boundary accuracy), client-side derivation. Accuracy caveat (modern boundaries for historical births) + null-fallback documented in §7.11. |
| **1.23** | 2026-12-29 | **Q12 UX amended (owner): opinionated timezone — derived zone is hidden, not editable.** A geocode pick with a zone now replaces the tz input with a **read-only badge** (no override anywhere — wrong-border edge case accepted as user-unfixable, recourse = edit coordinates or report); the input shows only when no zone is derived (null/miss, manual coords, geocoder-down, post-pick coordinate edit → badge reverts). Supersedes 1.22's "prefills the visible, editable field". Contract/backend/share codec unchanged (still 0.4.0). Frontend-only + i18n keys if needed. §7.11 + Q12 updated. |
| **1.24** | 2026-12-29 | **Q12 v3 (owner): timezone block removed from the form entirely — zone derived at chart time.** Supersedes the 1.23 badge design: no IANA input, no offset input, no mode selector, ever; zone visible only in Provenance. Contract 0.4.0 → **0.5.0**: `birth.tz`/`utc_offset_seconds` optional-but-mutually-exclusive, neither → backend derives from lat/lon (tzfpy resolver), resolver miss → 400 **`timezone_unresolved`** (en + pt-BR, never silent UTC). Geocode `time_zone` field stays, frontend stops reading it. Share codec untouched (payload v1 tz travels in hidden state). §7.1 input order amended: **lat/lon directly below address search**. §7.11 rewritten v3, Q12 row updated. |
| **1.25** | 2026-12-30 | **§10.5 implemented — CI pipeline (`.github/workflows/ci.yml`)** (owner: "full test run for every main push"). Four jobs, no secrets: **backend** (ruff check/format, mypy, pytest — uv 0.12.10 pinned to the Dockerfile, sha256-pinned data fetch + cache), **oracle** (`pytest -m oracle` with `--group oracle`, the only place AGPL pyswisseph installs; `.se1` downloaded at test time), **frontend** (lint/typecheck/test/build/format:check + `gen:api` freshness gate), **image** (all three Dockerfile targets — prod first with the `check_agpl.py` containment probe, then dev, then test — buildx with GHA layer cache, so Dockerfile breaks surface on push, not at release; owner decision: "build our docker image"). Triggers: push to main + PRs to main; concurrency cancels stale runs; `permissions: contents: read`. §10.5 heading updated (repo has been under VC since 1.15). |
| **1.26** | 2026-12-30 | **Screen footer gains a feedback line (§7.1 element 7, owner request):** humorous bug-report call-to-action linking to GitHub Issues (`github.com/SamambaMan/astrolabio/issues`, new tab, noopener). Owner-chosen copy in both locales — en: "Mercury retrograde is not an excuse…" / pt-BR: "Mercúrio retrógrado não é desculpa…" (new i18n keys, parity). Lives inside the existing `data-print="hide"` footer (print unaffected). §7 ASCII diagram reconciled (removed stale `tz` field, input order per §7.1). Frontend-only, contract unchanged. |
| **1.27** | 2026-12-30 | **Crawler/agent access files (§7.12, owner request):** new `frontend/public/robots.txt` (wildcard Allow, zero Disallow, explicit AI-crawler groups incl. `Google-Extended` — incident: in-browser Gemini reported `URL_FETCH_STATUS_GOOGLE_EXTENDED_OPT_OUT`, root cause = Cloudflare AI-scraper blocking, allowed by owner in CF dashboard; origin robots.txt was never at fault) and `frontend/public/llms.txt` (llmstxt.org format pointing at `/openapi.json` + `/docs` + endpoints, English-only crawler metadata per §7.9 parity exemption). CORS stays off and prerendering/SSR rejected (both owner decisions). Post-deploy: CF cache purge + verify origin copy wins over the edge-served default robots.txt. Frontend-only, contract unchanged. |
| **1.28** | 2026-12-30 | **Static landing copy (§7.13, owner decision — "the page needs rendering"):** measured HTML shell = **0 indexable words**; all rich copy sat behind a modal click in the JS bundle. New committed Vite `transformIndexHtml` plugin injects the pitch (`about.title` as h1 + `about.intro`) from `en.json` into `index.html` at build — single source, injected copy == rendered copy by construction, English-only (§7.9 exemption). App keeps the prose in the existing `data-print="hide"` footer (already in both locales → no new i18n keys; header brand was already `<h1>`, unchanged). Adds `public/sitemap.xml` (one loc, no lastmod) + `Sitemap:` line in robots.txt (§7.12 test inverts to require both). Prerender/SSR stay rejected (§7.12-4 amended). Charts remain non-crawlable (§7.10). Search Console verification = owner follow-up. Frontend-only, contract unchanged. |
| **1.29** | 2026-12-31 | **Sky strip (§7.14, Q13, owner):** new middle-section view — ecliptic-longitude strip (lambda wrap, beta ±40°) with the plane as centerline, IAU boundary territories (gold 13 + dim off-plane figures), bodies from existing chart data (tinted discs, albedo glow, Moon fixed 16px), new vendored **Yale BSC mag ≤5** star catalog (§5, chiron.csv playbook: fetch script + SHA256SUMS + LICENSE), epoch-rotated via §3.3 machinery. **3-way selection sync** (wheel ↔ sky ↔ table; click persistent, hover local-only). Layout: three sections (form+wheel / sky / tabs). Manual drag-pan only, static snapshot, Moon geocentric footnote, `data-print="hide"`. Style source: committed `docs/design/sky-strip-mockup.html` (owner-reviewed iterations: star glow halved, planet tints + albedo glow, Moon detached). Contract change (architect) + new i18n keys. |
| **1.30** | 2026-12-31 | **Sky strip v2.1 fixes (§7.14 amendments, owner live feedback):** (a) **zodiac stick lines in** — §7.14-2 amended: 13 signs get figure lines, our own name-keyed rendition in `src/sky/zodiacLines.ts` resolved against the vendored BSC (no third-party dataset; missing names drop segments; lines clickable → constellation selection); off-plane lines stay excluded. (b) **phone selection fix** (§7.14-12): invisible r16 hit circles on bodies + drag-suppress threshold 4→10px — tap jitter was swallowing planet/Sun clicks (bands survived by size). Frontend-only, contract unchanged. |
| **1.31** | 2026-12-31 | **Sky strip v2.2 (§7.14-13, owner live feedback):** density — render only zodiac figure-endpoint stars (field carpet dropped); wrap bug — figure lines now unwrap segment endpoints as a pair inside the viewport clip (false full-width lines across the strip eliminated; property-tested invariant: no line spans more than its true angular length, incl. seam + pan cases). Frontend-only, contract unchanged. |
| **1.32** | 2026-12-31 | **Sky strip v2.3 (§7.14-14, owner):** (a) ⓘ info button on the strip header → inline 5-bullet "how to read this" panel (en + pt-BR, print-hidden with the strip); (b) **auto share-anchor** — every successful chart writes `#c=<token>` via `replaceState` (reuses §7.10 codec + `shareValuesFromChart`; `share.ts` untouched/frozen) so refresh re-hydrates the chart; fragments still never reach the server. Frontend-only, contract unchanged. |
| **1.33** | 2027-01-01 | **Sky strip v2.4 (§7.14-15, owner):** selection display decluttered — tooltip boxes removed for bodies and constellations (tap-emulated hover was covering the map); selected constellation renders NO label (gold band = legend); selected body renders only its name as plain text at the strip's bottom-left; star hover tooltip (name + mag) kept. Frontend-only, contract unchanged. |
| **1.34** | 2027-01-01 | **§11.6 PR evaluation protocol (owner):** two new crew roles — `pr-evaluator` (read-only judge, `muse-ember-1.1#max`, posts ACCEPT/REQUEST-CHANGES as gh PR reviews, may spawn verification helpers only) and `pr-responder` (dispatch-only orchestrator, `deepseek-v4.1-flash#high`, classifies owner comments [FIX/QUESTION/DESIGN/REJECT] and spawns the crew, DESIGN escalates). **All PR-stage communication = PR comments** (traceability). Roster 6→8. Pairs with protected `main` (PR + CI required, owner included) and the dev preview domain `dev-astrolabio.samamba.dev` (deploy machinery = next). |
| **1.35** | 2027-01-01 | **§10.10 dev preview domain (owner):** fixed single dev slot `dev-astrolabio.samamba.dev`, latest-PR-wins — new `.github/workflows/deploy-dev.yml` (PR events + main pushes → PATCH dev app branch → deploy; same 2-call pattern + `AstrolabioSecrets` + new `COOLIFY_DEV_APP_UUID` var; global concurrency cancel-in-progress; fork PRs rejected). **`main` protected:** PR + 4 CI checks required, enforce_admins, no force-push (owner included; tags stay direct). Owner dashboard steps: create dev Coolify app + uuid var, WAF PATCH-path += dev uuid, dev-host noindex transform rule, tunnel route. Preview-before-merge pairs with §11.6 evaluator/responder loop. |
| **1.36** | 2027-01-01 | **§11.6 deadlock rule (owner):** evaluator + responder must not take blind paths — unresolved disagreement (same finding twice, contradictory readings, ambiguous intent) → both post `ESCALATE` comments with positions + SPEC evidence and await the owner decision. Agent files updated accordingly. |
| **1.37** | 2027-01-01 | **Squash-only merges (owner, standing rule):** every PR merges as ONE commit — one PR = one feature story; PR body carries the narrative. Enforced in repo settings (merge-commit + rebase disabled). Recorded in §11.6 loop; applies to coordinator merges going forward (PR #1 predated the rule — stays as-is). |
| **1.38** | 2027-01-01 | **§10.10 v2 — Coolify native preview deployments (owner; spike-verified on v4.7.13 source, FEASIBLE-WITH-CAVEATS):** the fixed-slot model (v1, shipped in PR #1 hours earlier) is retired — same app for previews + prod, per-PR URL `{{pr_id}}.dev-astrolabio.samamba.dev` via wildcard tunnel route (owner-created; exact dev route removed), repository webhook trigger (no GitHub App), auto-cleanup on merge/close, Coolify-native preview noindex. Removed: `deploy-dev.yml`, `COOLIFY_DEV_APP_UUID`, provision script, dev app (post-cutover), planned WAF dev clause + noindex transform (never applied — Tofu revised pre-apply, CF-12 keeps typo fix only). Owner setup checklist in §10.10; caveats #13038/#13103/#9064 recorded. |
| **1.39** | 2027-01-01 | **WAF Gate 2 reactivated (owner: "closed again, open given our patterns alone"):** CF-12 `enabled=true` via Tofu — three surviving patterns on the hook host (release deploy POST, prod app PATCH, GitHub PR webhook POST for §10.10 previews), typo'd 25th uuid char corrected. Live-probed: console+API GETs → edge 403; webhook 200; patterns reach origin; public site + previews untouched. the management-plane hostname (LOCAL-REFS-only) stays owner-closed 503. Side effects recorded: admin API reads via hook host now blocked (panel UI/pipeline logs instead); forensic restore of `data.cloudflare_zone` dropped by commit 1ef0a20 (CI lacks a Tofu-validate job — candidate gap). |
| **1.40** | 2027-01-01 | **Flow diagram + §10.10 truth-alignment:** new `docs/DEPLOY.md` §0 — Mermaid chart of the whole dev/CI/CD/deploy flow (every trigger, every player; hygiene-checked: public hostnames + product names only). SPEC §10.10/§11.6 corrected to the FINAL preview shape after the TLS lesson: `dev-{{pr_id}}.samamba.dev` (one label = Universal SSL covers it), exact per-PR DNS via `preview-dns.yml` (wildcard DNS rejected by owner), tunnel wildcard route owner-edited. Historical changelog rows 1.34/1.35/1.38 keep the superseded designs on record. |
| **1.41** | 2027-01-01 | **Sky strip v2.5 (§7.14-15 amendment, owner):** star tooltip box removed — the last box over the strip (tap on phone dropped a 240px panel over the map). Star tap/hover now renders `name · magnitude` as plain text at the bottom-left corner, stacking above the selected body name when both show. Frontend-only (SkyStrip + tests + en/pt-BR unchanged keys reuse), contract unchanged. |
| **1.42** | 2027-01-01 | **Borderless sections (§7.15, owner design iteration):** the four page sections (form, wheel, sky strip, tabs) lose their card frame — border/radius/bg/shadow gone, section horizontal padding gone (content spans the full `main` gutter; lateral-space win on the phone). Titles + vertical rhythm separate sections ("markdown reading" feel). Tab strip keeps one hairline; active tab = gold text + 2px gold underline (folder-tab box removed). No restructure; inner content frames (tables, map, inputs, modal, provenance) untouched; print unaffected (§7.8 already strips section chrome). `cardClass` deleted. Frontend-only, contract unchanged. |
| **1.43** | 2027-01-02 | **Release pipeline stops moving `git_branch` (§10.9 fix, incident):** every release PATCHed `git_branch=<tag>` and never restored it, so after v3.1 the app sat on `v3.1` — Coolify matches PR-webhook previews with `where('git_branch', base_branch)`, so PR #10's webhook matched zero apps and was **silently dropped** (HTTP 200 "nothing to do"; preview 503 for ~25 min, found by the owner's preview-link question; recovered by restoring `main` + close/reopen, source-verified in Coolify v4.7.13 `Webhook/Github.php`). Fix: `deploy.yml` resolves the tag → commit sha locally (`git ls-remote` peel `^{}`, no checkout) and PATCHes `git_commit_sha` instead — race-free because the commit is snapshotted into the queue synchronously during the POST, while `git_branch` is read at build time (a post-deploy branch restore would race the job; status polling to avoid that is WAF-blocked). `git_branch` now stays `main` forever → webhook matching cannot break again; previews unaffected (they pass their head sha explicitly — observed in queue rows). No WAF/infra change (PATCH pattern is path+method scoped). Side effect: distinct shas per release remove the false "already queued for this commit" dedup that `commit='HEAD'` caused across concurrent releases. |
