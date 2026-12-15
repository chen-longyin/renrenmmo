import { describe, expect, it, vi } from 'vitest';
import {
  defaultAppearance, emptyMap, HEAL_THREAT_RATIO_ATTACKED, HEAL_THREAT_RATIO_OTHER, LOOT_RESERVE_MS,
  MONSTER_RESPAWN_MAX_MS, POTION_HEAL, readQuestState, TAUNT_COOLDOWN_MS, TAUNT_FLAT, TAUNT_MARGIN, TAUNT_MS,
  THREAT_MULTIPLIER_BLAST, THREAT_MULTIPLIER_GUARD, THREAT_MULTIPLIER_KNOCKBACK, TICK_MS, totalXpForLevel,
} from '@mmo/shared';
import type { ServerMsg } from '@mmo/shared';
import { DragonChallenge } from '../src/dragonChallenge';
import type { Character, Monster, Player } from '../src/entity';
import { BattleContributions } from '../src/contributions';
import { World } from '../src/world';

const bridge = { x: 176, z: 125, w: 8, d: 6 };
const map = { ...emptyMap(256), bridges: [bridge, bridge] };

/** 带时钟的世界，方便按 tick 或按毫秒推进。 */
class Sim {
  now = 1000;
  constructor(readonly world: World) {}

  tick(n = 1): void {
    for (let i = 0; i < n; i++) {
      this.now += TICK_MS;
      this.world.tick(this.now);
    }
  }

  runMs(ms: number): void {
    this.tick(Math.round(ms / TICK_MS));
  }

  runUntil(condition: () => boolean, maxMs: number): boolean {
    const deadline = this.now + maxMs;
    while (this.now < deadline) {
      if (condition()) return true;
      this.tick();
    }
    return condition();
  }
}

/**
 * 一只打不死的怪和几名站在 10 米外的玩家：超出索敌范围，怪物不会自己找上门，
 * 只会因为挨打或被嘲讽进入战斗。
 */
function setup(count = 2, tank = -1) {
  const world = new World(map, () => 0.5);
  const sim = new Sim(world);
  const monster = world['monstersById'].get(world.spawnMonster(100.5, 100.5))!;
  monster.maxHp = monster.hp = 1_000_000;
  const players: Player[] = [], messages: ServerMsg[][] = [];
  for (let i = 0; i < count; i++) {
    const inbox: ServerMsg[] = [];
    messages.push(inbox);
    const id = world.join('队员' + i, { send: m => inbox.push(m) }, 0, { x: i === tank ? 105 : 110.5, z: 100.5 + i },
      undefined, { battle_sigil: 3, potion: 2 }, null, { characterId: i + 1, classId: i === tank ? 'knight' : 'adventurer', xp: totalXpForLevel(10),
        faction: 'stonewatch', appearance: defaultAppearance('male'), quests: readQuestState(undefined, 10) });
    players.push(world['players'].get(id)!);
  }
  return { world, sim, monster, players, messages };
}

const threatOf = (m: Monster, playerId: number): number => m.threat.get(playerId)?.threat ?? 0;
const hit = (world: World, attacker: Character, target: Character, amount: number, now: number,
  fx?: { repel?: true; spell?: 'arcaneBurst' }): void => {
  world['dealDamage'](attacker, target, amount, now, undefined, fx);
};

