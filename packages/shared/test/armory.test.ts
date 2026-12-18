import { describe, expect, it } from 'vitest';
import {
  ARMOR_SLOTS,
  BAG_SIZE,
  EQUIP_SLOTS,
  EQUIPMENT_DROP_POOLS,
  EQUIPMENT_DROP_TIERS,
  EQUIPMENT_SETS, ARMOR_SERIES,
  equipmentDrop,
  FIELD_LOOT,
  ITEM_IDS,
  ITEMS,
  SHOP_GOODS,
  TREASURE_LOOT,
  armoredDamage,
  bagRoom,
  bagTotals,
  buyProblem,
  carriedItems,
  combatStats,
  decodeClientMsg,
  equipFromBag,
  maxBuy,
  putInBag,
  readBag,
  readEquipment,
  DRAGON_LEGENDARIES,
  sortBag,
  swapBagSlots,
  takeFromBag,
  unequipToBag,
} from '../src';
import type { AffixMap, Equipment, ItemId } from '../src';

describe('装备目录和战斗属性', () => {
  it('463 种物品各有来源，所有槽位和材质都有基础及精制品', () => {
    expect(ITEM_IDS).toHaveLength(463);
    const mageWeapons = ITEM_IDS.filter(id => id.startsWith('mage_staff_') || /^mage_pistol_[2-7]$/.test(id));
    const specialLoot: ItemId[] = ['pistol_2', 'pistol_3', 'pistol_4', 'pistol_5', 'pistol_6', 'pistol_7',
      'treasure_scroll', 'concentrated_potion', 'refined_iron', 'guard_bone', 'rift_crystal', 'dragon_ember',
      'apprentice_pistol', 'military_steel'];
    expect(new Set(['gold', 'battle_sigil', ...SHOP_GOODS, ...FIELD_LOOT, ...TREASURE_LOOT,
      ...Object.values(EQUIPMENT_DROP_POOLS).flat(), ...Object.values({ ...EQUIPMENT_SETS, ...ARMOR_SERIES }).flatMap(set => Object.values(set.items)),
      ...mageWeapons, ...specialLoot, ...ITEM_IDS.filter(i => ITEMS[i].mining || ITEMS[i].forestry || ITEMS[i].runeDrop), ...DRAGON_LEGENDARIES])).toEqual(new Set(ITEM_IDS));
    const ordinary = new Set([...SHOP_GOODS, ...FIELD_LOOT, ...TREASURE_LOOT,
      ...Object.values(EQUIPMENT_DROP_POOLS).flat(), ...mageWeapons]);
    expect(ITEM_IDS.filter(id => ITEMS[id].quality === 'legendary')).toEqual(DRAGON_LEGENDARIES);
    for (const id of DRAGON_LEGENDARIES) {
      expect(ordinary.has(id)).toBe(false);
      expect(ITEMS[id].slot).toBeDefined();
    }
    expect(new Set(ITEM_IDS.flatMap((id) => ITEMS[id].slot ?? []))).toEqual(new Set(EQUIP_SLOTS));
    for (const material of ['cloth', 'leather', 'plate', 'mail'] as const)
      for (const slot of ARMOR_SLOTS) {
        const base = ITEMS[`${material}_${slot}_1`],
          fine = ITEMS[`${material}_${slot}_2`];
        expect(base.slot).toBe(slot);
        expect(base.buyPrice).toBeGreaterThan(0);
        expect(fine.armor!).toBeGreaterThan(base.armor!);
        expect(fine.buyPrice).toBeUndefined();
      }
  });
  it('新增的野外杂物可堆叠、可出售，并且都有掉落池与说明', () => {
    const added: ItemId[] = [
      'carrot', 'iron_key', 'old_book', 'scroll', 'bottle', 'pouch', 'rope', 'whetstone', 'candle',
      'wooden_bucket', 'mug', 'cutlery', 'adventurer_bag', 'coin_relic', 'gold_key', 'chalice',
      'spellbook', 'small_bottles', 'chain', 'torch', 'metal_bucket', 'iron_pot', 'bronze_vase',
      'sealed_scroll', 'royal_vase',
    ];
    expect(added).toHaveLength(25);
    for (const id of added) {
      const def = ITEMS[id];
      expect(def.stackSize).toBeGreaterThan(1);
      expect(def.sellPrice).toBeGreaterThan(0);
      expect(def.buyPrice).toBeUndefined();
      expect(def.description).toBeTruthy();
      expect([...FIELD_LOOT, ...TREASURE_LOOT]).toContain(id);
    }
    expect(ITEMS.carrot).toMatchObject({ usable: true, heal: 8, stackSize: 20 });
    expect(ITEMS.royal_vase.quality).toBe('rare');
  });
  it('同阶剑、斧、锤的单击和间隔递增，持续伤害相差不到一成', () => {
    for (const tier of [1, 2, 3, 4, 5] as const) {
      const [sword, axe, hammer] = (['blade', 'axe', 'hammer'] as const).map((kind) =>
        combatStats({ mainHand: `${kind}_${tier}` }),
      );
      expect(sword.interval).toBeLessThan(axe.interval);
      expect(axe.interval).toBeLessThan(hammer.interval);
      expect(sword.damage).toBeLessThan(axe.damage);
      expect(axe.damage).toBeLessThan(hammer.damage);
      const dps = [sword, axe, hammer].map((s) => s.damage / s.interval);
      expect(Math.max(...dps) / Math.min(...dps)).toBeLessThan(1.1);
    }
    expect(armoredDamage(20, 100)).toBe(10);
    expect(armoredDamage(1, 160)).toBe(1);
  });
  it('只恢复合法装备，旧持剑角色转换为主手', () => {
    expect(readEquipment(null, 'sword')).toEqual({ mainHand: 'sword' });
    expect(
      readEquipment({ head: 'sword', mainHand: 'potion', offHand: 'shield_2', feet: 'plate_feet_2' }),
    ).toEqual({ offHand: 'shield_2', feet: 'plate_feet_2' });
    expect(readEquipment({}, 'sword')).toEqual({});
  });
});

