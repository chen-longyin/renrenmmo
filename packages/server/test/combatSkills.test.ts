import { describe, it, expect } from 'vitest';
import { emptyMap, generateMap, JUMP_DISTANCE, MAX_MOVE_DISTANCE, MONSTER_LEASH_RADIUS, MOVE_SPEED, RUNNING_JUMP_DISTANCE, MAX_TOTAL_XP, SKILLS, defaultAppearance, decodeClientMsg } from '@mmo/shared';
import type { ServerMsg } from '@mmo/shared';
import { World } from '../src/world';
import type { Player, Character, Monster } from '../src/entity';

function setup(map = emptyMap(256)) {
  const world = new World(map, () => .99, undefined, undefined, Math.random, () => 0, () => 1), messages: ServerMsg[] = [];
  const id = world.join('技能试炼', { send: m => messages.push(m) }, 0, { x: 50, z: 50 }, 50,
    { battle_sigil: 50, potion: 3, blade_2: 1 }, 'blade_3',
    { characterId: 999, faction: 'stonewatch', appearance: defaultAppearance('male'), xp: MAX_TOTAL_XP });
  const internals = world as unknown as { players: Map<number, Player>; dealDamage(a: Character, t: Character, n: number, now: number): void };
  const p = internals.players.get(id)!;
  const other = world.join('敌方试炼', { send: () => {} }, 0, { x: 52, z: 50 }, undefined, { battle_sigil: 50 }, 'blade_1',
    { characterId: 998, faction: 'tidebound', appearance: defaultAppearance('female'), xp: MAX_TOTAL_XP, equipment: { chest: 'plate_chest_2' } });
  const enemy = internals.players.get(other)!;
  const advance = (end: number, start = 50) => { for (let now = start; now <= end; now += 50) world.tick(now); };
  return { world, p, id, enemy, other, messages, advance, damage: (now: number) => internals.dealDamage(enemy, p, 10, now) };
}

function startMotion(s: ReturnType<typeof setup>, skill: 'dodge' | 'repel'): void {
  if (skill === 'dodge') expect(s.world.useSkill(s.id, skill, 0, { x: 1, z: 0 })).toBe(true);
  else {
    s.world.setTarget(s.other, s.id);
    expect(s.world.useSkill(s.other, skill, 0)).toBe(true);
    s.world.setTarget(s.other, 0);
  }
  // 把靶子放到位移终点附近，验证无需再次选敌就会结算攻击。
  s.enemy.x = s.p.motion!.to.x + 1;
}

