import type { Faction, Village } from './villages';
import type { RegularMonsterKind } from './monsters';
import type { Bridge, CellRect, GameMap } from './map';
import type { Point } from './pathfinding';

/** 桥的编号从中央向两端递增。数组顺序只用于地图展示，存档和玩法使用固定身份。 */
export const CROSSINGS = [
  { id: 'north3', name: '北三桥', row: 112, style: 'timber' },
  { id: 'north2', name: '北二桥', row: 240, style: 'stone' },
  { id: 'north1', name: '北一桥', row: 384, style: 'timber' },
  { id: 'middle', name: '中桥', row: 512, style: 'plaza' },
  { id: 'south1', name: '南一桥', row: 640, style: 'timber' },
  { id: 'south2', name: '南二桥', row: 784, style: 'stone' },
  { id: 'south3', name: '南三桥', row: 912, style: 'stone' },
] as const;
export type Crossing = typeof CROSSINGS[number];
export type BridgeId = Crossing['id'];

export function bridgeById(map: Pick<GameMap, 'bridges'>, id: BridgeId): Bridge | undefined {
  const named = map.bridges.find(b => b.id === id);
  if (named || map.bridges.some(b => b.id)) return named;
  // 独立小图和测试地图仍允许只提供矩形。
  const index = (['north1', 'middle', 'south1'] as BridgeId[]).indexOf(id);
  return index < 0 ? undefined : map.bridges[index];
}

export function bridgeCenter(b: Bridge): Point { return { x: b.x + b.w / 2, z: b.z + b.d / 2 }; }

export const HOME_X = { stonewatch: 352, tidebound: 672 } as const;
export const STARTER_REGIONS: readonly (CellRect & { faction: Faction })[] = [
  { faction: 'stonewatch', x: HOME_X.stonewatch - 128, z: 384, w: 256, d: 256 },
  { faction: 'tidebound', x: HOME_X.tidebound - 128, z: 384, w: 256, d: 256 },
];

export const MOUNTAINS = [
  { name: '霜顶山脉', x: 188, z: 130, height: 30 },
  { name: '风蚀山脉', x: 836, z: 162, height: 24 },
  { name: '黑岩山脉', x: 175, z: 941, height: 25 },
  { name: '赤石山脉', x: 849, z: 952, height: 28 },
] as const;
export const PASS_OFFSETS = [-56, 56] as const;

export const LAKES = [
  { name: '松针湖', x: 228, z: 288, rx: 45, rz: 28 },
  { name: '风镜湖', x: 820, z: 322, rx: 34, rz: 43 },
  { name: '月牙湖', x: 157, z: 602, rx: 44, rz: 31 },
  { name: '芦花湖', x: 867, z: 612, rx: 46, rz: 26 },
] as const;
export const PONDS = [[95, 376], [306, 198], [717, 278], [939, 444],
  [273, 552], [752, 550], [428, 738], [626, 845]] as const;

export const Biome = { Mountain: 0, Canyon: 1, Pine: 2, Grove: 3, Prairie: 4, Marsh: 5, Waste: 6, Rift: 7 } as const;
export type Biome = typeof Biome[keyof typeof Biome];
/** 每 64×64 米的树、岩、地被目标。道路、湖面和建筑占用的面积不计。 */
export const VEGETATION = [
  [10, 38, 66], [6, 43, 48], [82, 12, 235], [48, 9, 147],
  [11, 7, 96], [18, 9, 164], [7, 22, 44], [5, 30, 38],
] as const;

/** 位置落在路肩或野外空地上，实际中心由地形生成时就近选定。 */
export const EXPLORATION = [
  ['霜顶矿道', 132, 93], ['石匠小屋遗址', 244, 175], ['红岩采石场', 793, 904],
  ['风蚀石门', 892, 215], ['旧栈道', 780, 111], ['碎石岗', 690, 230],
  ['松林伐木场', 282, 412], ['猎人小径', 332, 330], ['北坡木场', 400, 102],
  ['白桦营地', 720, 433], ['晨露树桩', 697, 382], ['林中驿站', 628, 307],
  ['牧场栅栏', 332, 624], ['草甸驿车', 407, 571], ['东岸货栈', 694, 507],
  ['芦花渔场', 818, 614], ['松针湖码头', 276, 288], ['芦滩木栈', 533, 639],
  ['废弃车队', 281, 740], ['断垣营地', 742, 753], ['南路废塔', 397, 809],
  ['裂隙石阵', 191, 876], ['荒原残垒', 858, 863], ['守望者遗迹', 647, 924],
] as const;
export interface Discovery extends Point { name: string; biome: Biome }

/** 世界地图图例和怪物规划共同使用的搜索中心。 */
export function habitatCenter(home: Village, kind: RegularMonsterKind, level: number): Point {
  const east = home.faction === 'tidebound', sign = east ? 1 : -1;
  if (level >= 21) return { x: east ? 920 : 100, z: level <= 25 ? 140 : 900 };
  if (kind === 'wolf') return { x: home.x + sign * 43, z: 447 };
  if (kind === 'slime') return { x: home.x + sign * 56, z: 562 };
  if (kind === 'mushroom') return { x: home.x + sign * 87, z: 422 };
  if (level === 10) return { x: home.x + sign * 78, z: 607 };
  switch (kind) {
    case 'bull': return { x: east ? 710 : 330, z: 700 };
    case 'ghost': return { x: east ? 760 : 250, z: east ? 730 : 720 };
    case 'skullGhost': return { x: east ? 820 : 200, z: 800 };
    case 'demon': return { x: east ? 900 : 120, z: 850 };
  }
}
