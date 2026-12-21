# Drive Vibe — Master Project Rules (`.agents/PROJECT_RULES.md`)

> กฎกลางถาวรของโปรเจกต์ **Drive Vibe** (Vite + TypeScript + Three.js, เวอร์ชันปัจจุบันอ้างอิงจาก `package.json`: `v0.2.0`)
> Subagent ทุกตัวต้องอ่านและปฏิบัติตามทั้ง 10 หมวดนี้อย่างเคร่งครัดก่อนเริ่มแก้ไขหรือตรวจสอบโค้ด

---

## 1. Audit, Reuse & Architecture (สำรวจก่อนสร้าง)
- **Search Before Code:** ค้นหาระบบ ฟังก์ชัน Component และ UI เดิมใน `src/` ก่อนสร้างใหม่เสมอ หากมีอยู่แล้วให้ต่อยอด ห้ามสร้างซ้ำซ้อน
- **Single Source of Truth:** ค่าสถานะหลัก (`speedKmh`, `rpm`, `maxRpm`, `gearDisplay`, `isDrifting`, `driftAngle`, `surface`, `inTunnel` ฯลฯ) คำนวณจากต้นทางเดียว (`src/systems/VehiclePhysics.ts`) แล้วส่งต่อผ่าน Telemetry/State ห้ามแต่ละไฟล์คำนวณซ้ำเอง
- **Data-Driven Config:** ค่าจูนรถ (`driftProfile`, สเปกเครื่อง/ล้อ), พิกัดและเมตาดาตาแมพ (`src/data/maps/index.ts`), Preset แสง (`src/core/LightingPresets.ts`) และ Changelog (`src/data/changelog.ts`) ต้องแยกเป็น Config กลาง ห้าม Hardcode กระจายตามไฟล์ระบบ
- **Strict TS & Unidirectional Graph:** ยึด `verbatimModuleSyntax` (`import type`), `erasableSyntaxOnly` (ห้าม TS `enum`/parameter properties), `noUnusedLocals`, `noUnusedParameters`, ห้าม `any` และห้าม Circular Import (`data` <- `systems`/`core` <- `entities` <- `app`/`main`)
- **No Dead Code:** ถอดโค้ด import และตัวแปรเก่าที่ไม่ใช้แล้วออกทุกครั้งเมื่อเปลี่ยนหรือยุบระบบ

## 2. 3D Coordinate, Scale & Asset Hygiene (มาตรฐาน 3D และไฟล์โปรเจกต์)
- **Unit & Axis (Verified from code):** `1 unit = 1 meter`, `Y-up`, `+X = Right`, **แกนด้านหน้ารถ = `-Z`** (heading `0` หันไปทาง `-Z`, `+heading` / `+steerAngle` เลี้ยวซ้าย CCW รอบ `+Y`), ล้อแตะพื้น `y = 0`
- **3D Asset Spec:** โมเดลรถ `.glb` ต้องบีบอัด Draco (พร้อมตั้งเป้าไฟล์ ≤ 15 MB), คุมขนาด Texture สำหรับมือถือ/iPad (`<= 1024–2048px`, WebP/JPEG/KTX2), แยก Pivot/Node ล้อ (`fl`, `fr`, `rl`, `rr`) และไฟหน้า/ไฟท้ายชัดเจน
- **`public/` Hygiene (Cloudflare 25 MiB Limit):** **ห้ามวางไฟล์ดิบหรือไฟล์ขนาดใหญ่เกิน 25 MiB** (`.zip`, `.rar`, `.blend`, `.psd`, backup ฯลฯ) ไว้ใน `public/` โดยเด็ดขาด เพราะ Vite จะคัดลอกเข้า `dist/` ทั้งหมดและทำให้ Cloudflare Pages Deploy ล้มเหลว *(หมายเหตุ: ปัจจุบันพบไฟล์ค้าง `public/assets/models/env/tropical-coconut-palm-3d-model-free.zip` ขนาด 114.52 MB ต้องย้ายออกนอก `public/` หรือลบออกจาก `dist/` ก่อน deploy)*

