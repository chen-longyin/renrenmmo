import { generateMap, isWalkable, LEGACY_MAP_SIZE, riverBank, Terrain, villageAt, villagePosition, villagePositions } from '@mmo/shared';
import type { Faction, GameMap, HouseObstacle, Point } from '@mmo/shared';
import type { PoolClient } from 'pg';
import { releaseRelicCargo, relicWorldKey } from './relicStore';

// 布局 11 把旧的 256 格地图原样放在 1024 格世界的正中。
const OFFSET = 384;

/** 仅迁移 026 使用。按布局 11 的逐行河心还原原岸，包括每座旧桥及旧图以外的弯道。 */
export function oldRiverCenters(old: GameMap): Uint16Array {
  const end = OFFSET + old.size - 1;
  const centers = new Uint16Array(2 * OFFSET + old.size);
  for (let z = 0; z < old.size; z++) {
    const row = old.terrain.subarray(z * old.size, (z + 1) * old.size);
    const first = row.indexOf(Terrain.Water), last = row.lastIndexOf(Terrain.Water);
    const bridge = old.bridges.find(b => z >= b.z && z < b.z + b.d);
    const x = first >= 0 ? (first + last) / 2 : bridge!.x + bridge!.w / 2;
    centers[OFFSET + z] = OFFSET + Math.round(x);
  }
  const bend = (offset: number) => Math.round(9 * Math.sin(offset / 71) + 4 * Math.sin(offset / 29));
  for (let i = 1; i <= OFFSET; i++) {
    centers[OFFSET - i] = centers[OFFSET] + bend(-i);
    centers[end + i] = centers[end] + bend(i);
  }
  return centers;
}

function inHouse(houses: HouseObstacle[], x: number, z: number): boolean {
  return houses.some(h => x >= h.x && x < h.x + h.w && z >= h.z && z < h.z + h.d);
}

/** 角色才随旧村迁移。地面物资排除两座新村、房屋和桥面，保留原岸。 */
export function valleyRelocator(map: GameMap) {
  const old = generateMap(map.seed, LEGACY_MAP_SIZE);
  const centers = oldRiverCenters(old);
  const oldVillages = villagePositions(old.size);
  // 旧小图只生成两村的八栋房屋。村内道路会覆盖地表，个别房间伸出村庄地面。
  const oldHouses = old.obstacles.filter(o => o.kind === 'house');
  const inOldVillage = (p: Point) => {
    const x = Math.floor(p.x) - OFFSET, z = Math.floor(p.z) - OFFSET;
    return x >= 0 && x < old.size && z >= 0 && z < old.size &&
      (villageAt(oldVillages, x, z) || old.terrain[z * old.size + x] === Terrain.Village || inHouse(oldHouses, x, z));
  };
  const villages = villagePositions(map.size);
  const houses = map.obstacles.filter(o => o.kind === 'house');
  const home = (faction: Faction) => {
    const p = villagePosition(map.size, faction);
    return { x: p.x + .5, z: p.z + .5 };
  };
  return (p: Point, faction?: Faction): Point => {
    if (faction && inOldVillage(p)) return home(faction);
    const oldX = Number.isFinite(p.x) ? Math.max(0, Math.min(map.size - 1, Math.floor(p.x))) : 512;
    const oldZ = Number.isFinite(p.z) ? Math.max(0, Math.min(map.size - 1, Math.floor(p.z))) : 512;
    const bank = p.x < centers[oldZ] ? 'west' : 'east';
    const valid = (x: number, z: number) => isWalkable(map, x, z) && riverBank(map, x, z) === bank &&
      map.terrain[Math.floor(z) * map.size + Math.floor(x)] !== Terrain.Bridge &&
      !villageAt(villages, x, z) && !inHouse(houses, x, z);
    if (valid(p.x, p.z)) return { x: p.x, z: p.z };
    let nearest: Point | undefined, best = Infinity;
    const visit = (x: number, z: number) => {
      const d = (x - oldX) ** 2 + (z - oldZ) ** 2;
      if (d >= best || !valid(x + .5, z + .5)) return;
      nearest = { x: x + .5, z: z + .5 };
      best = d;
    };
    for (let r = 0; r < map.size && r * r < best; r++) {
      for (let i = -r; i <= r; i++) {
        visit(oldX + i, oldZ - r); visit(oldX + i, oldZ + r);
        if (Math.abs(i) < r) { visit(oldX - r, oldZ + i); visit(oldX + r, oldZ + i); }
      }
    }
    if (nearest) return nearest;
    if (faction) return home(faction);
    throw new Error('原岸没有可放置物资的野外位置');
  };
}

/** 026、027、035 共用同一批存档和物资落地规则，坐标转换由各自的布局决定。 */
export async function migrateValleyPositions(client: PoolClient, seed: number,
  relocate: (p: Point, faction?: Faction) => Point): Promise<void> {
  const key = relicWorldKey(seed), now = Date.now();
  // 必须在搬迁角色之前按其旧坐标落地。整个迁移使用同一个种子和物资有效期截止点。
  await releaseRelicCargo(client, key, now);
  interface Row extends Point { id: string | number; faction?: Faction }
  // 仅更新确实移动的记录。保留掉落归属、有效期、生命和所有进度。
  const move = async (rows: Row[], sql: string, ...params: (string | number)[]) => {
    const changed = rows.flatMap(p => {
      const at = relocate(p, p.faction);
      return at.x === p.x && at.z === p.z ? [] : [{ id: p.id, ...at }];
    });
    if (changed.length) await client.query(sql, [changed.map(p => p.id), changed.map(p => p.x), changed.map(p => p.z), ...params]);
  };
  await move((await client.query('SELECT id,x,z,faction FROM characters WHERE x IS NOT NULL AND faction IS NOT NULL')).rows,
    'UPDATE characters c SET x=v.x,z=v.z FROM unnest($1::int[],$2::real[],$3::real[]) v(id,x,z) WHERE c.id=v.id');
  await move((await client.query('SELECT id,x,z FROM pvp_drops WHERE expires_at > now()')).rows,
    'UPDATE pvp_drops d SET x=v.x,z=v.z FROM unnest($1::text[],$2::real[],$3::real[]) v(id,x,z) WHERE d.id=v.id');
  await move((await client.query('SELECT id,x,z FROM relic_cargo WHERE world_key=$1 AND expires>$2', [key, now])).rows,
    `UPDATE relic_cargo r SET x=v.x,z=v.z FROM unnest($1::uuid[],$2::real[],$3::real[]) v(id,x,z)
     WHERE r.id=v.id AND r.world_key=$4 AND r.expires>$5`, key, now);
}
