import { describe, expect, it } from 'vitest';
import {
  ANCIENT_DRAGON, decodeSnapshot, defaultAppearance, DRAGON_LEGENDARIES, dragonLevelFor, dragonStats, dragonWindowStart, emptyMap, generateMap,
  ITEMS, MAX_TOTAL_XP, nextDragonSpawnAt, questSnapshot, readQuestState, TICK_MS, totalXpForLevel,
} from '@mmo/shared';
import type { ItemId, ServerMsg } from '@mmo/shared';
import { DragonChallenge } from '../src/dragonChallenge';
import type { DragonBattle } from '../src/dragonChallenge';
import { World } from '../src/world';
import type { WorldPersistence } from '../src/world';

const now = 80_000;
const bridge = { x: 176, z: 125, w: 8, d: 6 };
const map = { ...emptyMap(256), bridges: [bridge, bridge] };
/** 固定墙钟：本地时间 03:30，下一个刷新钟点是 04:00。 */
const wall = new Date(2026, 0, 15, 3, 30).getTime();
const profile = (characterId: number, xp = 0) => ({
  characterId, xp, faction: 'stonewatch' as const, appearance: defaultAppearance('female'),
  quests: { ...readQuestState(undefined, 1), storyChapter: 7 },
});
function connection() {
  const messages: ServerMsg[] = [];
  return { messages, send(msg: ServerMsg) { messages.push(msg); } };
}
const scheduled = () => new World(map, () => 0, undefined, undefined, Math.random, () => 0, () => 1, () => wall);

function worldWithPendingTransfers() {
  const writes: Parameters<WorldPersistence['transfer']>[] = [];
  const world = new World(map, () => 0, {
    save() {}, settleDragon(_battle, confirm) { confirm(now); },
    transfer(...args) { writes.push(args); },
  });
  const boss = world['monstersById'].get(world.spawnWorldBoss()!)!;
  return { world, boss, writes };
}

function acceptDragonBounty(world: World, id: number) {
  const p = world['players'].get(id)!;
  p.quests.weekly.accepted.push({ offerId: 5, slot: 4, count: 0, offer: {
    id: 5, slot: 4, kind: 'dragon', tier: 3, required: 1, xp: 10, gold: 10, sigils: 1, merit: 1, ember: 1,
  } });
  return p;
}

