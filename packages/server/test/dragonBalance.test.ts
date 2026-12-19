import { expect, it } from 'vitest';
import { ANCIENT_DRAGON, defaultAppearance, generateMap, TICK_MS, totalXpForLevel } from '@mmo/shared';
import type { BossCast, Equipment, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';

const map = generateMap(20261127);
/** 中期队伍：22 级、5 阶剑 + 3 阶盾 + 2 阶板甲。 */
const gear: Equipment = { mainHand: 'blade_5', offHand: 'shield_3', chest: 'plate_chest_2', head: 'plate_head_2',
  hands: 'plate_hands_2', legs: 'plate_legs_2', feet: 'plate_feet_2' };

/** 桥面较窄，近战穿过吐息起点，震地沿桥向外走。 */
function escapeOffset(cast: BossCast, dx: number, dz: number): number | undefined {
  const distance = Math.hypot(dx, dz), side = Math.sign(dx);
  if (cast.skill === 'slam') return distance <= ANCIENT_DRAGON.slam.radius ? side * (ANCIENT_DRAGON.slam.radius + .8) : undefined;
  const along = dx * Math.sin(cast.yaw) + dz * Math.cos(cast.yaw);
  const { range, halfAngle } = ANCIENT_DRAGON.breath;
  if (distance > range || along < distance * Math.cos(halfAngle)) return;
  return Math.abs(dx) < 5 ? -side * 2 : side * (range + 1);
}

/** 一支中期队伍按固定套路打 22 级巨龙：躲技能、喝药、放战技。 */
function fight(count: number, limitMs: number) {
  // 全员留点，按 22 级巨龙实际命中率判定。固定命中种子，不计暴击。
  let seed = 20261217;
  const accuracy = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const world = new World(map, () => .4, undefined, undefined, undefined, undefined, () => 1,
    undefined, undefined, undefined, undefined, undefined, undefined, accuracy);
  const bossId = world.spawnWorldBoss({ defeats: 0, defeatedAt: null }, 0, 22)!;
  const boss = world.getMonster(bossId)!;
  const warnings: { cast: BossCast | null } = { cast: null };
  const connection = { send(m: ServerMsg) { if (m.t === 'bossCast') warnings.cast = m.cast; } };
  const party = Array.from({ length: count }, (_, index) => {
    const start = { x: boss.x + 2 * (index % 2 ? -1 : 1), z: boss.z + (index ? .25 : 0) };
    const id = world.join('团员' + index, connection, 0, start, undefined, { battle_sigil: 60, greater_potion: 40 }, null,
      { characterId: 100 + index, faction: 'stonewatch', appearance: defaultAppearance('male'),
        xp: totalXpForLevel(22), equipment: gear });
    world.setTarget(id, bossId);
    return { id, start, avoiding: false };
  });

  let elapsed = 0, hpBeforeEnrage = 0;
  while (elapsed < limitMs && !world.getMonster(bossId)!.dead) {
    elapsed += TICK_MS;
    const cast = warnings.cast;
    for (const member of party) {
      const { id, start } = member, player = world.getPlayer(id)!;
      if (player.dead) continue;
      if (cast && !member.avoiding) {
        const offset = escapeOffset(cast, player.x - boss.x, player.z - boss.z);
        if (offset !== undefined) {
          world.setTarget(id, 0);
          world.moveTo(id, boss.x + offset, boss.z, elapsed);
          member.avoiding = true;
        }
      } else if (!cast && member.avoiding) {
        world.moveTo(id, start.x, start.z, elapsed);
        world.setTarget(id, bossId);
        member.avoiding = false;
      }
      if (player.hp < 95) world.useItem(id, 'greater_potion', elapsed);
      if (elapsed % 1000 === 0) {
        world.useSkill(id, 'battleFury', elapsed);
        world.useSkill(id, 'chargedStrike', elapsed);
        world.useSkill(id, 'armorBreak', elapsed);
        if (player.hp < 95) world.useSkill(id, 'guard', elapsed);
      }
    }
    world.tick(elapsed);
    if (elapsed === ANCIENT_DRAGON.enrageMs) hpBeforeEnrage = world.getMonster(bossId)!.hp;
  }
  return { world, bossId, elapsed, hpBeforeEnrage };
}

it.each([4, 5])('%i 名 22 级中期角色走位、用药后能在狂暴前击败巨龙', count => {
  const { world, bossId, elapsed } = fight(count, 400_000);
  expect(world.getMonster(bossId)!.dead).toBe(true);
  expect(elapsed).toBeLessThan(ANCIENT_DRAGON.enrageMs);
  // 22 级五阶剑现在为 +22。四人组仍须持续作战超过四分钟。
  expect(elapsed).toBeGreaterThanOrEqual(count === 5 ? 200_000 : 240_000);
});

it('3 名 22 级中期角色在狂暴后仍能持续削减巨龙生命', () => {
  const { world, bossId, elapsed, hpBeforeEnrage } = fight(3, ANCIENT_DRAGON.enrageMs + 10_000);
  expect(world['dragonEnraged'](elapsed)).toBe(true);
  expect(hpBeforeEnrage).toBeGreaterThan(0);
  expect(world.getMonster(bossId)!.hp).toBeLessThan(hpBeforeEnrage);
});

it.each(['混合', '纯远程'])('%s队伍持续输出时，巨龙对近战普攻、对远处主力预警吐息', kind => {
  const world = new World(map, () => .4, undefined, undefined, undefined, undefined, () => 1);
  const bossId = world.spawnWorldBoss({ defeats: 0, defeatedAt: null }, 0, 22)!;
  const boss = world['monstersById'].get(bossId)!;
  function join(index: number, offset: number, melee = false) {
    const id = world.join('队员' + index, { send() {} }, 0, { x: boss.x + offset, z: boss.z }, undefined,
      { greater_potion: 10 }, null, { characterId: 100 + index, faction: 'stonewatch', appearance: defaultAppearance('male'),
        xp: totalXpForLevel(22), classId: melee ? 'adventurer' : 'mage',
        equipment: melee ? gear : { mainHand: 'mage_staff_4' } });
    world.setTarget(id, bossId);
    return id;
  }
  const mage = join(1, 13.5), ally = join(2, 10);
  const tank = kind === '混合' ? join(3, -2, true) : 0;
  const full = world.getPlayer(mage)!.hp;
  const tankFull = tank && world.getPlayer(tank)!.hp;
  // 让远程先建立仇恨，近战即使仇恨较低也必须承担近身普攻。
  if (tank) world.setTarget(tank, 0);
  for (let t = TICK_MS; t <= 10000; t += TICK_MS) {
    if (t === 8000 && tank) world.setTarget(tank, bossId);
    if (tank && world.getPlayer(tank)!.hp < 95) world.useItem(tank, 'greater_potion', t);
    world.tick(t);
  }
  expect(boss.targetId).toBe(tank);
  expect(boss.threat.get(mage)!.threat).toBeGreaterThan(1);
  expect(world.getPlayer(mage)!.hp).toBe(full);
  if (tank) expect(world.getPlayer(tank)!.hp).toBeLessThan(tankFull);
  expect(boss.bossCast).toMatchObject({ skill: 'breath', resolvesAt: 11200 });
  expect(boss.bossCast!.yaw).toBeCloseTo(Math.PI / 2);
  expect(world.useSkill(ally, 'dodge', 11100, { x: -1, z: 0 })).toBe(true);
  world.tick(11200);
  expect(world.getPlayer(mage)!.hp).toBeLessThan(full);
  expect(world.getPlayer(ally)!.hp).toBe(full);
});
