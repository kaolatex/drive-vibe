# Phase 1 — Repository Analysis & Vertical Slice Plan

## 1. Git & Reference Baseline
- **Branch:** `feature/bangsaen-world` (branched cleanly from production `main` at `7e215f0`)
- **Production untouched:** `main` and `https://drivevibe.pages.dev` are untouched.
- **Reference docs found:** `docs/drive-vibe-world-bible.md` and `docs/drive-vibe-bangsaen-v02.json` (used as design guidance, not surveyed geometry).

## 2. Coordinate Systems & Anchor Cross-Check
| System | Origin (WGS84) | Axes | Units |
| --- | --- | --- | --- |
| Existing `bangsaen.json` | `13.2832, 100.9145` | `+X = East`, `+Z = South`, `-Z = North` | meters (`111320 * cos(lat0)`) |
| Reference `bangsaen-v02.json` | `13.283286, 100.915066` | `+X = East`, `+Z = South` | approx meters |

Cross-check results (projected into `bangsaen.json` local space):
- **B01 (วงเวียนบางแสน ref):** `mapLocal = (61.32, -9.57)` vs actual OSM roundabout ring center **`(130.27, -69.97)`** → delta **`91.7 m`**! We **must** continue using the verified OSM roundabout geometry `(130.27, -69.97)`, not raw `B01`.
- **Elevation:** Not surveyed in either source; playable ground stays flat at `y = 0.000` (with minor Z-fighting prevention strata down to `y = -0.10`).

## 3. Current Map Pipeline Audit
- **Loader:** `src/world/WorldManager.ts` fetches `/assets/maps/bangsaen.json` (`585.2 KB`, 1,990 roads, 2,309 buildings, 200 POIs, 1 coastline, 1 beach, 5 waters, 2 commercial zones, 18 leisure zones).
- **Road & Beach Geometry:** `src/world/OsmMapBuilder.ts` builds mitered ribbon geometries with metric `RepeatWrapping` UVs:
  - Bangsaen Roundabout ring (`154464422`, `1320610147`) stays asphalt.
  - Road `694840182` transitions cleanly from asphalt to interlocking brick pavers at `[87.3, -65.4]`.
  - Lower Bangsaen beachfront road (`154652978`, `บางแสนสาย 1`) uses warm grey interlocking brick pavers (`beachfrontPaver`) + red-grey coastal promenade walkway (`coastalPromenade`).
- **Hero Landmark:** `src/world/BangsaenLandmark.ts` loads `bangsaen-roundabout.glb` (`943 KB`, Blender 5.3 sculpted) at `(130.27, 0, -69.97)`.
- **Materials & Textures:** `src/world/WorldMaterials.ts` uses Poly Haven CC0 1K asphalt PBR, Draco-compressed `beach_001.glb` (`279 KB`, 1K WebP PBR sand maps), procedural feathered shoreline foam, GLSL moiré-free coastal ocean shader (`CoastalWaterShader.ts`), and 4 procedural coastal shophouse facade atlases.
- **Physics & Controls:** `src/systems/VehiclePhysics.ts`, `src/core/Input.ts`, `src/core/Camera.ts`, and `src/entities/Vehicle.ts` are cleanly decoupled — **no physics/control overhaul needed**.

## 4. Key Gaps Identified for Bangsaen Vertical Slice (500 m)
The 500 m slice from the roundabout corner `(70.8, -54.0)` south along `บางแสนสาย 1` (`154652978`) to `(358.71, 379.41)` (`520.5 m` centerline) currently looks somewhat generic/boxy from driver eye level because:
1. **Street-level Thai roadside details are missing** — no black-and-white Thai curbs at the beachfront edge, no concrete sidewalk benches, no sea-facing view-corridor rhythm, no Thai street signage ("ถนนบางแสนสาย 1", "หาดบางแสน"), no beachfront utility/bollard details, no concrete drainage grates/curb ramps.
2. **Shophouses look like single rectangular boxes** — while they have good 2D facade textures, they lack physical 3D projecting awnings, fascia depth, varied roof forms, and foreground cafe/stall silhouettes along the 500 m vertical slice.
3. **Beachfront atmosphere needs richer storytelling** — beach umbrella clusters should preserve a clear **sea view corridor** from the driver camera (matching World Bible §5 Rule 5), with coastal benches facing the ocean, subtle promenade bollards, and clear separation between the Thai town frontage and the sandy beach.
4. **iPad Safari Performance:**
   - Currently `palm-tree.glb` (`MAX_PALM_INSTANCES = 2200`) and `bangsaen-beach-umbrella.glb` (`MAX_UMBRELLA_INSTANCES = 2400`) both have `castShadow = true` across the entire 3 km coast, which wastes shadow-map fill rate on iPad GPUs!
   - `OsmCoastalShophouses_Style1..4` have `castShadow = true` on ~2,300+ boxes city-wide.
   - `Scene.ts` runs `samples: 4` MSAA `HalfFloatType` `EffectComposer` with `2048×2048` shadows even on touch devices / iPad Safari by default.

## 5. Blosm / Blender Offline Pipeline Assessment
- Blender 5.3.0 is installed at `C:\Program Files\Blender Foundation\Blender 5.3\blender.exe`; Blosm add-on is not installed yet (and is not required for this vertical slice).
- **Best role:** Offline hero-chunk authoring tool (exporting sculpted landmarks like `bangsaen-roundabout.glb`, hero shophouse modules, and chunked GLBs compressed with WebP + Draco). It cannot invent missing OSM tags or surveyed elevations automatically.

## 6. Vertical Slice Plan (Phase 2 & 3)
Build a **separate, modular, opt-in/default-enabled vertical slice module** (`src/world/BangsaenVerticalSlice.ts`) mounted around the Bangsaen Roundabout + 520 m of `บางแสนสาย 1` (`id: 154652978`, pts `0..11` reversed from `[70.8, -54.0]` to `[358.71, 379.41]`):
- **Thai Coastal Street Kit (all `InstancedMesh` — minimal draw calls!):**
  - Black-and-white / red-white Thai roadside **curbs & promenade bollards** (`InstancedMesh`)
  - **Sea-facing concrete park benches** along the Bangsaen seaside promenade (leaving view corridors clear!)
  - **Thai road & beachfront signs** (crisp canvas-textured signs: `ถนนบางแสนสาย 1`, `หาดบางแสน · BANGSAEN BEACH`, `เขตลดความเร็ว 40`)
  - **Thai roadside shop awnings & roof parapets** projected in 3D along the inland shopfront edge of the 500 m slice so buildings read with real depth from driver eye level (NOT plain flat boxes!)
  - **Beachfront life details** (low white coastal guardrail/posts separating the paver promenade from the sand + trash/recycling bins & lifeguard/beach zone marker posts)
- **Performance Optimization (Phase 3 — iPad Safari):**
  - Disable shadow casting on far/dense props beyond what matters for driver-eye-level grounding (e.g., tune `castShadow` strictly on hero meshes, keep `receiveShadow` on road/promenade).
  - Auto-select `med` graphics profile (`1024` shadow map, `maxPixelRatio: 1.35`) on touch/iPad devices (`pointer: coarse`) while keeping `high` on desktop, and guard MSAA render-target sample count on mobile WebKit so Safari never runs out of VRAM.
  - Distance-aware culling / clean `dispose()` of every geometry, material, texture, and instanced mesh.
