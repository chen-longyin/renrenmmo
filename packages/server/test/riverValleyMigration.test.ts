import { readdir } from 'node:fs/promises';
import { Pool } from 'pg';
import { expect, it } from 'vitest';
import { generateMap, isWalkable, riverBank, Terrain, VALLEY_V12_SIZE, villageAt, villagePositions } from '@mmo/shared';
import { migrate } from '../src/db';
import { relicWorldKey } from '../src/relicStore';
import { oldRiverCenters, valleyRelocator } from '../src/riverValleyMigration';

it('旧村按安全区、村庄地面和实际房屋判断，保留村外原岸的草地和道路', () => {
  const map = generateMap(20261127, VALLEY_V12_SIZE), relocate = valleyRelocator(map);
  for (const point of [{ x: 488.5, z: 489.5 }, { x: 599.5, z: 489.5 }, { x: 608.99, z: 512.5 }]) {
    expect(relocate(point, 'stonewatch')).toEqual(point);
    expect(relocate(point, 'tidebound')).toEqual(point);
  }
  // 道路进入旧安全区的第一格、圈外的村庄地面，以及草地上的旧村房间。
  for (const point of [{ x: 609.01, z: 512.5 }, { x: 496.5, z: 516.5 }, { x: 611.5, z: 498.5 }]) {
    expect(relocate(point, 'stonewatch')).toEqual({ x: 352.5, z: 512.5 });
    expect(relocate(point, 'tidebound')).toEqual({ x: 672.5, z: 512.5 });
    expect(relocate(point)).toEqual(point);
  }
});

it.each([1, 99, 20261127])('迁移种子 %i 只移动旧村角色和不再适合原岸的坐标', seed => {
  const map = generateMap(seed, VALLEY_V12_SIZE), relocate = valleyRelocator(map);
  const centers = oldRiverCenters(generateMap(seed, 256));
  expect(relocate({ x: 512, z: 512 }, 'tidebound')).toEqual({ x: 672.5, z: 512.5 });
  expect(relocate({ x: 623, z: 512 }, 'stonewatch')).toEqual({ x: 352.5, z: 512.5 });
  const fixed = { x: 384.25, z: 384.5 };
  expect(relocate(fixed, 'tidebound')).toEqual(fixed);
  for (const point of [map.expansion!.dragon, map.expansion!.relic, { x: 228, z: 288 },
    { x: 535, z: 482 }, { x: 836, z: 162 }, { x: 672, z: 512 }]) {
    const { x, z } = relocate(point);
    expect(isWalkable(map, x, z)).toBe(true);
    expect(map.terrain[Math.floor(z) * map.size + Math.floor(x)]).not.toBe(Terrain.Bridge);
    expect(villageAt(villagePositions(map.size), x, z)).toBeUndefined();
    expect(riverBank(map, x, z)).toBe(point.x < centers[Math.floor(point.z)] ? 'west' : 'east');
  }
});

it.runIf(process.env.MMO_TEST_DATABASE_URL)('026 失败时回滚物资，成功后保留有效期、归属和生命值，重启不重复搬迁', async () => {
  const pool = new Pool({ connectionString: process.env.MMO_TEST_DATABASE_URL, max: 1 });
  try {
    const map = generateMap(20261127, VALLEY_V12_SIZE);
    const filename = '026_river_valley.sql';
    const others = (await readdir(new URL('../migrations/', import.meta.url)))
      .filter(file => file.endsWith('.sql') && file !== filename);
    await pool.query(`
      CREATE TEMP TABLE schema_migrations (name text PRIMARY KEY);
      SET search_path TO pg_temp;
      CREATE TEMP TABLE characters (id int, x real, z real, faction text, hp int);
      CREATE TEMP TABLE pvp_drops (id text, x real, z real, owner_id int, expires_at timestamptz);
      CREATE TEMP TABLE relic_cargo (id uuid, x real, z real, owner_id int UNIQUE, expires double precision, revision int, world_key text NOT NULL);
      INSERT INTO characters VALUES (1,512,512,'stonewatch',37),(2,623,512,'tidebound',60),(3,384.25,384.5,'stonewatch',11);
      INSERT INTO pvp_drops VALUES ('live',228,288,2,now()+interval '1 hour'), ('expired',228,288,3,now()-interval '1 hour');
    `);
    await pool.query('INSERT INTO schema_migrations SELECT unnest($1::text[])', [others]);
    const expires = Date.now() + 120000;
    const key = relicWorldKey(map.seed), other = relicWorldKey(20261201);
    await pool.query(`INSERT INTO relic_cargo VALUES
      (gen_random_uuid(),800,400,1,$1,5,$2),
      (gen_random_uuid(),228,288,NULL,$1,6,$2),
      (gen_random_uuid(),483.5,35.5,NULL,$1,7,$3),
      (gen_random_uuid(),800,400,2,$1,8,$3),
      (gen_random_uuid(),228,288,3,0,9,$2)`, [expires, key, other]);
    const readCargo = async () => (await pool.query('SELECT * FROM relic_cargo ORDER BY revision')).rows;
    const before = await readCargo();
    await expect(migrate(pool)).rejects.toThrow(filename);
    // 在物资落地后让角色搬迁失败，确认持货关系和坐标一起回滚。
    await pool.query('ALTER TABLE characters ADD CONSTRAINT reject_move CHECK (x <> 352.5)');
    await expect(migrate(pool, map)).rejects.toThrow('reject_move');
    expect(await readCargo()).toEqual(before);
    await pool.query('ALTER TABLE characters DROP CONSTRAINT reject_move');
    expect(await migrate(pool, map)).toEqual([filename]);
    expect((await pool.query('SELECT x,z,hp FROM characters ORDER BY id')).rows).toEqual([
      { x: 352.5, z: 512.5, hp: 37 }, { x: 672.5, z: 512.5, hp: 60 }, { x: 384.25, z: 384.5, hp: 11 },
    ]);
    const relocate = valleyRelocator(map);
    const after = await readCargo();
    expect(after[0]).toEqual({ ...before[0], ...relocate({ x: 512, z: 512 }), owner_id: null });
    expect(after[0].x).toBeGreaterThan(470);
    expect(after[1]).toEqual({ ...before[1], ...relocate({ x: 228, z: 288 }) });
    expect(after[1]).not.toEqual(before[1]);
    // 另一种子的地面物资和随身物资、本种子过期的物资均不应改写。
    expect(after.slice(2)).toEqual(before.slice(2));
    const [expired, live] = (await pool.query('SELECT x,z,owner_id FROM pvp_drops ORDER BY id')).rows;
    expect(expired).toEqual({ x: 228, z: 288, owner_id: 3 });
    expect(live).toEqual({ ...relocate({ x: 228, z: 288 }), owner_id: 2 });
    await pool.query('UPDATE characters SET x=512, z=512 WHERE id=1');
    expect(await migrate(pool, map)).toEqual([]);
    expect((await pool.query('SELECT x FROM characters WHERE id=1')).rows[0].x).toBe(512);
  } finally { await pool.end(); }
});