describe('仇恨产生', () => {
  it('伤害按实际扣血记仇恨，坚守、震退和奥术爆破各有倍率', () => {
    const { world, monster, players } = setup(4);
    const [plain, guard, repel, blast] = players;
    hit(world, plain, monster, 10, 1000);
    hit(world, guard, monster, 10, 1000);
    guard.guardUntil = 1500;
    hit(world, guard, monster, 10, 1000);
    hit(world, repel, monster, 10, 1000, { repel: true });
    hit(world, blast, monster, 10, 1000, { spell: 'arcaneBurst' });
    expect(threatOf(monster, plain.id)).toBe(10);
    expect(threatOf(monster, guard.id)).toBeCloseTo(10 + 10 * THREAT_MULTIPLIER_GUARD);
    expect(threatOf(monster, repel.id)).toBeCloseTo(10 * THREAT_MULTIPLIER_KNOCKBACK);
    expect(threatOf(monster, blast.id)).toBeCloseTo(10 * THREAT_MULTIPLIER_BLAST);
  });

  it('反甲反弹和套装追加伤害记给来源玩家', () => {
    const { world, monster, players } = setup(2);
    const [, b] = players;
    world['applyReflectedDamage'](monster, 7, 1100, b);
    expect(threatOf(monster, b.id)).toBe(7);
    expect(world['applySetDamage'](b, monster, 9, 1200, 'windExtra')).toBe(9);
    expect(threatOf(monster, b.id)).toBe(16);
  });

  it('怪物打玩家、玩家互打都不产生仇恨', () => {
    const { world, monster, players } = setup(2);
    const [a, b] = players;
    hit(world, monster, a, 5, 1000);
    hit(world, b, a, 5, 1000);
    expect(monster.threat.size).toBe(0);
  });

  it('治疗仇恨分两档：正被这只怪攻击的人 0.6，其他 0.2', () => {
    const { world, monster, players } = setup(2);
    const [a, b] = players;
    hit(world, a, monster, 10, 1000);
    hit(world, b, monster, 1, 1000);
    a.hp = b.hp = 50;
    const own = threatOf(monster, a.id);
    expect(world.useItem(a.id, 'potion', 6000)).toBe(true);
    expect(threatOf(monster, a.id)).toBeCloseTo(own + POTION_HEAL * HEAL_THREAT_RATIO_ATTACKED);
    expect(world.useItem(b.id, 'potion', 6000)).toBe(true);
    expect(threatOf(monster, b.id)).toBeCloseTo(1 + POTION_HEAL * HEAL_THREAT_RATIO_OTHER);
  });

  it.each([10, 30])('未参战的路人在 %i 米外喝药，不加入仇恨表', distance => {
    const { world, monster, players: [a, b], sim } = setup();
    sim.now = 6000;
    a.x = monster.x + 1;
    b.x = monster.x + distance;
    sim.tick();
    b.hp = 50;
    expect(world.useItem(b.id, 'potion', sim.now)).toBe(true);
    sim.runMs(2000);
    expect(monster.threat.has(b.id)).toBe(false);
    expect(monster.targetId).toBe(a.id);
  });

  it('治疗只对交战范围内的怪物有效，最近受击者按有效回血算高档', () => {
    const { world, monster, players: [a, b] } = setup();
    hit(world, a, monster, 10, 1000);
    hit(world, b, monster, 2, 1000);
    hit(world, monster, b, 5, 3000);
    b.hp = b.maxHp - 5;
    world.useItem(b.id, 'potion', 6000);
    expect(threatOf(monster, b.id)).toBeCloseTo(2 + 5 * HEAL_THREAT_RATIO_ATTACKED);
    a.x = monster.x + 17;
    a.hp = 50;
    world.useItem(a.id, 'potion', 6000);
    expect(threatOf(monster, a.id)).toBe(10);
  });

  it('玩家自己的仇恨符文乘在它产生的全部仇恨上', () => {
    const { world, monster, players } = setup(1);
    const [a] = players;
    a.equipmentAffixes = { mainHand: [{ kind: 'thorns', tier: 3 }, { kind: 'threat', tier: 3 }] };
    hit(world, a, monster, 10, 1000);
    expect(threatOf(monster, a.id)).toBeCloseTo(13);
  });
});

