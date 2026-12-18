import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { Pool } from 'pg';
import { expect, it } from 'vitest';
import {
  bridgeCenter, generateMap, generateValley14, houseDoorCells, isWalkable, riverBank, Terrain, villagePositions,
} from '@mmo/shared';
import { ironIsleRelocator } from '../src/compactValleyMigration';
import { migrate } from '../src/db';
import { relicWorldKey } from '../src/relicStore';

const seed = 20261127;
const old = generateValley14(seed), map = generateMap(seed);
const relocate = ironIsleRelocator(old, map);

it('035 的来源和布局 14 的地形、桥梁、通行格、建筑及矿点完全一致', () => {
  const { blocked, terrain, expansion, obstacles, sites, landmarks, bridges } = old;
  const digest = createHash('sha256').update(blocked).update(terrain).update(expansion!.riverCenters)
    .update(expansion!.biomes).update(expansion!.elevation)
    .update(JSON.stringify({ obstacles, sites, landmarks, bridges })).digest('hex');
  expect(digest).toBe('eebae657b5963d1f8fc91666243c0d6bc2e7ae0eb9a9ea74df2c9e9fe87ff85d');
  expect(() => ironIsleRelocator(map, map)).toThrow('布局 14');
});

it('旧北三桥、岛内原陆地与新河道上的角色和物资回原岸，不借迁移登岛', () => {
  const oldBridge = bridgeCenter(old.bridges.find(b => b.id === 'north3')!);
  for (const x of [298, 310, 335, oldBridge.x - 2, oldBridge.x, oldBridge.x + 3, 380, 415, 419]) {
    const p = { x, z: oldBridge.z };
    for (const faction of ['tidebound', 'stonewatch', undefined] as const) {
      const dest = relocate(p, faction);
      expect(isWalkable(map, dest.x, dest.z)).toBe(true);
      expect(riverBank(map, dest.x, dest.z)).toBe(riverBank(old, x, p.z));
      expect(map.terrain[Math.floor(dest.z) * map.size + Math.floor(dest.x)]).not.toBe(Terrain.Bridge);
      expect(relocate(dest, faction)).toEqual(dest);
    }
  }
  const doors = old.obstacles.filter(o => o.kind === 'house').flatMap(houseDoorCells);
  for (const {x,z} of [...doors, ...villagePositions(old.size)]) {
    const p = { x: x + .25, z: z + .5 };
    expect(relocate(p, 'tidebound')).toEqual(p);
    const edge = relocate({x: x + .999, z: z + .999}, 'stonewatch');
    expect([Math.round(edge.x * 50) / 50, Math.round(edge.z * 50) / 50]).toEqual([x + .98, z + .98]);
  }
});

it.runIf(process.env.MMO_TEST_DATABASE_URL)('035 回滚角色、掉落物和搬运物资，成功后重启不再转换', async () => {
  const pool = new Pool({ connectionString: process.env.MMO_TEST_DATABASE_URL, max: 1 });
  const key = relicWorldKey(seed), pending = '035_iron_isle.sql';
  try {
    const done = (await readdir(new URL('../migrations/', import.meta.url)))
      .filter(file => file.endsWith('.sql') && file !== pending);
    await pool.query(`
      CREATE TEMP TABLE schema_migrations (name text PRIMARY KEY);
      SET search_path TO pg_temp;
      CREATE TEMP TABLE characters (id int, x real, z real, faction text, hp int);
      CREATE TEMP TABLE pvp_drops (id text, x real, z real, owner_id int, expires_at timestamptz);
      CREATE TEMP TABLE relic_cargo (id uuid, x real, z real, owner_id int, expires double precision, revision int, world_key text);
      INSERT INTO characters VALUES (1,350,79.5,'tidebound',37),(2,NULL,NULL,NULL,0);
      INSERT INTO pvp_drops VALUES ('live',380,79.5,1,now()+interval '1 hour'),('old',380,79.5,2,now()-interval '1 hour');
      ALTER TABLE pvp_drops ADD CONSTRAINT stop_move CHECK (x = 380);
    `);
    await pool.query('INSERT INTO schema_migrations SELECT unnest($1::text[])', [done]);
    const expires = Date.now() + 120000;
    await pool.query(`INSERT INTO relic_cargo VALUES (gen_random_uuid(),150,400,1,$1,1,$2),
      (gen_random_uuid(),370,78,NULL,$1,2,$2),(gen_random_uuid(),370,78,NULL,$1,3,$3)`,
    [expires, key, relicWorldKey(seed + 1)]);
    const cargo = async () => (await pool.query('SELECT * FROM relic_cargo ORDER BY revision')).rows;
    const before = await cargo();
    await expect(migrate(pool, map)).rejects.toThrow('stop_move');
    expect(await cargo()).toEqual(before);
    expect((await pool.query('SELECT x FROM characters WHERE id=1')).rows[0].x).toBe(350);
    await pool.query('ALTER TABLE pvp_drops DROP CONSTRAINT stop_move');
    expect(await migrate(pool, map)).toEqual([pending]);
    const west = relocate({x:350,z:79.5}, 'tidebound');
    expect((await pool.query('SELECT x,z,hp FROM characters ORDER BY id')).rows).toEqual([
      { ...west, hp:37 }, { x:null, z:null, hp:0 },
    ]);
    expect((await pool.query('SELECT x,z,owner_id FROM pvp_drops ORDER BY id')).rows).toEqual([
      { ...relocate({x:380,z:79.5}), owner_id:1 }, { x:380,z:79.5,owner_id:2 },
    ]);
    const after = await cargo();
    expect(after[0]).toMatchObject({ ...west, owner_id:null, expires, revision:1 });
    expect(after[1]).toEqual({ ...before[1], ...relocate({x:370,z:78}) });
    expect(after[2]).toEqual(before[2]);
    expect(await migrate(pool, map)).toEqual([]);
    expect(await cargo()).toEqual(after);
  } finally { await pool.end(); }
});
