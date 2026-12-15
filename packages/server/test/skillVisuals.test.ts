import { describe, expect, it } from 'vitest';
import { decodeServerPacket, defaultAppearance, emptyMap, encode, SKILLS, totalXpForLevel } from '@mmo/shared';
import type { Equipment, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';

function player(world: World, faction: 'stonewatch' | 'tidebound', gear: Equipment, x: number) {
  const messages: ServerMsg[] = [];
  const id = world.join(faction, { send: (msg: ServerMsg) => messages.push(msg) }, 0, { x, z: 80.5 }, undefined,
    { battle_sigil: 20 }, null, { characterId: faction === 'stonewatch' ? 1 : 2, faction,
      appearance: defaultAppearance('male'), equipment: gear, xp: totalXpForLevel(15) });
  return { id, messages };
}

describe('服务器确认的战技命中标记', () => {
  it.each(['blade_1', 'axe_1'] as const)('%s 的重击只标记一次，可叠加战意与敌方坚守', weapon => {
    const world = new World(emptyMap(), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const a = player(world, 'stonewatch', { mainHand: weapon }, 80.5);
    const b = player(world, 'tidebound', { chest: 'plate_chest_1' }, 81.5);
    const now = 0;
    expect(world.useSkill(a.id, 'chargedStrike', now)).toBe(true);
    expect(world.useSkill(a.id, 'battleFury', now)).toBe(true);
    expect(world.useSkill(b.id, 'guard', now)).toBe(true);
    a.messages.length = 0;
    world.setTarget(a.id, b.id); world.tick(now + 50);
    const hit = a.messages.find(m => m.t === 'hit' && m.from === a.id);
    expect(hit).toMatchObject({ t: 'hit', skillFx: { chargedStrike: true, battleFury: true, guarded: true } });
    expect(hit && decodeServerPacket(encode(hit))).toEqual([hit]);
    const consumed = a.messages.findIndex(m => m.t === 'effects' && m.id === a.id && !m.effects.some(e => e.id === 'chargedStrike'));
    expect(consumed).toBeGreaterThanOrEqual(0);
    expect(consumed).toBeLessThan(a.messages.indexOf(hit!));
    world.tick(now + 1500);
    const second = a.messages.filter(m => m.t === 'hit' && m.from === a.id)[1];
    expect(second).toMatchObject({ t: 'hit', skillFx: { battleFury: true, guarded: true } });
    expect(second?.t === 'hit' && second.skillFx?.chargedStrike).toBeUndefined();
  });

  it('自然到期与没有释放技能的普通攻击不携带标记，原协议仍能解析', () => {
    const world = new World(emptyMap(), () => .9, undefined, undefined, Math.random, () => 0, () => 1);
    const a = player(world, 'stonewatch', {}, 80.5);
    const b = player(world, 'tidebound', {}, 81.5);
    world.useSkill(a.id, 'chargedStrike', 0);
    world.useSkill(a.id, 'battleFury', 0);
    world.useSkill(b.id, 'guard', 0);
    world.setTarget(a.id, b.id); world.tick(SKILLS.battleFury.durationMs + 1);
    const hit = a.messages.find(m => m.t === 'hit' && m.from === a.id);
    expect(hit?.t === 'hit' && hit.skillFx).toBeUndefined();
    expect(hit && decodeServerPacket(encode(hit))).toEqual([hit]);
  });
});
