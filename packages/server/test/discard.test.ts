import { describe, expect, it } from 'vitest';
import { bagTotals, defaultAppearance, DROP_LIFETIME_MS, DROP_PICKUP_DELAY_MS, emptyMap, ITEMS, PICKUP_RADIUS, questSnapshot, readQuestState } from '@mmo/shared';
import type { DiscardRequest, GameMap, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';
import type { WorldPersistence } from '../src/world';
import type { Player } from '../src/entity';
import { CharacterStore } from '../src/characters';
import { loadLootStacks, writeLootTransfer } from '../src/pvpLoot';

const base = { index: 0, item: 'potion', count: 2, expectedCount: 3 } as const;
const request = (seq = 1): DiscardRequest => ({ ...base, requestId: `00000000-0000-4000-8000-000000000001:${seq}` });
function setup(map: GameMap = emptyMap(), persistence?: WorldPersistence) {
  const messages: ServerMsg[] = [], world = new World(map, () => .5, persistence);
  const id = world.join('丢弃者', { send: m => messages.push(m) }, 0, { x: 80.5, z: 80.5 }, 100,
    { gold: 20, potion: 3 }, 'sword');
  const player = (world as unknown as { players: Map<number, Player> }).players.get(id)!;
  messages.length = 0;
  return { world, id, player, messages };
}
function drops(messages: ServerMsg[]) {
  return messages.flatMap(m => m.t === 'enter' ? m.entities.filter(e => e.kind === 'drop') : []);
}

describe('主动丢弃', () => {
  it('只扣原格，穿戴与金币不变，站定时不会捡回，新旧请求不会重复执行', () => {
    const { world, id, messages } = setup();
    expect(world.discard(id, request(), 20000)).toBe(true);
    const drop = drops(messages)[0]!;
    expect(drop).toMatchObject({ item: 'potion', count: 2 });
    expect(Math.hypot(drop.x - 80.5, drop.z - 80.5)).toBeGreaterThan(PICKUP_RADIUS);
    expect(world.getPlayer(id)).toMatchObject({ items: { gold: 20, potion: 1 }, equipment: { mainHand: 'sword' } });
    expect(messages.filter(m => m.t === 'inv')).toMatchObject([{ discarded: { requestId: request().requestId, item: 'potion', count: 2 } }]);
    world.tick(20000 + DROP_PICKUP_DELAY_MS);
    expect(world.getPlayer(id)!.items.potion).toBe(1);
    expect(world.discard(id, request(), 22000)).toBe(false);
    expect(world.dropCount).toBe(1);
    expect(world.discard(id, { ...request(2), count: 1, expectedCount: 1 }, 20500)).toBe(false);
    expect(messages.at(-1)).toMatchObject({ t: 'discardError', reason: 'cooldown' });
    expect(world.discard(id, { ...request(3), count: 1, expectedCount: 1 }, 22000)).toBe(true);
    expect(world.getPlayer(id)!.slots![0]).toBeNull();
  });

  it.each([
    ['dead', { dead: true }], ['moving', { moving: true }], ['moving', { queued: true }],
    ['moving', { pendingTarget: { x: 84, z: 80 } }], ['moving', { pathJobSeq: 2 }],
    ['combat', { lastCombatAt: 15000 }], ['combat', { lastPvpAt: 6000 }], ['busy', { lootWrites: 1 }],
  ] as const)('拒绝 %s 状态且不产生掉落', (reason, state) => {
    const { world, id, player, messages } = setup();
    Object.assign(player, state);
    expect(world.discard(id, request(), 20000)).toBe(false);
    expect(messages.at(-1)).toMatchObject({ t: 'discardError', reason });
    expect(world.dropCount).toBe(0);
    expect(player.bag.slots[0]?.count).toBe(3);
  });

  it('同款同等级武器换位后拒绝旧丢弃，确认新宝石后随武器落地', () => {
    const { world, id, player, messages } = setup();
    const blade = { item: 'blade_1', count: 1, enhance: 3 } as const;
    player.bag.slots = [{ ...blade, gem: 'gem_green_3' }];
    const discard = (seq: number): DiscardRequest => ({ ...request(seq), item: blade.item,
      count: 1, expectedCount: 1, expectedEnhance: 3 });
    expect(world.discard(id, discard(1), 20000)).toBe(false);
    expect(world.discard(id, { ...discard(2), expectedGem: 'gem_red_3' }, 20000)).toBe(false);
    expect(messages.at(-1)).toMatchObject({ t: 'discardError', reason: 'changed' });
    expect(player.bag.slots[0]?.gem).toBe('gem_green_3');
    expect(world.dropCount).toBe(0);
    expect(world.discard(id, { ...discard(3), expectedGem: 'gem_green_3' }, 20000)).toBe(true);
    expect(drops(messages)).toMatchObject([{ ...blade, gem: 'gem_green_3' }]);
    expect(player.bag.slots[0]).toBeNull();
  });

  it('原格变化不从另一格补扣；没有可达落点时完整保留背包', () => {
    const { world, id, player, messages } = setup();
    player.bag.slots.push({ item: 'potion', count: 3 });
    expect(world.discard(id, { ...request(), expectedCount: 2 }, 20000)).toBe(false);
    expect(messages.at(-1)).toMatchObject({ reason: 'changed' });
    expect(bagTotals(player.bag).potion).toBe(6);
    const map = emptyMap(); map.blocked.fill(1); map.blocked[80 * map.size + 80] = 0;
    const blocked = setup(map);
    expect(blocked.world.discard(blocked.id, request(), 20000)).toBe(false);
    expect(blocked.messages.at(-1)).toMatchObject({ reason: 'noSpace' });
    expect(blocked.player.bag.slots[0]?.count).toBe(3);
  });

  it('所有阵营可在延迟结束后拾取，部分拾取余量留在地上且不能重复领取', () => {
    const { world, id, messages } = setup();
    world.discard(id, request(), 20000);
    const drop = drops(messages)[0]!;
    const slots = Array.from({ length: 40 }, () => ({ item: 'sword' as const, count: 1 }));
    const receiver = world.join('敌方拾取者', { send() {} }, 20000, drop, 100, {}, null,
      { characterId: 100, faction: 'tidebound', appearance: defaultAppearance('male'),
        slots: [{ item: 'potion', count: ITEMS.potion.stackSize - 1 }, ...slots.slice(1)] });
    world.tick(20000 + DROP_PICKUP_DELAY_MS - 1);
    expect(world.getPlayer(receiver)!.items.potion).toBe(ITEMS.potion.stackSize - 1);
    world.tick(20000 + DROP_PICKUP_DELAY_MS);
    expect(world.getPlayer(receiver)!.items.potion).toBe(ITEMS.potion.stackSize);
    expect(world.dropCount).toBe(1);
    const third = world.join('另一个拾取者', { send() {} }, 20600, drop);
    world.tick(20700);
    expect(world.getPlayer(third)!.items.potion).toBe(1);
    expect(world.dropCount).toBe(0);
    world.tick(20800);
    expect(world.getPlayer(third)!.items.potion).toBe(1);
  });

  it('事务确认前不发布，受理后移动不改变落点，重连只在确认后取得物品状态', () => {
    let confirm!: (id: string, at: number) => void;
    const { world, id, messages } = setup(emptyMap(), { save() {}, transfer(_id, _state, _change, cb) { confirm = cb; } });
    expect(world.discard(id, request(), 20000)).toBe(true);
    expect(world.dropCount).toBe(0);
    expect(messages).toEqual([]);
    world.moveTo(id, 90, 90, 20001);
    world.reconnect(id, { send: m => messages.push(m) }, 21000);
    expect(messages.some(m => m.t === 'inv')).toBe(false);
    confirm('transfer', 25000);
    expect(drops(messages)[0]).toMatchObject({ x: 80.5, z: 78.7 });
    expect(messages.filter(m => m.t === 'inv')).toMatchObject([{ slots: [{ item: 'potion', count: 1 }] }]);
    const restored = new World(emptyMap());
    restored.restoreLoot({ key: 'transfer:potion', ownerId: 1, item: 'potion', count: 2, x: 80.5, z: 78.7,
      settledAt: 25000, publicAt: 25000, expiresAt: 25000 + DROP_LIFETIME_MS });
    restored.tick(25000 + DROP_LIFETIME_MS - 1);
    expect(restored.dropCount).toBe(1);
    restored.tick(25000 + DROP_LIFETIME_MS);
    expect(restored.dropCount).toBe(0);
  });

  it('丢弃补给材料时，任务进度与背包同一事务保存和确认', () => {
    let savedCount = -1;
    const { world, id, player } = setup(emptyMap(), { save() {}, transfer(_id, state, _change, cb) {
      savedCount = state.quests!.active[0]!.count;
      cb('supply', 20000);
    } });
    const state = readQuestState(undefined, 1);
    const offer = questSnapshot(state, player.characterId).offers.find(o => o.kind === 'supply')!;
    player.quests = { ...state, active: [{ offerId: offer.id, slot: offer.slot, count: offer.required }] };
    player.bag.slots = [{ item: offer.item!, count: offer.required }];
    expect(world.discard(id, { ...request(), item: offer.item!, expectedCount: offer.required, count: 1 }, 20000)).toBe(true);
    expect(savedCount).toBe(offer.required - 1);
  });
});

describe('主动丢弃持久化', () => {
  it('扣减、公开落地使用同一 SQL；网络失败重试冻结的事务、格子和数量', async () => {
    const writes: unknown[][] = [];
    const store = new CharacterStore({ async query(sql, params) {
      expect(sql).toContain('INSERT INTO pvp_drops');
      expect(sql).toContain('UPDATE characters');
      writes.push(params);
      if (writes.length === 1) throw Error('连接中断');
      return { rows: [{ settled_at: 21000 }] };
    } });
    const { world, id, messages } = setup(emptyMap(), {
      save() {}, transfer: (characterId, state, change, cb) => store.queueLoot(characterId, state, change, cb),
    });
    world.discard(id, request(), 20000);
    await expect(store.flush()).rejects.toThrow();
    expect(world.dropCount).toBe(0);
    expect(messages).toEqual([]);
    await store.flush();
    expect(writes[1]).toEqual(writes[0]);
    expect(JSON.parse(writes[0]![10] as string)[0]).toMatchObject({ item: 'potion', count: 2, exclusive_ms: 0, lifetime_ms: 60000 });
    expect(JSON.parse(writes[0]![12] as string)[0]).toMatchObject({ item: 'potion', count: 1 });
    expect(world.dropCount).toBe(1);
    expect(messages.filter(m => m.t === 'inv')).toHaveLength(1);
  });

  it('读回公开时间和失效时间不重置独占期；同一 SQL 复用事务标识', async () => {
    const row = { id: 'tx:potion', owner_id: 1, item: 'potion', count: 2, x: 80.5, z: 78.7,
      settled_at: 20000, public_at: 20000, expires_at: 80000 };
    expect(await loadLootStacks({ async query() { return { rows: [row] }; } }, 30000)).toMatchObject([
      { publicAt: 20000, expiresAt: 80000 },
    ]);
    await writeLootTransfer({ async query(sql) {
      expect(sql).toContain('ON CONFLICT (id) DO NOTHING');
      return { rows: [{ settled_at: 20000 }] };
    } }, 'tx', 1, { x: 80.5, z: 80.5, hp: 100, items: { potion: 1 }, weapon: null }, { kind: 'discard', stacks: [] });
  });
});