## 3. Multi-Vehicle & Multi-Map Contract (รองรับหลายคัน & หลายแมพ)
- **Never Assume 4 Wheels:** ฟิสิกส์ กล้อง ควันยาง รอยยาง ไฟหน้า และเสียง ต้องอิงจาก `VehicleConfig` (`wheel config`, `maxLeanAngleDeg`, `driveType`, `driftProfile`) เสมอ รองรับทั้งรถยนต์ 4 ล้อ (`S15 SPEC-R`, `R35 NISMO`) และมอเตอร์ไซค์ 2 ล้อ (`BMW S1000RR`) ห้ามเขียน `if (id === '...')` hardcode ชื่อรถ
- **Map-Agnostic Systems:** ระบบ Minimap, จุด Spawn, โซนอุโมงค์, ไฟทาง, พื้นผิว (`asphalt`/`gravel`/`grass`) และสภาพอากาศ ต้องอ่านผ่าน `MapConfig` และ `GroundHeightSampler` / World interface เสมอ ห้าม Hardcode พิกัดของแมพใดแมพหนึ่งลงใน `VehiclePhysics`, `DriftEffects`, `HUD` หรือ `Camera` เพื่อให้เพิ่ม/สลับแมพ (`Alpine Pass`, `Bangsaen Coast` ฯลฯ) ได้ทันที

## 4. Performance, Memory & Chunk Isolation (เฟรมเรตบน iPad/มือถือ)
- **Zero GC in Render Loop:** ห้าม `new THREE.Vector3/Quaternion/Matrix4` หรือสร้าง Object/Array ใหม่ในลูป `fixedUpdate()` / `update()` ให้ใช้ Scratchpad, `Float32Array`, Object Pool หรือ Ring-Buffer วนใช้ซ้ำ
- **Draw Call & DOM Budget:** เอฟเฟกต์จำนวนมาก (ควันยาง, รอยยาง, ต้นไม้, ไฟทาง) ต้องใช้ `InstancedMesh` / `InstancedBufferGeometry` หรือ `BufferGeometry` ผืนเดียว (เช่น `DriftEffects` ใช้รวมเพียง 2 Draw Calls); อัปเดต DOM (`HUD`, FPS chip) แบบ Dirty-check หรือ Throttle (`0.25–0.5s`, ปัจจุบัน FPS chip ใช้ `0.4s`)
- **Chunk Isolation:** `src/main.ts` (Entry chunk) และ `src/ui/PhoneControllerView.ts` **ห้าม `import` Three.js** หรือโมดูลเกม 3D หนักๆ โดยเด็ดขาด (`?mode=controller` ต้องบูตไวและประหยัดแบตมือถือ)
- **Strict Disposal:** เรียก `.dispose()` กับ `BufferGeometry`, `Material`, `Texture`, `WebGLRenderTarget`, `SpotLight`, event listeners, `requestAnimationFrame` และ Web Audio nodes ทุกครั้งที่สลับรถ สลับแมพ หรือทำลายโมดูล

## 5. Unified Input & Phone Controller Safety (ระบบควบคุมกลาง & Watchdog)
- **Unified Input Layer:** Keyboard, Mouse, Mobile Touch (`TouchPadController.ts`) และ WebRTC PeerJS Phone Joystick (`PhoneController.ts`) ต้องแปลงเป็น Input State กลางชุดเดียวใน `src/core/Input.ts` (`throttle`, `brake`, `steer`, `handbrake`)
- **Fail-Safe Watchdog:** ต้องรีเซ็ตคันเร่ง/เบรก/พวงมาลัยเป็น `0` ทันทีเมื่อ `window blur`, `visibilitychange`, PeerJS หลุด หรือขาด Heartbeat เกิน timeout (`HOST_WATCHDOG_MS = 2800ms`) เพื่อกันรถค้างคันเร่ง
- **Telemetry Type Contract:** โครงสร้างแพ็กเก็ตระหว่าง PC Host (`bootGame.ts` / `PhoneControllerHost`) กับ `PhoneControllerView.ts` ต้องใช้ Type ร่วมกันจาก `src/systems/PhoneController.ts` (`PhoneControlPacket`, `PhoneTelemetryPacket`) และ/หรือ shared types เสมอ พร้อม sanitize/clamp ค่าที่รับเข้ามา

