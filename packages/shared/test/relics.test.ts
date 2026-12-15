import { describe, expect, it } from 'vitest';
import { BAG_SIZE, ITEMS, MERIT_OFFERS, WAREHOUSE_BASE_SIZE, WAREHOUSE_MAX_SIZE, bagCapacity, bagTotals, decodeClientMsg, exchangeMerit, honorTitle, putInBag, readBag, warehouseCategory, warehouseSlotPrice, warehouseTransfer, warehouseUpgradeProblem } from '../src';

describe('个人仓库与战团功勋', () => {
  it('存取按原格和原物品，金币分列，容量不足整笔取消', () => {
    const bag = readBag({ gold: 45 }, [null, { item: 'potion', count: 7 }]);
    const bank = readBag({ gold: 9 });
    const request = { t: 'warehouse', direction: 'deposit', item: 'potion', count: 6, index: 1 } as const;
    expect(warehouseTransfer(bag, bank, { ...request, index: 0 })).toBeNull();
    expect(warehouseTransfer(bag, bank, { ...request, count: 8 })).toBeNull();
    const result = warehouseTransfer(bag, bank, request)!;
    expect(result.bag.slots[1]?.count).toBe(1);
    expect(result.bank.slots[0]?.count).toBe(6);
    expect(bag.slots[1]?.count).toBe(7);
    const full = readBag({}, Array.from({ length: BAG_SIZE }, () => ({ item: 'sword', count: 1 })));
    full.slots[3] = { item: 'potion', count: ITEMS.potion.stackSize - 1 };
    expect(warehouseTransfer(bag, full, request)).toBeNull();
    expect(full.slots[3].count).toBe(ITEMS.potion.stackSize - 1);
    expect(warehouseTransfer(bag, bank, { t:'warehouse', direction:'withdraw', item:'gold', count:9 })?.bag.gold).toBe(54);
  });
  it('强化装备存取时保留等级和词条，并拒绝旧格子等级', () => {
    const bag = readBag({ blade_5: 1 }, [{ item: 'blade_5', count: 1, enhance: 4,
      affixes: [{ kind: 'critRate', tier: 1 }] }]);
    const bank = readBag({});
    const deposit = { t: 'warehouse', direction: 'deposit', item: 'blade_5', count: 1,
      index: 0, expectedEnhance: 4 } as const;
    expect(warehouseTransfer(bag, bank, { ...deposit, expectedEnhance: 3 })).toBeNull();
    expect(warehouseTransfer(bag, bank, { ...deposit, count: 2 })).toBeNull();
    const saved = warehouseTransfer(bag, bank, deposit)!;
    expect(saved.bank.slots[0]).toEqual(bag.slots[0]);
    const withdrawn = warehouseTransfer(saved.bag, saved.bank, { ...deposit, direction: 'withdraw' })!;
    expect(withdrawn.bag.slots[0]).toEqual(bag.slots[0]);
    expect(withdrawn.bank.slots[0]).toBeNull();
  });
  it('十功勋同时给两种补给；只差一格也不扣款，兑换不改变荣誉', () => {
    expect(bagTotals(exchangeMerit(readBag({}), 10, 'supplies')!.bag)).toEqual({ greater_potion: 3, battle_sigil: 5 });
    const bag = readBag({}, Array.from({ length: 39 }, () => ({ item: 'sword', count: 1 })));
    expect(exchangeMerit(bag, 10, 'supplies')).toBeNull();
    expect(bag.slots).toHaveLength(39);
    expect([...new Set(MERIT_OFFERS.map(o => o.cost))].sort((a,b)=>a-b)).toEqual([10,15,25,30,35,50,60,70,75]);
    expect(MERIT_OFFERS.filter(o => o.cost === 30)).toHaveLength(20);
    expect(MERIT_OFFERS.filter(o => o.cost === 60)).toHaveLength(10);
    expect(MERIT_OFFERS.filter(o => o.cost === 75)).toHaveLength(10);
    expect([99,100,299,300,799,800].map(honorTitle)).toEqual(['','遗迹行者','遗迹行者','战团先锋','战团先锋','裂隙守卫']);
  });
  it('协议校验排除伪造广播、坐标、格子、非法数量和兑换项', () => {
    const read = (m: unknown) => decodeClientMsg(JSON.stringify(m));
    const gold = { t:'warehouse', direction:'deposit', item:'gold', count:88 };
    expect(read(gold)).toEqual(gold);
    for (const m of [{ ...gold,index:0 }, { ...gold,count:0 }, { ...gold,count:1.5 }, { ...gold,item:'sword' },
      { ...gold,item:'potion',index:120 }, { t:'relic',action:'take',x:2 }, { t:'relic',action:'pickup',cargo:'X' },
      { t:'meritExchange',offer:'dragon_blade' }, { t:'systemNotice',channel:'system',text:'伪造' },
      { t:'chatSend',channel:'system',requestId:1,text:'伪造' }]) expect(read(m)).toBeNull();
    expect(read({ t:'buyWarehouseSlot' })).toEqual({ t:'buyWarehouseSlot' });
    expect(read({ t:'buyWarehouseSlot', slot:1 })).toBeNull();
    const enhanced = { t:'warehouse', direction:'deposit', item:'blade_5', count:1, index:0, expectedEnhance:4 };
    expect(read(enhanced)).toEqual(enhanced);
    expect(read({ ...enhanced, expectedEnhance:11 })).toBeNull();
    expect(read({ ...enhanced, fake:true })).toBeNull();
  });
  it('仓库默认 60 格，按真实容量装填，扩容第一格 100 金币并逐格递增', () => {
    const bank = readBag({}, [], WAREHOUSE_BASE_SIZE);
    expect(bagCapacity(bank)).toBe(60);
    const full = readBag({}, Array.from({ length: WAREHOUSE_BASE_SIZE }, () => ({ item: 'sword', count: 1 })), WAREHOUSE_BASE_SIZE);
    expect(putInBag(full, 'potion', 1)).toBe(0);
    expect(putInBag(readBag({}, [], WAREHOUSE_BASE_SIZE), 'potion', 1)).toBe(1);
    expect([60, 61, 62, 119].map(warehouseSlotPrice)).toEqual([100, 200, 300, 6000]);
    expect(warehouseUpgradeProblem(99, 60)).toBe('gold');
    expect(warehouseUpgradeProblem(100, 60)).toBeNull();
    expect(warehouseUpgradeProblem(999999, WAREHOUSE_MAX_SIZE)).toBe('max');
  });
  it('仓库分类覆盖武器、护甲、补给和战利品，金币不参与分类', () => {
    expect(warehouseCategory('blade_2')).toBe('weapon');
    expect(warehouseCategory('shield_1')).toBe('armor');
    expect(warehouseCategory('potion')).toBe('supply');
    expect(warehouseCategory('battle_sigil')).toBe('supply');
    expect(warehouseCategory('iron_key')).toBe('loot');
  });
});