describe('南三桥巨龙挑战', () => {
  it('标准世界的巨龙与物资守卫各用指定的桥，打乱桥梁数组不影响位置', () => {
    const valley = generateMap(20261127);
    const world = new World({ ...valley, bridges: [...valley.bridges].reverse() }, () => .5);
    const id = world.spawnWorldBoss()!;
    expect(world.getMonster(id)).toMatchObject({ x: 362, z: 645.5 });
    expect(world.relics.site).toEqual({ x: 362, z: 170.5 });
  });

  it('世界难度取在线玩家前五名平均并夹到 20-30，数值按等级查表', () => {
    expect(dragonLevelFor([])).toBe(20);
    expect(dragonLevelFor([1, 5, 9])).toBe(20);
    expect(dragonLevelFor([22, 24, 21, 23, 20, 10, 3])).toBe(22);
    expect(dragonLevelFor([30, 30, 30, 30, 30, 30])).toBe(30);
    expect(dragonLevelFor([35, 40])).toBe(30);
    expect(dragonStats(20)).toEqual({ maxHp: 78_000, damage: 40, breath: 55, slam: 60, xp: 250, goldMin: 100, goldMax: 160 });
    expect(dragonStats(30)).toEqual({ maxHp: 110_000, damage: 50, breath: 65, slam: 70, xp: 450, goldMin: 200, goldMax: 260 });
    expect(ANCIENT_DRAGON.reward.materials).toEqual([
      { item: 'refined_iron', count: 2 }, { item: 'rift_crystal', count: 3 }, { item: 'guard_bone', count: 3 },
    ]);
  });

  it('固定钟点：下一个刷新整点与当前窗口起点', () => {
    expect(new Date(dragonWindowStart(wall)).getHours()).toBe(0);
    expect(new Date(nextDragonSpawnAt(wall)).getHours()).toBe(4);
    const late = new Date(2026, 0, 15, 23, 59).getTime();
    expect(new Date(nextDragonSpawnAt(late)).getHours()).toBe(0);
    expect(new Date(nextDragonSpawnAt(late)).getDate()).toBe(16);
    expect(nextDragonSpawnAt(dragonWindowStart(wall))).toBe(nextDragonSpawnAt(wall));
  });

  it('贡献窗口和 1% 门槛都包含端点', () => {
    const dragon = new DragonChallenge('test');
    dragon.awaken(20);
    dragon.hit(1, 780, now - 60_000, false);
    dragon.hit(2, 779, now, false);
    dragon.hit(3, 76_441, now - 60_001, false);
    const { rewards } = dragon.finish(now, () => .5, () => false, wall);
    expect(rewards.map(r => r.characterId)).toEqual([1]);
    expect(rewards[0]!.items).toEqual(ANCIENT_DRAGON.reward.materials);
  });

  it('装备不再写进任何人的凭据，达标者与伤害留给世界抽归属人', () => {
    const dragon = new DragonChallenge('test');
    dragon.awaken(20);
    dragon.hit(11, 1000, now, false);
    dragon.hit(22, 3000, now, true);
    const rolls = [.99, 0, .9999];
    const battle = dragon.finish(now, () => rolls.shift()!, id => id === 11 ? true : undefined, wall);
    expect(battle.rewards.map(r => [r.characterId, r.xp, r.gold, r.story])).toEqual([
      [11, 250, 100, true], [22, 250, 160, true],
    ]);
    expect(battle.rewards.every(r => r.equipment === undefined)).toBe(true);
    expect(battle.equipment).toBe('bow_5');
    expect(battle.candidates).toEqual([
      { characterId: 11, damage: 1000, score: 1000 }, { characterId: 22, damage: 3000, score: 3000 },
    ]);
    expect(battle.ownerCharacterId).toBeNull();
    expect(battle.drop).toBeNull();
  });

  it('101 人的伤害都不足 1% 时仍掉一件装备，失效贡献者不能获选', () => {
    const dragon = new DragonChallenge('test');
    dragon.awaken(20);
    dragon.hit(999, 1000, now - 60_001, true);
    for (let id = 0; id < 101; id++) dragon.hit(id + 1, 700, now, true);
    const battle = dragon.finish(now, () => .5, () => true, wall);
    expect(battle.candidates).toEqual([{ characterId: 51, damage: 700, score: 700 }]);
    expect(battle.rewards).toEqual([]);
    expect(battle.equipment).toBe('mage_staff_5');
  });

  it.each([1, 779, 780])('前一位输出者已超时，末击造成 %i 点伤害时按达标情况结算猎首', damage => {
    const { world, boss, writes } = worldWithPendingTransfers();
    const first = world.join('先行者', connection(), 0, boss, undefined, {}, null, profile(1));
    const last = world.join('收尾者', connection(), 0, boss, undefined, {}, null, profile(2, MAX_TOTAL_XP));
    const p = acceptDragonBounty(world, last);
    world['dealDamage'](world['players'].get(first)!, boss, boss.hp - damage, now - 60_001);
    world.leave(first);
    world['dealDamage'](p, boss, damage, now);
    expect([...world['persistentDrops']].find(drop => drop.item === 'blade_5')?.partyEligibleIds).toEqual([2]);
    expect(p.quests.weekly.accepted[0]!.count).toBe(0);
    const qualifies = damage >= 780;
    expect(writes).toHaveLength(qualifies ? 1 : 0);
    if (qualifies) writes[0]![3]('confirmed', now + 1);
    expect(p.quests.weekly.accepted[0]!.count).toBe(qualifies ? 1 : 0);
    expect(p.quests.storyCount).toBe(qualifies ? 1 : 0);
    expect(world['dragon'].pending(2)).toEqual([]);
  });

  it.each([null, 'blade_5'] as const)('旧的零贡献奖励凭据只确认一次，保留原装备 %s 且不增加猎首进度', equipment => {
    const { world, writes } = worldWithPendingTransfers();
    world.restoreDragonRewards([{ worldKey: world['dragon'].worldKey, encounter: 1, characterId: 101,
      xp: 0, gold: 0, sigils: 0, embers: 0, items: [], story: false, equipment }]);
    const id = world.join('收尾者', connection(), now, undefined, undefined, {}, null, profile(101, MAX_TOTAL_XP));
    const p = acceptDragonBounty(world, id);
    writes[0]![3]('confirmed', now + 1);
    world.reconnect(id, connection(), now + 2);
    expect(writes).toHaveLength(1);
    expect(world['dragon'].pending(101)).toEqual([]);
    expect(p.bag.slots.filter(slot => slot?.item === 'blade_5')).toHaveLength(equipment ? 1 : 0);
    expect(p.quests.weekly.accepted[0]!.count).toBe(0);
  });

  it('逐级检查完整装备池及每个等宽抽奖区间', () => {
    for (let level = 20; level <= 30; level++) {
      const chance = [0, 0, 0, 0, 0, .10, .15, .20, .25, .30, 1][level - 20]!;
      const rare = ['blade', 'axe', 'hammer', 'mage_staff', 'knight_blade', 'knight_hammer', 'bow']
        .map(type => type + (level < 25 ? '_5' : '_6'));
      const check = (roll: number, item: string, quality: string) => {
        const dragon = new DragonChallenge('test');
        dragon.awaken(level);
        dragon.hit(1, dragonStats(level).maxHp, now, false);
        const rolls = [roll, .99];
        const battle = dragon.finish(now, () => rolls.shift()!, () => false, wall);
        expect(battle.equipment).toBe(item);
        expect(ITEMS[item as ItemId].quality).toBe(quality);
      };
      if (chance < 1) rare.forEach((item, i) => check((1 - chance) * (i + .5) / rare.length, item, 'rare'));
      if (chance > 0) {
        check(1 - chance, DRAGON_LEGENDARIES[0], 'legendary');
        if (chance < 1) check(1 - chance - 1e-8, rare[rare.length - 1]!, 'rare');
        DRAGON_LEGENDARIES.forEach((item, i) => check(1 - chance + chance * (i + .5) / DRAGON_LEGENDARIES.length, item, 'legendary'));
      }
    }
  });

  it('整场确认后才进入等待刷新，期间 PvP 只损失少量财物，到点移除旧龙并按世界难度刷新', () => {
    let settle!: (settledAt: number | null) => void;
    const order: string[] = [];
    const writes: Parameters<WorldPersistence['transfer']>[] = [];
    const world = new World(map, () => 0, {
      save() {},
      settleDragon(battle, confirmed) { order.push('battle'); expect(battle.encounter).toBe(1); settle = confirmed; },
      transfer(...args) { order.push(args[2].kind); writes.push(args); },
    }, undefined, Math.random, () => 0, () => 1, () => wall);
    const id = world.spawnWorldBoss({ defeats: 0, defeatedAt: null }, 0, 20)!;
    const nextSpawnAt = world.scheduleDragonByClock();
    const boss = world['monstersById'].get(id)!;
    const conn = connection();
    const playerId = world.join('挑战者', conn, 0, boss, undefined, {}, null, profile(4));
    const foeId = world.join('对手', connection(), 0, boss, undefined, {}, null, { ...profile(5), faction: 'tidebound' });
    const player = world['players'].get(playerId)!;
    conn.messages.length = 0;
    world['dealDamage'](player, boss, boss.hp, now);
    const reconnect = connection();
    world.reconnect(playerId, reconnect, now);
    const self = reconnect.messages.flatMap(m => m.t === 'enter' ? m.entities : []).find(e => e.id === playerId);
    expect(self).toMatchObject({ level: 1, hp: 100, maxHp: 100 });
    expect(reconnect.messages.some(m => m.t === 'inv' || m.t === 'progression' || m.t === 'quests')).toBe(false);
    world.reconnect(playerId, conn, now);
    world['dealDamage'](world['players'].get(foeId)!, player, 1000, now + 1);
    expect(order).toEqual(['battle', 'dragon', 'death']);
    const death = writes[1][2];
    expect(death).toMatchObject({ kind: 'death', stacks: [
      { item: 'gold', count: 10 }, { item: 'battle_sigil', count: 1 },
    ] });
    const rewardItems = writes[0][1].items;
    const keptItems = writes[1][1].items;
    expect(rewardItems.blade_5).toBeUndefined();
    expect(keptItems.dragon_ember).toBe(rewardItems.dragon_ember);
    expect(keptItems.refined_iron).toBe(rewardItems.refined_iron);
    expect(keptItems.gold).toBe((rewardItems.gold ?? 0) - 10);
    expect(keptItems.battle_sigil).toBe((rewardItems.battle_sigil ?? 0) - 1);
    expect(writes[0][1]).toMatchObject({ xp: 250, quests: { storyCount: 1 } });
    expect(conn.messages.some(m => m.t === 'inv' || m.t === 'progression' || m.t === 'quests')).toBe(false);
    expect(conn.messages).toContainEqual({ t: 'bossStatus', status: { level: 20, defeats: 0, phase: 'settling' } });
    world.tick(nextSpawnAt - 1);
    expect(boss.dead).toBe(true);
    settle(nextSpawnAt - 1);
    expect(order).toEqual(['battle', 'dragon', 'death']);
    expect(conn.messages).toContainEqual({ t: 'bossStatus', status: { level: 20, defeats: 1, phase: 'cooldown', nextSpawnAt } });
    // 结算确认后装备落地：没有队伍时归属人按伤害加权抽，名单是本场达标者。
    const gear = [...world['persistentDrops']].find(drop => drop.item === 'blade_5')!;
    expect(gear.partyEligibleIds).toEqual([4]);
    expect(gear.reservedFor?.characterId).toBe(4);
    writes[0][3]('reward', now + 2);
    expect(conn.messages).toContainEqual(expect.objectContaining({ t: 'progression', xp: 250 }));
    writes[1][3]('death', now + 3);
    expect(world.getPlayer(playerId)!.items).toEqual(keptItems);

    world.tick(nextSpawnAt);
    expect(world['monstersById'].get(id)).toBeUndefined();
    expect(world['monstersById'].get(world['boss']!.id)).toMatchObject({ level: 20, dead: false, hp: 78_000, attackDamage: 40 });
    expect(conn.messages).toContainEqual(expect.objectContaining({ t: 'bossStatus', status: { level: 20, defeats: 1, phase: 'alive' } }));
  });

  it('旧场次结算跨过刷新钟点时，确认前不覆盖巨龙，确认后才补开新场', () => {
    let wallNow = wall;
    let battle!: DragonBattle;
    let confirm!: (settledAt: number | null) => void;
    const world = new World(map, () => 0, {
      save() {},
      settleDragon(value, done) { battle = value; confirm = done; },
      transfer(_id, _state, _change, done) { done('reward', now); },
    }, undefined, Math.random, () => 0, () => 1, () => wallNow);
    const id = world.spawnWorldBoss({ defeats: 0, defeatedAt: null }, 0, 20)!;
    const nextSpawnAt = world.scheduleDragonByClock();
    const boss = world['monstersById'].get(id)!;
    const playerId = world.join('挑战者', connection(), 0, boss, undefined, {}, null, profile(12));
    world['dealDamage'](world['players'].get(playerId)!, boss, boss.hp, now);
    expect(battle.defeatedAt).toBe(wall);

    wallNow = nextDragonSpawnAt(wall) + 1_000;
    world.tick(nextSpawnAt + 1_000);
    expect(world['boss']?.id).toBe(id);
    expect(world['dragon'].status.phase).toBe('settling');

    confirm(now);
    expect(world['dragon'].status).toMatchObject({ phase: 'cooldown', defeats: 1 });
    world.tick(nextSpawnAt + 1_050);
    expect(world['boss']?.id).not.toBe(id);
    expect(world['dragon'].status).toMatchObject({ phase: 'alive', defeats: 1 });
  });

  it('结算确认时无人在线也发布已落库的装备，不再依赖任意玩家的背包事务', () => {
    let battle!: DragonBattle;
    let confirm!: (settledAt: number | null) => void;
    const changes: string[] = [];
    const world = new World(map, () => 0, {
      save() {},
      settleDragon(value, done) { battle = value; confirm = done; },
      transfer(_id, _state, change) { changes.push(change.kind); },
    });
    const boss = world['monstersById'].get(world.spawnWorldBoss()!)!;
    const id = world.join('击龙者', connection(), 0, boss, undefined, {}, null, profile(91));
    world['dealDamage'](world['players'].get(id)!, boss, boss.hp, now);
    expect(battle.drop).toMatchObject({ ownerId: 91, item: 'blade_5', party: { eligibleIds: [91] } });
    world.leave(id);
    expect(world.playerCount).toBe(0);
    confirm(now + 10);
    expect([...world['persistentDrops']].filter(drop => drop.persistent?.key === `dragon:${battle.worldKey}:1`))
      .toMatchObject([{ item: 'blade_5', partyEligibleIds: [91] }]);
    expect(changes).not.toContain('dragonLoot');
  });

  it('法师巨龙掉落在落库前抽定，确认前离线仍按冻结结果发布', () => {
    let battle!: DragonBattle;
    let confirm!: (settledAt: number | null) => void;
    let rolls = 0;
    const world = new World(map, () => 0, {
      save() {},
      settleDragon(value, done) { battle = value; confirm = done; },
      transfer() {},
    }, undefined, () => 0, () => 0, () => 1, () => wall, () => 1, () => 0,
    () => { rolls++; return 0; });
    const boss = world['monstersById'].get(world.spawnWorldBoss()!)!;
    const id = world.join('法师击龙者', connection(), 0, boss, undefined, {}, null,
      { ...profile(71), classId: 'mage' });
    world['dealDamage'](world['players'].get(id)!, boss, boss.hp, now);
    expect(rolls).toBe(1);
    expect(battle.mageDrop).toMatchObject({ item: 'mage_staff_7', ownerId: 71,
      party: { eligibleIds: [71], publicMs: 10_000 } });
    world.leave(id);
    confirm(now + 10);
    expect(rolls).toBe(1);
    expect([...world['persistentDrops']]).toContainEqual(expect.objectContaining({ item: 'mage_staff_7',
      persistent: expect.objectContaining({ key: `dragon:${battle.worldKey}:1:mage` }),
      reservedFor: { characterId: 71, until: now + 10_010 } }));
  });

  it('法师贡献未达个人领奖门槛时仍参加巨龙专属武器判定', () => {
    let battle!: DragonBattle;
    let rolls = 0;
    const world = new World(map, () => 0, {
      save() {},
      settleDragon(value, confirm) { battle = value; confirm(now); },
      transfer() {},
    }, undefined, () => 0, () => 0, () => 1, () => wall, () => 1, () => 0,
    () => { rolls++; return 0; });
    const boss = world['monstersById'].get(world.spawnWorldBoss()!)!;
    const mageId = world.join('少量贡献法师', connection(), 0, boss, undefined, {}, null,
      { ...profile(71), classId: 'mage' });
    const warriorId = world.join('主要贡献战士', connection(), 0, boss, undefined, {}, null, profile(72));
    world['dealDamage'](world['players'].get(mageId)!, boss, 1, now - 1);
    world['dealDamage'](world['players'].get(warriorId)!, boss, boss.hp, now);
    expect(battle.candidates.map(entry => entry.characterId)).not.toContain(71);
    expect(battle.contributors).toContainEqual({ characterId: 71, damage: 1, score: 1 });
    expect(battle.mageDrop).toMatchObject({ ownerId: 71, item: 'mage_staff_7' });
    expect(rolls).toBe(1);
  });

  it('到点刷新时全图公告一次，进场和重连只同步当前首领状态', () => {
    const world = scheduled();
    const id = world.spawnWorldBoss({ defeats: 0, defeatedAt: null }, 0, 20)!;
    const nextSpawnAt = world.scheduleDragonByClock();
    const boss = world['monstersById'].get(id)!;
    const fighter = connection(), west = connection(), east = connection(), offline = connection();
    const playerId = world.join('挑战者', fighter, 0, boss, undefined, {}, null, profile(1));
    const westPos = { x: 8, z: 8 }, eastPos = { x: 248, z: 248 };
    const westId = world.join('西岸守望者', west, 0, westPos, undefined, {}, null, profile(2));
    const offlineId = world.join('离线者', offline, 0, westPos, undefined, {}, null, profile(3));
    world.disconnect(offlineId);
    world['dealDamage'](world['players'].get(playerId)!, boss, boss.hp, now);
    const cooldown = { t: 'bossStatus', status: { level: 20, defeats: 1, phase: 'cooldown', nextSpawnAt } };
    expect(west.messages).toContainEqual(cooldown);
    world.join('东岸同盟者', east, nextSpawnAt - 2, eastPos, undefined, {}, null, { ...profile(4), faction: 'tidebound' });
    expect(east.messages).toContainEqual(cooldown);
    const notices = (conn: ReturnType<typeof connection>) =>
      conn.messages.flatMap(m => m.t === 'bossStatus' && m.notice ? [m.notice] : []);
    world.tick(nextSpawnAt - 1);
    for (const conn of [fighter, west, east]) expect(notices(conn)).toEqual([]);
    expect(fighter.messages).toContainEqual(expect.objectContaining({ t: 'systemNotice', text: '远古巨龙将在 5 分钟后刷新。' }));

    world.tick(nextSpawnAt);
    world.tick(nextSpawnAt + 50);
    const [notice] = notices(fighter);
    expect(notice).toMatchObject({ t: 'systemNotice', channel: 'system', text: '远古巨龙已在南三桥刷新（20 级）。' });
    for (const conn of [fighter, west, east]) expect(notices(conn)).toEqual([notice]);
    expect(notices(offline)).toEqual([]);
    for (const conn of [west, east]) {
      expect(conn.messages.some(m => m.t === 'enter' && m.entities.some(e => e.id === id))).toBe(false);
    }
    const reconnected = connection();
    world.reconnect(westId, reconnected, nextSpawnAt + 100);
    // 挑战者还站在刷新点，新龙当场出手。后来者要收到新场次的截止时间，但不能重复收到公告。
    expect(reconnected.messages).toContainEqual({ t: 'bossStatus',
      status: { level: 20, defeats: 1, phase: 'alive', enrageAt: nextSpawnAt + ANCIENT_DRAGON.enrageMs } });
    expect(notices(reconnected)).toEqual([]);
  });

  it('到点刷新会移除没打完的旧龙，并按当前世界难度给新龙定级', () => {
    const world = scheduled();
    const id = world.spawnWorldBoss({ defeats: 3, defeatedAt: null }, 0, 20)!;
    const nextSpawnAt = world.scheduleDragonByClock();
    const boss = world['monstersById'].get(id)!;
    const playerId = world.join('挑战者', connection(), 0, boss, undefined, {}, null, profile(1, totalXpForLevel(26)));
    world['dealDamage'](world['players'].get(playerId)!, boss, 1000, now);
    world.tick(nextSpawnAt);
    expect(world['monstersById'].get(id)).toBeUndefined();
    expect(world.getMonster(world['boss']!.id)).toMatchObject({ level: 26, hp: 97_000, dead: false });
  });

  it('本窗口已经被击败过就睡到下一个钟点，重启不会提前刷新', () => {
    const world = scheduled();
    const id = world.spawnWorldBoss({ defeats: 4, defeatedAt: new Date(2026, 0, 15, 3, 30).getTime() }, 0)!;
    expect(world.getMonster(id)).toMatchObject({ dead: true, inWorld: false });
    expect(world['dragon'].status).toMatchObject({ phase: 'cooldown', defeats: 4 });

    const fresh = scheduled();
    const freshId = fresh.spawnWorldBoss({ defeats: 4, defeatedAt: new Date(2026, 0, 14, 23, 30).getTime() }, 0)!;
    expect(fresh.getMonster(freshId)).toMatchObject({ dead: false, inWorld: true, hp: 78_000 });
  });

  it('30 级巨龙进场、关键帧与增量帧的生命一致，打过 65,536 时血量持续下降', () => {
    const world = new World(map, () => 0);
    const id = world.spawnWorldBoss(undefined, 0, 30)!, boss = world['monstersById'].get(id)!;
    const conn = connection(), received: number[] = [];
    const playerId = world.join('观察者', { ...conn, sendSnapshot(bytes) {
      const entity = decodeSnapshot(bytes)!.entities.find(e => e[0] === id);
      if (entity) received.push(entity[4]);
      return true;
    } }, 0, { x: boss.x + 14, z: boss.z }, undefined, {}, null, profile(1));
    expect(conn.messages.flatMap(m => m.t === 'enter' ? m.entities : []))
      .toContainEqual(expect.objectContaining({ id, hp: 110_000, maxHp: 110_000 }));
    const values = [110_000, 65_560, 65_536, 65_535, 65_490];
    let time = 0;
    for (const hp of values) {
      if (hp < boss.hp) world['dealDamage'](world['players'].get(playerId)!, boss, boss.hp - hp, time);
      world.tick(time += TICK_MS);
      world.tick(time += TICK_MS);
    }
    expect(received).toEqual(values);
  });

  it('脱战满 30 秒才回满血，清空贡献并通知玩家移除狂暴倒计时', () => {
    const world = new World(map, () => 0);
    const id = world.spawnWorldBoss()!, boss = world['monstersById'].get(id)!;
    const watcher = connection();
    world.join('旁观者', watcher, 0, { x: boss.x + 20, z: boss.z }, undefined, {}, null, profile(2));
    const playerId = world.join('挑战者', connection(), 0, boss, undefined, {}, null, profile(1));
    world['dealDamage'](world['players'].get(playerId)!, boss, 50_000, now);
    expect(boss.hp).toBe(28_000);
    world.tick(now + 1);
    expect(boss.hp).toBe(28_000);
    world.leave(playerId);
    world.tick(now + 10_001);
    expect(boss.hp).toBe(28_000);
    world.tick(now + 30_000);
    expect(boss.hp).toBe(28_000);
    world.tick(now + 30_001);
    expect(boss.hp).toBe(boss.maxHp);
    expect(boss.threat.size).toBe(0);
    expect(watcher.messages.filter(m => m.t === 'bossStatus').map(m => m.status)).toEqual([
      { phase: 'alive', level: 20, defeats: 0 },
      { phase: 'alive', level: 20, defeats: 0, enrageAt: now + 360_000 },
      { phase: 'alive', level: 20, defeats: 0 },
    ]);
    expect(world['dragonEnraged'](now + 1 + ANCIENT_DRAGON.resetMs + ANCIENT_DRAGON.enrageMs)).toBe(false);
  });

  it('中途加入、重连和短暂离开沿用同一截止时间，持续交战到狂暴后不回血且仍可击杀', () => {
    const world = new World(map, () => 0);
    const id = world.spawnWorldBoss()!, boss = world['monstersById'].get(id)!;
    // 位于吐息射程外但仍在 18 米交战范围内。
    const at = { x: boss.x + ANCIENT_DRAGON.breath.range + 1, z: boss.z };
    const first = connection(), late = connection(), rejoined = connection();
    const firstId = world.join('先锋', first, 0, at, undefined, {}, null, profile(1));
    world['dealDamage'](world['players'].get(firstId)!, boss, 50_000, now);
    world['dealDamage'](world['players'].get(firstId)!, boss, 1_000, now + 1_000);
    world.leave(firstId);
    world.tick(now + 25_000);
    const lateId = world.join('后来者', late, now + 26_000, at, undefined, {}, null, profile(2));
    world.tick(now + 27_000);
    world.disconnect(lateId);
    world.reconnect(lateId, rejoined, now + 28_000);
    const enrageAt = now + 360_000;
    for (const conn of [first, late, rejoined]) {
      expect(conn.messages.filter(m => m.t === 'bossStatus' && m.status.phase === 'alive' && m.status.enrageAt !== undefined))
        .toEqual([{ t: 'bossStatus', status: { phase: 'alive', level: 20, defeats: 0, enrageAt } }]);
    }
    expect(world['dragonEnraged'](enrageAt - 1)).toBe(false);
    expect(world['dragonEnraged'](enrageAt)).toBe(true);
    for (let i = 0; i <= 30; i++) world.tick(enrageAt + i * 1000);
    expect(boss.hp).toBe(27_000);
    expect(rejoined.messages.some(m => m.t === 'heal' && m.id === id)).toBe(false);
    world['dealDamage'](world['players'].get(lateId)!, boss, 27_000, enrageAt + 30_001);
    expect(boss.dead).toBe(true);
    expect(world['dragon'].status.phase).toBe('cooldown');
    expect(world['dragon'].status).not.toHaveProperty('enrageAt');
  });

  it('开战 6 分钟后伤害翻倍', () => {
    const world = new World(map, () => 0);
    const id = world.spawnWorldBoss()!, boss = world['monstersById'].get(id)!;
    const at = { x: boss.x + 2, z: boss.z };
    const firstId = world.join('先锋', connection(), 0, at, undefined, {}, null, profile(1));
    world['dealDamage'](world['players'].get(firstId)!, boss, 1000, now);
    boss.nextBossSkillAt = Infinity;
    boss.nextAttackAt = 0;
    world.tick(now + 1);
    expect(world.getPlayer(firstId)!.hp).toBe(60);
    world.leave(firstId);

    const secondId = world.join('后来者', connection(), 0, at, undefined, {}, null, profile(2));
    boss.nextAttackAt = 0;
    world.tick(now + ANCIENT_DRAGON.enrageMs + 1);
    expect(world.getPlayer(secondId)!.hp).toBe(20);
  });

  it('重登换实体仍接续有效伤害，离线达标者重启后领取一次，重伤溢出不算贡献', () => {
    let saved!: DragonBattle;
    const world = new World(map, () => 0, {
      save() {}, settleDragon(b, confirm) { saved = b; confirm(now); },
      transfer(_id, _state, _change, confirm) { confirm('online', now); },
    });
    const id = world.spawnWorldBoss()!, boss = world['monstersById'].get(id)!;
    boss.hp = 2001;
    for (const damage of [1000, 900]) {
      const p = world.join('先行者', connection(), 0, boss, undefined, {}, null, profile(101));
      world['dealDamage'](world['players'].get(p)!, boss, damage, now - 1000);
      world.leave(p);
    }
    const last = world.join('末击者', connection(), 0, boss, undefined, {}, null, profile(102));
    world['dealDamage'](world['players'].get(last)!, boss, 20_000, now);
    // 末击者仅打掉 101 点，伤害不满 1%，但整场贡献 101/2001 ≥ 5%，同样达标。
    expect(saved.rewards).toMatchObject([{ characterId: 101, story: true, xp: 250 }, { characterId: 102, xp: 250 }]);
    expect(saved.equipment).toBe('blade_5');
    // 装备落地：没有队伍时归属人按伤害和贡献加权抽，名单是本场达标者。
    const gear = [...world['persistentDrops']].find(drop => drop.item === 'blade_5')!;
    expect(gear.partyEligibleIds).toEqual([101, 102]);
    // 先行者已经离场，判不出能不能装备，归属人只从在场的达标者里抽。
    expect(gear.reservedFor?.characterId).toBe(102);
    const restored = new World(map);
    restored.restoreDragonRewards(saved.rewards);
    const fresh = restored.spawnWorldBoss({ defeats: 1, defeatedAt: null })!;
    expect(restored.getMonster(fresh)).toMatchObject({ hp: 78_000, level: 20 });
    const player = restored.join('先行者', connection(), now, undefined, undefined, {}, null, profile(101, MAX_TOTAL_XP));
    expect(restored.getPlayer(player)).toMatchObject({ xp: MAX_TOTAL_XP,
      items: { battle_sigil: 6, dragon_ember: 2, refined_iron: 2, rift_crystal: 3, guard_bone: 3 },
      quests: { storyCount: 1 } });
    expect(restored.getPlayer(player)!.items.blade_5).toBeUndefined();
    restored.reconnect(player, connection(), now + 1);
    expect(restored.getPlayer(player)!.items.battle_sigil).toBe(6);
    expect(restored['dragon'].pending(101)).toEqual([]);
  });

  it.each(['留场重连', '离场重登'] as const)('满包倒地后断线，%s时才领取巨龙奖励，重复连接不重复发奖', route => {
    const { world, boss, writes } = worldWithPendingTransfers();
    const stock = { potion: ITEMS.potion.maxCount };
    let id = world.join('先行者', connection(), 0, boss, undefined, stock, null, profile(101));
    const player = world['players'].get(id)!;
    const other = world.join('队友', connection(), 0, boss, undefined, {}, null, profile(102));
    // 两位玩家均达标，保证一笔在线领取和一笔重连补领。
    boss.hp = 2700;
    world['dealDamage'](player, boss, 1900, now - 2);
    world['dealDamage'](boss, player, player.hp, now - 1);
    world.disconnect(id);
    expect(world.canLeave(id, now)).toBe(false);
    world['dealDamage'](world['players'].get(other)!, boss, 800, now);
    expect(world['dragon'].pending(101)).toMatchObject([{ characterId: 101, xp: 250 }]);
    // 装备随场次原子落库，确认后无需挂到在线队友的背包事务上。
    expect(writes.map(([, , change]) => change.kind)).toEqual(['dragon']);
    expect(world.getPlayer(id)).toMatchObject({ items: stock, xp: 0, quests: { storyCount: 0 } });

    const conn = connection(), lifetime = ANCIENT_DRAGON.reward.privateDropMs;
    let loginAt = now + 1;
    if (route === '留场重连') {
      world.reconnect(id, conn, loginAt);
    } else {
      world.tick(player.respawnAt);
      expect(world.canLeave(id, player.respawnAt)).toBe(true);
      const saved = world.getPlayer(id)!;
      world.leave(id);
      loginAt = now + lifetime + 1;
      world.tick(loginAt);
      expect(world.dropCount).toBe(0);
      id = world.join('先行者', conn, loginAt, saved, saved.hp, saved.items, saved.weapon,
        { ...profile(101, saved.xp), slots: saved.slots, quests: saved.quests });
    }
    world.disconnect(id);
    world.reconnect(id, conn, loginAt + 1);
    const claim = writes.filter(([, , change]) => change.kind === 'dragon').at(-1)!;
    expect(claim[1]).toMatchObject({ xp: 250, quests: { storyCount: 1 } });
    expect(world.dropCount).toBe(route === '留场重连' ? 1 : 0);
    const settledAt = loginAt + 10;
    claim[3]('reward', settledAt);
    const drops = conn.messages.flatMap(m => m.t === 'enter'
      ? m.entities.filter(e => e.kind === 'drop' && e.ownerOnly) : []);
    expect(drops).toMatchObject(['battle_sigil', 'dragon_ember', 'refined_iron', 'rift_crystal', 'guard_bone']
      .map(item => ({ item, ownerOnly: true })));
    world.reconnect(id, connection(), settledAt + 1);
    expect(writes).toHaveLength(2);
    world.tick(settledAt + lifetime - 1);
    expect(world.dropCount).toBe(5);
    world.tick(settledAt + lifetime);
    expect(world.dropCount).toBe(0);
  });

  it('多场奖励一起补领，部分写库后重连，每场仍只到账一次', () => {
    const { world, writes } = worldWithPendingTransfers();
    const reward = { worldKey: world['dragon'].worldKey, characterId: 101, encounter: 1,
      xp: 1200, gold: 100, sigils: 6, embers: 1, items: [], equipment: 'blade_5' as const, story: true,
      equipmentAffixes: [{ kind: 'critRate' as const, tier: 2 as const }] };
    world.restoreDragonRewards([reward, { ...reward, encounter: 2 }]);
    const id = world.join('归来的队员', connection(), now, undefined, undefined, {}, null, profile(101));
    expect(writes.map(([, , change]) => change.kind === 'dragon' && change.encounter)).toEqual([1, 2]);
    writes[0][3]('first', now + 1);
    const conn = connection();
    world.reconnect(id, conn, now + 2);
    expect(conn.messages.some(m => m.t === 'progression' || m.t === 'inv' || m.t === 'quests')).toBe(false);
    expect(writes).toHaveLength(2);
    writes[1][3]('second', now + 3);
    expect(world.getPlayer(id)).toMatchObject({ xp: 2400, items: { gold: 200, blade_5: 2, battle_sigil: 12, dragon_ember: 2 },
      quests: { storyCount: 1 } });
    expect(world['players'].get(id)!.bag.slots.filter(slot => slot?.item === 'blade_5').map(slot => slot?.affixes))
      .toEqual([reward.equipmentAffixes, reward.equipmentAffixes]);
    expect(conn.messages).toContainEqual(expect.objectContaining({ t: 'progression', xp: 2400 }));
    expect(world['dragon'].pending(101)).toEqual([]);
  });

  it('击龙后立即在 PvP 倒地，受保护补给进度与背包一起在死亡掉落确认后发布', () => {
    const { world, boss, writes } = worldWithPendingTransfers();
    const conn = connection(), owner = profile(101);
    const supply = questSnapshot(owner.quests, owner.characterId).offers[4];
    owner.quests.active.push({ slot: supply.slot, offerId: supply.id, count: supply.required });
    const id = world.join('挑战者', conn, 0, boss, undefined, { [supply.item!]: supply.required }, null, owner);
    const foe = world.join('对手', connection(), 0, boss, undefined, {}, null, { ...profile(102), faction: 'tidebound' });
    const player = world['players'].get(id)!;
    conn.messages.length = 0;
    world['dealDamage'](player, boss, boss.hp, now);
    world['dealDamage'](world['players'].get(foe)!, player, 1000, now + 1);
    expect(writes.map(([, state, change]) => [change.kind, state.quests?.active[0]?.count])).toEqual([
      ['dragon', supply.required], ['death', supply.required],
    ]);

    const updates = () => conn.messages.filter(m => m.t === 'inv' || m.t === 'quests');
    writes[0][3]('reward', now + 2);
    expect(updates()).toEqual([]);
    world.reconnect(id, conn, now + 3);
    expect(updates()).toEqual([]);
    writes[1][3]('death', now + 4);
    expect(updates()).toMatchObject([
      { t: 'inv', lostInPvp: true },
      { t: 'quests', state: { storyCount: 1, active: [{ offerId: supply.id, count: supply.required }] } },
    ]);
  });

  it('吐息覆盖手枪极限射位，离开扇形和及时翻滚能躲过，震地按 4 米判定', () => {
    const world = new World(map), id = world.spawnWorldBoss({ defeats: 10, defeatedAt: null }, 0, 20)!;
    const boss = world['monstersById'].get(id)!;
    const enter = (who: number, dx: number, dz: number) =>
      world.join('队员' + who, connection(), 0, { x: boss.x + dx, z: boss.z + dz }, undefined, {}, null, profile(who, totalXpForLevel(30)));
    const inRange = enter(10, 11.3, 0), far = enter(11, ANCIENT_DRAGON.breath.range + .1, 0), side = enter(12, 5, 5), dodge = enter(13, 8, 0);
    const edge = enter(16, ANCIENT_DRAGON.breath.range, 0);
    // 巨龙按仇恨选目标：只给这名队员仇恨，它就是吐息的方向。
    boss.threat.set(inRange, { threat: 1, lastAt: 10_000 });
    world.tick(10_000);
    expect(boss.bossCast).toMatchObject({ skill: 'breath', resolvesAt: 11_200 });
    expect(world.useSkill(dodge, 'dodge', 11_100, { x: -1, z: 0 })).toBe(true);
    const full = world.getPlayer(inRange)!.hp;
    world.tick(11_200);
    expect([inRange, edge, far, side, dodge].map(p => world.getPlayer(p)!.hp)).toEqual([full - 55, full - 55, full, full, full]);
    const inner = enter(14, 0, 4), outer = enter(15, 0, -4.01);
    world.tick(21_200);
    expect(boss.bossCast).toMatchObject({ skill: 'slam', resolvesAt: 22_700 });
    world.tick(22_700);
    expect([inner, outer].map(p => world.getPlayer(p)!.hp)).toEqual([full - 60, full]);
  });
});
