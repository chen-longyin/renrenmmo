import { expect, it } from 'vitest';
import type { Bag } from '@mmo/shared';
import { DiscardFlow } from '../src/discardFlow';

const bag: Bag = { gold: 12, slots: [{ item: 'potion', count: 3 }, null, { item: 'sword', count: 1 }] };
const session = '00000000-0000-4000-8000-000000000001';

it('数量确认锁定真实格子，其他格变化保留输入，原格变化必须重选', () => {
  const flow = new DiscardFlow(session);
  expect(flow.select(bag, 2)).toBe(true);
  expect(flow.update({ ...bag, gold: 13 })).toBe(true);
  expect(flow.update({ ...bag, slots: [null, null, { item: 'axe_1', count: 1 }] })).toBe(false);
  expect(flow.submit(bag, 1)).toBeNull();
  flow.select(bag, 0);
  expect(flow.update({ ...bag, slots: [{ item: 'potion', count: 4 }] })).toBe(false);
});

it('同款武器的宝石一旦变化，旧确认失效，重新选择后随请求提交宝石', () => {
  const flow = new DiscardFlow(session);
  const weapon = { item: 'blade_1', count: 1, enhance: 4 } as const;
  const plain: Bag = { gold: 0, slots: [weapon] };
  const red: Bag = { gold: 0, slots: [{ ...weapon, gem: 'gem_red_3' }] };
  const green: Bag = { gold: 0, slots: [{ ...weapon, gem: 'gem_green_3' }] };
  flow.select(plain, 0);
  expect(flow.update(red)).toBe(false);
  expect(flow.submit(red, 1)).toBeNull();
  flow.select(red, 0);
  expect(flow.submit(green, 1)).toBeNull();
  expect(flow.update(plain)).toBe(false);
  flow.select(green, 0);
  expect(flow.submit(green, 1)).toMatchObject({ index: 0, expectedEnhance: 4, expectedGem: 'gem_green_3' });
});

it('提交前不扣背包；等待期间不能再次提交，普通背包更新不解除等待', () => {
  const flow = new DiscardFlow(session);
  flow.select(bag, 0);
  expect(flow.submit(bag, 0)).toBeNull();
  expect(flow.submit(bag, 1.1)).toBeNull();
  const request = flow.submit(bag, 2)!;
  expect(bag.slots[0]?.count).toBe(3);
  expect(flow.select(bag, 2)).toBe(false);
  expect(flow.submit(bag, 1)).toBeNull();
  flow.update({ ...bag, gold: 13 });
  expect(flow.confirm()).toBe(false);
  expect(flow.confirm({ ...request, requestId: `${session}:2` })).toBe(false);
  expect(flow.confirm({ ...request, count: 1 })).toBe(false);
  expect(flow.pending).toEqual(request);
  expect(flow.confirm(request)).toBe(true);
  expect(flow.pending).toBeNull();
  expect(flow.confirm(request)).toBe(false);
});

it('错误只释放对应请求；重新进入世界不会自动重发或复用请求号', () => {
  const flow = new DiscardFlow(session);
  flow.select(bag, 0);
  const first = flow.submit(bag, 1)!;
  expect(flow.finish(`${session}:2`)).toBe(false);
  expect(flow.finish(first.requestId)).toBe(true);
  flow.select(bag, 0);
  const second = flow.submit(bag, 1)!;
  flow.reset();
  expect(flow.pending).toBeNull();
  expect(flow.selection).toBeNull();
  flow.select(bag, 0);
  expect(flow.submit(bag, 1)!.requestId).not.toBe(second.requestId);
});