describe('目标选择', () => {
  it.each(['嘲讽', '主动索敌'])('%s重新开战也会在首次回复前中断计时', reason => {
    const { world, sim, monster, players: [a, b] } = setup(2, 1);
    hit(world, a, monster, 100, sim.now);
    world.leave(a.id);
    sim.tick();
    expect(monster.ai).toBe('idle');
    sim.runMs(2000);
    if (reason === '嘲讽') {
      world.setTarget(b.id, monster.id, 1, false, true);
      expect(world.useSkill(b.id, 'taunt', sim.now)).toBe(true);
    } else b.x = monster.x + 4;
    sim.runMs(2000);
    expect(monster).toMatchObject({ ai: 'chase', targetId: b.id, hp: monster.maxHp - 100 });
  });

  it('候选要达到「当前 × 1.1 + 5」并间隔 1.5 秒才换目标，换目标时广播 monsterTarget', () => {
    const { world, sim, monster, players, messages } = setup(2);
    const [a, b] = players;
    hit(world, a, monster, 10, sim.now);
    sim.tick();
    expect(monster.targetId).toBe(a.id);
    // 10 × 1.1 + 5 = 16：差 1 点不换，补上之后才换。
    hit(world, b, monster, 15, sim.now);
    sim.runMs(2000);
    expect(monster.targetId).toBe(a.id);
    hit(world, b, monster, 1, sim.now);
    expect(sim.runUntil(() => monster.targetId === b.id, 2000)).toBe(true);
    expect(messages[0]).toContainEqual({ t: 'monsterTarget', id: monster.id, targetId: a.id });
    expect(messages[0]).toContainEqual({ t: 'monsterTarget', id: monster.id, targetId: b.id });
    expect(world.stats.threatSwitches).toBe(1);
  });

  it('当前目标失效时直接换，死亡、离场、断线和进安全区都会删掉条目，无有效条目就带伤返家', () => {
    const { world, sim, monster, players } = setup(3);
    const [a, b, c] = players;
    hit(world, a, monster, 10, sim.now);
    hit(world, b, monster, 10, sim.now);
    hit(world, c, monster, 10, sim.now);
    sim.tick();
    world.disconnect(b.id);
    expect(monster.threat.has(b.id)).toBe(false);
    // 玩家进了安全区：定期清理会删掉他的条目，怪物仍在追其他人。
    Object.assign(c, { x: 128.5, z: 128.5 });
    sim.runMs(600);
    expect(monster.threat.has(c.id)).toBe(false);
    expect(monster.ai).toBe('chase');
    world.leave(a.id);
    expect(monster.threat.size).toBe(0);
    expect(sim.runUntil(() => monster.ai === 'return', 1000)).toBe(true);
    expect(monster.hp).toBe(monster.maxHp - 30);
    expect(monster.targetId).toBe(0);
  });

  it('怪物死亡和重生都会清空仇恨表', () => {
    const { world, sim, monster, players } = setup(1);
    hit(world, players[0]!, monster, 10, sim.now);
    expect(monster.threat.size).toBe(1);
    hit(world, players[0]!, monster, monster.hp, sim.now + TICK_MS);
    expect(monster.dead).toBe(true);
    expect(monster.threat.size).toBe(0);
    expect(monster.targetId).toBe(0);
    expect(sim.runUntil(() => !world.getMonster(monster.id)!.dead, MONSTER_RESPAWN_MAX_MS + 2000)).toBe(true);
    expect(monster.threat.size).toBe(0);
  });

  it('玩家死亡会删掉他在所有怪物身上的条目', () => {
    const { world, monster, players } = setup(1);
    const other = world['monstersById'].get(world.spawnMonster(104.5, 100.5))!;
    hit(world, players[0]!, monster, 10, 1000);
    hit(world, players[0]!, other, 10, 1000);
    hit(world, monster, players[0]!, players[0]!.hp, 1100);
    expect(players[0]!.dead).toBe(true);
    expect(monster.threat.size).toBe(0);
    expect(other.threat.size).toBe(0);
  });

  it('位移期间不换目标，结束后按最新仇恨重选', () => {
    const { world, sim, monster, players } = setup(2);
    const [a, b] = players;
    hit(world, a, monster, 10, sim.now);
    sim.runMs(2000);
    expect(monster.targetId).toBe(a.id);
    hit(world, b, monster, 100, sim.now);
    world['startCombatMotion'](monster, { x: monster.x + 1, z: monster.z }, 'repel', sim.now);
    sim.tick(2);
    expect(monster.targetId).toBe(a.id);
    expect(sim.runUntil(() => monster.targetId === b.id, 1000)).toBe(true);
  });
});

