import { describe, expect, it } from 'vitest';
import {
  BAG_SIZE, bountyOfficerPosition, contractBoardPosition, defaultAppearance, emptyMap, readQuestState, refreshWeeklyBoard,
  totalXpForLevel, WEEKLY_CLEAR_EMBER, WEEKLY_CLEAR_MERIT, WEEKLY_REFRESH_COSTS, weeklyOffers, weeklyReward,
} from '@mmo/shared';
import type { QuestState, ServerMsg, WeeklyOffer } from '@mmo/shared';
import type { LootTransfer } from '../src/pvpLoot';
import { World } from '../src/world';
import type { WorldPersistence } from '../src/world';

class Conn {
  readonly messages: ServerMsg[] = [];
  send(message: ServerMsg): void { this.messages.push(message); }
}

interface TestPlayer {
  quests: QuestState;
  bag: { gold: number };
  assets: { merit: number; earned: number };
  characterId: number;
  level: number;
}

const characterId = 910002;
const map = emptyMap(256);
const board = contractBoardPosition(map.size, 'stonewatch');
const officer = bountyOfficerPosition(map.size, 'stonewatch');

/** 主线推进到第 2 章，满足周悬赏的解锁条件。 */
function profile(level = 15) {
  const quests = readQuestState(undefined, level);
  quests.storyChapter = 1;
  return {
    characterId, faction: 'stonewatch' as const, appearance: defaultAppearance('male'),
    xp: totalXpForLevel(level), quests,
  };
}

function player(world: World, id: number): TestPlayer {
  return (world as unknown as { players: Map<number, TestPlayer> }).players.get(id)!;
}

const offer = (slot: number, kind: WeeklyOffer['kind'], required: number, extra: Partial<WeeklyOffer> = {}): WeeklyOffer => ({
  id: slot + 1, slot, kind, tier: 1, required, xp: 10, gold: 10, sigils: 1, merit: 1, ember: 0, ...extra,
});

function accept(p: TestPlayer, entry: WeeklyOffer): void {
  p.quests.weekly.accepted.push({
    offerId: entry.id, slot: entry.slot, offer: entry, count: 0,
    ...(entry.kind === 'patrol' ? { visited: [] } : {}),
  });
}

/** 板面上第一条不是征集的任务：征集进度由背包推导，不能直接改计数。 */
function boardOffer(p: TestPlayer): WeeklyOffer {
  const found = weeklyOffers(p.quests.weekly, p.characterId).find((entry) => entry && entry.kind !== 'supply');
  if (!found) throw new Error('板面没有可用的测试任务');
  return found;
}

