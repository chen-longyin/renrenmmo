import { expect, it } from 'vitest';
import { defaultAppearance, emptyMap, parseSpace, spatialMap, trainingKit, type ServerMsg } from '@mmo/shared';
import sample from '../../../docs/trial.example.json';
import { World } from '../src/world';

const profile = { characterId: 8, faction: 'stonewatch', classId: 'adventurer', appearance: defaultAppearance('male') } as const;
function stage() {
  const map = spatialMap(20261127, parseSpace(JSON.stringify(sample)));
  const world = new World(map);
  const messages: ServerMsg[] = [];
  const conn = { send: (m: ServerMsg) => messages.push(m) };
  const id = world.join('试炼', conn, 0, undefined, undefined, { blade_1: 1, axe_1: 1 }, null, profile);
  return { world, messages, id, conn };
}

it('只读来源不能绕过职业、背包归属或等级，默认职业技不需要剑', () => {
  const { world, id, conn } = stage();
  expect(trainingKit(undefined, 'adventurer')).toEqual([]);
  expect(trainingKit('blade-v1', 'knight')).toEqual([]);
  expect(world.useSkill(id, 'chargedStrike', 0)).toBe(false);
  expect(world.equip(id, 'blade_2')).toBe(false);
  expect(world.equip(id, 'blade_1')).toBe(true);
  expect(world.useSkill(id, 'shieldBash', 0)).toBe(false);
  expect(world.useSkill(id, 'whirlwind', 0)).toBe(false);
  const valley = new World(emptyMap(128));
  expect(valley.useSkill(valley.join('战士', conn, 0), 'chargedStrike', 0)).toBe(true);
});

it('换主手撤掉蓄力，重新装备及断线重登仍继承原冷却', () => {
  const { world, id, conn, messages } = stage();
  expect(world.equip(id, 'blade_1')).toBe(true);
  expect(world.useSkill(id, 'chargedStrike', 0)).toBe(true);
  expect(world.equip(id, 'axe_1')).toBe(true);
  expect(world['players'].get(id)!.chargedStrikeUntil).toBe(0);
  expect(world.useSkill(id, 'chargedStrike', 500)).toBe(false);
  expect(messages.at(-1)).toMatchObject({ t: 'skillError', reason: 'weapon' });
  expect(world.equip(id, 'blade_1')).toBe(true);
  expect(world.useSkill(id, 'chargedStrike', 999)).toBe(false);
  expect(messages.at(-1)).toMatchObject({ t: 'skillError', reason: 'cooldown' });
  world.leave(id);
  const back = world.join('试炼', conn, 1500, undefined, undefined, {}, 'blade_1', profile);
  expect(world.useSkill(back, 'chargedStrike', 7999)).toBe(false);
  expect(world.useSkill(back, 'chargedStrike', 8000)).toBe(true);
  expect(world.unequip(back)).toBe(true);
  expect(world.useSkill(back, 'chargedStrike', 17000)).toBe(false);
});
