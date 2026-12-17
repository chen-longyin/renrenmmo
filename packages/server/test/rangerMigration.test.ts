import { readdir, readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { expect, it } from 'vitest';
import { affixMaxTier, defaultAppearance, ITEM_IDS, ITEMS, runeId } from '@mmo/shared';
import type { ItemId } from '@mmo/shared';
import { CharacterStore } from '../src/characters';
import { claimParcel, replacement } from '../src/reshape';

const connectionString = process.env.MMO_TEST_DATABASE_URL;
const migrations = new URL('../migrations/', import.meta.url);

it.runIf(connectionString)('029 原位转换已定职法师全部枪械，与重塑映射一致，保留强化、符文和旧版空格', async () => {
  const db = new Client({ connectionString });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query('CREATE SCHEMA mmo_ranger_migration_test');
    await db.query('SET LOCAL search_path TO mmo_ranger_migration_test');
    for (const file of (await readdir(migrations)).filter(f => f.endsWith('.sql') && f < '029').sort())
      await db.query(await readFile(new URL(file, migrations), 'utf8'));
    const sql = await readFile(new URL('029_ranger_weapons.sql', migrations), 'utf8');
    const guns = ITEM_IDS.filter(item => ITEMS[item].weapon?.kind === 'pistol');
    expect(guns).toHaveLength(15);
    const affixesFor = (item: ItemId) => [
      { kind: 'critRate', tier: affixMaxTier(item) }, { kind: 'lifesteal', tier: affixMaxTier(item) },
    ] as const;
    const affixes = affixesFor('dragon_pistol');
    const rune = runeId({ kind: 'critRate', tier: 1 });
    const bag = [null, ...guns.map(item => ({ item, count: 1, enhance: 6, affixes: affixesFor(item) })),
      { item: 'mage_staff_1', count: 1, enhance: 4 }, ...Array(23).fill(null)];
    const items = { gold: 200, mage_staff_1: 1, ...Object.fromEntries(guns.map(id => [id, 1])) };
    await db.query(`WITH a AS (
      INSERT INTO accounts(username,password_hash) VALUES ('法师','测试'),('游侠','测试'),('待选','测试'),('旧档','测试')
      RETURNING id, username)
      INSERT INTO characters(account_id, name, x, z, faction, appearance, class_id, profession_pending,
        equipment, weapon, equipment_enhance, equipment_affixes, items, bag_slots, warehouse_slots, profession_parcel)
      SELECT id, username, 100, 100, 'stonewatch', $1, CASE WHEN username='游侠' THEN 'archer' ELSE 'mage' END, username='待选',
        '{"mainHand":"dragon_pistol","chest":"cloth_chest_1"}', 'dragon_pistol', '{"mainHand":9}', $2,
        $3, CASE WHEN username='旧档' THEN NULL ELSE $4::jsonb END, $5, $6 FROM a`,
    [defaultAppearance('male'), { mainHand: affixes }, items, JSON.stringify(bag),
      JSON.stringify([null, bag[1], null]), JSON.stringify([{ rune }, bag[2]])]);
    const read = async () => (await db.query('SELECT * FROM characters ORDER BY id')).rows;
    const original = await read();
    await db.query(sql);
    const migrated = await read();
    const expectedBag = [null, ...guns.map(item => ({ item: replacement(item, 'mage'), count: 1, enhance: 6, affixes: affixesFor(item) })),
      ...bag.slice(1 + guns.length)];
    const expectedItems = { gold: 200, dragon_staff: 1, mage_staff_1: 3, mage_staff_2: 2, mage_staff_3: 2,
      mage_staff_4: 2, mage_staff_5: 2, mage_staff_6: 2, mage_staff_7: 2 };
    for (const row of migrated) {
      const before = original.find(o => o.id === row.id);
      if (row.name === '游侠' || row.name === '待选') {
        expect(row).toEqual(before);
        continue;
      }
      expect(row).toEqual({ ...before, updated_at: row.updated_at, weapon: 'dragon_staff',
        equipment: { ...before.equipment, mainHand: 'dragon_staff' }, bag_slots: row.name === '旧档' ? null : expectedBag,
        items: expectedItems, warehouse_slots: [null, expectedBag[1], null],
        profession_parcel: [{ rune }, expectedBag[2]] });
    }
    await db.query(sql);
    expect(await read()).toEqual(migrated);
    await db.query('SAVEPOINT bad_total');
    await db.query(`UPDATE characters SET items='{}', bag_slots='[{"item":"pistol_2","count":1}]' WHERE name='法师'`);
    await expect(db.query(sql)).rejects.toThrow('法杖数量与行囊格不一致');
    await db.query('ROLLBACK TO SAVEPOINT bad_total');
    expect(await read()).toEqual(migrated);

    // 先独立验证 029 的变更范围和幂等性，再补齐后续迁移，用当前版本正式读档。
    for (const file of (await readdir(migrations)).filter(f => f.endsWith('.sql') && f >= '030').sort())
      await db.query(await readFile(new URL(file, migrations), 'utf8'));
    const store = new CharacterStore(db);
    for (const row of migrated.filter(r => r.name === '法师' || r.name === '旧档')) {
      // 原始 JSON 没变不代表正式读档后依然保留符文，非法种类与越级档位会在这里被清洗。
      const saved = await store.load(row.id);
      expect(saved).toMatchObject({
        profile: { classId: 'mage' }, weapon: 'dragon_staff', equipment: { mainHand: 'dragon_staff' },
        equipmentEnhance: { mainHand: 9 }, equipmentAffixes: { mainHand: affixes },
        items: expectedItems, assets: { bank: { slots: [null, expectedBag[1], null] } },
        parcel: { items: [{ rune }, expectedBag[2]] },
      });
      expect(saved?.slots).toEqual(row.name === '旧档' ? undefined : expectedBag);
    }

    // 入场会在读取角色后立即补领，重读行囊确认物品、强化和合法符文一起入账。
    const mageId = migrated.find(row => row.name === '法师').id;
    await claimParcel(db, mageId, (await store.load(mageId))!);
    const claimed = (await store.load(mageId))!;
    expect(claimed.parcel).toBeUndefined();
    expect(claimed.runes).toEqual({ [rune]: 1 });
    expect(claimed.slots).toEqual([expectedBag[2], ...expectedBag.slice(1)]);
  } finally {
    await db.query('ROLLBACK');
    await db.end();
  }
});
