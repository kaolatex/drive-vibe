export type MapStatus = 'roadmap-playable' | 'roadmap-soon';

export interface MapConfig {
  readonly id: string;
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

export const DEFAULT_MAP_ID = 'bangsaen-coast';

export const MAP_CATALOG: readonly MapConfig[] = [
  {
    id: 'bangsaen-coast',
    name: 'BANGSAEN COAST',
    region: 'CHONBURI · THAILAND',
    category: 'ROADMAP · IN DEVELOPMENT',
    status: 'roadmap-playable',
    statusLabel: 'IN DEVELOPMENT · TESTABLE',
    description:
      'วงเวียนบางแสน ถนนอิฐตัวหนอนหาดวอนนภา ทางเดินลงหาดบางแสน และเส้นทางไปเขาสามมุข — อยู่ในแผนพัฒนา Roadmap เปิดให้ทดลองขับจริงได้ทันที',
    highlights: ['ROUNDABOUT', 'WONNAPHA PAVERS', 'BEACH WALK', 'KHAO SAM MUK'],
    osmPath: '/assets/maps/bangsaen.json',
    playable: true,
  },
  {
    id: 'khao-sam-muk-touge',
    name: 'KHAO SAM MUK TOUGE',
    region: 'CHONBURI · COASTAL CLIFF',
    category: 'ROADMAP · IN DEVELOPMENT',
    status: 'roadmap-soon',
    statusLabel: 'ROADMAP · COMING SOON',
    description:
      'เส้นทางเลียบหน้าผาเขาสามมุขและโค้งขึ้นเขาชมวิวทะเล สำหรับสายขับโค้งและซูเปอร์ไบค์',
    highlights: ['CLIFF ROAD', 'HAIRPIN CORNERS', 'SEA OVERLOOK'],
    playable: false,
  },
  {
    id: 'chonburi-bay-express',
    name: 'CHONBURI BAY EXPRESS',
    region: 'COASTAL ELEVATED HIGHWAY',
    category: 'ROADMAP · IN DEVELOPMENT',
    status: 'roadmap-soon',
    statusLabel: 'ROADMAP · COMING SOON',
    description:
      'ทางยกระดับเลียบอ่าวชลบุรีสำหรับการวิ่งทำความเร็วปลายยาวต่อเนื่องทั้งกลางวันและยามเย็น',
    highlights: ['TOP SPEED', 'MULTI-LANE', 'COASTAL BRIDGE'],
    playable: false,
  },
];

export function getMapConfig(id: string): MapConfig {
  return MAP_CATALOG.find((m) => m.id === id) ?? MAP_CATALOG[0];
}
