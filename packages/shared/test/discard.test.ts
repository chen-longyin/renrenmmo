import { describe, expect, it } from 'vitest';
import { decodeClientMsg, prepareDiscard, readDiscardRequestId } from '../src/index';
import type { Bag } from '../src/index';

const request = { t: 'discard', requestId: '00000000-0000-4000-8000-000000000001:1',
  index: 2, item: 'potion', count: 2, expectedCount: 3 } as const;
const bag: Bag = { gold: 100, slots: [{ item: 'potion', count: 3 }, null, { item: 'potion', count: 3 }] };

describe('主动丢弃协议与背包规则', () => {
  it('只扣指定的真实格子，不动同名堆叠、金币和输入对象', () => {
    const next = prepareDiscard(bag, request)!;
    expect(next).toEqual({ gold: 100, slots: [{ item: 'potion', count: 3 }, null, { item: 'potion', count: 1 }] });
    expect(bag.slots[2]?.count).toBe(3);
    expect(prepareDiscard(bag, { ...request, count: 3 })!.slots[2]).toBeNull();
    expect(prepareDiscard(bag, { ...request, expectedCount: 2 })).toBeNull();
    expect(prepareDiscard(bag, { ...request, index: 1 })).toBeNull();
    expect(prepareDiscard(bag, { ...request, item: 'sword', count: 1 })).toBeNull();
  });

  it('丢弃确认绑定宝石颜色和等级，空孔不能替代镶嵌武器', () => {
    const blade = { ...request, item: 'blade_1', index: 0, count: 1, expectedCount: 1 } as const;
    const gemmed = { ...blade, expectedGem: 'gem_red_3' } as const;
    const plain: Bag = { gold: 0, slots: [{ item: blade.item, count: 1 }] };
    const red: Bag = { gold: 0, slots: [{ item: blade.item, count: 1, gem: gemmed.expectedGem }] };
    expect(prepareDiscard(plain, gemmed)).toBeNull();
    expect(prepareDiscard(red, blade)).toBeNull();
    expect(prepareDiscard(red, { ...blade, expectedGem: 'gem_red_2' })).toBeNull();
    expect(prepareDiscard(red, { ...blade, expectedGem: 'gem_green_3' })).toBeNull();
    expect(prepareDiscard(red, gemmed)?.slots).toEqual([null]);
    for (const msg of [gemmed, { ...gemmed, expectedEnhance: 8 }, { ...gemmed, item: 'mage_staff_1', expectedGem: 'gem_blue_2' }])
      expect(decodeClientMsg(JSON.stringify(msg))).toEqual(msg);
    for (const expectedGem of ['gem_blue_1', 'gem_green_4', 'raw_gem', 0, false, null, {}])
      expect(decodeClientMsg(JSON.stringify({ ...blade, expectedGem }))).toBeNull();
    expect(decodeClientMsg(JSON.stringify({ ...request, expectedGem: 'gem_red_1' }))).toBeNull();
    expect(decodeClientMsg(JSON.stringify({ ...gemmed, extra: true }))).toBeNull();
  });

  it('接受合法意图并拒绝客户端提供的落点或附加字段', () => {
    expect(decodeClientMsg(JSON.stringify(request))).toEqual(request);
    expect(decodeClientMsg(JSON.stringify({ ...request, x: 100, z: 100 }))).toBeNull();
    expect(readDiscardRequestId(request.requestId)).toEqual({ session: '00000000-0000-4000-8000-000000000001', sequence: 1 });
  });

  it.each([
    { index: -1 }, { index: 40 }, { index: 1.1 }, { index: '2' }, { item: 'gold' }, { item: 'unknown' },
    { count: 0 }, { count: -1 }, { count: 1.5 }, { count: 4 }, { count: '1' },
    { expectedCount: 0 }, { expectedCount: 10000 }, { expectedCount: 2.5 },
    { requestId: '' }, { requestId: 1 }, { requestId: '00000000-0000-4000-8000-000000000001:0' },
    { requestId: '00000000-0000-4000-8000-000000000001:9007199254740992' },
  ])('拒绝非法字段 %j', change => {
    expect(decodeClientMsg(JSON.stringify({ ...request, ...change }))).toBeNull();
  });

  it('装备只能丢弃一个，不能丢弃超过实际堆叠数量的物品', () => {
    const gear: Bag = { gold: 20, slots: [{ item: 'sword', count: 1 }] };
    expect(prepareDiscard(gear, { index: 0, item: 'sword', count: 1, expectedCount: 1 })).toEqual({ gold: 20, slots: [null] });
    expect(prepareDiscard(gear, { index: 0, item: 'sword', count: 2, expectedCount: 2 })).toBeNull();
  });
  it('强化装备丢弃必须匹配原格等级，旧请求不能丢弃刚强化的装备', () => {
    const gear: Bag = { gold: 20, slots: [{ item: 'sword', count: 1, enhance: 5 }] };
    const enhanced = { ...request, index: 0, item: 'sword', count: 1, expectedCount: 1, expectedEnhance: 5 } as const;
    expect(decodeClientMsg(JSON.stringify(enhanced))).toEqual(enhanced);
    expect(prepareDiscard(gear, enhanced)?.slots[0]).toBeNull();
    expect(prepareDiscard(gear, { ...enhanced, expectedEnhance: 4 })).toBeNull();
    expect(prepareDiscard(gear, { ...enhanced, expectedEnhance: undefined })).toBeNull();
    expect(decodeClientMsg(JSON.stringify({ ...enhanced, expectedEnhance: 11 }))).toBeNull();
  });
});