describe('40 格行囊', () => {
  it('堆叠先补旧格，装备独占一格，金币不占格', () => {
    const bag = readBag({ gold: 7, potion: 25, sword: 3 });
    expect(bag.slots.map((s) => s?.count)).toEqual([20, 5, 1, 1, 1]);
    expect(takeFromBag(bag, 'potion', 20, 0)).toBe(true);
    expect(putInBag(bag, 'potion', 19)).toBe(19);
    expect(bag.slots.slice(0, 2)).toEqual([
      { item: 'potion', count: 4 },
      { item: 'potion', count: 20 },
    ]);
    expect(bagTotals(bag)).toEqual({ gold: 7, potion: 24, sword: 3 });
  });
  it('只拾取能容纳的数量，商店在相同格子上检查整笔交易', () => {
    const bag = readBag({ gold: 1500, sword: 39, potion: 17 });
    expect(bagRoom(bag, 'potion')).toBe(3);
    expect(buyProblem(bagTotals(bag), 'potion', 4, bag.slots)).toBe('full');
    expect(putInBag(bag, 'potion', 10)).toBe(3);
    expect(putInBag(bag, 'axe_1', 1)).toBe(0);
    expect(putInBag(bag, 'gold', 400)).toBe(400);
    expect(bag.slots).toHaveLength(BAG_SIZE);
  });
  it('满包中的两摞绷带可以补货，但购买其他物品要等整理出空格', () => {
    const bag = readBag({ gold: 100 }, [
      ...Array.from({ length: BAG_SIZE - 2 }, () => ({ item: 'plate_chest_1', count: 1 })),
      { item: 'bandage', count: 4 },
      { item: 'bandage', count: 4 },
    ]);
    const totals = bagTotals(bag);
    expect(maxBuy(totals, 'bandage', bag.slots)).toBeGreaterThan(0);
    for (const id of ['sword', 'potion'] as const) {
      expect(maxBuy(totals, id, bag.slots)).toBe(0);
      expect(buyProblem(totals, id, 1, bag.slots)).toBe('full');
    }
    sortBag(bag);
    expect(bagTotals(bag)).toEqual(totals);
    expect(maxBuy(totals, 'sword', bag.slots)).toBe(1);
    expect(buyProblem(totals, 'sword', 1, bag.slots)).toBeNull();
  });
  it('满包装备直接交换；格子或当前装备已经变化时，不会操作其他物品', () => {
    const bag = readBag({ sword: 39, axe_2: 1 });
    const gear: Equipment = { mainHand: 'hammer_1' };
    const affixes: AffixMap = {};
    expect(equipFromBag(bag, gear, affixes, 'axe_2', 0)).toBe(false);
    expect(unequipToBag(bag, gear, affixes, 'mainHand')).toBe(false);
    expect(equipFromBag(bag, gear, affixes, 'axe_2', 39)).toBe(true);
    expect(bag.slots[39]?.item).toBe('hammer_1');
    expect(equipFromBag(bag, gear, affixes, 'axe_2', 39)).toBe(false);
    expect(takeFromBag(bag, 'sword', 1, 0)).toBe(true);
    expect(unequipToBag(bag, gear, affixes, 'mainHand', 'hammer_1')).toBe(false);
    expect(unequipToBag(bag, gear, affixes, 'mainHand', 'axe_2')).toBe(true);
    expect(bag.slots[0]?.item).toBe('axe_2');
  });
  it('保存保留空洞和分堆，整理按部位与品质合并，并保持总数', () => {
    const raw = [
      { item: 'potion', count: 12 },
      null,
      { item: 'axe_1', count: 1 },
      { item: 'potion', count: 9 },
      { item: 'axe_5', count: 1 },
    ];
    const bag = readBag({ gold: 23 }, raw);
    expect(bag.slots).toEqual(raw);
    const possessions = carriedItems(bagTotals(bag), { head: 'plate_head_1', mainHand: 'axe_1' });
    sortBag(bag);
    expect(bag.slots.map((s) => [s?.item, s?.count])).toEqual([
      ['axe_5', 1],
      ['axe_1', 1],
      ['potion', 20],
      ['potion', 1],
    ]);
    expect(carriedItems(bagTotals(bag), { head: 'plate_head_1', mainHand: 'axe_1' })).toEqual(possessions);
    expect(raw[0]?.count).toBe(12);
    expect(
      readBag({}, [
        { item: 'gold', count: 2 },
        { item: 'unknown' as ItemId, count: 3 },
      ]).slots,
    ).toEqual([null, null]);
  });
  it('换位只交换整格，支持移到空格并保持数量不变', () => {
    const bag = readBag({ gold: 7 }, [
      { item: 'potion', count: 12 },
      null,
      { item: 'sword', count: 1 },
    ]);
    const before = bagTotals(bag);
    expect(swapBagSlots(bag, 0, 1)).toBe(true);
    expect(bag.slots.slice(0, 3)).toEqual([null, { item: 'potion', count: 12 }, { item: 'sword', count: 1 }]);
    expect(swapBagSlots(bag, 1, 2)).toBe(true);
    expect(bag.slots.slice(0, 3)).toEqual([null, { item: 'sword', count: 1 }, { item: 'potion', count: 12 }]);
    expect(bagTotals(bag)).toEqual(before);
    for (const [from, to] of [[0, 3], [1, 1], [-1, 1], [1, BAG_SIZE], [1.5, 2]])
      expect(swapBagSlots(bag, from, to)).toBe(false);
  });
  it('协议拒绝越界格子、非装备和错位卸下请求', () => {
    const decode = (msg: unknown) => decodeClientMsg(JSON.stringify(msg));
    for (const index of [-1, 40, 1.5, '1', null, undefined])
      expect(decode({ t: 'equip', item: 'axe_2', index })).toBeNull();
    const equip = { t: 'equip', item: 'mage_staff_1', index: 0, requestId: 1 };
    expect(decode(equip)).toEqual(equip);
    for (const requestId of [0, -1, 1.5, '1', false, null, Number.MAX_SAFE_INTEGER + 1])
      expect(decode({ ...equip, requestId })).toBeNull();
    expect(decode({ t: 'equip', item: 'potion', index: 0 })).toBeNull();
    expect(decode({ t: 'use', item: 'potion', index: 40 })).toBeNull();
    expect(decode({ t: 'unequip', slot: 'head', item: 'axe_2' })).toBeNull();
    expect(decode({ t: 'unequip' })).toBeNull();
    expect(decode({ t: 'equip', item: 'axe_5', index: 39 })).toEqual({ t: 'equip', item: 'axe_5', index: 39 });
    expect(decode({ t: 'swapBag', from: 1, to: 39 })).toEqual({ t: 'swapBag', from: 1, to: 39 });
    for (const [from, to] of [[1, 1], [-1, 2], [2, 40], ['1', 2]])
      expect(decode({ t: 'swapBag', from, to })).toBeNull();
    expect(decode({ t: 'sell', item: 'potion', count: 1, index: 5 }))
      .toEqual({ t: 'sell', item: 'potion', count: 1, index: 5 });
    expect(decode({ t: 'sell', item: 'potion', count: 1, index: 40 })).toBeNull();
  });
});