describe('新战技的权威规则', () => {
  it('1 级角色出生即可翻滚，冷却 1 秒后可再次使用', () => {
    const world = new World(emptyMap(256), () => .99, undefined, undefined, Math.random, () => 0, () => 1);
    const id = world.join('新手闪避', { send: () => {} }, 0, { x: 50, z: 50 }, undefined, {}, null,
      { characterId: 997, faction: 'stonewatch', appearance: defaultAppearance('male'), xp: 0 });
    const player = (world as unknown as { players: Map<number, Player> }).players.get(id)!;
    expect(player.level).toBe(1);
    expect(SKILLS.dodge.cooldownMs).toBe(1_000);
    expect(world.useSkill(id, 'dodge', 0, { x: 1, z: 0 })).toBe(true);
    world.tick(SKILLS.dodge.durationMs);
    expect(world.useSkill(id, 'dodge', 999, { x: 1, z: 0 })).toBe(false);
    expect(world.useSkill(id, 'dodge', 1_000, { x: 1, z: 0 })).toBe(true);
  });

  describe.each(['dodge', 'repel'] as const)('%s 期间的选敌', skill => {
    it('允许选敌，位移结束前不能移动或攻击，落地后继续攻击', () => {
      const s = setup(); startMotion(s, skill);
      const hp = s.enemy.hp, until = s.p.motion!.until;
      expect(s.world.setTarget(s.id, s.other, 1)).toBe(true);
      expect(s.world.moveTo(s.id, 60, 50, 10)).toBe(false);
      s.advance(until - 50);
      expect(s.enemy.hp).toBe(hp);
      expect(s.p.targetId).toBe(s.other);
      s.world.tick(until);
      expect(s.p.motion).toBeUndefined();
      expect(s.enemy.hp).toBeLessThan(hp);
      expect(s.messages).toContainEqual(expect.objectContaining({ t: 'hit', from: s.id, to: s.other }));
    });
    it('位移开始不会清除已经接受的目标', () => {
      const s = setup();
      s.world.setTarget(s.id, s.other, 1); startMotion(s, skill);
      expect(s.p.targetId).toBe(s.other);
      expect(s.p.targetSeq).toBe(1);
      const hp = s.enemy.hp;
      s.advance(s.p.motion!.until);
      expect(s.enemy.hp).toBeLessThan(hp);
    });
    it('允许取消目标，结束位移后不会恢复旧目标', () => {
      const s = setup(); startMotion(s, skill);
      const hp = s.enemy.hp;
      expect(s.world.setTarget(s.id, s.other, 1)).toBe(true);
      expect(s.world.setTarget(s.id, 0, 2)).toBe(true);
      s.advance(s.p.motion!.until + 1000);
      expect(s.p.targetId).toBe(0);
      expect(s.p.targetSeq).toBe(2);
      expect(s.enemy.hp).toBe(hp);
    });
    it('切换目标后只攻击最新选中的敌人', () => {
      const s = setup(); startMotion(s, skill);
      const nextId = s.world.join('第二个目标', { send: () => {} }, 0,
        { x: s.p.motion!.to.x - 1, z: s.p.z }, undefined, {}, null,
        { characterId: 997, faction: 'tidebound', appearance: defaultAppearance('male'), xp: MAX_TOTAL_XP });
      const previousHp = s.enemy.hp, nextHp = s.world.getVitals(nextId)!.hp;
      expect(s.world.setTarget(s.id, s.other, 1)).toBe(true);
      expect(s.world.setTarget(s.id, nextId, 2)).toBe(true);
      s.advance(s.p.motion!.until);
      expect(s.p.targetId).toBe(nextId);
      expect(s.p.targetSeq).toBe(2);
      expect(s.enemy.hp).toBe(previousHp);
      expect(s.world.getVitals(nextId)!.hp).toBeLessThan(nextHp);
    });
    it('无效目标仍按请求序号回传取消，不会保留旧攻击目标', () => {
      const s = setup(); startMotion(s, skill);
      const hp = s.enemy.hp;
      s.world.setTarget(s.id, s.other, 1);
      expect(s.world.setTarget(s.id, 999999, 2)).toBe(false);
      expect(s.messages).toContainEqual({ t: 'targetCleared', id: 999999, seq: 2 });
      s.advance(s.p.motion!.until);
      expect(s.p.targetId).toBe(0);
      expect(s.enemy.hp).toBe(hp);
    });
  });

  it('翻滚方向严格校验，非法方向和其他技能携带方向被拒绝', () => {
    expect(decodeClientMsg(JSON.stringify({ t: 'skill', skill: 'dodge', direction: { x: 1, z: 0 } }))).toMatchObject({ skill: 'dodge' });
    for (const direction of [null, {}, { x: 0, z: 0 }, { x: 5, z: 0 }, { x: '1', z: 0 }])
      expect(decodeClientMsg(JSON.stringify({ t: 'skill', skill: 'dodge', direction }))).toBeNull();
    expect(decodeClientMsg(JSON.stringify({ t: 'skill', skill: 'guard', direction: { x: 1, z: 0 } }))).toBeNull();
  });
  it('翻滚只在前250毫秒免伤，位移固定且不能追加普通移动', () => {
    const s = setup();
    expect(s.world.useSkill(s.id, 'dodge', 0, { x: 1, z: 0 })).toBe(true);
    expect(s.world.moveTo(s.id, 70, 50)).toBe(false);
    s.damage(200); expect(s.p.hp).toBe(50);
    s.advance(200); expect(s.p.x).toBeCloseTo(50 + 3 * 200 / 450);
    s.damage(300); expect(s.p.hp).toBeLessThan(50);
    s.advance(450, 250); expect(s.p.x).toBeCloseTo(53); expect(s.p.motion).toBeUndefined();
    expect(s.world.useSkill(s.id, 'dodge', 500, { x: 1, z: 0 })).toBe(false);
    expect(s.messages.some(m => m.t === 'combatMotion')).toBe(true);
  });
  it('翻滚被墙截停，贴墙时不消耗冷却', () => {
    const map = emptyMap(256); map.blocked[50 * 256 + 52] = 1;
    const s = setup(map);
    expect(s.world.useSkill(s.id, 'dodge', 0, { x: 1, z: 0 })).toBe(true);
    s.advance(450); expect(s.p.x).toBeLessThan(52);
    s.p.x = 51.95;
    expect(s.world.useSkill(s.id, 'dodge', 9000, { x: 1, z: 0 })).toBe(false);
    expect(s.p.skillCooldowns.dodge).toBe(SKILLS.dodge.cooldownMs);
  });
  it('破甲在近战命中后施加给目标，同阵营不能命中，手枪不能激活', () => {
    const s = setup(); s.p.x = 51;
    expect(s.world.useSkill(s.id, 'armorBreak', 0)).toBe(true);
    s.world.setTarget(s.id, s.other); s.world.tick(50);
    expect(s.enemy.brokenArmorUntil).toBe(6050); expect(s.p.armorBreakUntil).toBeUndefined();
    expect(s.messages).toContainEqual(expect.objectContaining({ t: 'hit', skillFx: { armorBreak: true } }));
    const friend = s.world.join('友方', { send: () => {} }, 50, { x: 51, z: 51 }, undefined, {}, null,
      { characterId: 997, faction: 'stonewatch', appearance: defaultAppearance('male') });
    expect(s.world.setTarget(s.id, friend)).toBe(false);
    s.p.publishedEquipment = { mainHand: 'pistol_1' };
    expect(s.world.useSkill(s.id, 'armorBreak', 13000)).toBe(false);
  });
  it('震退伤害和位移由服务器结算，不能隔墙或在安全区施放', () => {
    const s = setup(); const hp = s.enemy.hp;
    s.world.setTarget(s.id, s.other);
    expect(s.world.useSkill(s.id, 'repel', 0)).toBe(true);
    expect(s.enemy.hp).toBeLessThan(hp); expect(s.enemy.motion?.to.x).toBeCloseTo(55);
    s.advance(300); expect(s.enemy.x).toBeCloseTo(55);
    s.p.x = 128; s.p.z = 128;
    expect(s.world.useSkill(s.id, 'repel', 19000)).toBe(false);
  });
  it('边界内返家怪可被震退重新拉入战斗，越界时拒绝且不消耗资源', () => {
    const inside = setup();
    const insideId = inside.world.spawnMonster(51, 50);
    const insideMonster = (inside.world as unknown as { monstersById: Map<number, Monster> }).monstersById.get(insideId)!;
    insideMonster.ai = 'return';
    insideMonster.homeX = insideMonster.x + MONSTER_LEASH_RADIUS;
    inside.world.setTarget(inside.id, insideId, 1);
    expect(inside.world.useSkill(inside.id, 'repel', 0)).toBe(true);
    expect(insideMonster.hp).toBeLessThan(insideMonster.maxHp);
    expect(insideMonster.ai).toBe('chase');

    const outside = setup();
    const outsideId = outside.world.spawnMonster(51, 50);
    const outsideMonster = (outside.world as unknown as { monstersById: Map<number, Monster> }).monstersById.get(outsideId)!;
    outsideMonster.ai = 'return';
    outsideMonster.homeX = outsideMonster.x + MONSTER_LEASH_RADIUS + 1;
    outside.world.setTarget(outside.id, outsideId, 1);
    expect(outside.world.useSkill(outside.id, 'repel', 0)).toBe(false);
    expect(outsideMonster.hp).toBe(outsideMonster.maxHp);
    expect(outside.world.getPlayer(outside.id)!.items.battle_sigil).toBe(50);
    expect(outside.p.skillCooldowns.repel).toBeUndefined();
    expect(outside.messages).toContainEqual({ t: 'targetCleared', id: outsideId, seq: 1, reason: 'evading' });
  });
  it('隔墙震退不扣徽记、不开始冷却，击退路线不进入安全区', () => {
    const map = emptyMap(256); map.blocked[50 * 256 + 51] = 1;
    const blocked = setup(map); blocked.world.setTarget(blocked.id, blocked.other);
    expect(blocked.world.useSkill(blocked.id, 'repel', 0)).toBe(false);
    expect(blocked.p.skillCooldowns.repel).toBeUndefined();
    expect(blocked.world.getPlayer(blocked.id)!.items.battle_sigil).toBe(50);
    const s = setup(); s.p.x = 111.5; s.p.z = 128; s.enemy.x = 113.3; s.enemy.z = 128;
    expect(s.world.inSafeZone(s.enemy.x, s.enemy.z)).toBe(false);
    s.world.setTarget(s.id, s.other); expect(s.world.useSkill(s.id, 'repel', 0)).toBe(true);
    for (let now = 50; now <= 300; now += 50) {
      s.world.tick(now); expect(s.world.inSafeZone(s.enemy.x, s.enemy.z)).toBe(false);
    }
    expect(s.enemy.x).toBeGreaterThan(113.3); expect(s.enemy.x).toBeLessThan(114);
  });
  it('破甲实际降低玩家减伤，过期后恢复原防护', () => {
    const normal = setup(), broken = setup(); normal.p.x = broken.p.x = 51;
    normal.world.setTarget(normal.id, normal.other); normal.world.tick(50);
    broken.world.useSkill(broken.id, 'armorBreak', 0); broken.world.setTarget(broken.id, broken.other); broken.world.tick(50);
    expect(broken.enemy.hp).toBeLessThan(normal.enemy.hp);
    broken.world.setTarget(broken.id, 0); broken.world.tick(6100);
    expect(broken.enemy.brokenArmorUntil).toBeUndefined();
    expect(broken.messages.some(m => m.t === 'effects' && m.id === broken.other && m.effects.length === 0)).toBe(true);
  });
  it('低等级不能提前解锁战技', () => {
    const locked = setup(); locked.p.level = 1;
    for (const skill of ['whirlwind', 'guard', 'armorBreak', 'repel', 'battleFury'] as const)
      expect(locked.world.useSkill(locked.id, skill, 0)).toBe(false);
    expect(locked.p.skillCooldowns).toEqual({});
  });
  it('巨龙免疫震退位移，但仍受到伤害', () => {
    const s = setup(generateMap(20261127)); const bossId = s.world.spawnWorldBoss()!, boss = s.world.getMonster(bossId)!;
    s.p.x = boss.x - 2; s.p.z = boss.z;
    s.world.setTarget(s.id, bossId);
    expect(s.world.useSkill(s.id, 'repel', 0)).toBe(true);
    expect(s.world.getMonster(bossId)!.hp).toBeLessThan(boss.maxHp);
    expect(s.messages.some(m => m.t === 'combatMotion' && m.id === bossId)).toBe(false);
  });
  it('重新进入世界保留冷却，断线翻滚结束之前不能移除实体', () => {
    const s = setup(); s.world.useSkill(s.id, 'dodge', 0, { x: 1, z: 0 }); s.world.disconnect(s.id);
    expect(s.world.canLeave(s.id, 10)).toBe(false);
    s.advance(450); s.world.leave(s.id);
    const next = s.world.join('技能试炼', { send: () => {} }, 500, { x: 50, z: 50 }, undefined, {}, null,
      { characterId: 999, faction: 'stonewatch', appearance: defaultAppearance('male'), xp: MAX_TOTAL_XP });
    expect(s.world.useSkill(next, 'dodge', 500, { x: 1, z: 0 })).toBe(false);
  });
});


