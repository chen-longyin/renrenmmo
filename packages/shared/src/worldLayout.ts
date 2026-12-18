import { MAP_SIZE, VALLEY_V12_SIZE } from './constants';
import type { Faction, Village } from './villages';
import type { RegularMonsterKind } from './monsters';
import type { Bridge, CellRect, GameMap } from './map';
import type { Point } from './pathfinding';

/** 桥的编号从中央向两端递增。数组顺序只用于地图展示，存档和玩法使用固定身份。 */
const BRIDGE_PLANS = [
  { id: 'north3', name: '北三桥', row: 112, style: 'timber' },
  { id: 'north2', name: '北二桥', row: 240, style: 'stone' },
  { id: 'north1', name: '北一桥', row: 384, style: 'timber' },
  { id: 'middle', name: '中桥', row: 512, style: 'plaza' },
  { id: 'south1', name: '南一桥', row: 640, style: 'timber' },
  { id: 'south2', name: '南二桥', row: 784, style: 'stone' },
  { id: 'south3', name: '南三桥', row: 912, style: 'stone' },
] as const;
export type Crossing = Omit<typeof BRIDGE_PLANS[number], 'row'> & { row: number };
export type BridgeId = Crossing['id'];

export function bridgeById(map: Pick<GameMap, 'bridges'>, id: BridgeId): Bridge | undefined {
  // 单点旧接口固定取西主桥。通路绘制和寻路遍历全部桥面，不依赖数组顺序。
  const named = map.bridges.find(b => b.id === id && (!b.span || b.span === 'westMain'));
  if (named || map.bridges.some(b => b.id)) return named;
  // 独立小图和测试地图仍允许只提供矩形。
  const index = (['north1', 'middle', 'south1'] as BridgeId[]).indexOf(id);
  return index < 0 ? undefined : map.bridges[index];
}

export function bridgeCenter(b: Bridge): Point { return { x: b.x + b.w / 2, z: b.z + b.d / 2 }; }

/** 村外转上南北主道的位置也用于客户端分段导航，避开原尺寸的房屋和围栏。 */
export const VILLAGE_ROAD_OFFSET = 32;

const MOUNTAIN_PLANS = [
  { name: '霜顶山脉', x: 188, z: 130, height: 30 },
  { name: '风蚀山脉', x: 836, z: 162, height: 24 },
  { name: '黑岩山脉', x: 175, z: 941, height: 25 },
  { name: '赤石山脉', x: 849, z: 952, height: 28 },
] as const;

const LAKE_PLANS = [
  { name: '松针湖', x: 228, z: 288, rx: 45, rz: 28 },
  { name: '风镜湖', x: 820, z: 322, rx: 34, rz: 43 },
  { name: '月牙湖', x: 157, z: 602, rx: 44, rz: 31 },
  { name: '芦花湖', x: 867, z: 612, rx: 46, rz: 26 },
] as const;
const POND_PLANS = [[95, 376], [306, 198], [717, 278], [939, 444],
  [273, 552], [752, 550], [428, 738], [626, 845]] as const;

export const Biome = { Mountain: 0, Canyon: 1, Pine: 2, Grove: 3, Prairie: 4, Marsh: 5, Waste: 6, Rift: 7 } as const;
export type Biome = typeof Biome[keyof typeof Biome];
/** 每 64×64 米的树、岩、地被目标。道路、湖面和建筑占用的面积不计。 */
export const VEGETATION = [
  [10, 38, 66], [6, 43, 48], [82, 12, 235], [48, 9, 147],
  [11, 7, 96], [18, 9, 164], [7, 22, 44], [5, 30, 38],
] as const;

/** 位置落在路肩或野外空地上，实际中心由地形生成时就近选定。 */
const DISCOVERY_PLANS = [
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

/** 只投影布局锚点和地貌轮廓。以中轴对称取整，避免半格时两岸相差一格。 */
function buildValleyLayout(size: number) {
  const center = size / 2, scale = size / VALLEY_V12_SIZE;
  const length = (d: number) => Math.sign(d) * Math.round(Math.abs(d) * scale);
  const axis = (n: number) => center + length(n - VALLEY_V12_SIZE / 2);
  const point = (x: number, z: number) => ({ x: axis(x), z: axis(z) });
  const homes = { stonewatch: axis(352), tidebound: axis(672) };
  const half = length(128);
  const starters: readonly (CellRect & { faction: Faction })[] = (['stonewatch', 'tidebound'] as const)
    .map(faction => ({ faction, x: homes[faction] - half, z: center - half, w: half * 2, d: half * 2 }));
  return {
    center, scale, length, axis, point, homes, starters,
    crossings: BRIDGE_PLANS.map(b => ({ ...b, row: axis(b.row) })),
    mountains: MOUNTAIN_PLANS.map(m => ({ ...m, ...point(m.x, m.z) })),
    passes: [-length(56), length(56)],
    lakes: LAKE_PLANS.map(l => ({ ...l, ...point(l.x, l.z), rx: length(l.rx), rz: length(l.rz) })),
    // 东南小池避开向东侧村庄平移的南北主路。
    ponds: POND_PLANS.map(([x, z]) => [axis(x) + (x === 626 && size === MAP_SIZE ? 16 : 0), axis(z)] as const),
    exploration: DISCOVERY_PLANS.map(([name, x, z]) => [name, axis(x), axis(z)] as const),
  };
}

const current = buildValleyLayout(MAP_SIZE);
const previous = buildValleyLayout(VALLEY_V12_SIZE);
export function valleyLayout(size: number) {
  if (size === MAP_SIZE) return current;
  if (size === VALLEY_V12_SIZE) return previous;
  throw new Error('未知的七桥河谷尺寸 ' + size);
}
export const { crossings: CROSSINGS, homes: HOME_X, starters: STARTER_REGIONS, mountains: MOUNTAINS,
  passes: PASS_OFFSETS, lakes: LAKES, ponds: PONDS, exploration: EXPLORATION } = current;

/** 世界地图图例和怪物规划共同使用的搜索中心。 */
export function habitatCenter(home: Village, kind: RegularMonsterKind, level: number): Point {
  const east = home.faction === 'tidebound', sign = east ? 1 : -1;
  const { axis, length } = current;
  const nearby = (dx: number, z: number) => ({ x: home.x + sign * length(dx), z: axis(z) });
  if (level >= 21) return { x: east ? 665 : 59, z: level <= 25 ? 90 : 648 };
  if (kind === 'wolf') return nearby(43, 447);
  if (kind === 'slime') return nearby(56, 562);
  if (kind === 'mushroom') return nearby(87, 422);
  if (level === 10) return nearby(78, 607);
  // 南部活动圈仍要避开新手区外 60 米，并为每岸各级怪物留下替换驻点。
  switch (kind) {
    case 'bull': return { x: east ? 465 : 245, z: 544 };
    case 'ghost': return { x: east ? 536 : 177, z: 545 };
    case 'skullGhost': return { x: east ? 592 : 131, z: 583 };
    case 'demon': return { x: east ? 640 : 84, z: 601 };
  }
}