describe('嘲讽', () => {
  it('把仇恨拉到「当前最高 × 1.1」与「自身 + 50」里较大的一个，并强制目标 3 秒', () => {
    const { world, sim, monster, players } = setup(2, 1);
    const [a, b] = players;
    hit(world, a, monster, 100, sim.now);
    world.setTarget(b.id, monster.id);
    expect(world.useSkill(b.id, 'taunt', sim.now)).toBe(true);
    expect(threatOf(monster, b.id)).toBeCloseTo(Math.max(100 * TAUNT_MARGIN, TAUNT_FLAT));
    expect(monster.tauntBy).toBe(b.id);
    expect(monster.tauntUntil).toBe(sim.now + TAUNT_MS);
    sim.tick();
    expect(monster.targetId).toBe(b.id);
    // 嘲讽期间别人打出再高的仇恨也不换；结束后才按仇恨换回去。
    hit(world, a, monster, 500, sim.now);
    sim.runMs(TAUNT_MS - 200);
    expect(monster.targetId).toBe(b.id);
    expect(sim.runUntil(() => monster.targetId === a.id, 2000)).toBe(true);
  });

  it('6 米含边界，超距或隔墙失败不扣徽记、不进入冷却', () => {
    const { world, monster, players: [a], messages: [inbox], sim } = setup(2, 0);
    const before = structuredClone(a.bag);
    world.setTarget(a.id, monster.id);
    for (const distance of [38, 22, 6.01]) {
      a.x = monster.x + distance;
      expect(world.useSkill(a.id, 'taunt', sim.now)).toBe(false);
      expect(inbox.at(-1)).toMatchObject({ t: 'skillError', reason: 'target' });
    }
    a.x = monster.x + 6;
    vi.spyOn(world['pathfinder'], 'lineOfSight').mockReturnValueOnce(false);
    expect(world.useSkill(a.id, 'taunt', sim.now)).toBe(false);
    expect(inbox.at(-1)).toMatchObject({ t: 'skillError', reason: 'target' });
    expect(a.bag).toEqual(before);
    expect(a.skillCooldowns.taunt).toBeUndefined();
    expect(world.useSkill(a.id, 'taunt', sim.now)).toBe(true);
    sim.tick();
    const paths = world['ai'].pathfinds;
    sim.runMs(2000);
    expect(world['ai'].pathfinds).toBe(paths);
  });

  it.each(['断线', '超距', '进村', '死亡'])('嘲讽者%s，下一 tick 解除强制并转向其他玩家', reason => {
    const { world, monster, players: [a,b], sim } = setup(2, 1);
    hit(world, a, monster, 10, sim.now);
    world.setTarget(b.id, monster.id);
    world.useSkill(b.id, 'taunt', sim.now);
    sim.tick();
    expect(monster.targetId).toBe(b.id);
    if (reason === '断线') { b.lastPvpAt = sim.now; world.disconnect(b.id, sim.now); }
    if (reason === '超距') b.x = monster.x + 17;
    if (reason === '进村') Object.assign(b, { x: 128.5, z: 128.5 });
    if (reason === '死亡') hit(world, monster, b, 500, sim.now);
    sim.tick();
    expect(monster.tauntBy).toBeNull();
    expect(monster.targetId).toBe(a.id);
    expect(monster.threat.has(b.id)).toBe(false);
  });

  it('冷却 15 秒，无需锁定，巨龙免疫，范围内没有敌人或在安全区里都不能用', () => {
    const { world, sim, monster, players, messages } = setup(1, 0);
    const [a] = players;
    a.x=monster.x+7;
    expect(world.useSkill(a.id, 'taunt', sim.now)).toBe(false);
    expect(messages[0]).toContainEqual({ t: 'skillError', skill: 'taunt', reason: 'target' });
    a.x=monster.x+4;
    expect(world.useSkill(a.id, 'taunt', sim.now)).toBe(true);
    expect(world.useSkill(a.id, 'taunt', sim.now + 1)).toBe(false);
    expect(messages[0]).toContainEqual({ t: 'skillError', skill: 'taunt', reason: 'cooldown' });
    expect(world.useSkill(a.id, 'taunt', sim.now + TAUNT_COOLDOWN_MS)).toBe(true);
    const bossId = world.spawnWorldBoss()!;
    world.setTarget(a.id, bossId);
    monster.dead=true;
    expect(world.useSkill(a.id, 'taunt', sim.now + TAUNT_COOLDOWN_MS * 2)).toBe(false);
    expect(messages[0]).toContainEqual({ t: 'skillError', skill: 'taunt', reason: 'target' });
    Object.assign(a, { x: 128.5, z: 128.5 });
    world.setTarget(a.id, monster.id);
    expect(world.useSkill(a.id, 'taunt', sim.now + TAUNT_COOLDOWN_MS * 3)).toBe(false);
  });
});

