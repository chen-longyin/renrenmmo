import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { Pool } from 'pg';
import { expect, it } from 'vitest';
import {
  bridgeById, bridgeCenter, generateMap, generateValley14, houseDoorCells, isWalkable, Pathfinder, riverBank,
  SNAPSHOT_EVERY_TICKS, Terrain, TICK_MS, VALLEY_V12_SIZE, villageAt, villagePositions,
} from '@mmo/shared';
import type { Point, ServerMsg } from '@mmo/shared';
import { compactValleyRelocator } from '../src/compactValleyMigration';
import { migrate } from '../src/db';
import { relicWorldKey } from '../src/relicStore';
import { World } from '../src/world';

const seed = 20261127;
const old = generateMap(seed, VALLEY_V12_SIZE), map = generateValley14(seed);
const relocate = compactValleyRelocator(old, map);

it('迁移使用的布局 12 与升级前的河道、通行格、地貌、建筑和交互点一致', () => {
  const { blocked, terrain, expansion, obstacles, sites, landmarks, bridges } = old;
  // 来自缩图前提交 9dd1465 的原始地图。新布局的改动不能影响这份迁移输入。
  const digest = createHash('sha256').update(blocked).update(terrain).update(expansion!.riverCenters)
    .update(expansion!.biomes).update(expansion!.elevation)
    .update(JSON.stringify({ obstacles, sites, landmarks, bridges })).digest('hex');
  expect(digest).toBe('ae57a93ab3304c126023dbb8cf4e1c2cb96e6b7d9257b7242b9c86f524322e9c');
});

it('角色保留村内偏移、原房屋门洞和桥面，进入对方村庄的角色不会被送回本村', () => {
  const villages = villagePositions(map.size);
  for (const [i, v] of villagePositions(old.size).entries()) {
    for (const offset of [-14, -4.75, 0, 5.25, 14]) {
      const p = { x: v.x + offset, z: v.z + .5 };
      const at = relocate(p, 'stonewatch');
      expect(at).toEqual({ x: villages[i].x + offset, z: villages[i].z + .5 });
      expect(villageAt(villages, at.x, at.z)?.faction).toBe(villageAt(villagePositions(old.size), p.x, p.z)?.faction);
    }
  }
  for (const h of old.obstacles) if (h.kind === 'house') {
    const door = houseDoorCells(h)[0];
    const next = map.obstacles.find(o => o.kind === 'house' && o.houseId === h.houseId)!;
    expect(relocate({ x: door.x + .5, z: door.z + .5 }, 'tidebound'))
      .toEqual({ x: next.x + door.x - h.x + .5, z: next.z + door.z - h.z + .5 });
  }
  for (const b of old.bridges) {
    expect(relocate(bridgeCenter(b), 'stonewatch')).toEqual(bridgeCenter(bridgeById(map, b.id!)!));
  }
});

it('旧角色迁移后，存档、入场消息和首帧二进制快照落在同一可走格', () => {
  const world = new World(map), path = new Pathfinder(map);
  let now = 0;
  const check = (source: Point, cellX: number, cellZ: number) => {
    const saved = relocate(source, 'stonewatch');
    const messages: ServerMsg[] = [];
    const id = world.join('迁移' + now, { send: m => messages.push(m) }, now, saved);
    for (let i = 0; i < SNAPSHOT_EVERY_TICKS; i++) world.tick(now += TICK_MS);
    const enter = messages.flatMap(m => m.t === 'enter' ? m.entities : []).find(e => e.id === id)!;
    const snap = messages.flatMap(m => m.t === 'snap' ? m.entities : []).find(e => e[0] === id)!;
    for (const { x, z } of [saved, enter, { x: snap[1], z: snap[2] }]) {
      expect([Math.floor(x), Math.floor(z)]).toEqual([cellX, cellZ]);
      expect(isWalkable(map, x, z)).toBe(true);
      expect(riverBank(map, x, z)).toBe(riverBank(old, source.x, source.z));
    }
    return enter;
  };
  // 前者入场就会进障碍，后者入场时可走，但按 2 厘米编码后会进障碍。
  for (const x of [305.5, 305.49]) {
    const enter = check({ x, z: 366.5 }, 215, 259);
    expect(path.findPath(enter.x, enter.z, 213, 259.13)).not.toBeNull();
  }
  check({ x: 1023.99, z: 1023.99 }, 723, 723);
  check({ x: 511.999, z: 512.99 }, 361, 362);
  check({ x: 352.99, z: 512.999 }, 249, 362);
  const house = old.obstacles.find(o => o.kind === 'house')!;
  const door = houseDoorCells(house)[0];
  const next = map.obstacles.find(o => o.kind === 'house' && o.houseId === house.houseId)!;
  check({ x: door.x + .999, z: door.z + .999 }, next.x + door.x - house.x, next.z + door.z - house.z);
  // 静态掉落不经过角色坐标编码。
  expect(relocate({ x: 305.5, z: 366.5 }).x).toBe(215.998046875);
});