it('跳跃腾空只躲避近战与震地，冷却由服务端控制', () => {
  const s = setup();
  const internals = s.world as unknown as { dealDamage(a: Character, t: Character, n: number, now: number, shot?: unknown, fx?: unknown, kind?: string): void };
  expect(s.world.useSkill(s.id, 'jump', 0, { x: 1, z: 0 })).toBe(true);
  expect(s.p.motion?.skill).toBe('jump');
  expect(s.world.useSkill(s.id, 'jump', 1, { x: 1, z: 0 })).toBe(false);
  internals.dealDamage(s.enemy, s.p, 10, 200);
  internals.dealDamage(s.enemy, s.p, 10, 200, undefined, {}, 'ground');
  expect(s.p.hp).toBe(50);
  internals.dealDamage(s.enemy, s.p, 10, 200, undefined, {}, 'ranged');
  internals.dealDamage(s.enemy, s.p, 10, 200, undefined, {}, 'breath');
  expect(s.p.hp).toBe(30);
  s.advance(850);
  expect(s.world.useSkill(s.id, 'jump', 999, { x: 1, z: 0 })).toBe(false);
  expect(s.messages.at(-1)).toEqual({ t: 'skillError', skill: 'jump', reason: 'cooldown' });
  expect(s.world.useSkill(s.id, 'jump', 1000, { x: 1, z: 0 })).toBe(true);
  expect(s.messages).toContainEqual(expect.objectContaining({ t: 'skillState', cooldowns: { jump: 2000 } }));
});

