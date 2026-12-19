# Phase A & B (Rev.2) — Bangsaen Spatial Layout Blueprint

**Status:** Revised per owner feedback (`?1–?4`). Awaiting final sign-off before Phase C (3D).
**Branch:** `feature/bangsaen-world` (production `main` untouched).
**Diagram:** `docs/world/bangsaen-spatial-layout-2d.png`

## Revisions Applied (`?1–?4`)
1. **`?1` (Car Turn vs Bollards):** Vehicle turning path (`ถนนลงหาดบางแสน` → Roundabout → Wonnapha brick paver curve) is defined FIRST. Bollards are placed **strictly along the Blue pedestrian entry edge**, completely outside the vehicle turning envelope so cars and large vehicles turn toward Wonnapha unobstructed.
2. **`?2` (Measured OSM Widths, Provisional Bands):** Real perpendicular distance from western edge of `36817678` (Khao Sam Muk Red Road) to OSM coastline:
   - Near roundabout (`39.3, -173.0`): **`73.3 m`**
   - Mid corridor (`-120.6, -365.2`): **`65.4 m`**
   - Cross-section (East → West, provisional except `6.0 m` clear walk lane):
     `Red Rd (13.6m)` → `Green Palm Median (~16m*)` → `Blue Stalls E (~6m*)` → **`Open Walk (6.0m)`** → `Blue Stalls W (~6m*)` → `Green Seaward Palms (~12m*)` → `Golden Sand (~26m*)` → `Gulf of Thailand`.
3. **`?3` (Sand → Seawall/Rock Transition):** Replaced hard cut at `z ≈ -54` with a hatched **`TRANSITION ZONE` (`z = -54..+185`)** pending confirmation of the exact switch point.
4. **`?4` (Split Parking vs Shop Frontage):** East side behind the roundabout is now split into two distinct polygons with no locked `55 m` depth:
   - **`PARKING / PLAZA`** (front open lot adjacent to roundabout approach road)
   - **`SHOP FRONTAGE`** (commercial restaurants/cafes set behind the parking lot)
