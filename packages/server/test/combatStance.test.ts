import { describe, expect, it } from 'vitest';
import { defaultAppearance, emptyMap, PLAYER_RESPAWN_MS, REGEN_DELAY_MS, totalXpForLevel } from '@mmo/shared';
import type { Equipment, Faction, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';

function join(world: World, characterId: number, equipment: Equipment = { mainHand: 'axe_3' },
  faction: Faction = 'stonewatch', hp = 100, level = 30) {
  const messages: ServerMsg[] = [];
  const conn = { send: (msg: ServerMsg) => messages.push(msg) };
  const id = world.join('战士' + characterId, conn, 0, { x: 80 + characterId * .5, z: 80 }, hp, { battle_sigil: 3 }, null,
    { characterId, faction, appearance: defaultAppearance('male'), equipment, xp: totalXpForLevel(level) });
  return { id, messages };
}

const changes = (messages: ServerMsg[], id: number) =>
  messages.flatMap(m => m.t === 'combatStance' && m.id === id ? [m.active] : []);
const entered = (messages: ServerMsg[], id: number) =>
  messages.flatMap(m => m.t === 'enter' ? m.entities : []).find(e => e.id === id);

describe('双手斧交战握姿', () => {
  it('空挥和手动选敌保持单手，实际交战双方与旁观者只收到一次切换，重连和中途入场可恢复', () => {
    // 两次出手都不暴击，避免在检查交战续期前先击倒对手。
    const world = new World(emptyMap(256), () => .5, undefined, undefined, undefined, undefined, () => .99);
    const a = join(world, 1), b = join(world, 2, { mainHand: 'dragon_axe' }, 'tidebound'), watch = join(world, 3);
    expect(entered(a.messages, a.id)).not.toHaveProperty('combatStance');
    world.attackInput(a.id, true, 100, { x: 1, z: 0 });
    world.attackInput(a.id, false, 101);
    expect(a.messages.some(m => m.t === 'attackMiss')).toBe(true);
    expect(world.setTarget(a.id, b.id, 1, false, true)).toBe(true);
    world.tick(1200);
    expect(changes(a.messages, a.id)).toEqual([]);
    for (const now of [1500, 2800]) {
      world.attackInput(a.id, true, now);
      world.attackInput(a.id, false, now + 1);
    }
    const late = join(world, 4);
    const fresh: ServerMsg[] = [];
    world.reconnect(a.id, { send: m => fresh.push(m) }, 2900);
    for (const id of [a.id, b.id]) {
      expect(entered(late.messages, id)).toMatchObject({ combatStance: true });
      expect(entered(fresh, id)).toMatchObject({ combatStance: true });
      for (const inbox of [a.messages, b.messages, watch.messages]) expect(changes(inbox, id)).toEqual([true]);
    }
    world.tick(2800 + REGEN_DELAY_MS - 1);
    expect(changes(watch.messages, a.id)).toEqual([true]);
    world.tick(2800 + REGEN_DELAY_MS);
    for (const id of [a.id, b.id]) {
      expect(changes(watch.messages, id)).toEqual([true, false]);
      expect(changes(fresh, id)).toEqual([false]);
    }
  });

  it('战士不能嘲讽，命中后切换，换下再装备双手斧保留原期限，脱战回血计时独立', () => {
    const world = new World(emptyMap(256), () => .5);
    const a = join(world, 1);
    const m = world.spawnMonster(81.5, 80);
    expect(world.useSkill(a.id, 'taunt', 900)).toBe(false);
    expect(changes(a.messages, a.id)).toEqual([]);
    world.setTarget(a.id, m);
    world.tick(1000);
    world.setTarget(a.id,0);
    world['monstersById'].get(m)!.dead=true;
    expect(world['players'].get(a.id)!.lastCombatAt).toBe(1000);
    expect(world.unequip(a.id)).toBe(true);
    expect(world.equip(a.id, 'axe_3')).toBe(true);
    expect(changes(a.messages, a.id)).toEqual([true, false, true]);
    world.tick(1000 + REGEN_DELAY_MS);
    expect(changes(a.messages, a.id)).toEqual([true, false, true, false]);
  });

  it('被怪物击倒后解除握姿，复活不沿用上一次战斗', () => {
    const world = new World(emptyMap(256), () => .5);
    const a = join(world, 1, undefined, 'stonewatch', 1);
    const monster = world.spawnMonster(81, 80);
    world['dealDamage'](world['monstersById'].get(monster)!, world['players'].get(a.id)!, 100, 500);
    expect(changes(a.messages, a.id)).toEqual([true, false]);
    a.messages.length = 0;
    world.tick(500 + PLAYER_RESPAWN_MS);
    expect(entered(a.messages, a.id)).toMatchObject({ kind: 'player' });
    expect(entered(a.messages, a.id)).not.toHaveProperty('combatStance');
  });

  it('反甲击倒攻击者时，同一击的猎风者追加伤害不能恢复死者的交战握姿', () => {
    // 固定暴击与套装触发，主攻击先结算反甲，再处理同一击的追加伤害。
    const world = new World(emptyMap(256), () => .5, undefined, undefined, undefined, undefined, () => 0, undefined, () => 0);
    const a = join(world, 1, {
      mainHand: 'axe_3', head: 'windstalker_head', chest: 'windstalker_chest',
      hands: 'windstalker_hands', legs: 'windstalker_legs', feet: 'windstalker_feet',
    }, 'stonewatch', 1, 20); // 25 级后嗜血会在反伤前回血。
    const b = world.join('反甲战士', { send() {} }, 0, { x: 81, z: 80 }, undefined, {}, null, {
      characterId: 2, faction: 'tidebound', appearance: defaultAppearance('female'), xp: totalXpForLevel(30),
      equipment: { chest: 'plate_chest_4' }, equipmentAffixes: { chest: [{ kind: 'thorns', tier: 3 }] },
    });
    const watch = join(world, 3);
    world.setTarget(a.id, b);
    world.tick(50);
    expect(a.messages.some(m => m.t === 'hit' && m.skillFx?.thorns && m.to === a.id && m.damage === 1)).toBe(true);
    expect(a.messages.some(m => m.t === 'hit' && m.skillFx?.set === 'windExtra')).toBe(true);
    for (const inbox of [a.messages, watch.messages]) expect(changes(inbox, a.id)).toEqual([true, false]);
    a.messages.length = 0;
    world.tick(50 + PLAYER_RESPAWN_MS);
    expect(entered(a.messages, a.id)).toMatchObject({ kind: 'player' });
    expect(entered(a.messages, a.id)).not.toHaveProperty('combatStance');
    world.tick(50 + REGEN_DELAY_MS);
    expect(changes(a.messages, a.id)).toEqual([]);
  });

  it('战士不能嘲讽，低阶斧在实战切换握姿，锤和旧档斧盾不切换', () => {
    const world = new World(emptyMap(256), () => .5);
    const m = world.spawnMonster(81, 80, 'demon', 30);
    for (const [i, gear] of ([{ mainHand: 'hammer_3' }, { mainHand: 'axe_2' },
      { mainHand: 'axe_3', offHand: 'shield_1' }] as const).entries()) {
      const a = join(world, i + 1, gear);
      world.setTarget(a.id, m, 1, false, true);
      expect(world.useSkill(a.id, 'taunt', 1000)).toBe(false);
      expect(changes(a.messages, a.id)).toEqual([]);
      world.attackInput(a.id, true, 1100);
      expect(changes(a.messages, a.id)).toEqual(gear.mainHand === 'axe_2' ? [true] : []);
    }
  });
});
