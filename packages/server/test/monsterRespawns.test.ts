import { describe, expect, it, vi } from 'vitest';
import {
  defaultAppearance, emptyMap, generateMap, MAX_MONSTER_RESPAWN_CHECKS_PER_TICK, MONSTER_COUNT,
  MONSTER_AMBIENT, MONSTER_CORPSE_MS, MONSTER_RESPAWN_CANDIDATES, MONSTER_RESPAWN_MIN_MS,
  MONSTER_RESPAWN_MAX_MS, MONSTER_RESPAWN_RETRY_MS, mulberry32, Pathfinder, TICK_MS, totalXpForLevel, villagePositions,
} from '@mmo/shared';
import type { Point, ServerMsg } from '@mmo/shared';
import type { Monster } from '../src/entity';
import { MonsterAi } from '../src/monsterAi';
import type { AiHost } from '../src/monsterAi';
import { MonsterRespawns, monsterRespawnDelay } from '../src/monsterRespawns';
import { World } from '../src/world';

function monster(id = 1, points: readonly Point[] = [{ x: 80.5, z: 40.5 }]): Monster {
  return {
    kind: 'monster', id, name: '灰脊狼', monsterKind: 'wolf', level: 1,
    x: 40.5, z: 40.5, homeX: 40.5, homeZ: 40.5, habitat: { id: '测试栖息地', points },
    path: null, pathIndex: 0, maxHp: 60, hp: 0, attackDamage: 8, attackIntervalMs: 1500,
    moveSpeed: 3.5, aggroRadius: 8, stopDistance: 1.2, combatRadius: 0, separationRadius: .45,
    contributions: new Map(), bossCast: null, nextBossSkillAt: 0, nextBossSkill: 'breath',
    threat: new Map(), lastAttacked: new Map(), threatSwitchAt: 0, tauntUntil: 0, tauntBy: null,
    moving: false, dead: true, targetId: 0, nextAttackAt: 0, respawnAt: 0, ai: 'idle',
    inWorld: true, nextThinkAt: 0, nextPathAt: 0, chaseX: 40.5, chaseZ: 40.5, hideAt: 0,
  };
}

function host(): AiHost {
  return {
    pathfinder: new Pathfinder(emptyMap(256)), playersNear: () => [], findPlayer: () => undefined,
    inSafeZone: () => false, dealDamage() {}, healed() {}, moved() {},
    hide: vi.fn(m => { m.inWorld = false; }), show: vi.fn(m => { m.inWorld = true; }),
    canRespawn: vi.fn(() => true), targetChanged() {},
  };
}

const silent = { send() {} };
const profile = { characterId: 1, faction: 'stonewatch' as const, appearance: defaultAppearance('male'), xp: totalXpForLevel(20),
  equipment: { mainHand: 'blade_5', offHand: 'shield_3', head: 'plate_head_2', chest: 'plate_chest_2',
    hands: 'plate_hands_2', legs: 'plate_legs_2', feet: 'plate_feet_2' } as const };

function kill(world: World, id: number, from = 0): number {
  const point = world.getMonster(id)!;
  const player = world.join('重生验收', silent, from, point, undefined, {}, 'blade_5', profile);
  world.setTarget(player, id);
  let now = from;
  while (!world.getMonster(id)!.dead && now < from + 15_000) world.tick(now += TICK_MS);
  expect(world.getMonster(id)!.dead, `击杀失败：怪物 ${id} ${point.monsterKind} ${point.level} 级在 ${point.x},${point.z}；剩余 ${world.getMonster(id)!.hp} HP`).toBe(true);
  world.leave(player);
  return now;
}