## 6. Audio & Browser Lifecycle (จุดตาย iOS/Safari)
- **User Gesture Unlock:** สร้างหรือ `resume()` `AudioContext` หลังการแตะ/กดครั้งแรกเท่านั้น และคง Procedural Synth Fallback ไว้เสมอเมื่อไม่มีไฟล์เสียง `.wav`/`.mp3`
- **Auto-Suspend & `dt` Clamp:** พักเสียง Loop / ตัดเสียงยางเอี๊ยดทันทีเมื่อสลับแท็บ, พับจอ, เข้า Settings/Title/Admin Free-Cam หรือรถหยุดนิ่ง (`EngineAudio.setPaused()`) และ Clamp `deltaTime` ในลูป (`Engine.ts` ใช้ `maxDeltaTime`; โมดูลย่อยเช่นฟิสิกส์/เอฟเฟกต์ใช้ `dt <= 0.05s`) เพื่อกันรถดีดทะลุแมพตอนกลับมาเปิดแท็บ

## 7. Design System & Mobile-First UX (ดีไซน์ & มือถือ)
- **Theme Lock (`src/style.css`):** กระจกมืดโปร่งแสง (Dark Glass), สีไฮไลต์ `--fh-accent: #d926ff`, ฟอนต์หลัก `--font-display: 'Chakra Petch'` (คู่กับ `--font-ui: 'Kanit'` สำหรับไทย), มุมเอียง `--fh-skew: -12deg` ใช้สไตล์ Card/Row/Switch ชุดเดียวกับ Settings Modal เดิม
- **Safe Zones:** ห้ามวาง UI ใหม่ทับ 5 โซนหลักทั้งบน PC และ iPhone/iPad แนวนอน:
  1. Minimap
  2. เลขไมล์ / เกียร์ / แถบ RPM
  3. ปุ่ม Touch GUI (`TouchPadController`)
  4. FPS Chip (ซ้อนใต้ปุ่ม `SETTINGS` มุมบนขวา)
  5. แถบนำทางด้านบน (Lobby Navbar / Top Actions)
- **Touch & iOS Guard:** คง `viewport-fit=cover, maximum-scale=1.0, user-scalable=no` ใน `index.html`, `touch-action: none` + `user-select: none` + `overscroll-behavior: none` ใน `src/style.css` และดัก `gesturestart` / `dblclick` ใน `src/main.ts` กัน Double-tap / Pinch zoom
- **Safe `localStorage`:** ใช้ Prefix **`drivevibe_`** เดียวกันทั้งโปรเจกต์ (คีย์ปัจจุบัน: `drivevibe_fps_counter`, `drivevibe_last_seen_version`) และห่อด้วย `try/catch` ทุกครั้งกัน Safari Private Mode / Quota error

## 8. Git, Branching & Mandatory Update Log (เวิร์กโฟลว์ & บันทึกอัปเดต)
- **Update Log Mandatory Rule:** ทุกครั้งที่มีการเพิ่มฟีเจอร์ ปรับฟิสิกส์ หรือแก้บัคที่มีผลต่อผู้เล่น **ก่อน Merge เข้าสาขาหลัก (`feature/v0.x` หรือ `main`) ต้องอัปเดต `src/data/changelog.ts` (Update Log Pop-up) ควบคู่ทุกครั้ง** และเช็กเลขเวอร์ชันให้ตรงกับ `package.json`
- **Branch Isolation:** ฟีเจอร์ใหญ่หรือการจูนฟิสิกส์ให้แตก Branch แยก (เช่น `feat/drift-physics`) และทดสอบผ่าน Cloudflare Pages Preview URL บน iPad จนพอใจก่อน Merge
- **Conventional Commits:** ใช้ `feat(...)`, `fix(...)`, `perf(...)`, `refactor(...)`, `docs(...)`, `chore(...)` ให้สื่อความหมายชัดเจน
- **Cloudflare Target:** โปรเจกต์ Cloudflare Pages ชื่อ `drivevibe` (`drivevibe.pages.dev`, `Git Provider: No`); Preview deploy ใช้ `--branch=<name>` ห้าม Deploy ทับ Production (`main`) โดยไม่ได้รับคำสั่ง

