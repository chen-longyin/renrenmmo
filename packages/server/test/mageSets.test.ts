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
  world.military.ledger.restore({ totals: [{ id: 900, total: 3000, combat: 2120 }], results: [], open: [], recent: [] });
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

const echoHits = (messages: ServerMsg[]) =>
  messages.filter((m): m is Extract<ServerMsg, { t: 'hit' }> => m.t === 'hit' && m.skillFx?.set === 'riftEcho');

describe('法师套装的服务端结算', () => {
  it('初星和流萤散件不再叠加法术被动', () => {
    const mage = setup({
      head: 'firststar_head', chest: 'firststar_chest', hands: 'firefly_hands', legs: 'firefly_legs',
    });
    expect(mage.player.stats.mage.manaRegen).toBe(.5);
    expect(mage.player.stats.mage.spellCritRate).toBeCloseTo(.05);
  });

  it('初星散件脱战首法没有额外法力回复', () => {
    const s = setup(mageGear('firststar'));
    const before = s.player.mana;
    expect(s.world.useSkill(s.player.id, 'fireBolt', 6_000)).toBe(true);
    const hits = spellHits(s.messages, 'fireBolt');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.damage).toBeGreaterThan(Math.round(levelDamage(s.player.stats.damage, 30) * 1.6));
    expect(s.player.mana).toBe(Math.min(maxMana('mage', 30), before - 15 + 5));
    expect(s.messages.some(m => m.t === 'setFx')).toBe(false);
  });

  it('霜语散件寒霜仅按基础时长减速主目标', () => {
    const s = setup(mageGear('frostwhisper'));
    const nearby = s.world.spawnMonster(55.5, 50, 'demon', 30);
    const other = s.internals.monstersById.get(nearby)!;
    const before = s.player.mana;
    expect(s.world.useSkill(s.player.id, 'frostBolt', 1_000)).toBe(true);
    expect(s.target.frostUntil).toBe(4_000);
    expect(other.frostUntil ?? 0).toBe(0);
    expect(s.player.mana).toBe(before - 20 + 5);
  });

  it('流萤散件法术暴击不再追加回响', () => {
    const s = setup(mageGear('firefly'));
    s.player.stats.critRate = 1;
    expect(s.world.useSkill(s.player.id, 'fireBolt', 1_000)).toBe(true);
    const echoes = s.messages.filter(message => message.t === 'hit' && message.skillFx?.set === 'spellEcho');
    expect(echoes).toHaveLength(0);
    expect(spellHits(s.messages, 'fireBolt')[0]?.skillFx?.crit).toBe(true);
  });

  it('列兵秘法 5 件爆破命中至少两个目标后逐个追加回响', () => {
    const s = setup(mageGear('mil_mage_1'));
    s.world.spawnMonster(54.5, 50.5, 'demon', 30);
    s.target.brokenArmorUntil = 3_000;
    expect(s.world.useSkill(s.player.id, 'arcaneBurst', 1_000)).toBe(true);
    s.internals.tickMage(s.player, 2_500);
    const main = spellHits(s.messages, 'arcaneBurst');
    const echoes = echoHits(s.messages);
    expect(main).toHaveLength(2);
    expect(echoes).toHaveLength(2);
    for (const hit of main)
      expect(echoes.find(e => e.to === hit.to)?.damage).toBe(Math.round(hit.damage * .25));
  });

  it('爆破击倒的目标没有回响，残血目标的回响提示只显示实际扣血量', () => {
    function burst(hp?: number) {
      const s = setup(mageGear('mil_mage_1'));
      const other = s.world.spawnMonster(54.5, 50.5, 'demon', 30);
      s.internals.monstersById.get(other)!.hp = 1;
      if (hp !== undefined) s.target.hp = hp;
      expect(s.world.useSkill(s.player.id, 'arcaneBurst', 1_000)).toBe(true);
      s.internals.tickMage(s.player, 2_500);
      return s;
    }
    // 同一套装备和固定暴击结果下，先测得爆破主伤害，再让目标恰好剩 1 点。
    const full = burst();
    const damage = spellHits(full.messages, 'arcaneBurst').find(m => m.to === full.target.id)!.damage;
    expect(echoHits(full.messages)[0]!.damage).toBeGreaterThan(1);
    const s = burst(damage + 1);
    expect(spellHits(s.messages, 'arcaneBurst')).toHaveLength(2);
    expect(echoHits(s.messages)).toMatchObject([{ to: s.target.id, damage: 1 }]);
    expect(s.messages.filter(m => m.t === 'setFx' && m.effect === 'riftEcho')).toMatchObject([{ amount: 1 }]);
  });

  it.each([0, 10, 500])('裂界回响按玩家扣除护甲和 %i 点护盾后的实际扣血结算', shield => {
    const s = setup(mageGear('mil_mage_2'));
    const id = s.world.join('防守方', { send() {} }, 0, { x: 54.5, z: 50 }, undefined, {}, null, {
      characterId: 901, classId: 'knight', faction: 'tidebound', appearance: defaultAppearance('male'),
      xp: totalXpForLevel(30), equipment: { chest: 'plate_chest_4', offHand: 'shield_5' },
    });
    const defender = s.internals.players.get(id)!, before = defender.hp;
    defender.shieldAmount = shield;
    defender.shieldUntil = 3_000;
    expect(s.world.useSkill(s.player.id, 'arcaneBurst', 1_000)).toBe(true);
    s.internals.tickMage(s.player, 2_500);
    const main = spellHits(s.messages, 'arcaneBurst').find(m => m.to === id)!;
    const echoes = echoHits(s.messages);
    // 全吸收也计入两人命中门槛，另一只怪物仍有回响。
    expect(echoes.some(m => m.to === s.target.id)).toBe(true);
    if (shield === 500) {
      expect(main.damage).toBe(0);
      expect(defender.shieldAmount).toBe(shield - main.skillFx!.absorbed!);
      expect(echoes.some(m => m.to === id)).toBe(false);
      expect(defender.hp).toBe(before);
    } else {
      expect(main.damage).toBeGreaterThan(0);
      expect(defender.shieldAmount).toBe(0);
      const echo = Math.round(main.damage * .2);
      expect(echoes.find(m => m.to === id)?.damage).toBe(echo);
      expect(defender.hp).toBe(before - main.damage - echo);
    }
  });

  it('尉官奥术 4 件强化护盾，5 件在致命 PvE 伤害前消耗法力回生', () => {
    const shield = setup(mageGear('mil_mage_3', 4));
    expect(shield.world.useSkill(shield.player.id, 'arcaneShield', 1_000)).toBe(true);
    expect(shield.player.shieldAmount).toBe(Math.round(shield.player.maxHp * .38));
    expect(shield.player.shieldUntil).toBe(7_000);

    const revive = setup(mageGear('mil_mage_3'));
    revive.player.hp = 10;
    revive.player.mana = 100;
    revive.internals.dealDamage(revive.target, revive.player, 100, 1_000);
    expect(revive.player.hp).toBe(Math.round(revive.player.maxHp * .2));
    expect(revive.player.mana).toBe(70);
    expect(revive.player.setRuntime.moonReviveReadyAt).toBe(91_000);
  });

  it('大元帅·天启 5 件只有在低血实际受伤后才觉醒，降低下一发法力消耗', () => {
    const s = setup(mageGear('mil_mage_7'));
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