describe('掉落与奖励', () => {
  it.each([
    ['mage', '在线', 'moonveil_head'],
    ['mage', '离场', 'moonveil_head'],
    ['mage', '重登', 'moonveil_head'],
    ['adventurer', '离场', 'oathkeeper_head'],
  ] as const)('精锐最高伤害者为 %s，%s时仍按其职业选套装', (classId, state, item) => {
    // 固定命中套装第一个部位，排除法师专属武器的独立判定。
    const world = new World(map, () => .99, undefined, undefined, undefined, undefined, undefined, undefined,
      () => 0, undefined, () => 1);
    const m = world['monstersById'].get(world.spawnMonster(100.5, 100.5, 'wolf', 20, undefined, true))!;
    const join = (id: number, role: 'mage' | 'adventurer') => world['players'].get(world.join('队员' + id,
      { send() {} }, 0, { x: 101, z: 100.5 }, undefined, {}, null, { characterId: id, classId: role,
        xp: totalXpForLevel(25), faction: 'stonewatch', appearance: defaultAppearance('male') }))!;
    const lead = join(1, classId), other = join(2, 'mage');
    hit(world, lead, m, Math.floor(m.hp * .6), 1000);
    hit(world, other, m, 1, 1000);
    if (state !== '在线') {
      world.disconnect(lead.id, 1020);
      world.leave(lead.id);
    }
    if (state === '重登') join(1, classId);
    world.tick(1050);
    hit(world, other, m, m.hp, 1100);
    const gear = [...world['drops'].values()].find(d => d.item !== 'gold');
    expect(gear).toMatchObject({ item, partyEligibleIds: [1, 2] });
  });

  it('精锐最后一点血时旁人仅嘲讽不进名单', () => {
    const { world, players: [a, b], sim } = setup(2, 1);
    const m = world['monstersById'].get(world.spawnMonster(100.5, 100.5, 'wolf', 20, undefined, true))!;
    hit(world, a, m, m.hp - 1, sim.now);
    world.setTarget(b.id, m.id);
    expect(world.useSkill(b.id, 'taunt', sim.now)).toBe(true);
    hit(world, a, m, 1, sim.now);
    const gold = [...world['drops'].values()].find(d => d.item === 'gold')!;
    expect(gold.partyEligibleIds).toEqual([a.characterId]);
  });

  it('精锐名单加上贡献达标的人，归属队伍按队伍贡献总和决定分配模式', () => {
    const { world, players, messages } = setup(4);
    const [a, b, c, d] = players;
    const party = (leader: Player, mate: Player, mateInbox: ServerMsg[]): void => {
      world.party(leader.id, { t: 'partyInvite', targetId: mate.id }, 0);
      const invite = mateInbox.find(m => m.t === 'partyInvite');
      if (invite?.t !== 'partyInvite') throw new Error('missing invite');
      world.party(mate.id, { t: 'partyReply', inviteId: invite.invitation.inviteId, accept: true }, 0);
    };
    party(a, b, messages[1]!);
    party(c, d, messages[3]!);
    const kill = (): void => {
      const monster = world['monstersById'].get(world.spawnMonster(100.5, 100.5, 'wolf', 20, undefined, true))!;
      const hp = monster.maxHp;
      hit(world, a, monster, Math.ceil(hp * .4), 1000);
      hit(world, c, monster, Math.ceil(hp * .3), 1000);
      hit(world, d, monster, monster.hp, 1000);
    };
    const gold = (): { partyEligibleIds?: readonly number[]; reservedFor?: { characterId: number; until: number } } =>
      [...world['drops'].values()].filter(drop => drop.item === 'gold').at(-1)!;
    kill();
    // 击杀者和队友在名单里；另两个人贡献约 30%，也达标。
    expect(gold().partyEligibleIds).toEqual([a.characterId, b.characterId, c.characterId, d.characterId]);
    // 归属队伍是贡献合计约 60% 的那一队，按它的随机分配抽归属人。
    expect(gold().reservedFor).toEqual({ characterId: c.characterId, until: 1000 + LOOT_RESERVE_MS });
    world.party(c.id, { t: 'lootMode', mode: 'free' }, 0);
    kill();
    expect(gold().reservedFor).toBeUndefined();
  });

  it('未参战不计承伤，实际承伤按单人 10% 封顶，冻结后不受清空和其他战斗影响', () => {
    const scores = new BattleContributions();
    scores.take(3, 50, 1000);
    scores.taunt(4);
    scores.taunt(2);
    scores.take(2, 200, 1000);
    scores.hit(1, 100, 999, { classId: 'mage' });
    const { active, total } = scores.freeze(1000, 61000);
    scores.clear();
    expect(total).toBe(200);
    expect([...active.values()]).toEqual([expect.objectContaining({ characterId: 2, score: 100, damage: 0 })]);
    expect(scores.freeze(1000, 61000).total).toBe(0);
  });

  it('承伤按减伤前普攻计，满盾同样有效，免伤、范围技能和旁观者不计', () => {
    const { world, players: [a, b], sim } = setup(2, 0);
    const m = world['monstersById'].get(world.spawnMonster(100.5, 100.5, 'wolf', 20, undefined, true))!;
    world.setTarget(a.id, m.id);
    world.useSkill(a.id, 'taunt', sim.now);
    sim.tick();
    a.guardUntil = a.shieldUntil = 5000;
    a.shieldAmount = 100;
    hit(world, m, a, 25, sim.now);
    expect(a.hp).toBe(a.maxHp);
    world['dealDamage'](m, a, 10, sim.now, undefined, {}, 'ground');
    hit(world, m, b, 8, sim.now);
    a.dodgeUntil = 5000;
    hit(world, m, a, 10, sim.now);
    expect(m.rewards!.freeze(m.maxHp, sim.now).total).toBe(25);
    hit(world, b, m, m.hp, sim.now);
    expect([...world['drops'].values()].find(d => d.item === 'gold')!.partyEligibleIds)
      .toEqual([b.characterId, a.characterId]);
    expect(m.rewards!.freeze(m.maxHp, sim.now).total).toBe(0);
  });

  it('巨龙最后一击只打掉 1 点，即便前排离线也不能独占贡献', () => {
    const dragon = new DragonChallenge('test');
    dragon.awaken(20);
    dragon.hit(1, 77999, 1000, false);
    dragon.leave(1, true);
    dragon.hit(2, 1, 1001, false);
    const battle = dragon.finish(1001, () => .5, () => false, 0);
    expect(battle.rewards.map(r => [r.characterId, r.embers])).toEqual([[1, 2]]);
    expect(battle.candidates.map(c => c.characterId)).toEqual([1]);
  });

  it('巨龙有效承伤可使低输出者达标，额外余烬按贡献及永久编号冻结', () => {
    const dragon = new DragonChallenge('test');
    dragon.awaken(20);
    dragon.hit(2, 40, 1000, false);
    dragon.contributions.take(2, 6000, 1001);
    dragon.hit(1, 6040, 1000, false);
    dragon.hit(3, 65920, 999, false);
    const battle = dragon.finish(61000, () => .5, () => false, 0);
    expect(battle.rewards.map(r => [r.characterId, r.embers])).toEqual([[2, 1], [1, 2]]);
    dragon.hit(2, 100, 62000, false);
    expect(battle.candidates).toEqual([
      { characterId: 2, damage: 40, score: 6040 }, { characterId: 1, damage: 6040, score: 6040 },
    ]);
  });
});

