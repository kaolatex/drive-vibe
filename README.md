# Drive Vibe

> **Open-World Browser Driving & Drift Sandbox** — Three.js + TypeScript + Vite
>
> **Current Version:** `v0.2.0 — ALPINE HORIZON` (DEC 2026)

**Drive Vibe** คือเกมขับรถ/ดริฟต์ 3D บนเว็บเบราว์เซอร์ที่เน้นฟีลลิ่งการขับขี่แบบ Simcade, งานภาพบรรยากาศแบบ Vibe Lighting และความลื่นไหลทั้งบน **PC** และ **iPad / มือถือ** รองรับการสลับรถ/มอเตอร์ไซค์ แผนที่ Open World ระบบเสียงแยกส่วน และการใช้สมาร์ทโฟนเป็นจอยพวงมาลัยไร้สายผ่าน WebRTC

---

## รายละเอียดเกม (Game Features)

### แผนที่ (Maps)
| Map | Status | รายละเอียด |
| :--- | :--- | :--- |
| **ALPINE PASS** (`alpine-pass`) | `LIVE` | แผนที่หลัก Open World หุบเขาแอลป์ปิดล้อม 360° (~14.1 กม.) พร้อมทะเลสาบสีเทอร์ควอยซ์ (`THREE.Water`), สะพานโค้ง 120m, อุโมงค์เจาะภูเขา 185m, หมู่บ้านชาเลต์ 32 หลัง, ลานจอดชมวิวกรวด 3 จุด, Guardrail collision และ Minimap แบบคลิก Teleport |
| **BANGSAEN COAST** (`bangsaen-coast`) | `IN DEV` | แผนที่ชายหาดบางแสน (อยู่ระหว่างรีเมกกราฟิกและโมเดลชุดใหม่ ยังสามารถเข้าลองขับได้) |

### ยานพาหนะ (Vehicles)
| Vehicle | Category | Drive | หมายเหตุ |
| :--- | :--- | :--- | :--- |
| **R35 NISMO** (`awd-gtr-r35`) | AWD Twin-Turbo V6 | `AWD` | โมเดล `.glb` + ชุดเสียง `gtr-*.wav` ครบ |
| **BMW S1000RR** (`bike-bmw-s1000rr`) | 999cc I4 Superbike | `RWD` | ฟิสิกส์ 2 ล้อ พร้อมเอียงตัวตามแรงเหวี่ยงเข้าโค้ง + เสียง `s1000rr-*.wav` |
| **S15 SPEC-R** (`default-jdm-coupe`) | RWD Turbo Coupe | `RWD` | ใช้ placeholder box + procedural synth fallback ชั่วคราวระหว่างรอไฟล์ asset |

### ระบบควบคุม (Controls)
- **Keyboard (PC):** `W/A/S/D` หรือ Arrow Keys ขับ/เลี้ยว · `Space` Handbrake · `C` สลับมุมกล้อง · `M` ขยาย Minimap/Teleport · `F`/`Tab` Admin Free-Cam · `ESC` เปิด/ปิด Settings หรือปิด Pop-up
- **Mobile Touch GUI:** ปุ่มบังคับแนวนอนสำหรับ iPhone/iPad พร้อม Sliding Steer, คันเร่ง/เบรก, Handbrake และ Safe-Area layout
- **Phone Joystick (Beta):** เปิดจาก **Settings → Controls** แล้วสแกน QR Code ด้วยมือถือ (`?mode=controller&room=XXXX`) เพื่อใช้โหมด Analog Touch หรือ Gyroscope พร้อม Telemetry (ความเร็ว/เกียร์/RPM/Drift) แบบเรียลไทม์ 2 ทางผ่าน WebRTC PeerJS

---

## บันทึกการอัปเดต (Changelog)

### `v0.2.0` — ALPINE HORIZON (DEC 2026)

**NEW**
- **Alpine Pass Open World (~14.1 กม.):** หุบเขาแอลป์ 360°, ทะเลสาบ, สะพานโค้ง 120m, อุโมงค์เจาะภูเขา 185m, หมู่บ้านชาเลต์, ลานจอดชมวิว 3 จุด และ Minimap Teleport
- **Lobby & Garage v0.2:** หน้าจอ Multi-Scene Lobby แยก `HOME` / `GARAGE` / `MAPS` พร้อมมุมกล้องพรีวิว 4 มุม
- **Pacejka Drift Physics & Counter-Steer Assist:** กราฟแรงยึดเกาะ Pacejka, Weight Transfer และ Counter-Steer Assist แยกโปรไฟล์ตามประเภทขับเคลื่อน (`RWD` / `AWD` / มอเตอร์ไซค์ 2 ล้อ)
- **Tire Smoke, Skidmarks & Tire Screech:** ควันยางและรอยยางแบบ ring-buffer/instanced (2 Draw Calls, Zero GC) พร้อมเสียงยางเอี๊ยดแปรผันตามมุมดริฟต์และความเร็ว

