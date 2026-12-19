# Phase A & B — Bangsaen Spatial Layout Reconstruction (2D Blueprint)

**Status:** Awaiting owner confirmation before Phase C (3D reconstruction).
**Branch:** `feature/bangsaen-world` (production `main` untouched).
**Diagram:** `docs/world/bangsaen-spatial-layout-2d.png`

## Phase A — Audit: Current OSM vs Owner Sketch
| Sketch Element | OSM Way(s) | Current Issue Found |
| --- | --- | --- |
| **White (จาก ม.บูรพา เข้าวงเวียน)** | `154463462`, `472743062` (`ถนนลงหาดบางแสน`, dual oneway) | Good alignment; needs clean plaza/commercial frontage behind roundabout (`?4`). |
| **White (วงเวียน → โค้งอิฐตัวหนอนไปหาดวอนนภา)** | `694840182` (connector) + `154652978` (`บางแสนสาย 1` south) | Currently shares the same wide sandy beach + umbrella cluster as Bangsaen Beach; needs **seawall + coastal rock armor** distinct from Bangsaen. |
| **Red (ทางออกรถยนต์ไปเขาสามมุข)** | `154464421`, `694840183` → `36817678` (`ถนนบางแสนสาย 1` NW, `13.6 m` wide) | Sits **`72–105 m` inland** from OSM coastline; currently lacked explicit physical separation from the **Blue pedestrian beach promenade**. |
| **Blue (ทางเดินลงหาดบางแสน — คนเดินเท่านั้น)** | *Not a separate OSM car road* (occupies the wide coastal strip west of `36817678`) | Not yet modeled as a dedicated car-free pedestrian corridor with supported Som Tum/seafood stalls and an open central walkway. |
| **Green (แนวต้นมะพร้าว)** | Two coastal strips west of `36817678` (median + seaward edge) & narrow edge along Wonnapha | Currently scattered uniformly; must be grouped into the 2 sketch-defined belts + organic spacing. |
| **Floating Awnings Bug** | `BangsaenVerticalSlice.ts` (`SliceShopAwnings_1..3`) | Placed at fixed `halfRoadW + 2.85` without checking building behind -> caused floating awnings. Will remove/anchor to building facades & add vertical support poles in Phase C. |

## Phase B — 2D Zone Separation (Non-Overlapping)
1. **ROAD (`White`):** `ถนนลงหาดบางแสน` (from BUU) → Roundabout ring → `694840182` curve → `154652978` interlocking brick paver boulevard to Wonnapha (open to cars & large vehicles, zero encroaching awnings/stalls).
2. **ROAD (`Red`):** Khao Sam Muk exit (`36817678`), strictly separated from pedestrian beach walk by the Green coconut palm median.
3. **PEDESTRIAN (`Blue`):** Car-free Bangsaen Beach Walk running NW west of the Green median (`~18 m` corridor: stall zones flanking an unobstructed `~6 m` central walking lane).
4. **VEGETATION (`Green`):** Two natural coconut palm belts (median separating Red road from Blue walkway + seaward palm belt bordering sand), plus narrow coastal palm pockets along Wonnapha.
5. **COMMERCIAL (`Amber`):** Roadside restaurants, bars, hotels & shophouses along the inland (East) side of Wonnapha road and directly behind the roundabout (`?4`).
6. **SAND (`Gold`):** Wide Bangsaen golden sand beach with umbrellas & deck chairs (ONLY on Bangsaen Beach, west of seaward palms).
7. **ROCK / SEAWALL (`Slate`):** Wonnapha concrete seawall barrier + coastal rock armor along the seaward side of the brick paver road.
8. **WATER (`Teal`):** Gulf of Thailand.

## Points Needing Owner Confirmation Before Phase C (3D)
- **`?1`:** Exact bollard/gate line blocking cars from entering the Blue pedestrian walkway near `(70.8, -54.0)`.
- **`?2`:** Target widths for the Blue pedestrian walkway (`~18 m` proposed) and Green coconut palm median (`~21 m` proposed) west of `36817678`.
- **`?3`:** Exact latitude/Z transition where Bangsaen Beach sand switches to Wonnapha Beach's seawall & rock armor.
- **`?4`:** Depth/shape of the east-side commercial plaza & parking area directly behind the roundabout (McDonald's / Click Cafe / Rabbit zone).