describe('客户端同步', () => {
  it('多人共享一轮计算，10 对 15 不误报，满足 16 点和最短间隔后仅最高者预警', () => {
    const { world, monster, players, messages, sim } = setup(4, 0);
    const [a, b, c, d] = players;
    for (const p of players) world.setTarget(p.id, monster.id, 1, false, true);
    hit(world, a, monster, 10 / 1.6, sim.now); // 骑士造成 160% 仇恨。
    hit(world, b, monster, 15, sim.now);
    hit(world, c, monster, 15, sim.now);
    hit(world, d, monster, 11, sim.now);
    world['sendThreatStates'](sim.now);
    expect(world.stats).toMatchObject({ threatSyncRecipients: 4, threatSyncMonsters: 1 });
    const state = (i: number) => messages[i]!.filter(m => m.t === 'threatState').at(-1)!;
    expect(state(1).you).toMatchObject({ danger: 15/16, warning: false });
    expect(state(1).top.map(e => e.playerId)).toEqual([b.id, c.id, d.id]);
    hit(world, b, monster, 1, sim.now);
    hit(world, c, monster, 1, sim.now);
    world['sendThreatStates'](sim.now + 1499);
    expect(state(1).you!.warning).toBe(false);
    world['sendThreatStates'](sim.now + 1500);
    expect(state(1).you).toMatchObject({ danger: 1, warning: true });
    expect(state(2).you!.warning).toBe(false);
    world.useSkill(a.id, 'taunt', sim.now);
    hit(world, b, monster, 100, sim.now);
    world['sendThreatStates'](sim.now + 1600);
    expect(state(1).tauntUntil).toBe(sim.now + TAUNT_MS);
    expect(state(1).you!.warning).toBe(false);
  });

  it('选中交战中的怪物时每 0.5 秒收到一次 threatState，只发给选中它的人', () => {
    const { world, sim, monster, players, messages } = setup(2);
    const [a, b] = players;
    hit(world, a, monster, 30, sim.now);
    hit(world, b, monster, 10, sim.now);
    world.setTarget(a.id, monster.id);
    sim.runMs(600);
    const states = messages[0]!.filter(m => m.t === 'threatState');
    expect(states.length).toBeGreaterThan(0);
    expect(states[0]).toEqual({ t: 'threatState', id: monster.id, targetId: a.id,
      tauntUntil: 0, top: [{ playerId: a.id, share: 0.75 }, { playerId: b.id, share: 0.25 }],
      you: { threat: 30, share: 0.75, danger: 1, warning: false } });
    expect(messages[1]!.some(m => m.t === 'threatState')).toBe(false);
  });
});