## 9. Directory Index & Subagent Ownership (แผนผังไฟล์ & แบ่งเขตการทำงาน)

### Directory Index (ไฟล์แกนหลักของโปรเจกต์)
| Path | Responsibility |
| :--- | :--- |
| `src/main.ts` | Entry router แยก `?mode=controller` (Zero-Three.js) ออกจาก `bootGame` + กัน iOS zoom |
| `src/style.css` | Design System tokens (`--fh-accent`, `Chakra Petch`/`Kanit`, Dark Glass, Touch/Responsive) |
| `src/app/bootGame.ts` | ตัวประกอบเกมหลัก (Scene, World, Vehicle, DriftEffects, Audio, Camera, HUD, Minimap, PeerJS Host) |
| `src/core/Engine.ts` | Fixed-timestep accumulator loop, `dt` clamp และ resize orchestration |
| `src/core/Input.ts` | Unified Input layer (Keyboard, Mouse, Touch, External Phone Controller) |
| `src/core/Scene.ts` | Three.js renderer (`ACESFilmicToneMapping`), shadows, HDRI/sky, Bloom, graphics quality |
| `src/core/Camera.ts` | Chase cam (drift/speed aware), Hood, Lobby Showcase และ Admin Free-Cam |
| `src/core/LightingPresets.ts` | Data-driven lighting presets (`DAY`, `MORNING`, `SUNSET`) & Dynamic Time-of-Day |
| `src/data/vehicles/types.ts` | Single Source of Truth สำหรับ `VehicleConfig`, `VehicleDriftProfile`, audio/light/wheel schemas |
| `src/data/vehicles/index.ts` | Vehicle Registry (`S15 SPEC-R`, `R35 NISMO`, `BMW S1000RR`) |
| `src/data/maps/index.ts` | Map Registry & metadata (`alpine-pass`, `bangsaen-coast`, roadmap maps) |
| `src/data/changelog.ts` | Update Log / Patch Notes data + `localStorage` (`drivevibe_last_seen_version`) |
| `src/entities/Vehicle.ts` | External `.glb` loader (+ simple box fallback), wheel/light rigging, physics & audio bridge |
| `src/systems/VehiclePhysics.ts` | Fixed-timestep Pacejka drift physics, weight transfer, counter-steer & telemetry source |
| `src/systems/DriftEffects.ts` | Tire Smoke pool (1 Draw Call) & Skidmark ribbon ring-buffer (1 Draw Call, Zero GC) |
| `src/systems/EngineAudio.ts` | Decoupled Web Audio (sample crossfade, synth fallback, turbo/BOV, backfire, wind, screech) |
| `src/systems/PhoneController.ts` | WebRTC PeerJS Host/Client protocol, telemetry contract & fail-safe watchdog |
| `src/ui/HUD.ts` | Lobby, Garage, Maps, Settings Modal, Update Log Pop-up, Telemetry & FPS Chip |
| `src/ui/Minimap.ts` | 2D Canvas interactive minimap + teleport + expanded view |
| `src/ui/TouchPadController.ts` | Mobile landscape racing touch controls (steering slider, pedals, handbrake) |
| `src/ui/PhoneControllerView.ts` | Zero-Three.js smartphone wireless steering/pedal cockpit |
| `src/world/WorldManager.ts` | Map orchestrator สลับระหว่าง `Alpine Pass` (`src/maps/alpinePass/**`) และ `Bangsaen` (`src/world/**`) |

