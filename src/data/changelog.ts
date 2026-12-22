export type ChangelogBadge = 'NEW' | 'IMPROVED' | 'BETA' | 'ROADMAP';

export interface ChangelogItem {
  readonly badge: ChangelogBadge;
  readonly title: string;
  readonly description: string;
}

export interface ChangelogRelease {
  readonly version: string;
  readonly title: string;
  readonly subtitle: string;
  readonly date: string;
  readonly items: readonly ChangelogItem[];
}

export const CHANGELOG_STORAGE_KEY = 'drivevibe_last_seen_version';

/**
 * Data-driven release history for Drive Vibe.
 * Add new releases to the top of this array — the Pop-up automatically
 * detects the newest version against `localStorage` and shows it once per version.
 */
export const CHANGELOG_RELEASES: readonly ChangelogRelease[] = [
  {
    version: 'v0.2.0',
    title: 'ALPINE HORIZON',
    subtitle: 'Open World Swiss Alps · Unified Lobby · Phone Joystick (Beta)',
    date: 'DEC 2026',
    items: [
      {
        badge: 'NEW',
        title: 'Alpine Pass Open World (~14.1 กม.)',
        description:
          'แผนที่หุบเขาแอลป์ปิดล้อม 360° พร้อมทะเลสาบสีเทอร์ควอยซ์, สะพานโค้ง 120m, อุโมงค์เจาะภูเขา 185m (ไฟส้มอุ่นในอุโมงค์), หมู่บ้านชาเลต์ 32 หลัง, ลานจอดชมวิว 3 จุด และ Minimap แบบคลิก Teleport ได้',
      },
      {
        badge: 'NEW',
        title: 'Lobby & Garage v0.2',
        description:
          'หน้าจอเลือกแมพและเลือกรถใหม่ (R35 NISMO, S15 SPEC-R, BMW S1000RR) พร้อมมุมกล้องพรีวิว 4 มุม',
      },
      {
        badge: 'IMPROVED',
        title: 'Dynamic Time-of-Day Cycle',
        description:
          'โหมด AUTO TIME ใน Settings ให้แสงแดด ท้องฟ้า และหมอกไหลวนอัตโนมัติ พร้อมไฟหน้ารถเปิดอัตโนมัติในอุโมงค์และช่วงค่ำ',
      },
      {
        badge: 'BETA',
        title: 'Phone Joystick Controller',
        description:
          'สแกน QR Code ในแท็บ CONTROLS เพื่อใช้มือถือเป็นพวงมาลัยไร้สาย (Analog/Gyro) พร้อมหน้าปัดไมล์และเกียร์เรียลไทม์ผ่าน WebRTC',
      },
      {
        badge: 'NEW',
        title: 'Pacejka Drift Physics & Counter-Steer Assist',
        description:
          'อัปเกรดฟิสิกส์ดริฟต์ด้วยกราฟแรงยึดเกาะแบบ Pacejka, Weight Transfer และ Counter-Steer Assist พร้อมจูนนิสัยแยกเฉพาะ S15 SPEC-R (RWD), R35 NISMO (AWD) และ BMW S1000RR',
      },
      {
        badge: 'NEW',
        title: 'Tire Smoke, Skidmarks & Tire Screech',
        description:
          'เพิ่มควันยางและรอยยางดำบนถนน (แยก 2 ล้อหลังสำหรับรถยนต์ / 1 ล้อหลังสำหรับมอเตอร์ไซค์) พร้อมเสียงยางเอี๊ยดที่แปรผันตามมุมดริฟต์และความเร็ว แบบเบาเครื่องสำหรับ iPad/มือถือ',
      },
      {
        badge: 'IMPROVED',
        title: 'Vibe Lighting, Clearcoat Paint & Contact AO',
        description:
          'เพิ่มดวงอาทิตย์จริงพร้อม Mie Corona และ Selective Bloom (กันหลังคารถขาวฟุ้ง), วัสดุสีรถ Clearcoat + กระจกเข้ม + เงาติดพื้น Contact AO, Foliage Vertical AO/Rim Light, ถนนสะท้อนแสงแดดมุมต่ำ และ Color Grading พร้อมแก้คอขวด FPS ช่วง Sunset บน iPad',
      },
      {
        badge: 'IMPROVED',
        title: 'Unified Sun Cycle, Reflections & Mobile Performance',
        description:
          'รวมแหล่งกำเนิดแสงดวงอาทิตย์จุดเดียวเชื่อมท้องฟ้า แดด หมอก เงาสะท้อนตัวรถ (angle-triggered PMREM) และเงาตามรถแบบ texel-snapped พร้อมเพิ่มความลื่นไหลด้วย Half-Res Bloom, Pixel Ratio cap และตัดเงาต้นไม้ระยะไกล/ไฟอุโมงค์นอกระยะ',
      },
      {
        badge: 'IMPROVED',
        title: 'Camera Stability & Off-Road Grounding',
        description:
          'ลดอาการจอสั่นที่ความเร็วสูงด้วย fixed-timestep interpolation และ micro-vibration แบบจำกัดเพดาน พร้อมแก้รถลอยบนเนินหญ้าและปรับแรงต้าน/แรงยึดเกาะข้ามขอบถนนให้นุ่มนวลขึ้น',
      },
      {
        badge: 'IMPROVED',
        title: 'Pre-Merge Stability, Audio & iPad Fixes',
        description:
          'แก้บั๊กแสง/ท้องฟ้า/เงาและ CloudDome, แก้ลานจอดชมวิวกรวดล่องหน 2 จุด และขยาย guardrail collision ให้ครบทุกโซน, แก้ memory leak ตอนสลับแมพ/รถ, ใช้ shared AudioContext พร้อมปิดเสียงทุกแชนเนลตอน pause และรองรับ iOS Safari, แก้ Multi-touch กล้อง/Slider, Watchdog บน Phone Joystick และปรับตำแหน่งไมล์ไม่ให้ทับปุ่ม GAS บน iPad',
      },
      {
        badge: 'ROADMAP',
        title: 'Bangsaen Coast (In Dev)',
        description:
          'ย้ายแมพบางแสนไปหมวดกำลังพัฒนาเพื่อรีเมกกราฟิกและโมเดลชุดใหม่',
      },
    ],
  },
  {
    version: 'v0.1.0',
    title: 'CORE DRIVE FOUNDATION',
    subtitle: 'Initial Release · Simcade Physics & Audio Engine',
    date: 'ALPHA',
    items: [
      {
        badge: 'NEW',
        title: 'Simcade Driving Physics & Multi-Sample Audio',
        description:
          'ระบบฟิสิกส์เกียร์-แรงบิด การดริฟต์ และเสียงเครื่องยนต์/เทอร์โบ/ท่อปุ้งปั้งที่แยกจากฟิสิกส์เต็มรูปแบบ',
      },
      {
        badge: 'NEW',
        title: 'Starter Vehicles & Camera Suite',
        description:
          'รถเริ่มต้น R35 NISMO และ S15 SPEC-R พร้อมกล้อง Chase / Hood / Orbit, Pointer Lock และ Admin Free-Cam',
      },
      {
        badge: 'NEW',
        title: 'Lighting Presets & Interactive Minimap',
        description:
          'สลับโหมดแสง DAY / MORNING / SUNSET แบบเรียลไทม์ พร้อมแผนที่ย่อแบบขยายเต็มจอและ Teleport',
      },
    ],
  },
];

export function getLatestChangelogRelease(): ChangelogRelease {
  return CHANGELOG_RELEASES[0];
}

export function shouldShowChangelogOnBoot(): boolean {
  try {
    const seen = window.localStorage.getItem(CHANGELOG_STORAGE_KEY);
    return seen !== getLatestChangelogRelease().version;
  } catch {
    // Gracefully skip auto-popup if storage is restricted
    return false;
  }
}

export function markChangelogSeen(version = getLatestChangelogRelease().version): void {
  try {
    window.localStorage.setItem(CHANGELOG_STORAGE_KEY, version);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}
