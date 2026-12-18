import { bridgeById, isWalkable, MAP_SIZE, riverBank, Terrain, VALLEY_V12_SIZE, villageAt, villagePositions } from '@mmo/shared';
import type { CellRect, Faction, GameMap, Point } from '@mmo/shared';

function contains(rect: CellRect, p: Point): boolean {
  return p.x >= rect.x && p.x < rect.x + rect.w && p.z >= rect.z && p.z < rect.z + rect.d;
}

/** 入场先取整到厘米，快照再取整到 2 厘米。格内最后一个快照刻度是 0.98 米。
 * 写入 real 前只收回越过这个刻度的部分，保证三种精度都留在原格内。
 */
function playerCoordinate(value: number): number {
  return Math.fround(Math.min(value, Math.floor(value) + .98));
}

/** 迁移 027。房屋、桥面和村内布局尺寸不变，只有野外坐标按比例投影。
 * 先按 PostgreSQL real 精度取整，再验格子，避免写库时舍入到隔壁的墙或河水。
 */
export function compactValleyRelocator(old: GameMap, map: GameMap) {
  if (old.seed !== map.seed || old.size !== VALLEY_V12_SIZE || map.size !== MAP_SIZE || !old.expansion || !map.expansion) {
    throw new Error('迁移 027 需要同一种子的布局 12 和 13');
  }
  const villages = villagePositions(map.size);
  const oldVillages = villagePositions(old.size);
  const oldHouses = old.obstacles.filter(o => o.kind === 'house');
  const houses = map.obstacles.filter(o => o.kind === 'house');
  const scale = map.size / old.size;
  const shifted = (p: Point, from: Point, to: Point) => ({
    x: playerCoordinate(p.x + (to.x - from.x)), z: playerCoordinate(p.z + (to.z - from.z)),
  });
  return (p: Point, faction?: Faction): Point => {
    const source = {
      x: Number.isFinite(p.x) ? Math.max(0, Math.min(old.size - .01, p.x)) : old.size / 2,
      z: Number.isFinite(p.z) ? Math.max(0, Math.min(old.size - .01, p.z)) : old.size / 2,
    };
    const bank = riverBank(old, source.x, source.z);
    const sameBank = (x: number, z: number) => isWalkable(map, x, z) && riverBank(map, x, z) === bank;
    if (faction) {
      const house = oldHouses.find(h => contains(h, source));
      const bridge = old.bridges.find(b => contains(b, source));
      const village = oldVillages.find(v => Math.abs(source.x - v.x) <= 24 && Math.abs(source.z - v.z) <= 23);
      const from = house ?? bridge ?? village;
      const to = house ? houses.find(h => h.houseId === house.houseId)
        : bridge?.id ? bridgeById(map, bridge.id) : villages.find(v => v.faction === village?.faction);
      if (from && to) {
        const at = shifted(source, from, to);
        if (sameBank(at.x, at.z)) return at;
      }
    }
    const coordinate = faction ? playerCoordinate : Math.fround;
    const target = { x: coordinate(source.x * scale), z: coordinate(source.z * scale) };
    const valid = (x: number, z: number) => sameBank(x, z) &&
      map.terrain[Math.floor(z) * map.size + Math.floor(x)] !== Terrain.Bridge &&
      !villageAt(villages, x, z) && !houses.some(h => contains(h, { x, z }));
    if (valid(target.x, target.z)) return target;

    return nearestLand(target, map.size, valid);
  };
}

/** 迁移 035 只处理失效或归属改变的位置。旧北三桥和被新河道包围的陆地均回原岸。 */
export function ironIsleRelocator(old: GameMap, map: GameMap) {
  if (old.seed !== map.seed || old.size !== MAP_SIZE || map.size !== MAP_SIZE ||
      !old.expansion || old.expansion.riverSpans || !map.expansion?.riverSpans)
    throw new Error('迁移 035 需要同一种子的布局 14 和 15');
  const villages = villagePositions(map.size), houses = map.obstacles.filter(o => o.kind === 'house');
  return (p: Point, faction?: Faction): Point => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) throw new Error('迁移 035 的坐标无效');
    const bank = riverBank(old, p.x, p.z);
    const valid = (x: number, z: number) => isWalkable(map, x, z) && riverBank(map, x, z) === bank;
    const coord = faction ? playerCoordinate : Math.fround;
    const at = { x: coord(p.x), z: coord(p.z) };
    const bridge = (x: number, z: number) => map.terrain[Math.floor(z) * map.size + Math.floor(x)] === Terrain.Bridge;
    if (valid(at.x, at.z) && (!bridge(at.x, at.z) ||
      old.terrain[Math.floor(p.z) * old.size + Math.floor(p.x)] === Terrain.Bridge)) return at;
    const target = { x: Math.max(0, Math.min(map.size - .01, at.x)), z: Math.max(0, Math.min(map.size - .01, at.z)) };
    return nearestLand(target, map.size, (x, z) => valid(x, z) && !bridge(x, z) &&
      !villageAt(villages, x, z) && !houses.some(h => contains(h, { x, z })));
  };
}

function nearestLand(target: Point, size: number, valid: (x: number, z: number) => boolean): Point {
  // 按距投影点的实际距离选最近格心。搜完一圈后，更远的格心至少相距 r + 0.5 米。
  const cx = Math.floor(target.x), cz = Math.floor(target.z);
  let nearest: Point | undefined, best = Infinity;
  const visit = (x: number, z: number) => {
    const d = (x - target.x) ** 2 + (z - target.z) ** 2;
    if (d < best && valid(x, z)) { nearest = { x, z }; best = d; }
  };
  for (let r = 0; r < size; r++) {
    for (let i = -r; i <= r; i++) {
      visit(cx + .5 + i, cz + .5 - r);
      if (r) visit(cx + .5 + i, cz + .5 + r);
      if (Math.abs(i) < r) {
        visit(cx + .5 - r, cz + .5 + i);
        visit(cx + .5 + r, cz + .5 + i);
      }
    }
    if (nearest && best <= (r + .5) ** 2) return nearest;
  }
  throw new Error('找不到原岸的可通行落点');
}