describe('普通怪物重生调度', () => {
  it('等待时间覆盖 60–90 秒边界，并且尸体时间包含在死亡计时中', () => {
    expect(monsterRespawnDelay(0)).toBe(MONSTER_RESPAWN_MIN_MS);
    expect(monsterRespawnDelay(1 - Number.EPSILON)).toBe(MONSTER_RESPAWN_MAX_MS);
    const h = host(), ai = new MonsterAi(h, 42), m = monster();
    ai.onDeath(m, 1000);
    const deadline = m.respawnAt;
    expect(deadline).toBeGreaterThanOrEqual(1000 + MONSTER_RESPAWN_MIN_MS);
    expect(deadline).toBeLessThanOrEqual(1000 + MONSTER_RESPAWN_MAX_MS);
    ai.update([m], 1000 + MONSTER_CORPSE_MS - 1);
    expect(m.inWorld).toBe(true);
    ai.update([m], 1000 + MONSTER_CORPSE_MS);
    expect(m.inWorld).toBe(false);
    ai.update([m], deadline - 1);
    expect(h.canRespawn).not.toHaveBeenCalled();
    ai.update([m], deadline);
    expect(m).toMatchObject({ x: 80.5, z: 40.5, homeX: 80.5, homeZ: 40.5, hp: 60, dead: false, inWorld: true });
    expect(h.hide).toHaveBeenCalledTimes(1);
    expect(h.show).toHaveBeenCalledTimes(1);
  });

  it('拥挤时每秒重试，保留原到期时间，空出位置才清理状态并进场', () => {
    const h = host(), ai = new MonsterAi(h, 3), m = monster();
    let occupied = true;
    h.canRespawn = vi.fn(() => !occupied);
    ai.onDeath(m, 0);
    const deadline = m.respawnAt;
    m.contributions.set(9, { damage: 60, lastAt: 0 });
    m.nextAttackAt = m.nextPathAt = deadline + 99999;
    ai.update([m], deadline);
    expect(m).toMatchObject({ dead: true, hp: 0, inWorld: false, respawnAt: deadline });
    occupied = false;
    ai.update([m], deadline + MONSTER_RESPAWN_RETRY_MS - 1);
    expect(h.canRespawn).toHaveBeenCalledTimes(1);
    expect(h.show).not.toHaveBeenCalled();
    ai.update([m], deadline + MONSTER_RESPAWN_RETRY_MS);
    expect(m).toMatchObject({ dead: false, hp: 60, nextAttackAt: 0, nextPathAt: 0, targetId: 0, path: null, pathIndex: 0 });
    expect(m.contributions.size).toBe(0);
    expect(h.show).toHaveBeenCalledTimes(1);
  });

  it('初始驻点是唯一候选或没有候选时保持离场，不退回原地强制刷新', () => {
    for (const points of [[], [{ x: 40.5, z: 40.5 }]]) {
      const m = monster(1, points), h = host(), ai = new MonsterAi(h);
      ai.onDeath(m, 0);
      for (let now = MONSTER_RESPAWN_MAX_MS; now < 120_000; now += MONSTER_RESPAWN_RETRY_MS) ai.update([m], now);
      expect(m).toMatchObject({ dead: true, inWorld: false, hp: 0 });
      expect(h.show).not.toHaveBeenCalled();
    }
  });

  it('全图怪物同时到期时受每只及每 tick 预算约束，轮转覆盖队尾', () => {
    const scheduler = new MonsterRespawns(7);
    const points = Array.from({ length: 100 }, (_, i) => ({ x: 80.5 + i, z: 40.5 }));
    const monsters = Array.from({ length: MONSTER_COUNT }, (_, i) => monster(i + 1, points));
    const visited = new Set<number>();
    for (const m of monsters) scheduler.onDeath(m, 0);
    const spawn = vi.fn();
    const perTick = Math.floor(MAX_MONSTER_RESPAWN_CHECKS_PER_TICK / MONSTER_RESPAWN_CANDIDATES);
    for (let tick = 0; tick < Math.ceil(MONSTER_COUNT / perTick); tick++) {
      const now = MONSTER_RESPAWN_MAX_MS + tick * TICK_MS;
      const checks = new Map<number, number>();
      scheduler.update(monsters, now, m => {
        visited.add(m.id); checks.set(m.id, (checks.get(m.id) ?? 0) + 1); return false;
      }, spawn);
      expect([...checks.values()].reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(MAX_MONSTER_RESPAWN_CHECKS_PER_TICK);
      expect([...checks.values()].every(n => n <= MONSTER_RESPAWN_CANDIDATES)).toBe(true);
    }
    expect(visited.size).toBe(MONSTER_COUNT);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('失败后向后遍历候选，不被前一批拥挤点困住；重试不改变下一轮冷却随机数', () => {
    const points = Array.from({ length: 100 }, (_, i) => ({ x: 80.5 + i, z: 40.5 }));
    const m = monster(11, points), other = monster(11, points);
    const scheduler = new MonsterRespawns(23), control = new MonsterRespawns(23);
    scheduler.onDeath(m, 0); control.onDeath(other, 0);
    const seen = new Set<Point>();
    for (let attempt = 0; attempt < 4; attempt++) scheduler.update([m], MONSTER_RESPAWN_MAX_MS + attempt * MONSTER_RESPAWN_RETRY_MS,
      (_, p) => { seen.add(p); return false; }, () => {});
    expect(seen.size).toBe(100);
    scheduler.onDeath(m, 120_000); control.onDeath(other, 120_000);
    expect(m.respawnAt).toBe(other.respawnAt);
  });

  it('巨龙不再由怪物 AI 重生：固定钟点刷新由世界调度，尸体照常隐藏', () => {
    const m: Monster = { ...monster(), monsterKind: 'ancientDragon', habitat: null };
    const h = host(), ai = new MonsterAi(h);
    h.canRespawn = vi.fn(() => false);
    ai.onDeath(m, 1000);
    expect(m.respawnAt).toBe(Infinity);
    m.respawnAt = 0;
    ai.update([m], 700_000);
    expect(m.dead).toBe(true);
    expect(h.canRespawn).not.toHaveBeenCalled();
    expect(h.show).not.toHaveBeenCalled();
  });
});

describe('重生与世界状态', () => {
  it.each([20261127, 42, 20261203])('种子 %i 连续三十轮分批击杀后，无人区都能恢复满额', seed => {
    // 固定词条与暴击：随机击杀时刻会改变后续巡逻轨迹，干扰重生调度的回归检查。
    const world = new World(generateMap(seed), () => .9, undefined, undefined, () => .9, () => .9, () => .9);
    world.spawnMonsters(MONSTER_COUNT);
    world.spawnWorldBoss();
    const monsters = world['monsters'].filter(m => m.monsterKind !== 'ancientDragon');
    expect(monsters).toHaveLength(MONSTER_COUNT);
    const candidates = monsters.filter(m => m.habitat!.starterVillage ||
      (m.monsterKind === 'ghost' && m.level <= 20));
    const random = mulberry32(seed ^ 31);
    let now = 0;
    const advance = (ms: number) => {
      const until = now + ms;
      while (now < until) world.tick(now += TICK_MS);
    };
    for (let wave = 1; wave <= 30; wave++) {
      // 先让幸存者闲逛，再真实击杀一批，覆盖全灭夹具无法触发的当前位置占位。
      const observers = villagePositions(world.map.size).map((v, i) =>
        world.join(`巡游验收${i}`, silent, now, { x: v.x + .5, z: v.z + .5 }));
      advance(30_000);
      for (const id of observers) world.leave(id);
      advance(20_000);
      const chosen = new Set<Monster>();
      while (chosen.size < 10) chosen.add(candidates[Math.floor(random() * candidates.length)]);
      for (const m of chosen) now = kill(world, m.id, now);
      const until = now + 450_000;
      while (monsters.some(m => m.dead) && now < until) world.tick(now += TICK_MS);
      expect(world.playerCount).toBe(0);
      expect(monsters.filter(m => m.dead).map(m => m.id), `第 ${wave} 轮存在无法重生的怪物`).toEqual([]);
    }
  }, 30_000);

  it.each([20261127, 20261201, 1, 42, 20261203])('种子 %i 连续六轮全灭后都能恢复满额，不抢占等待者的驻点', seed => {
    const world = new World(generateMap(seed), () => .9);
    world.spawnMonsters(MONSTER_COUNT);
    const monsters = world['monsters'];
    const habitats = monsters.map(m => m.habitat);
    let now = 0;
    for (let life = 0; life < 6; life++) {
      // 批量死亡夹具隔离攻击与掉落，只验收真实世界的选点、空间索引和重生调度。
      for (const m of monsters) { m.dead = true; m.hp = 0; world['ai'].onDeath(m, now); }
      const limit = now + 400_000;
      while (world.monsterCount < MONSTER_COUNT && now < limit) world.tick(now += TICK_MS);
      expect(world.monsterCount, `第 ${life + 1} 轮恢复失败`).toBe(MONSTER_COUNT);
      for (const [i, m] of monsters.entries()) {
        expect(m.habitat).toBe(habitats[i]);
        expect(m.habitat!.points).toContainEqual({ x: m.homeX, z: m.homeZ });
      }
    }
  }, 15_000);

  it('从候选位置检查玩家，1000 人时也不使用最多 96 人的观察者名单', () => {
    const world = new World(emptyMap(256), () => .9);
    const point = { x: 180.5, z: 40.5 };
    const id = world.spawnMonster(40.5, 40.5, 'wolf', 1, { id: '避让验收', points: [point] });
    const diedAt = kill(world, id), deadline = world.getMonster(id)!.respawnAt;
    const players = Array.from({ length: 999 }, (_, i) => world.join(`观察者${i}`, silent, diedAt, { x: 220.5, z: 40.5 }));
    const blocker = world.join('候选点玩家', silent, diedAt, { x: point.x + 11.9, z: point.z });
    world.tick(deadline);
    expect(world.getMonster(id)).toMatchObject({ dead: true, inWorld: false, respawnAt: deadline });
    world.leave(blocker);
    world.tick(deadline + MONSTER_RESPAWN_RETRY_MS);
    expect(world.getMonster(id)).toMatchObject({ ...point, dead: false, inWorld: true });
    for (const player of players) world.leave(player);
  });

  it.each([false, true])('新手与高级怪双向保留 12 米驻点间距（新手重生=%s）', starterRespawning => {
    const world = new World(emptyMap(256), () => .9);
    const point = { x: 80.5, z: 40.5 };
    const starterHabitat = { id: '新手', starterVillage: 'stonewatch' as const, points: [point] };
    const wildHabitat = { id: '野外', points: [point] };
    const id = world.spawnMonster(40.5, 40.5, starterRespawning ? 'wolf' : 'mushroom', starterRespawning ? 1 : 7,
      starterRespawning ? starterHabitat : wildHabitat);
    const other = world.spawnMonster(point.x + 11, point.z, starterRespawning ? 'mushroom' : 'wolf', starterRespawning ? 7 : 1,
      { ...(starterRespawning ? wildHabitat : starterHabitat), points: [] });
    let now = kill(world, id);
    now = kill(world, other, now);
    const deadline = world.getMonster(id)!.respawnAt;
    world.tick(deadline);
    expect(world.getMonster(id)).toMatchObject({ dead: true, inWorld: false });
    expect(world.getMonster(other)!.homeX).toBe(point.x + 11);
  });

  it('两只同 tick 重生时，第一只的新驻点会立即阻挡后一只', () => {
    const world = new World(emptyMap(256), () => .9), point = { x: 100.5, z: 40.5 };
    const habitat = { id: '共享位置', points: [point] };
    const first = world.spawnMonster(40.5, 40.5, 'wolf', 1, habitat);
    const second = world.spawnMonster(60.5, 40.5, 'wolf', 1, habitat);
    const now = kill(world, second, kill(world, first));
    world.tick(now + MONSTER_RESPAWN_MAX_MS);
    expect([first, second].filter(id => !world.getMonster(id)!.dead)).toHaveLength(1);
    expect([first, second].filter(id => world.getMonster(id)!.dead)).toHaveLength(1);
  });

  it('旧观察者收到尸体离场，新观察者先收到 enter 再收到引用该编号的快照', () => {
    const world = new World(emptyMap(256), () => .9);
    const point = { x: 139.5, z: 40.5 }, oldMessages: ServerMsg[] = [], newMessages: ServerMsg[] = [];
    const id = world.spawnMonster(64.5, 40.5, 'wolf', 1, { id: '跨视野', points: [point] });
    world.join('原位置观察者', { send: m => oldMessages.push(m) }, 0, { x: 48.5, z: 40.5 });
    world.join('新位置观察者', { send: m => newMessages.push(m) }, 0, { x: 155.5, z: 40.5 });
    const now = kill(world, id);
    world.tick(now + MONSTER_CORPSE_MS);
    expect(oldMessages.some(m => m.t === 'leave' && m.ids.includes(id))).toBe(true);
    expect(newMessages.some(m => m.t === 'enter' && m.entities.some(e => e.id === id))).toBe(false);
    const deadline = world.getMonster(id)!.respawnAt;
    world.tick(deadline); world.tick(deadline + TICK_MS);
    const enter = newMessages.findIndex(m => m.t === 'enter' && m.entities.some(e => e.id === id && e.x === point.x && e.z === point.z));
    const snap = newMessages.findIndex(m => m.t === 'snap' && m.entities.some(e => e[0] === id));
    expect(enter).toBeGreaterThanOrEqual(0);
    expect(snap).toBeGreaterThan(enter);
    expect(oldMessages.filter(m => m.t === 'enter').flatMap(m => m.entities).filter(e => e.id === id)).toHaveLength(1);
  });

  it.each(['wolf', 'demon'] as const)('%s 的闲逛、巡逻和脱战返回跟随新驻点，连续重生不改变栖息地', kind => {
    const world = new World(emptyMap(256), () => .9);
    const points = [{ x: 40.5, z: 40.5 }, { x: 100.5, z: 40.5 }];
    const id = world.spawnMonster(points[0].x, points[0].z, kind, 1, { id: '固定栖息地', points });
    let now = 0;
    for (let life = 0; life < 3; life++) {
      const previous = world.getMonster(id)!;
      now = kill(world, id, now);
      now = world.getMonster(id)!.respawnAt;
      world.tick(now);
      const home = world.getMonster(id)!;
      expect(home).toMatchObject({ dead: false, habitatId: '固定栖息地' });
      expect(points).toContainEqual({ x: home.x, z: home.z });
      expect(home.x).not.toBe(previous.homeX);
      const observer = world.join('日常活动观察者', silent, now, { x: home.x + 20, z: home.z });
      let moved = false;
      const until = now + 25_000;
      for (; now <= until; now += TICK_MS) {
        world.tick(now);
        const m = world.getMonster(id)!;
        const d = Math.hypot(m.x - home.x, m.z - home.z);
        expect(d).toBeLessThanOrEqual(MONSTER_AMBIENT[kind].radius + 1e-6);
        moved ||= d > .5;
      }
      expect(moved).toBe(true);
      world.leave(observer);
      const m = world.getMonster(id)!;
      const bait = world.join('追击验收', silent, now, { x: m.x + 5, z: m.z });
      for (let i = 0; i < 15; i++) world.tick(now += TICK_MS);
      expect(world.getMonster(id)!.ai).toBe('chase');
      world.leave(bait);
      for (let i = 0; i < 100; i++) world.tick(now += TICK_MS);
      const returned = world.getMonster(id)!;
      expect(returned.ai).toBe('idle');
      expect(Math.hypot(returned.x - home.x, returned.z - home.z)).toBeLessThan(.6);
    }
  });
});
