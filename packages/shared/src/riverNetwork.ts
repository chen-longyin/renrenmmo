import { mulberry32, Terrain } from './map';
import type { Bridge, GameMap, Obstacle } from './map';
import type { Point } from './pathfinding';
import type { Crossing } from './worldLayout';
import type { WorldSites } from './worldObjects';
import { ISLE_CAMP, ISLE_OUTCROPS, VEIN_BEDS, VEIN_SITES } from './isleScenery';

export const IRON_ISLE = { x: 362, z: 79.5, name: '铁心洲' } as const;
export const CORE_VEIN_ID = 'mine_isle_core';

type Ground = Pick<GameMap, 'seed' | 'size' | 'terrain' | 'blocked'>;
type Knot = [number, number];

/** 分段三次插值。单调段按两边坡度取切线，转向处自然收平，避免越过控制点。 */
function curve(knots: Knot[]) {
  const slopes = knots.slice(1).map(([z, x], i) => (x - knots[i][1]) / (z - knots[i][0]));
  const tangent = knots.map((_, i) => {
    const a = slopes[i - 1] ?? slopes[0], b = slopes[i] ?? slopes[slopes.length - 1];
    return a * b <= 0 ? 0 : 2 * a * b / (a + b);
  });
  return (z: number) => {
    let i = 0;
    while (i + 2 < knots.length && z > knots[i + 1][0]) i++;
    const [a, x] = knots[i], [b, y] = knots[i + 1];
    const t = Math.max(0, Math.min(1, (z - a) / (b - a)));
    return x + (y - x) * t * t * (3 - 2 * t)
      + t * (1 - t) * (b - a) * ((1 - t) * tangent[i] - t * tangent[i + 1]);
  };
}

/** 每行存两对左闭右开河岸。第二段为空时填零。桥下也保留水道，水纹跨桥连续。 */
export function paintValleyRiver(ground: Ground, reserved: Uint8Array, centers: Uint16Array,
  crossings: readonly Crossing[]): Uint16Array {
  const { seed, terrain, size, blocked } = ground;
  const spans = new Uint16Array(size * 4);
  const mid = size / 2, rng = mulberry32(seed ^ 0x79d4c1);
  const offset = () => rng() * 2 - 1;
  const phase = rng() * 2 * Math.PI;
  const flip = rng() < .5 ? 1 : -1;
  const turns: Knot[] = [[0, 9 * offset()], [22, 1], [134, -2], [150, -6 * flip]];
  // 每段有自己的弯顶、河宽和一处次弯。过桥只锚定桥轴，不锁死相邻的整段河流。
  for (let i = 1; i < crossings.length; i++) {
    const start = crossings[i].row, end = crossings[i + 1]?.row ?? size;
    const peak = i === 2 || i === 3 ? 10 + rng() : 17 + rng() * 7;
    const before = rng() < .5;
    turns.push([start, 0], [start + (end - start) * (.31 + offset() * .09), flip * (before ? peak : peak * .42)],
      [start + (end - start) * (.71 + offset() * .08), -flip * (before ? peak * .42 : peak)]);
  }
  turns.push([size, -6 * flip]);
  const axis = curve(turns);
  const left = curve([[23, 0], [31, 17], [45, 36], [57, 39], [70, 47], [79, 47],
    [95, 43], [105, 38], [120, 19], [130, 8], [136, 0]]);
  const right = curve([[23, 0], [32, 21], [45, 36], [60, 46], [79, 47],
    [88, 48], [102, 37], [115, 30], [128, 11], [136, 0]]);
  const fork = curve([[0, 6], [12, 8], [23, 16], [136, 16], [152, 7]]);
  for (let z = 0; z < size; z++) {
    let nearest = size;
    for (const b of crossings) if (b.id !== 'north3') nearest = Math.min(nearest, Math.abs(z - b.row));
    const plaza = Math.abs(z - mid);
    const wave = Math.sin(z / 7 + phase);
    const edge = (side: number) => Math.sin(z / 3.7 + phase * side) * .74 + Math.sin(z / 12 + side) * .85;
    const channel = (index: number, lo: number, hi: number) => {
      const start = Math.round(lo), end = Math.round(hi);
      spans[4 * z + index] = start;
      spans[4 * z + index + 1] = end;
      const base = z * size;
      terrain.fill(Terrain.Bank, base + start - 2, base + end + 2);
      terrain.fill(Terrain.Water, base + start, base + end);
      blocked.fill(1, base + start, base + end);
      reserved.fill(1, base + start - 2, base + end + 2);
    };
    if (z >= 24 && z < 136) {
      const taper = Math.min(1, (z - 23) / 7, (136 - z) / 7, Math.abs(z - 79) / 8, Math.abs(z - 45) / 6);
      const a = Math.round(mid - left(z) + taper * edge(-1));
      const b = Math.round(mid + right(z) + taper * edge(1));
      centers[z] = Math.round((a + b) / 2);
      const width = (side: number) => 16 + Math.round(taper * (2.3 * wave + edge(side)));
      channel(0, a - width(-1), a);
      channel(2, b, b + width(1));
      reserved.fill(1, z * size + a, z * size + b);
      for (let x = a + 2; x < b - 2; x++) {
        const dist = Math.hypot((x - mid) * .86, z - 79);
        if (dist < 13 + wave || z < 46 + Math.cos(x / 4) || Math.abs(x - mid) > 32 + wave * 4)
          terrain[z * size + x] = Terrain.Stone;
        if (z > 118 + 3 * Math.cos(x / 6)) terrain[z * size + x] = Terrain.Bank;
      }
      continue;
    }
    const bend = Math.min(1, nearest / 7);
    const x = mid + axis(z) + bend * (wave * .74 + 1.38 * Math.sin(z / 3.51));
    const limit = z >= 271 && z <= 453 ? 13 : 26;
    const half = 5.5 + 1.5 * Math.sin(z / 14 + phase);
    const bank = (side: number) => {
      if (z < 152) return x + side * fork(z);
      const width = Math.min(7.5, Math.max(3.5, half + edge(side)));
      const base = Math.max(width, 9.5 - Math.max(0, plaza - 7) * .32);
      const extent = base * bend + (plaza < 10 ? 9.5 : 5) * (1 - bend);
      // 桥板覆盖实际的水格，两端各有干地支承。
      const cap = plaza <= 8 ? 11 : nearest <= 3 ? 7 : 34;
      return mid + side * Math.min(cap, (x - mid) * side + extent);
    };
    const lo = bank(-1), hi = bank(1);
    const correction = Math.round((Math.round(lo) + Math.round(hi)) / 2) - mid;
    const shift = Math.min(limit, Math.max(-limit, correction)) - correction;
    channel(0, lo + shift, hi + shift);
    centers[z] = nearest === 0 ? mid : Math.round((spans[z * 4] + spans[z * 4 + 1]) / 2);
  }
  return spans;
}