describe('巨龙目标', () => {
  it('近处战士承担普攻，吐息锁定 13.5 米外的高仇恨玩家，断线后不再选中', () => {
    const { world, sim } = setup(0);
    const dragon = world['monstersById'].get(world.spawnWorldBoss({ defeats: 0, defeatedAt: null }, sim.now, 20)!)!;
    const join = (offset: number) => world['players'].get(world.join('队员' + offset, { send() {} }, sim.now,
      { x: dragon.x + offset, z: dragon.z }))!;
    const near = join(-2), far = join(13.5);
    hit(world, far, dragon, 100, sim.now);
    hit(world, near, dragon, 10, sim.now);
    sim.tick();
    expect(near.hp).toBeLessThan(near.maxHp);
    expect(dragon.targetId).toBe(near.id);
    dragon.nextBossSkillAt = sim.now;
    sim.tick();
    expect(dragon.bossCast?.yaw).toBeCloseTo(Math.PI / 2);
    sim.runMs(1200);
    expect(far.hp).toBeLessThan(far.maxHp);
    near.lastPvpAt = sim.now;
    world.disconnect(near.id, sim.now);
    sim.tick();
    expect(dragon.targetId).toBe(0);
    expect(dragon.hp).toBe(dragon.maxHp - 110);
  });
});
