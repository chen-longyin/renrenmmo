import { describe, expect, it } from 'vitest';
import {
  contractBoardPosition, defaultAppearance, DROP_PICKUP_DELAY_MS, dragonStats, emptyMap, generateMap, ITEMS, levelDamage,
  mentorPosition, monsterDamage, monsterXp, MONSTERS, PLAYER_ATTACK_DAMAGE, PLAYER_ATTACK_INTERVAL_MS,
  playerMaxHp, questSnapshot, readQuestState, REGULAR_MONSTER_KINDS, STORY_CHAPTERS, TICK_MS,
  totalXpForLevel, WILD_MONSTER_COUNT,
} from '@mmo/shared';
import type { BagSlots, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';

class Conn {
  readonly messages: ServerMsg[] = [];
  send(message: ServerMsg): void { this.messages.push(message); }
}

class Sim {
  now = 0;
  constructor(readonly world: World) {}
  tick(count = 1): void {
    for (let i = 0; i < count; i++) {
      this.now += TICK_MS;
      this.world.tick(this.now);
    }
  }
  runMs(ms: number): void { this.tick(Math.round(ms / TICK_MS)); }
  runUntil(condition: () => boolean, maxMs: number): boolean {
    const deadline = this.now + maxMs;
    while (this.now < deadline && !condition()) this.tick();
    return condition();
  }
}

const profile = (characterId: number, xp = 0) => ({
  characterId,
  faction: 'stonewatch' as const,
  appearance: defaultAppearance('female'),
  xp,
  quests: readQuestState(undefined, 1),
});

describe('成长、主线和委托', () => {
  it('只能在导师旁领取已完成章节，并由服务器增加经验', () => {
    const map = emptyMap(256);
    const world = new World(map, undefined, undefined, undefined, Math.random, () => 0, () => 1);
    const point = mentorPosition(map.size, 'stonewatch');
    const saved = profile(7);
    saved.quests.storyCount = STORY_CHAPTERS[0].count;
    saved.quests.storyAccepted = true;
    saved.quests.storyClues = ['patrol'];
    const id = world.join('旅人', new Conn(), 0, point, undefined, {}, null, saved);

    expect(world.claimStory(id, 0)).toBe(true);
    expect(world.getPlayer(id)).toMatchObject({ xp: STORY_CHAPTERS[0].xp, quests: { storyChapter: 1, storyCount: 0 } });
    expect(world.claimStory(id, 0)).toBe(false);
  });

  it('告示牌最多接受三份委托，放弃后可以再接', () => {
    const map = emptyMap(256);
    const world = new World(map, undefined, undefined, undefined, Math.random, () => 0, () => 1);
    const id = world.join('旅人', new Conn(), 0, contractBoardPosition(map.size, 'stonewatch'), undefined, {}, null, profile(9));
    const offers = questSnapshot(world.getPlayer(id)!.quests, 9).offers;
    for (const offer of offers.slice(0, 3)) expect(world.contract(id, 'accept', offer.id)).toBe(true);
    expect(world.contract(id, 'accept', offers[3].id)).toBe(false);
    expect(world.contract(id, 'abandon', offers[1].id)).toBe(true);
    expect(world.contract(id, 'accept', offers[3].id)).toBe(true);
    expect(world.getPlayer(id)!.quests.active).toHaveLength(3);
  });

  it('交付补给会先腾出物资格，再原子地放入徽记奖励', () => {
    const map = emptyMap(256);
    const world = new World(map, undefined, undefined, undefined, Math.random, () => 0, () => 1);
    const saved = profile(12, totalXpForLevel(2) - 1);
    const supply = questSnapshot(saved.quests, saved.characterId).offers[4]!;
    expect(supply.kind).toBe('supply');
    const slots: BagSlots = [
      { item: supply.item!, count: supply.required },
      ...Array.from({ length: 39 }, () => ({ item: 'potion' as const, count: ITEMS.potion.stackSize })),
    ];
    const id = world.join('补给员', new Conn(), 0, contractBoardPosition(map.size, 'stonewatch'), undefined,
      {}, null, { ...saved, slots });

    expect(world.contract(id, 'accept', supply.id)).toBe(true);
    expect(world.contract(id, 'turnIn', supply.id)).toBe(true);
    const state = world.getPlayer(id)!;
    expect(state.items[supply.item!]).toBeUndefined();
    expect(state.items.battle_sigil).toBe(supply.sigils);
    expect(state.items.gold).toBe(supply.gold);
    expect(state.xp).toBeGreaterThanOrEqual(totalXpForLevel(2));
    expect(state.quests.contractRevisions[supply.slot]).toBe(1);
  });

  it('拾取补给物资后立即刷新委托进度', () => {
    const map = emptyMap(256);
    const world = new World(map, undefined, undefined, undefined, Math.random, () => 0, () => 1);
    const conn = new Conn();
    const saved = profile(13);
    const supply = questSnapshot(saved.quests, saved.characterId).offers[4]!;
    const point = contractBoardPosition(map.size, 'stonewatch');
    const id = world.join('补给员', conn, 0, point, undefined, {}, null, saved);
    expect(world.contract(id, 'accept', supply.id)).toBe(true);
    conn.messages.length = 0;

    world.spawnDrop(supply.item!, supply.required, point.x, point.z, 0);
    const sim = new Sim(world);
    sim.runMs(DROP_PICKUP_DELAY_MS);

    const latest = conn.messages.filter((message) => message.t === 'quests').at(-1);
    expect(latest).toMatchObject({
      t: 'quests',
      state: { active: [{ offerId: supply.id, count: supply.required }] },
    });
    expect(world.getPlayer(id)!.items[supply.item!]).toBe(supply.required);
  });

  it('技能按等级解锁、消耗战斗徽记并下发效果和冷却', () => {
    const world = new World(emptyMap(256), undefined, undefined, undefined, Math.random, () => 0, () => 1);
    const conn = new Conn();
    const id = world.join('老兵', conn, 100, { x: 80, z: 80 }, undefined, { battle_sigil: 5 }, null,
      profile(11, totalXpForLevel(15)));
    conn.messages.length = 0;

    expect(world.useSkill(id, 'battleFury', 200)).toBe(true);
    expect(world.getPlayer(id)!.items.battle_sigil).toBe(3);
    expect(conn.messages).toContainEqual(expect.objectContaining({ t: 'skillState' }));
    expect(conn.messages).toContainEqual(expect.objectContaining({ t: 'effects', id }));
    expect(world.useSkill(id, 'battleFury', 201)).toBe(false);
    expect(conn.messages.at(-1)).toMatchObject({ t: 'skillError', reason: 'cooldown' });
  });

  it('蓄力重击、战意爆发和坚守使用约定的精确倍率', () => {
    const chargedWorld = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const chargedSim = new Sim(chargedWorld);
    const chargedMonster = chargedWorld.spawnMonster(100.5, 100.5, 'demon', 20);
    const chargedConn = new Conn();
    const charged = chargedWorld.join('重击者', chargedConn, 0, { x: 101.5, z: 100.5 }, undefined,
      { battle_sigil: 1 }, null, profile(21, totalXpForLevel(3)));
    chargedConn.messages.length = 0;
    expect(chargedWorld.useSkill(charged, 'chargedStrike', 0)).toBe(true);
    chargedWorld.setTarget(charged, chargedMonster);
    chargedSim.tick();
    expect(chargedConn.messages).toContainEqual({
      t: 'hit', from: charged, to: chargedMonster,
      damage: Math.round(levelDamage(PLAYER_ATTACK_DAMAGE, 3) * 1.6),
      skillFx: { chargedStrike: true },
    });
    const consumed = chargedConn.messages.filter((message) => message.t === 'skillState').at(-1);
    expect(consumed).toMatchObject({ t: 'skillState', effects: [] });

    const furyWorld = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const furySim = new Sim(furyWorld);
    const furyMonster = furyWorld.spawnMonster(100.5, 100.5, 'demon', 20);
    const furyConn = new Conn();
    const fury = furyWorld.join('狂战士', furyConn, 0, { x: 101.5, z: 100.5 }, undefined,
      { battle_sigil: 2 }, null, profile(22, totalXpForLevel(15)));
    furyConn.messages.length = 0;
    expect(furyWorld.useSkill(fury, 'battleFury', 0)).toBe(true);
    furyWorld.setTarget(fury, furyMonster);
    furySim.tick();
    const furyDamage = Math.round(levelDamage(PLAYER_ATTACK_DAMAGE, 15) * 1.25);
    expect(furyConn.messages).toContainEqual({ t: 'hit', from: fury, to: furyMonster, damage: furyDamage, skillFx: { battleFury: true } });
    furySim.runMs(PLAYER_ATTACK_INTERVAL_MS * .8 - TICK_MS);
    expect(furyConn.messages.filter((message) => message.t === 'hit' && message.from === fury)).toHaveLength(1);
    furySim.tick();
    expect(furyConn.messages.filter((message) => message.t === 'hit' && message.from === fury)).toHaveLength(2);

    const guardWorld = new World(emptyMap(256), undefined, undefined, undefined, Math.random, () => 0, () => 1);
    const guardSim = new Sim(guardWorld);
    guardWorld.spawnMonster(100.5, 100.5, 'wolf', 1);
    const guardConn = new Conn();
    const guard = guardWorld.join('守卫', guardConn, 0, { x: 101.5, z: 100.5 }, undefined,
      { battle_sigil: 1 }, null, profile(23, totalXpForLevel(8)));
    expect(guardWorld.useSkill(guard, 'guard', 0)).toBe(true);
    guardSim.tick();
    expect(guardWorld.getPlayer(guard)!.hp).toBe(
      playerMaxHp(8) - Math.max(1, Math.round(monsterDamage('wolf', 1) * .65)),
    );
    expect(guardConn.messages).toContainEqual(expect.objectContaining({ t: 'hit', to: guard, skillFx: { guarded: true } }));
  });
});

describe('生态、贡献和世界首领', () => {
  it('完整野外配额覆盖七种约定数量和等级区间', () => {
    const world = new World(generateMap(20261201), undefined, undefined, undefined, Math.random, () => 0, () => 1);
    expect(world.spawnMonsters(WILD_MONSTER_COUNT, 20261201)).toBe(WILD_MONSTER_COUNT);
    const counts = Object.fromEntries(REGULAR_MONSTER_KINDS.map((kind) => [kind, 0])) as Record<string, number>;
    for (let id = 1; id <= WILD_MONSTER_COUNT; id++) {
      const monster = world.getMonster(id)!;
      counts[monster.monsterKind]++;
      const definition = MONSTERS[monster.monsterKind as keyof typeof MONSTERS];
      expect(monster.level).toBeGreaterThanOrEqual(definition.minLevel);
      expect(monster.level).toBeLessThanOrEqual(definition.maxLevel);
    }
    expect(counts).toEqual(Object.fromEntries(REGULAR_MONSTER_KINDS.map((kind) => [kind, MONSTERS[kind].count])));
  });

  it('普通怪经验按近 60 秒伤害占比分配，达到 20% 才记任务击杀', () => {
    const world = new World(emptyMap(256), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const sim = new Sim(world);
    const monster = world.spawnMonster(100.5, 100.5, 'wolf', 1);
    const maxHp = world.getMonster(monster)!.maxHp;
    const a = world.join('甲', new Conn(), 0, { x: 101.5, z: 100.5 });
    const b = world.join('乙', new Conn(), 0, { x: 99.5, z: 100.5 });
    world.setTarget(a, monster);
    sim.tick();
    sim.runMs(PLAYER_ATTACK_INTERVAL_MS);
    world.setTarget(a, 0);
    world.setTarget(b, monster);
    expect(sim.runUntil(() => world.getMonster(monster)!.dead, 10_000)).toBe(true);

    const damageA = levelDamage(PLAYER_ATTACK_DAMAGE, 1) * 2;
    const reward = monsterXp(1) * 2;
    expect(world.getPlayer(a)).toMatchObject({
      xp: Math.floor(reward * damageA / maxHp), quests: { storyCount: 1 },
    });
    expect(world.getPlayer(b)).toMatchObject({
      xp: Math.floor(reward * (maxHp - damageA) / maxHp), quests: { storyCount: 1 },
    });
  });

  it('远古巨龙按 1.2 秒扇形预警结算伤害', () => {
    const world = new World(generateMap(20261202), undefined, undefined, undefined, Math.random, () => 0, () => 1);
    const bossId = world.spawnWorldBoss()!;
    const boss = world.getMonster(bossId)!;
    const conn = new Conn();
    const player = world.join('试炼者', conn, 0, { x: boss.x + 5, z: boss.z });
    const sim = new Sim(world);
    conn.messages.length = 0;
    sim.runMs(10_000);
    const cast = conn.messages.find((message) => message.t === 'bossCast' && message.cast?.skill === 'breath');
    expect(cast).toMatchObject({ t: 'bossCast', id: bossId, cast: { resolvesAt: 11_200 } });
    expect(world.getPlayer(player)!.hp).toBe(100);
    sim.runMs(1_200);
    expect(world.getPlayer(player)!.hp).toBe(45);
  });

  it('首领贡献达到 1% 才发奖励，满背包溢出为仅本人可见的 120 秒持久掉落', () => {
    const map = generateMap(20261203);
    const wall = new Date(2026, 0, 15, 3, 30).getTime();
    const world = new World(map, () => .5, undefined, undefined, Math.random, () => 0, () => 1, () => wall);
    const bossId = world.spawnWorldBoss({ defeats: 0, defeatedAt: null }, 0, 20)!;
    const nextSpawnAt = world.scheduleDragonByClock();
    const bossState = world.getMonster(bossId)!;
    expect(bossState).toMatchObject({ monsterKind: 'ancientDragon', level: 20, maxHp: dragonStats(20).maxHp });
    expect(bossState.x).toBe(map.expansion!.dragon.x);
    expect(bossState.z).toBe(map.expansion!.dragon.z);

    const fullSlots: BagSlots = Array.from({ length: 40 }, () => ({
      item: 'potion' as const, count: ITEMS.potion.stackSize,
    }));
    const ownerConn = new Conn(), observerConn = new Conn();
    const owner = world.join('屠龙者', ownerConn, 0, { x: bossState.x + 2, z: bossState.z }, undefined,
      {}, null, { ...profile(31), slots: fullSlots });
    world.join('旁观者', observerConn, 0, { x: bossState.x + 2.2, z: bossState.z }, undefined,
      {}, null, profile(32));
    ownerConn.messages.length = observerConn.messages.length = 0;

    const mutable = world['monstersById'].get(bossId)!;
    mutable.hp = dragonStats(20).maxHp * .01;
    world['dealDamage'](world['players'].get(owner)!, mutable, mutable.hp - PLAYER_ATTACK_DAMAGE, 0);
    world.setTarget(owner, bossId);
    const sim = new Sim(world);
    sim.tick();

    expect(world.getMonster(bossId)!.dead).toBe(true);
    expect(world.getPlayer(owner)).toMatchObject({ xp: 250, items: { gold: 130 } });
    expect(world.dropCount).toBe(6);
    const ownerDrops = ownerConn.messages.flatMap((message) => message.t === 'enter' ? message.entities : [])
      .filter((entity) => entity.kind === 'drop');
    // 装备落地按队伍模式分配：这里没有队伍，归属人按伤害和仇恨加权抽，独占 10 秒，30 秒后对外公开。
    // 仇恨第一名额外 +1 龙心余烬，这里只有屠龙者一个人有仇恨。
    expect(ownerDrops).toMatchObject([
      { item: 'hammer_5', count: 1, reservedFor: { characterId: 31 } },
      { item: 'battle_sigil', count: 6, ownerOnly: true },
      { item: 'dragon_ember', count: 2, ownerOnly: true },
      { item: 'refined_iron', count: 2, ownerOnly: true },
      { item: 'rift_crystal', count: 3, ownerOnly: true },
      { item: 'guard_bone', count: 3, ownerOnly: true },
    ]);
    expect(observerConn.messages.flatMap((message) => message.t === 'enter' ? message.entities : [])
      .filter((entity) => entity.kind === 'drop')).toMatchObject([{ item: 'hammer_5', count: 1 }]);
    expect(ownerConn.messages).toContainEqual({
      t: 'bossStatus', status: { phase: 'cooldown', level: 20, defeats: 1, nextSpawnAt },
    });

    sim.runMs(120_000);
    expect(world.dropCount).toBe(0);
  });
});