describe('装备按怪物等级分档掉落', () => {
  const tiers = EQUIPMENT_DROP_TIERS;
  const fixed = (value: number) => () => value;
  const poolOf = (item: ItemId | null) => Object.entries(EQUIPMENT_DROP_POOLS)
    .filter(([, pool]) => item !== null && pool.includes(item)).map(([tier]) => Number(tier));

  it('装备不再混进野外随机杂物池', () => {
    for (const id of [...FIELD_LOOT, ...TREASURE_LOOT]) expect(ITEMS[id].slot).toBeUndefined();
    for (const tier of Object.values(EQUIPMENT_DROP_POOLS))
      for (const id of tier) expect(ITEMS[id].slot).toBeDefined();
  });

  it('低等级怪物只掉低阶装备，档位越高越稀有', () => {
    expect(tiers.map((band) => band.chance)).toEqual([...tiers.map((band) => band.chance)].sort((a, b) => b - a));
    // 1 级怪只有 1 阶可用，roll 再低也掉不出 2 阶。
    expect(poolOf(equipmentDrop(1, fixed(0)))).toEqual([1]);
    expect(poolOf(equipmentDrop(1, fixed(0.09)))).toEqual([1]);
    expect(equipmentDrop(1, fixed(0.2))).toBeNull();
    // 6 级怪同时够 1、2 阶：先扣 1 阶的 10%，剩下的才轮到 2 阶的 3%。
    expect(poolOf(equipmentDrop(6, fixed(0.11)))).toEqual([2]);
    expect(equipmentDrop(6, fixed(0.2))).toBeNull();
    // 13 级怪只有 3 阶的 1.2%。
    expect(poolOf(equipmentDrop(13, fixed(0.005)))).toEqual([3]);
    expect(equipmentDrop(13, fixed(0.02))).toBeNull();
    // 20 级怪只有 4、5 阶，合计 1.05%。
    expect(poolOf(equipmentDrop(20, fixed(0.001)))).toEqual([4]);
    expect(poolOf(equipmentDrop(20, fixed(0.0065)))).toEqual([5]);
    expect(equipmentDrop(20, fixed(0.011))).toBeNull();
    // 30 级只出 6、7 阶，5 阶在 29 级截止。
    expect(poolOf(equipmentDrop(29, fixed(0.0005)))).toEqual([5]);
    expect(poolOf(equipmentDrop(30, fixed(0.0009)))).toEqual([6]);
    expect(poolOf(equipmentDrop(30, fixed(0.004)))).toEqual([7]);
    expect(equipmentDrop(30, fixed(0.01))).toBeNull();
  });

  it('高阶装备只对足够高等级的怪物开放', () => {
    for (const band of tiers) {
      for (const level of [band.minLevel - 1, band.maxLevel + 1]) {
        if (level < 1 || level > 30) continue;
        const hit = equipmentDrop(level, fixed(0));
        if (hit === null) continue;
        expect(EQUIPMENT_DROP_POOLS[band.tier]).not.toContain(hit);
      }
    }
    // 任何等级都掉不出传奇装备，传奇仍然只来自巨龙。
    for (const pool of Object.values(EQUIPMENT_DROP_POOLS))
      for (const id of pool) expect(ITEMS[id].quality).not.toBe('legendary');
  });
});
