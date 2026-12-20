export type MapStatus = 'live' | 'roadmap-playable';
export type MapKind = 'alpine' | 'osm';

export interface MapConfig {
  readonly id: string;
  readonly kind: MapKind;
  readonly name: string;
  readonly region: string;
  readonly category: string;
  readonly status: MapStatus;
  readonly statusLabel: string;
  readonly description: string;
  readonly highlights: readonly string[];
  readonly osmPath?: string;
  readonly playable: boolean;
}

export const DEFAULT_MAP_ID = 'alpine-pass';

export const MAP_CATALOG: readonly MapConfig[] = [
  {
    id: 'alpine-pass',
    kind: 'alpine',
    name: 'ALPINE PASS',
    region: 'SWITZERLAND · ALPS',
    category: 'FLAGSHIP · LIVE',
    status: 'live',
    statusLabel: 'LIVE',
    description:
      'Open World Scenic Road Network ความยาวกว่า 14 กม. ในหุบเขาแอลป์ปิดล้อม 360° สไตล์ Lauterbrunnen & Oeschinensee เชื่อมต่อ 4 เส้นทางหลัก สะพานโค้งข้ามแม่น้ำธารน้ำแข็ง อุโมงค์เจาะภูเขา 185m หมู่บ้านไม้ชาเลต์ และลานจอดชมวิว 3 จุด',
    highlights: ['14KM OPEN WORLD', 'SUMMIT TUNNEL', 'GLACIER BRIDGE', 'CHALET VILLAGE'],
    playable: true,
  },
  {
    id: 'bangsaen-coast',
    kind: 'osm',
    name: 'BANGSAEN COAST',
    region: 'CHONBURI · THAILAND',
    category: 'ROADMAP · กำลังพัฒนา',
    status: 'roadmap-playable',
    statusLabel: 'กำลังพัฒนา',
    description:
      'สถานะ: กำลังพัฒนา (In Development) — วงเวียนบางแสน ถนนอิฐตัวหนอนหาดวอนนภา และทางเดินลงหาดบางแสน ยังไม่เสร็จสมบูรณ์แต่เปิดให้ทดลองขับทดสอบได้',
    highlights: ['กำลังพัฒนา', 'ROUNDABOUT', 'WONNAPHA PAVERS', 'BEACH WALK'],
    osmPath: '/assets/maps/bangsaen.json',
    playable: true,
  },
];

export function getMapConfig(id: string): MapConfig {
  return MAP_CATALOG.find((m) => m.id === id) ?? MAP_CATALOG[0];
}
