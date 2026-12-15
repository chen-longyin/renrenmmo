import { describe, expect, it } from 'vitest';
import { defaultAppearance, emptyMap, levelDamage, maxMana, totalXpForLevel } from '@mmo/shared';
import type { Equipment, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';
import type { Character, Monster, Player } from '../src/entity';

interface Internals {
  players: Map<number, Player>;
  monstersById: Map<number, Monster>;
  dealDamage(attacker: Character, target: Character, amount: number, now: number,
    shot?: unknown, fx?: Record<string, unknown>, kind?: 'melee' | 'ranged' | 'ground' | 'breath'): void;
  tickMage(player: Player, now: number): void;
}

const mageGear = (set: string, pieces = 5): Equipment => {
  const slots = ['head', 'chest', 'hands', 'legs', 'feet'] as const;
  return Object.fromEntries(slots.slice(0, pieces).map(slot => [slot, `${set}_${slot}`]));
};

function setup(equipment: Equipment, level = 30, setRandom: () => number = () => 0) {
  const messages: ServerMsg[] = [];
  const world = new World(emptyMap(256), () => .99, undefined, undefined,
    () => 0, () => 0, () => 0, undefined, setRandom);
  const id = world.join('法师套装试炼', { send: message => messages.push(message) }, 0, { x: 50, z: 50 },
    undefined, {}, null, {
      characterId: 900, classId: 'mage', faction: 'stonewatch', appearance: defaultAppearance('male'),
      xp: totalXpForLevel(level), equipment: { mainHand: 'mage_staff_1', ...equipment },
    });
  const targetId = world.spawnMonster(54, 50, 'demon', 30);
  const internals = world as unknown as Internals;
  const player = internals.players.get(id)!;
  const target = internals.monstersById.get(targetId)!;
  world.setTarget(id, targetId, 1, false, true);
  return { world, internals, messages, player, target };
}

const spellHits = (messages: ServerMsg[], spell: string) =>
  messages.filter((message): message is Extract<ServerMsg, { t: 'hit' }> =>
    message.t === 'hit' && message.skillFx?.spell === spell);

describe('法师套装的服务端结算', () => {
  it('法师套的被动进入战斗属性', () => {
    const mage = setup({
      head: 'firststar_head', chest: 'firststar_chest', hands: 'firefly_hands', legs: 'firefly_legs',
    });
    expect(mage.player.stats.mage.manaRegen).toBe(2.5);
    expect(mage.player.stats.mage.spellCritRate).toBeCloseTo(.1);
  });

  it('初星 5 件脱战首法增伤并回复法力，进入冷却', () => {
    const s = setup(mageGear('firststar'));
    const before = s.player.mana;
    expect(s.world.useSkill(s.player.id, 'fireBolt', 6_000)).toBe(true);
    const hits = spellHits(s.messages, 'fireBolt');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.damage).toBeGreaterThan(Math.round(levelDamage(s.player.stats.damage, 30) * 1.6));
    expect(s.player.mana).toBe(Math.min(maxMana('mage', 30), before - 15 + 10 + 5));
    expect(s.player.setRuntime.firstStarReadyAt).toBe(18_000);
  });

  it('霜语 4/5 件延长主目标寒霜、回复法力并把减速扩散给附近敌人', () => {
    const s = setup(mageGear('frostwhisper'));
    const nearby = s.world.spawnMonster(55.5, 50, 'demon', 30);
    const other = s.internals.monstersById.get(nearby)!;
    const before = s.player.mana;
    expect(s.world.useSkill(s.player.id, 'frostBolt', 1_000)).toBe(true);
    expect(s.target.frostUntil).toBe(5_000);
    expect(other.frostUntil).toBe(2_500);
    expect(s.player.mana).toBe(before - 20 + 8 + 5);
    expect(s.player.setRuntime.frostRingReadyAt).toBe(9_000);
  });

  it('流萤 5 件法术暴击追加一次独立回响', () => {
    const s = setup(mageGear('firefly'));
    s.player.stats.critRate = 1;
    expect(s.world.useSkill(s.player.id, 'fireBolt', 1_000)).toBe(true);
    const echoes = s.messages.filter(message => message.t === 'hit' && message.skillFx?.set === 'spellEcho');
    expect(echoes).toHaveLength(1);
    expect((echoes[0] as Extract<ServerMsg, { t: 'hit' }>).damage).toBeGreaterThan(0);
    expect(s.player.setRuntime.spellEchoReadyAt).toBe(2_500);
  });

  it('裂界 5 件爆破命中至少两个目标后逐个追加回响', () => {
    const s = setup(mageGear('riftweaver'));
    s.world.spawnMonster(54.5, 50.5, 'demon', 30);
    expect(s.world.useSkill(s.player.id, 'arcaneBurst', 1_000)).toBe(true);
    s.internals.tickMage(s.player, 2_500);
    const main = s.messages.filter(message => message.t === 'hit' && message.skillFx?.spell === 'arcaneBurst');
    const echoes = s.messages.filter(message => message.t === 'hit' && message.skillFx?.set === 'riftEcho');
    expect(main).toHaveLength(2);
    expect(echoes).toHaveLength(2);
    expect((echoes[0] as Extract<ServerMsg, { t: 'hit' }>).damage).toBeGreaterThan(0);
  });

  it('月幕 4 件强化护盾，5 件在致命 PvE 伤害前消耗法力回生', () => {
    const shield = setup(mageGear('moonveil', 4));
    expect(shield.world.useSkill(shield.player.id, 'arcaneShield', 1_000)).toBe(true);
    expect(shield.player.shieldAmount).toBe(Math.round(shield.player.maxHp * .38));
    expect(shield.player.shieldUntil).toBe(7_000);

    const revive = setup(mageGear('moonveil'));
    revive.player.hp = 10;
    revive.player.mana = 100;
    revive.internals.dealDamage(revive.target, revive.player, 100, 1_000);
    expect(revive.player.hp).toBe(Math.round(revive.player.maxHp * .2));
    expect(revive.player.mana).toBe(70);
    expect(revive.player.setRuntime.moonReviveReadyAt).toBe(91_000);
  });

  it('曜龙 5 件只有在低血实际受伤后才觉醒，降低下一发法力消耗', () => {
    const s = setup(mageGear('sundrake'));
    s.player.hp = Math.floor(s.player.maxHp * .2);
    s.world.tick(1_000);
    expect(s.player.setRuntime.sundrakeUntil).toBe(0);
    s.internals.dealDamage(s.target, s.player, 1, 1_000);
    expect(s.player.setRuntime.sundrakeUntil).toBe(7_000);
    expect(s.player.setRuntime.sundrakeReadyAt).toBe(61_000);
    const before = s.player.mana;
    expect(s.world.useSkill(s.player.id, 'fireBolt', 2_000)).toBe(true);
    expect(s.player.mana).toBe(before - 8 + 5);
  });
});
