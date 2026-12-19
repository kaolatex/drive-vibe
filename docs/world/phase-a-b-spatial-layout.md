# Phase A & B (Rev.3) — Bangsaen Spatial Layout Blueprint

**Status:** Revised per owner feedback (`?1`, `?2`). Ready for Phase C (3D) approval.
**Branch:** `feature/bangsaen-world` (production `main` untouched).
**Diagram:** `docs/world/bangsaen-spatial-layout-2d.png`

## Revisions Applied in Rev.3
1. **`?1` (All 3 Car Connections Verified at Roundabout):**
   - Explicitly connected BOTH real OSM Khao Sam Muk ramps (`154464421` exit ramp `[106.7, -74.0] → [93.2, -108.2]` and `694840183` return ramp `[93.2, -108.2] → [120.4, -89.3]`) in **RED** directly to the roundabout ring.
   - All 3 car routes (`BUU ⇄ Roundabout`, `Roundabout ⇄ Wonnapha Paver`, `Roundabout ⇄ Khao Sam Muk`) are continuous and unobstructed; bollards sit **strictly across the Blue pedestrian entry** outside both car trajectories.
2. **`?2` (Adaptive Per-Station Cross-Section — Zero Overflow Past Coastline):**
   - Fixed central walking lane = **`6.0 m`** everywhere; surrounding bands adapt smoothly to each station's real perpendicular OSM distance `W(i)`:
     - **Near Roundabout (`W = 73.3 m`):** `Palms 14.8 m` + `Stall E 5.5 m` + **`Walk 6.0 m`** + `Stall W 5.5 m` + `Palms 12.9 m` + `Sand 28.6 m` = **`73.3 m` exact**
     - **Mid Corridor (`W = 65.4 m`):** `Palms 13.1 m` + `Stall E 5.0 m` + **`Walk 6.0 m`** + `Stall W 5.0 m` + `Palms 11.2 m` + `Sand 25.0 m` = **`65.4 m` exact**
3. **`?3–?4` (Approved Provisional Structure):**
   - Hatched `TRANSITION ZONE` (`Sand → Seawall/Rock`) and separated `PARKING / PLAZA` vs `SHOP FRONTAGE` retained as provisional (unlocked dimensions pending real-site confirmation).