**BETA**
- **Phone Joystick Controller:** พวงมาลัยไร้สายผ่าน WebRTC PeerJS พร้อม fail-safe watchdog

**IMPROVED & FIXES**
- **Dynamic Time-of-Day Cycle:** โหมด `AUTO TIME` ไล่แสงแดด ท้องฟ้า หมอก และเปิดไฟหน้ารถอัตโนมัติในอุโมงค์/ช่วงค่ำ
- **Vibe Lighting, Clearcoat Paint & Contact AO:** ดวงอาทิตย์จริงพร้อม Mie Corona & Selective Bloom, สีรถ Clearcoat + กระจกเข้ม + Contact AO, Foliage Vertical AO/Rim Light, ถนนสะท้อนแดดมุมต่ำ และ Color Grading
- **Unified Sun Cycle, Reflections & Mobile Performance:** รวมแหล่งแสงดวงอาทิตย์จุดเดียว, angle-triggered PMREM, texel-snapped follow-car shadows, Half-Res Bloom (0.38x บน touch / 0.5x บน PC) และ Pixel Ratio cap
- **Camera Stability & Off-Road Grounding:** fixed-timestep interpolation ลดจอสั่นที่ความเร็วสูง และปรับการเกาะพื้นนอกถนน/ข้ามขอบถนน
- **Pre-Merge Stability, Audio & iPad Fixes:** แก้ shader `pow()` บน WebGL2/iOS Safari, `CloudDome` sunset tint, ลานจอดกรวดล่องหน, guardrail collision ทุกโซน, async map race & GPU disposal leaks, ใช้ shared `AudioContext`, ปิดเสียงทุกแชนเนลตอน pause, Multi-touch กล้อง/slider, modal stacking และตำแหน่งไมล์ไม่ทับปุ่ม GAS บน iPad
- **Update Log UX:** กดเปิด Patch Notes ซ้ำได้ตลอดเวลาจากปุ่มเวอร์ชันทั้งใน Lobby และ **Settings → Session** (`v0.2.0 · LOG →`) พร้อมจัดกลุ่มรายการตามป้าย (`NEW` / `BETA` / `IMPROVED` / `ROADMAP`)

### `v0.1.0` — CORE DRIVE FOUNDATION (ALPHA)
- ฟิสิกส์เกียร์-แรงบิดและการดริฟต์พื้นฐาน พร้อมระบบเสียง multi-sample/synth fallback
- รถเริ่มต้น R35 NISMO และ S15 SPEC-R พร้อมกล้อง Chase / Hood / Orbit, Pointer Lock และ Admin Free-Cam
- โหมดแสง `DAY` / `MORNING` / `SUNSET` และ Interactive Minimap + Teleport

---

## โครงสร้างสถาปัตยกรรม (Architecture)

```mermaid
flowchart TB
    Main["src/main.ts<br/>(Query Router — Zero Three.js)"]
    Main -->|"?mode=controller"| PhoneView["src/ui/PhoneControllerView.ts<br/>(Zero Three.js Cockpit)"]
    Main -->|"default"| Boot["src/app/bootGame.ts<br/>(Game Orchestrator)"]

    Boot --> Core["src/core/<br/>Engine · Input · Scene · Camera · LightingPresets · VibeLightingPipeline"]
    Boot --> Entity["src/entities/Vehicle.ts<br/>(GLB Loader · Wheels · Lights · Contact AO)"]
    Boot --> Systems["src/systems/<br/>VehiclePhysics · DriftEffects · EngineAudio · PhoneController"]
    Boot --> World["src/world/WorldManager.ts<br/>(Alpine Pass · Bangsaen OSM)"]
    Boot --> UI["src/ui/<br/>HUD · Minimap · TouchPadController"]

    Core --> Data["src/data/<br/>vehicles · maps · changelog"]
    Entity --> Systems
    PhoneView -. "WebRTC PeerJS" .-> Systems
```

### หลักการออกแบบสำคัญ
- **Data-Driven & Agnostic:** รถและแมพขับเคลื่อนจาก `VehicleConfig` และ `MapConfig` ไม่ hardcode ชื่อรถ/พิกัดแมพในฟิสิกส์หรือ UI รองรับทั้งรถยนต์ 4 ล้อและมอเตอร์ไซค์ 2 ล้อ
- **Decoupled Simulation:** `EngineAudio` แยกขาดจาก `VehiclePhysics` และ Three.js (รับเพียง Telemetry Struct)
- **Zero GC in Hot Loop:** ลูป `fixedUpdate()` / `update()` หลีกเลี่ยงการสร้าง object/vector ใหม่ ใช้ scratchpad, `Float32Array` และ ring-buffer
- **Chunk Isolation:** `src/main.ts` และ `src/ui/PhoneControllerView.ts` **ไม่ import Three.js** เพื่อให้โหมดจอยมือถือโหลดไวและประหยัดแบต
- **Unified Input & Watchdog:** Keyboard, Touch GUI และ WebRTC Phone Controller ไหลเข้า `src/core/Input.ts` ชุดเดียว พร้อมรีเซ็ตอินพุตเป็น `0` เมื่อ `blur`, `pagehide`, `visibilitychange` หรือขาดสัญญาณเกิน `2800ms`
- **Strict Disposal & Shared AudioContext:** เรียก `.dispose()` กับ GPU resources, event listeners และใช้ `AudioContext` ร่วมกันเพื่อป้องกันชนลิมิต 4–6 ของ iOS Safari

