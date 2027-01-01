# Drive Vibe (`v0.2.0 — ALPINE HORIZON`)

เกมขับรถและดริฟต์ 3 มิติบนเว็บเบราว์เซอร์ พัฒนาด้วย **Three.js + TypeScript + Vite** เล่นได้ทั้งบน **PC และ iPad/มือถือ** พร้อมระบบ **Phone Joystick** เปลี่ยนสมาร์ตโฟนให้เป็นจอยพวงมาลัยไร้สายผ่าน WebRTC (PeerJS)

---

## ที่มาและแรงบันดาลใจ (Motivation)

โปรเจกต์นี้เริ่มจากความอยาก **เล่นเกมขับรถ 3 มิติที่มีรถรุ่นดัง ๆ บน iPad** แต่เกมแนวนี้บน App Store ส่วนใหญ่ต้องเสียเงินซื้อ จึงลองสร้างเกมขับรถบนเว็บเบราว์เซอร์ขึ้นมาเล่นเองเพื่อให้เปิดเล่นได้ฟรีจากทุกที่ และเนื่องจาก **ไม่มีจอยพวงมาลัย มีแค่มือถืออีกเครื่อง** จึงพัฒนาฟีเจอร์เชื่อมต่อมือถือเป็นจอยไร้สายผ่าน WebRTC (รองรับทั้งปุ่มสัมผัสและเอียงเครื่อง Gyroscope) พร้อมส่งข้อมูลหน้าปัดความเร็วกลับมาแสดงบนจอได้แบบ 2 ทาง — สรุปคือ **เล่นจากที่ไหนก็ได้และมีจอยควบคุมด้วย**

---

## ฟีเจอร์หลัก

### แผนที่ (Maps)
| แผนที่ | สถานะ | รายละเอียด |
| :--- | :--- | :--- |
| **Alpine Pass** (`alpine-pass`) | `LIVE` | แผนที่ Open World ระยะทาง ~14.1 กม. หุบเขาแอลป์ 360°, ทะเลสาบ (`THREE.Water`), สะพานโค้ง 120 ม., อุโมงค์ 185 ม., หมู่บ้าน 32 หลัง, จุดชมวิว 3 จุด, การชน Guardrail และ Minimap กด Teleport ได้ |
| **Bangsaen Coast** (`bangsaen-coast`) | `IN DEV` | แผนที่ชายหาดบางแสน (อยู่ระหว่างปรับปรุงกราฟิกและโมเดล เปิดทดลองขับได้) |

### ยานพาหนะ (Vehicles)
| รุ่น | ระบบขับเคลื่อน | หมายเหตุ |
| :--- | :--- | :--- |
| **R35 NISMO** (`awd-gtr-r35`) | `AWD` | โมเดล `.glb` + ชุดเสียง `gtr-*.wav` ครบ |
| **BMW S1000RR** (`bike-bmw-s1000rr`) | `RWD` | ฟิสิกส์มอเตอร์ไซค์ 2 ล้อ เอียงตัวเข้าโค้ง + เสียง `s1000rr-*.wav` |
| **S15 SPEC-R** (`default-jdm-coupe`) | `RWD` | ใช้โมเดลชั่วคราว + เสียงสังเคราะห์ระหว่างรอไฟล์ asset |

### ระบบควบคุม
- **คีย์บอร์ด (PC):** `W/A/S/D` หรือลูกศร · `Space` เบรคมือ · `C` กล้อง · `M` Minimap/Teleport · `F`/`Tab` Free-Cam · `ESC` ตั้งค่า
- **จอสัมผัส (iPad/มือถือ):** ปุ่มบังคับแนวนอน, Sliding Steer, คันเร่ง/เบรก, เบรคมือ และรองรับ Safe-Area
- **Phone Joystick (Beta):** เปิด **Settings → Controls** แล้วสแกน QR Code ด้วยมือถือ (`?mode=controller&room=XXXX`) เพื่อบังคับแบบ Analog Touch หรือเอียงเครื่อง Gyroscope พร้อม Telemetry (ความเร็ว/เกียร์/RPM/Drift) แบบเรียลไทม์ผ่าน WebRTC PeerJS

---

## สถาปัตยกรรมระบบ

```mermaid
flowchart TB
    Main["src/main.ts<br/>(Query Router — ไม่โหลด Three.js)"]
    Main -->|"?mode=controller"| PhoneView["src/ui/PhoneControllerView.ts<br/>(หน้าจอจอยมือถือ — ไม่โหลด Three.js)"]
    Main -->|"default"| Boot["src/app/bootGame.ts"]
    Boot --> Core["core/ (Engine, Input, Scene, Camera, Lighting)"]
    Boot --> Entity["entities/Vehicle.ts"]
    Boot --> Systems["systems/ (VehiclePhysics, DriftEffects, EngineAudio, PhoneController)"]
    Boot --> World["world/WorldManager.ts"]
    Boot --> UI["ui/ (HUD, Minimap, TouchPadController)"]
    PhoneView -. "WebRTC PeerJS" .-> Systems
```

- **แยก Chunk สำหรับจอยมือถือ:** `src/main.ts` และ `PhoneControllerView.ts` ไม่ import Three.js ทำให้ฝั่งมือถือโหลดไวและประหยัดแบต
- **ออกแบบตามข้อมูล (Data-Driven):** แยกสเปกรถและแมพไว้ใน `src/data/` ไม่ hardcode ในระบบฟิสิกส์
- **ดูแลประสิทธิภาพบน iPad/iOS Safari:** ใช้ fixed-timestep, ring-buffer สำหรับควัน/รอยยาง, แชร์ `AudioContext` ร่วมกัน, เรียก `.dispose()` คืนหน่วยความจำ GPU และมี Watchdog รีเซ็ตอินพุตเป็น 0 หากสัญญาณจอยมือถือขาดเกิน `2800 ms`

<details>
<summary><strong>บันทึกการอัปเดต (Changelog v0.1.0 – v0.2.0)</strong></summary>

- **`v0.2.0` (ธ.ค. 2026):** เพิ่มแผนที่ Alpine Pass (~14.1 กม.), Multi-Scene Lobby (`HOME` / `GARAGE` / `MAPS`), ฟิสิกส์ดริฟต์ Pacejka + Counter-Steer Assist, ควัน/รอยยาง + เสียงยางเอี๊ยด, โหมดจอยมือถือ WebRTC (Beta), วงจรแสงกลางวัน-กลางคืน, แก้บั๊ก WebGL2/iOS Safari และ HUD บน iPad
- **`v0.1.0` (Alpha):** ฟิสิกส์เกียร์-แรงบิดเริ่มต้น, รถ R35 & S15, กล้อง 3 มุม, โหมดแสง 3 แบบ และ Minimap Teleport

</details>

---

## Tech Stack & การรันพัฒนา

- **เทคโนโลยี:** Three.js `^0.187.0`, TypeScript `~7.0.2`, Vite `^8.4.3`, PeerJS `^1.5.5` (WebRTC), QRCode, Lucide, Cloudflare Assets (`wrangler.jsonc`)

```bash
npm ci
npm run dev
npx tsc --noEmit && npm run build
```

---

## หมายเหตุการพัฒนา

พัฒนาด้วย **AI-Assisted Development** โดยผู้พัฒนาเป็นผู้กำหนดแนวคิดจากความต้องการใช้งานจริง ออกแบบระบบจอยมือถือ ปรับจูนฟีลลิ่งการขับ และทดสอบประสิทธิภาพบน iPad ด้วยตนเอง

<p align="center">พัฒนาโดย <a href="https://github.com/kaolatex">@kaolatex</a></p>