it('野外重连和掉落按比例缩图，靠近河岸、房屋、山体与边界时也能在原岸落脚', () => {
  const villages = villagePositions(map.size);
  expect(relocate({ x: 256, z: 512 })).toEqual({ x: 181, z: 362 });
  for (const p of [
    { x: 1023.99999, z: 1023.99999 }, { x: 0, z: 0 }, { x: 228, z: 288 }, { x: 836, z: 162 },
    ...old.bridges.map(bridgeCenter), ...villagePositions(old.size), ...old.obstacles.filter(o => o.kind === 'house'),
    ...Array.from(old.expansion!.riverCenters, (x, z) => ({ x: x + (z % 2 ? -6 : 6), z: z + .5 })),
  ]) {
    const at = relocate(p);
    expect(at).toEqual(relocate(p));
    expect(isWalkable(map, at.x, at.z)).toBe(true);
    expect(riverBank(map, at.x, at.z)).toBe(riverBank(old, p.x, p.z));
    expect(villageAt(villages, at.x, at.z)).toBeUndefined();
    expect(map.terrain[Math.floor(at.z) * map.size + Math.floor(at.x)]).not.toBe(Terrain.Bridge);
    expect(map.obstacles.some(h => h.kind === 'house' && at.x >= h.x && at.x < h.x + h.w &&
      at.z >= h.z && at.z < h.z + h.d)).toBe(false);
  }
});

it.runIf(process.env.MMO_TEST_DATABASE_URL).each([false, true])(
  '027 在事务中校正角色、PvP 掉落和本世界物资，失败回滚且成功后不重复执行，连升 026=%s', async together => {
    const pool = new Pool({ connectionString: process.env.MMO_TEST_DATABASE_URL, max: 1 });
    const key = relicWorldKey(seed), other = relicWorldKey(seed + 1);
    try {
      const pending = [...(together ? ['026_river_valley.sql'] : []), '027_compact_valley.sql'];
      const done = (await readdir(new URL('../migrations/', import.meta.url)))
        .filter(file => file.endsWith('.sql') && !pending.includes(file));
      await pool.query(`
        CREATE TEMP TABLE schema_migrations (name text PRIMARY KEY);
        SET search_path TO pg_temp;
        CREATE TEMP TABLE characters (id int, x real, z real, faction text, hp int);
        CREATE TEMP TABLE pvp_drops (id text, x real, z real, owner_id int, expires_at timestamptz);
        CREATE TEMP TABLE relic_cargo (id uuid, x real, z real, owner_id int, expires double precision, revision int, world_key text);
        INSERT INTO characters VALUES (1,512.5,512.5,'stonewatch',37),(2,NULL,NULL,NULL,0),
          (3,305.5,366.5,'stonewatch',63);
        INSERT INTO pvp_drops VALUES ('live',256,512,1,now()+interval '1 hour'),('old',256,512,2,now()-interval '1 hour');
      `);
      await pool.query('INSERT INTO schema_migrations SELECT unnest($1::text[])', [done]);
      const expires = Date.now() + 120000;
      await pool.query(`INSERT INTO relic_cargo VALUES
        (gen_random_uuid(),900,400,1,$1,1,$2),(gen_random_uuid(),256,512,NULL,$1,2,$2),
        (gen_random_uuid(),200,500,1,$1,3,$3),(gen_random_uuid(),200,500,NULL,0,4,$2)`,
      [expires, key, other]);
      const cargo = async () => (await pool.query('SELECT * FROM relic_cargo ORDER BY revision')).rows;
      const before = await cargo();
      await pool.query('ALTER TABLE pvp_drops ADD CONSTRAINT stop_move CHECK (x <> 181)');
      await expect(migrate(pool, map)).rejects.toThrow('stop_move');
      expect(await cargo()).toEqual(before);
      expect((await pool.query('SELECT x FROM characters WHERE id=1')).rows[0].x).toBe(512.5);
      await pool.query('ALTER TABLE pvp_drops DROP CONSTRAINT stop_move');
      expect(await migrate(pool, map)).toEqual(pending);
      const pos = together ? { x: 249.5, z: 362.5 } : { x: 362.5, z: 362.5 };
      expect((await pool.query('SELECT x,z,hp FROM characters ORDER BY id')).rows).toEqual([
        { ...pos, hp: 37 }, { x: null, z: null, hp: 0 },
        { x: expect.closeTo(215.98, 3), z: expect.closeTo(259.127, 3), hp: 63 },
      ]);
      expect((await pool.query('SELECT x,z,owner_id FROM pvp_drops ORDER BY id')).rows)
        .toEqual([{ x: 181, z: 362, owner_id: 1 }, { x: 256, z: 512, owner_id: 2 }]);
      const after = await cargo();
      expect(after[0]).toMatchObject({ owner_id: null, expires, revision: 1 });
      expect(after[0].x).toBeLessThan(400);
      expect(after[1]).toEqual({ ...before[1], x: 181, z: 362 });
      expect(after.slice(2)).toEqual(before.slice(2));
      expect(await migrate(pool, map)).toEqual([]);
      expect(await cargo()).toEqual(after);
    } finally { await pool.end(); }
  },
);