it('腾空躲开的近战不会消耗破甲，仍记录双方交战时间', () => {
  const s = setup();
  s.enemy.x = 51;
  expect(s.world.useSkill(s.other, 'jump', 0, { x: -1, z: 0 })).toBe(true);
  expect(s.world.useSkill(s.id, 'armorBreak', 0)).toBe(true);
  s.world.setTarget(s.id, s.other);
  const hp = s.enemy.hp;
  s.world.tick(200);
  expect(s.enemy.hp).toBe(hp);
  expect(s.enemy.brokenArmorUntil).toBeUndefined();
  expect(s.p.armorBreakUntil).toBeGreaterThan(200);
  expect(s.p.lastPvpAt).toBe(200);
  expect(s.enemy.lastPvpAt).toBe(200);
});


describe('跑跳和落地续行', () => {
  const east = { x: 1, z: 0 }, north = { x: 0, z: 1 };

  it.each([false, true])('站定起跳，包括刚提交寻路（%s），只按朝向短跳', pending => {
    const s = setup();
    if (pending) s.world.moveTo(s.id, 70, 50);
    expect(s.world.useSkill(s.id, 'jump', 0, north)).toBe(true);
    const { from, to } = s.p.motion!;
    expect(to.x).toBe(from.x);
    expect(to.z - from.z).toBeGreaterThan(JUMP_DISTANCE - .15);
    expect(to.z - from.z).toBeLessThanOrEqual(JUMP_DISTANCE);
    s.advance(900);
    expect(s.p.path).toBeNull();
  });

  it('跑跳沿权威路线的当前路段前进，墙前截断，仍须提供合法方向', () => {
    const map = emptyMap(256); map.blocked[50 * map.size + 53] = 1;
    const s = setup(map);
    s.world.moveTo(s.id, 52, 50); s.world.tick(50);
    expect(s.world.useSkill(s.id, 'jump', 50, { x: NaN, z: 0 })).toBe(false);
    expect(s.world.useSkill(s.id, 'jump', 50, north)).toBe(true);
    const { from, to } = s.p.motion!;
    expect(to.z).toBe(from.z);
    expect(to.x).toBeGreaterThan(52.8);
    expect(to.x).toBeLessThan(53);
  });

  it.each([0, 25])('落地帧只走余下的 %i 毫秒，连跳按 6 米位移且不重复计时', remainder => {
    const s = setup();
    s.world.moveTo(s.id, 80, 50);
    s.advance(100);
    const x = s.p.x, start = 100 + remainder;
    for (let i = 0; i < 2; i++) {
      const at = start + i * SKILLS.jump.cooldownMs;
      expect(s.world.useSkill(s.id, 'jump', at, north)).toBe(true);
      const { from, to, until } = s.p.motion!;
      expect(to.x - from.x).toBeCloseTo(RUNNING_JUMP_DISTANCE);
      expect(to.z).toBe(from.z);
      expect(s.world.moveTo(s.id, 80, 50, at + 10)).toBe(true);
      expect(s.p.pendingTarget).toBeNull();
      const landingTick = until + remainder;
      s.advance(landingTick, 150 + i * 1000);
      expect(s.p.x).toBeCloseTo(to.x + MOVE_SPEED * remainder / 1000);
      expect(s.p.moving).toBe(true);
      s.advance(1100 + i * 1000, landingTick + 50);
    }
    // 跳跃请求在 tick 之间到达。未到下一步进的时间不能另外再算一次。
    expect(s.p.x - x).toBeCloseTo(2 * RUNNING_JUMP_DISTANCE + MOVE_SPEED * (.4 - 2 * remainder / 1000));
  });

  it('空中多次改点只执行最后一个合法点，从落点寻路', () => {
    const s = setup();
    s.world.useSkill(s.id, 'jump', 0, east);
    const landing = s.p.motion!.to;
    expect(s.world.moveTo(s.id, 62, 50)).toBe(true);
    expect(s.world.moveTo(s.id, landing.x, 55)).toBe(true);
    expect(s.world.moveTo(s.id, 220, 50)).toBe(false);
    s.advance(750);
    expect(s.p.path).toBeNull();
    expect(s.p.z).toBe(50);
    s.advance(1800, 800);
    expect(s.p.x).toBeCloseTo(landing.x);
    expect(s.p.z).toBe(55);
  });

  it('空中移动的距离限制从权威落点计算', () => {
    const s = setup();
    s.world.useSkill(s.id, 'jump', 0, north);
    const landing = s.p.motion!.to;
    expect(s.world.moveTo(s.id, landing.x, landing.z + MAX_MOVE_DISTANCE - .1)).toBe(true);
    expect(s.world.moveTo(s.id, landing.x, landing.z + MAX_MOVE_DISTANCE + .1)).toBe(false);
    s.advance(850);
    expect(s.p.path?.at(-1)?.z).toBeCloseTo(landing.z + MAX_MOVE_DISTANCE - .1);
  });

  it.each([false, true])('选敌指令迟于落地到达，只取消这次跳跃的续跑（落地后已另行改点 %s）', redirected => {
    const s = setup();
    s.world.useSkill(s.id, 'jump', 0, east);
    s.world.moveTo(s.id, 65, 50);
    s.advance(850);
    expect(s.p.moving).toBe(true);
    const stopped = { x: s.p.x, z: s.p.z };
    if (redirected) s.world.moveTo(s.id, stopped.x, 58);
    s.world.setTarget(s.id, 0, 1, !redirected);
    s.advance(1050, 900);
    expect(s.p.x).toBe(stopped.x);
    if (redirected) expect(s.p.z).toBeGreaterThan(stopped.z);
    else expect(s.p.z).toBe(stopped.z);
    expect(s.p.moving).toBe(redirected);
  });

  it.each(['选敌', '查看队友', '断线', '倒地'] as const)('%s 后落地不会再走旧路线', reason => {
    const s = setup();
    s.world.useSkill(s.id, 'jump', 0, east);
    const landing = s.p.motion!.to;
    s.world.moveTo(s.id, 65, 50);
    if (reason === '选敌') s.world.setTarget(s.id, s.other, 1, true);
    if (reason === '查看队友') s.world.setTarget(s.id, 0, 1, true);
    if (reason === '断线') {
      s.world.disconnect(s.id);
      expect(s.world.moveTo(s.id, 65, 50)).toBe(false);
    }
    if (reason === '倒地') { s.p.hp = 1; s.damage(25); }
    s.advance(1000);
    expect(s.p.landingMoveTarget).toBeUndefined();
    expect(s.p.path).toBeNull();
    if (reason !== '倒地') expect(s.p.x).toBeCloseTo(landing.x);
    else expect(s.p.dead).toBe(true);
  });

  it('普通地面改点与查看队友先于落地 tick 到达，仍从落点前往新地点', () => {
    const s = setup();
    s.world.useSkill(s.id, 'jump', 0, east);
    const { to, until } = s.p.motion!;
    s.advance(until - 50);
    s.world.moveTo(s.id, to.x, 58, until);
    s.world.setTarget(s.id, 0, 1);
    s.advance(until + 1500, until);
    expect(s.p).toMatchObject({ x: to.x, z: 58, moving: false });
  });
});