export function islandBridges(crossing: Crossing, spans: Uint16Array): Bridge[] {
  const result: Bridge[] = [];
  for (const main of [true, false]) for (const west of [true, false]) {
    const row = crossing.row - (main ? 0 : 34), d = main ? 9 : 5, z = row - (d - 1) / 2;
    let left = Infinity, right = 0;
    for (let j = z; j < z + d; j++) {
      const i = 4 * j + (west ? 0 : 2);
      left = Math.min(left, spans[i] - 1);
      right = Math.max(right, spans[i + 1] + 1);
    }
    result.push({ ...crossing, row, x: left, z, w: right - left, d,
      span: west ? main ? 'westMain' : 'westSide' : main ? 'eastMain' : 'eastSide' });
  }
  return result;
}

/** 两条进岛线路接入环路，中央矿脉旁保留通路，南营地也可从两侧绕行。 */
export function islandRoads(sign: number, road: (width: number, ...points: Point[]) => void) {
  const at = (dx: number, z: number) => ({ x: IRON_ISLE.x + sign * dx, z: z + .5 });
  road(1.65, at(60, 45), at(69, 64), at(70, 84), at(62, 110), at(44, 134), at(44, 170));
  road(2.4, at(81, 52), at(81, 45), at(31, 45), at(19, 46 - sign), at(11, 48), at(0, 49));
  road(3.4, at(102, 79), at(11, 79), at(0, 84));
  road(2, at(11, 79), at(0, 73));
  road(1.95, at(27, 45), at(25 + sign, 54), at(23, 65), at(28 - sign, 74), at(30, 79),
    at(28, 88), at(25, 96), at(20 + sign, 104), at(15, 110), at(7, 112 - sign), at(0, 113));
  road(1.54, at(23, 60), at(16, 61 - sign), at(10, 67), at(0, 73));
  road(1.6, at(0, 84), at(10, 90 + sign), at(14, 97), at(25, 96));
  if (sign < 0) {
    road(1.7, at(0, 49), at(3, 61), at(0, 73));
    road(1.7, at(0, 84), at(-3, 101), at(0, 113));
  }
}

export function placeIronIsle(sites: WorldSites, place: (o: Obstacle) => void, map: Ground) {
  const mid = IRON_ISLE.x;
  for (const [dx, z, w, d, h] of ISLE_OUTCROPS) {
    place({ kind: 'rock', x: mid + dx, z, w, d, h });
  }
  for (const [model, dx, z, height, yaw] of ISLE_CAMP) {
    const x = mid + dx;
    sites.props.push({ model, x: x + .5, z: z + .5, height, yaw });
    const radius = model === 'Wagon' ? 1 : 0;
    for (let row = z - radius; row <= z + radius; row++)
      map.blocked.fill(1, row * map.size + x - radius, row * map.size + x + radius + 1);
  }
  for (const [suffix, dx, row] of VEIN_SITES) {
    const id = 'mine_isle_' + suffix;
    const core = id === CORE_VEIN_ID, x = mid + dx, z = row + .5;
    const { w, d, h } = core ? VEIN_BEDS.core : VEIN_BEDS.refined;
    place({ kind: 'rock', x: x - w / 2, z: row - (d - 1) / 2, w, d, h });
    sites.objects.push({ id, x, z, at: { x, z: z + 1 + d / 2 }, rockHeight: h, kind: 'mine',
      mine: core ? 'core' : 'refined', name: core ? '富集精铁矿脉' : '精铁矿脉', model: 'Mineral' });
  }
}