### Subagent Ownership Matrix (ห้ามแก้ข้ามเขตโดยไม่ประสานงาน)
| Subagent File | Role | Owned Files (Write Scope) | Cross-Boundary Rule |
| :--- | :--- | :--- | :--- |
| `.agents/architect-agent.md` | Lead TypeScript Architect & DRY Enforcer | `src/core/Engine.ts`, `src/core/Input.ts`, `src/main.ts`, `src/app/bootGame.ts`, `src/data/vehicles/types.ts`, `src/data/vehicles/index.ts` | ห้ามวางฟิสิกส์/เสียง/Three.js asset logic ปนใน core contract |
| `.agents/physics-agent.md` | Vehicle Physics & Handling Engineer | `src/systems/VehiclePhysics.ts`, `src/entities/Vehicle.ts`, `src/data/vehicles/*.ts` (ฟิลด์ฟิสิกส์/โมเดล) | ห้ามแก้ UI/Audio internals; ส่งออก Telemetry เท่านั้น |
| `.agents/audio-agent.md` | Web Audio API Engineer | `src/systems/EngineAudio.ts`, ฟิลด์เสียงใน `src/data/vehicles/types.ts` (ประสาน Architect) | ห้าม import `VehiclePhysics`, `Vehicle` หรือ Three.js |
| `.agents/visual-world-agent.md` | Three.js Graphics, Camera & World Engineer | `src/core/Scene.ts`, `src/core/Camera.ts`, `src/core/LightingPresets.ts`, `src/systems/DriftEffects.ts`, `src/ui/**`, `src/world/**`, `src/maps/**`, `src/style.css`, `src/data/changelog.ts` | ห้ามเขียน physics math หรือ Web Audio logic ใน render/UI/world |
| `.agents/asset-pipeline-agent.md` | Asset Integration & Vehicle Onboarding | `public/assets/**`, `src/data/vehicles/*.ts`, `src/data/vehicles/index.ts` | ห้ามแก้ `src/core/**`, `src/systems/**`, `src/entities/**`, `src/ui/**`, `src/main.ts` |
| `.agents/perf-qa-agent.md` | WebGL Performance & QA Engineer | Read ทั้ง repo; Write เฉพาะการแก้ bug/leak/race condition/TS error ที่ยืนยันแล้ว | ห้ามเพิ่มฟีเจอร์ใหม่หรือ refactor นอกขอบเขตแก้บัค |

*(หมายเหตุ: การแก้ไข `src/systems/PhoneController.ts` ต้องยึด Shared Contract ร่วมกันระหว่าง Architect และ Visual/UI Agent)*

## 10. Agent Execution & Quota Discipline (กฎคุม AI Agent)
- **Read Before Edit:** อ่านไฟล์เป้าหมายและ `types.ts` ที่เกี่ยวข้องก่อนแก้ทุกครั้ง ห้ามเดาชื่อฟิลด์หรือโครงสร้าง
- **Strict Scope Lock:** แก้เฉพาะงานในเฟสที่ผู้ใช้สั่ง ห้าม Refactor นอกขอบเขตหรือเพิ่มระบบที่ไม่ได้ขอ
- **Build-Only Verification:** ตรวจงานด้วย `npx tsc --noEmit && npm run build` ผ่าน **0 error** เท่านั้น **ห้ามเปิด Browser, ห้ามรัน Dev Server และห้ามแคปภาพ QA เอง** เว้นแต่ผู้ใช้สั่งตรงๆ
- **No Silent Push / Merge / Prod Deploy:** ห้าม `git push`, `git merge` หรือ Deploy ขึ้น Production เองโดยไม่ได้รับคำสั่ง จบงานที่ Local Commit พร้อมสรุปไฟล์ที่แก้และค่าพารามิเตอร์สำคัญแบบกระชับ