### โครงสร้างโฟลเดอร์ (Directory Structure)
```text
src/
├── main.ts                       # Early query router (?mode=controller vs game) + iOS zoom guard
├── style.css                     # Design System (Dark Glass, --fh-accent, responsive/touch)
├── app/
│   └── bootGame.ts               # ตัวประกอบเกมหลัก (loop, state, switch map/vehicle, QA bridge)
├── core/
│   ├── Engine.ts                 # Fixed-timestep accumulator loop, dt clamp (0.05s)
│   ├── Input.ts                  # Unified Keyboard / Touch / External Phone Input
│   ├── Scene.ts                  # Three.js renderer, Sky, Sun Cycle, PMREM, Bloom, Color Grading
│   ├── VibeLightingPipeline.ts   # CinematicGradeShader, HDR SunCorona, shadow angle clamp
│   ├── LightingPresets.ts        # DAY / MORNING / SUNSET presets & Sun Cycle keyframes
│   └── Camera.ts                 # Chase, Hood, Orbit, Lobby Showcase & Admin Free-Cam
├── data/
│   ├── vehicles/                 # types.ts, index.ts, gtrR35.ts, bmwS1000rr.ts, defaultCar.ts
│   ├── maps/index.ts             # Map catalog & metadata
│   └── changelog.ts              # Release notes & localStorage tracking
├── entities/
│   └── Vehicle.ts                # GLB/Draco loader, clearcoat/glass upgrade, wheel/light rig, Contact AO
├── systems/
│   ├── VehiclePhysics.ts         # Pacejka drift physics, weight transfer, counter-steer, collisions
│   ├── DriftEffects.ts           # Tire smoke pool & skidmark ribbon ring-buffer (2 Draw Calls)
│   ├── EngineAudio.ts            # Shared AudioContext, sample crossfade, synth fallback, turbo/screech
│   └── PhoneController.ts        # WebRTC PeerJS Host/Client protocol & watchdog
├── maps/
│   └── alpinePass/               # AlpineValleyLayout, AlpineMaterials, AlpineWorldProps, CloudDome, index
├── world/
│   ├── WorldManager.ts           # Async-safe map orchestrator (loadToken race guard)
│   ├── OsmMapBuilder.ts          # Bangsaen OSM builder
│   ├── BangsaenVerticalSlice.ts  # Beachfront vertical slice props
│   ├── BangsaenFrontageBuilder.ts
│   ├── BangsaenLandmark.ts
│   ├── CoastalWaterShader.ts
│   ├── EnvAssetInstancer.ts
│   └── WorldMaterials.ts
└── ui/
    ├── HUD.ts                    # Lobby, Garage, Maps, Settings Modal, Update Log Pop-up, Telemetry
    ├── Minimap.ts                # Interactive 2D canvas minimap + teleport
    ├── TouchPadController.ts     # Mobile landscape racing touch controls
    └── PhoneControllerView.ts    # Zero-Three.js smartphone wireless cockpit
```

---

## Tech Stack
- **3D Rendering:** Three.js `^0.187.0` (`EffectComposer`, `UnrealBloomPass`, `OutputPass`, `Sky`, `Water`, `DRACOLoader`)
- **Language & Build:** TypeScript `~7.0.2` (strict), Vite `^8.4.3`
- **Networking / UI Icons:** PeerJS `^1.5.5` (WebRTC), QRCode `^1.5.4`, Lucide `^1.94.0`
- **Deployment Target:** Cloudflare Assets (`wrangler.jsonc`)

---

## การพัฒนา & Build (Development)

```bash
# ติดตั้ง dependencies
npm ci

# รัน dev server
npm run dev

# ตรวจ TypeScript & build production
npx tsc --noEmit && npm run build

# พรีวิว production build
npm run preview
```

### Cloudflare Config
โปรเจกต์ใช้ [wrangler.jsonc](wrangler.jsonc) ชี้ static assets ไปที่ `./dist` และตั้ง `"not_found_handling": "none"` เพื่อให้ไฟล์ asset ที่ขาดส่ง `404` จริงแทนการ fallback เป็น `index.html`

---

## ข้อกำหนด & แนวทางโปรเจกต์
ดูรายละเอียดกฎการพัฒนา, งบ Performance และ Ownership Matrix เพิ่มเติมได้ใน `.agents/PROJECT_RULES.md`