describe('每周悬赏', () => {
  it('背包事务跨周时在最后确认后补发并保存新一周的任务', () => {
    const pending: Parameters<WorldPersistence['transfer']>[] = [];
    const saved: Parameters<WorldPersistence['save']>[] = [];
    const persistence: WorldPersistence = {
      save: (...args) => { saved.push(args); },
      transfer: (...args) => { pending.push(args); },
    };
    const world = new World(map, () => .99, persistence), conn = new Conn();
    const id = world.join('跨周验证', conn, 0, officer, undefined, {}, null, profile());
    const p = player(world, id);
    // 进场时修复悬赏板会存一次档，这里只关心之后的写入。
    saved.length = 0;
    p.quests.weekly.week = '2000-01-03';
    const internals = world as unknown as {
      tickCount: number;
      transferLoot(player: unknown, change: LootTransfer, now: number, onCommit: (id: string, at: number) => void): void;
    };
    internals.transferLoot(p, { kind: 'inventory' }, 0, () => {});
    internals.transferLoot(p, { kind: 'inventory' }, 0, () => {});
    expect(pending).toHaveLength(2);
    const before = conn.messages.filter(message => message.t === 'quests').length;
    internals.tickCount = 59;
    world.tick(50);
    expect(p.quests.weekly.week).not.toBe('2000-01-03');
    expect(conn.messages.filter(message => message.t === 'quests')).toHaveLength(before);
    expect(saved).toHaveLength(0);
    pending[0]![3]('inventory-confirmed', 50);
    expect(conn.messages.filter(message => message.t === 'quests')).toHaveLength(before);
    expect(saved).toHaveLength(0);
    pending[1]![3]('inventory-confirmed-again', 50);
    expect(conn.messages.filter(message => message.t === 'quests').at(-1)).toMatchObject({
      state: { weekly: { week: p.quests.weekly.week } },
    });
    expect(saved.at(-1)?.[1].quests).toMatchObject({ weekly: { week: p.quests.weekly.week } });
  });

  it('接取后交付直接发奖，功勋、经验和背包随同一笔事务确认', () => {
    const pending: Parameters<WorldPersistence['transfer']>[] = [];
    const persistence: WorldPersistence = {
      save: () => {},
      transfer: (...args) => { pending.push(args); },
    };
    const world = new World(map, () => .99, persistence), conn = new Conn();
    const id = world.join('悬赏事务', conn, 0, officer, undefined, {}, null, profile());
    const p = player(world, id);
    const entry = boardOffer(p);
    expect(world.weekly(id, 'accept', entry.id)).toBe(true);
    expect(world.weekly(id, 'accept', entry.id)).toBe(false);
    expect(p.quests.weekly.accepted).toHaveLength(1);
    const progress = p.quests.weekly.accepted[0]!;
    progress.count = progress.offer.required;

    const gold = p.bag.gold, merit = p.assets.merit, before = conn.messages.length;
    expect(world.weekly(id, 'turnIn', entry.id)).toBe(true);
    expect(pending).toHaveLength(1);
    expect(pending[0]![2]).toMatchObject({ kind: 'village', assets: { merit: p.assets.merit } });
    // 确认之前客户端不能看到可花费的奖励。
    expect(conn.messages.slice(before).some((message) => message.t === 'merit')).toBe(false);
    expect(conn.messages.slice(before).some((message) => message.t === 'inv')).toBe(false);
    expect(conn.messages.slice(before).some((message) => message.t === 'quests')).toBe(false);
    pending[0]![3]('weekly-confirmed', 0);
    expect(p.bag.gold).toBe(gold + entry.gold);
    expect(p.assets.merit).toBe(merit + entry.merit);
    expect(conn.messages.slice(before).some((message) => message.t === 'merit')).toBe(true);
    expect(conn.messages.slice(before).some((message) => message.t === 'quests')).toBe(true);
    expect(conn.messages.slice(before).some((message) => message.t === 'inv')).toBe(true);
    expect(world.weekly(id, 'turnIn', entry.id)).toBe(false);
    expect(p.quests.weekly.delivered).toEqual([entry.id]);
  });

  it('未完成不能交付，必须站在悬赏官旁', () => {
    const world = new World(map), conn = new Conn();
    const id = world.join('悬赏距离', conn, 0, board, undefined, {}, null, profile());
    const p = player(world, id);
    const entry = boardOffer(p);
    expect(world.weekly(id, 'accept', entry.id)).toBe(false);
    expect(conn.messages.at(-1)).toMatchObject({ t: 'weeklyError', reason: 'outOfRange' });
    expect(world.weeklyRefresh(id)).toBe(false);
    expect(p.quests.weekly.accepted).toHaveLength(0);
  });

  it('放弃不返还名额：槽位本周作废，全清奖励失效', () => {
    const world = new World(map), conn = new Conn();
    const id = world.join('悬赏放弃', conn, 0, officer, undefined, {}, null, profile());
    const p = player(world, id);
    const entry = boardOffer(p);
    expect(world.weekly(id, 'accept', entry.id)).toBe(true);
    expect(world.weekly(id, 'abandon', entry.id)).toBe(true);
    expect(p.quests.weekly.accepted).toHaveLength(0);
    expect(p.quests.weekly.abandoned).toEqual([entry.slot]);
    expect(weeklyOffers(p.quests.weekly, p.characterId)[entry.slot]).toBeNull();
    expect(world.weekly(id, 'accept', entry.id)).toBe(false);
    expect(world.weekly(id, 'abandon', entry.id)).toBe(false);
  });

  it.each([5, 15])('%i 级六条全部交付时同一笔发放全清奖励并授予列兵', (level) => {
    const world = new World(map), conn = new Conn();
    const id = world.join('悬赏全清', conn, 0, officer, undefined, {}, null, profile(level));
    const p = player(world, id);
    const offers = weeklyOffers(p.quests.weekly, p.characterId);
    const last = offers.find((entry) => entry && entry.kind !== 'supply')!;
    for (const entry of offers) if (entry && entry.slot !== last.slot) p.quests.weekly.delivered.push(entry.id);
    expect(world.weekly(id, 'accept', last.id)).toBe(true);
    const progress = p.quests.weekly.accepted[0]!;
    progress.count = progress.offer.required;
    const merit = p.assets.merit;
    expect(world.weekly(id, 'turnIn', last.id)).toBe(true);
    expect(p.quests.weekly.clearClaimed).toBe(true);
    expect(conn.messages.filter(m => m.t === 'militaryStatus').at(-1)?.status).toMatchObject({ total: 8, rank: 0 });
    expect(p.assets.merit).toBe(merit + last.merit + WEEKLY_CLEAR_MERIT);
    expect(world.getPlayer(id)!.items.dragon_ember ?? 0).toBeGreaterThanOrEqual(WEEKLY_CLEAR_EMBER);
  });

  it('手动刷新前两次免费，之后按次收金币，次数用完拒绝', () => {
    const world = new World(map), conn = new Conn();
    const id = world.join('悬赏刷新', conn, 0, officer, undefined, { gold: 500 }, null, profile());
    const p = player(world, id);
    const before = weeklyOffers(p.quests.weekly, p.characterId).map((entry) => entry!.id);
    expect(world.weeklyRefresh(id)).toBe(true);
    expect(world.weeklyRefresh(id)).toBe(true);
    expect(p.bag.gold).toBe(500);
    const after = weeklyOffers(p.quests.weekly, p.characterId).map((entry) => entry!.id);
    expect(after).not.toEqual(before);
    expect(world.weeklyRefresh(id)).toBe(true);
    expect(p.bag.gold).toBe(500 - WEEKLY_REFRESH_COSTS[0]);
    expect(world.weeklyRefresh(id)).toBe(true);
    expect(world.weeklyRefresh(id)).toBe(true);
    expect(p.bag.gold).toBe(500 - WEEKLY_REFRESH_COSTS[0] - WEEKLY_REFRESH_COSTS[1] - WEEKLY_REFRESH_COSTS[2]);
    expect(world.weeklyRefresh(id)).toBe(false);
    expect(conn.messages.at(-1)).toMatchObject({ t: 'weeklyError', reason: 'refreshLimit' });
  });

  it('跨周保留已达成未交付的条目，按 Ⅰ 档发奖且不占名额', () => {
    const world = new World(map), conn = new Conn();
    const id = world.join('悬赏跨周', conn, 0, officer, undefined, {}, null, profile());
    const p = player(world, id);
    const entry = boardOffer(p);
    expect(world.weekly(id, 'accept', entry.id)).toBe(true);
    const progress = p.quests.weekly.accepted[0]!;
    progress.count = progress.offer.required;
    p.quests.weekly.week = '2000-01-01';
    const gold = p.bag.gold, merit = p.assets.merit;
    expect(world.weekly(id, 'turnIn', entry.id)).toBe(true);
    expect(p.quests.weekly.carried).toHaveLength(0);
    expect(p.quests.weekly.delivered).toEqual([]);
    const reward = weeklyReward(entry.kind, 1, p.level);
    expect(p.bag.gold).toBe(gold + reward.gold);
    expect(p.assets.merit).toBe(merit + reward.merit);
  });

  it('等级与主线门槛', () => {
    const world = new World(map), conn = new Conn();
    const quests = readQuestState(undefined, 3);
    const low = { ...profile(), xp: totalXpForLevel(3), quests };
    const id = world.join('悬赏门槛', conn, 0, officer, undefined, {}, null, low);
    const p = player(world, id);
    const entry = boardOffer(p);
    expect(world.weekly(id, 'accept', entry.id)).toBe(false);
    expect(conn.messages.at(-1)).toMatchObject({ t: 'weeklyError', reason: 'level' });

    const story = profile();
    story.quests.storyChapter = 0;
    const world2 = new World(map), conn2 = new Conn();
    const id2 = world2.join('悬赏主线', conn2, 0, officer, undefined, {}, null, story);
    const entry2 = boardOffer(player(world2, id2));
    expect(world2.weekly(id2, 'accept', entry2.id)).toBe(false);
    expect(conn2.messages.at(-1)).toMatchObject({ t: 'weeklyError', reason: 'story' });
  });

  it('征集交付会扣除背包里的物品，背包放不下奖励时整笔拒绝', () => {
    const world = new World(map), conn = new Conn();
    const id = world.join('悬赏征集', conn, 0, officer, undefined, { carrot: 5 }, null, profile());
    const p = player(world, id);
    accept(p, offer(0, 'supply', 3, { item: 'carrot' }));
    const gold = p.bag.gold;
    expect(world.weekly(id, 'turnIn', 1)).toBe(true);
    expect(world.getPlayer(id)!.items.carrot).toBe(2);
    expect(p.bag.gold).toBe(gold + 10);

    const world2 = new World(map), conn2 = new Conn();
    const id2 = world2.join('悬赏满包', conn2, 0, officer, undefined, {}, null, profile());
    const p2 = player(world2, id2);
    const bag = (world2 as unknown as { players: Map<number, { bag: { slots: ({ item: string; count: number } | null)[] } }> })
      .players.get(id2)!.bag;
    bag.slots = Array.from({ length: BAG_SIZE }, () => ({ item: 'sword', count: 1 }));
    accept(p2, offer(0, 'skill', 1));
    p2.quests.weekly.accepted[0]!.count = 1;
    expect(world2.weekly(id2, 'turnIn', 1)).toBe(false);
    expect(conn2.messages.at(-1)).toMatchObject({ t: 'weeklyError', reason: 'bagFull' });
    expect(p2.quests.weekly.accepted).toHaveLength(1);
  });

  it('刷新之后旧编号的请求被拒绝', () => {
    const world = new World(map), conn = new Conn();
    const id = world.join('悬赏旧号', conn, 0, officer, undefined, {}, null, profile());
    const p = player(world, id);
    const stale = boardOffer(p);
    expect(world.weeklyRefresh(id)).toBe(true);
    expect(world.weekly(id, 'accept', stale.id)).toBe(false);
    expect(conn.messages.at(-1)).toMatchObject({ t: 'weeklyError', reason: 'unavailable' });
  });

  it('猎首需要 20 级并推进到第 7 章', () => {
    const quests = readQuestState(undefined, 25);
    quests.storyChapter = 6;
    const world = new World(map), conn = new Conn();
    const id = world.join('悬赏猎首', conn, 0, officer, undefined, {}, null, { ...profile(), xp: totalXpForLevel(25), quests });
    const p = player(world, id);
    const weekly = p.quests.weekly;
    for (let revision = 0; revision < 12; revision++) {
      weekly.revisions[4] = revision;
      if (weeklyOffers(weekly, p.characterId)[4]!.kind !== 'dragon') break;
    }
    let dragon: WeeklyOffer | null = null;
    for (let revision = 0; revision < 12 && !dragon; revision++) {
      weekly.revisions[5] = revision;
      refreshWeeklyBoard(weekly, p.characterId, p.level);
      const entry = weeklyOffers(weekly, p.characterId)[5]!;
      if (entry.kind === 'dragon') dragon = entry;
    }
    expect(dragon).not.toBeNull();
    expect(world.weekly(id, 'accept', dragon!.id)).toBe(false);
    expect(conn.messages.at(-1)).toMatchObject({ t: 'weeklyError', reason: 'story' });
  });

  it('击杀、巡查、战技、开箱、拾取、委托、远征和猎首都能推进对应任务', () => {
    const world = new World(map), conn = new Conn();
    const id = world.join('悬赏进度', conn, 0, officer, undefined, {}, null, profile());
    const p = player(world, id);
    const credit = (kind: string, options: object = {}) =>
      (world as unknown as { creditWeekly(player: unknown, kind: string, options: object): boolean }).creditWeekly(p, kind, options);
    accept(p, offer(0, 'hunt', 2, { target: 'wolf' }));
    accept(p, offer(1, 'patrol', 2, { sites: ['forest', 'meadow'] }));
    accept(p, offer(2, 'skill', 2));
    accept(p, offer(3, 'chest', 1));
    accept(p, offer(4, 'collect', 1));
    accept(p, offer(5, 'contract', 1));

    expect(credit('hunt', { target: 'wolf' })).toBe(true);
    expect(credit('hunt', { target: 'ghost' })).toBe(false);
    expect(credit('patrol', { site: 'forest' })).toBe(true);
    expect(credit('patrol', { site: 'forest' })).toBe(false);
    expect(credit('patrol', { site: 'meadow' })).toBe(true);
    expect(credit('skill')).toBe(true);
    (world as unknown as { chestOpened(player: unknown): void }).chestOpened(p);
    expect(credit('collect')).toBe(true);
    expect(credit('contract')).toBe(true);
    expect(credit('expedition')).toBe(false);
    expect(credit('dragon')).toBe(false);
    const counts = p.quests.weekly.accepted.map((entry) => entry.count);
    expect(counts).toEqual([1, 2, 1, 1, 1, 1]);
    expect(p.quests.weekly.accepted[1]!.visited).toEqual(['forest', 'meadow']);
  });

  it('精英击杀只推进精锐任务，猎首进度跟随已确认的贡献奖励', () => {
    const world = new World(map), conn = new Conn();
    const id = world.join('悬赏精锐', conn, 0, officer, undefined, {}, null, profile());
    const p = player(world, id);
    accept(p, offer(0, 'hunt', 1, { target: 'wolf' }));
    accept(p, offer(1, 'elite', 1));
    accept(p, offer(2, 'dragon', 1));
    const credit = (kind: string, options: object = {}) =>
      (world as unknown as { creditWeekly(player: unknown, kind: string, options: object): boolean }).creditWeekly(p, kind, options);
    const creditMonster = (kind: string, options: object) =>
      (world as unknown as { creditMonsterQuest(player: unknown, kind: string, level: number, options: object): void })
        .creditMonsterQuest(p, kind, 10, options);
    creditMonster('wolf', { elite: true });
    expect(p.quests.weekly.accepted.map((entry) => entry.count)).toEqual([0, 1, 0]);
    creditMonster('wolf', {});
    expect(p.quests.weekly.accepted.map((entry) => entry.count)).toEqual([1, 1, 0]);
    creditMonster('ancientDragon', {});
    expect(p.quests.weekly.accepted.map((entry) => entry.count)).toEqual([1, 1, 0]);
    expect(credit('dragon')).toBe(true);
    expect(p.quests.weekly.accepted[2]!.count).toBe(1);
  });
});
