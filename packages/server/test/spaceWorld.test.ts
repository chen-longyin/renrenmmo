import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { decodeSnapshot, isWalkable, parseSpace, Pathfinder, spatialMap } from '@mmo/shared';
import { SnapshotPlanner } from '../src/snapshots';
import { World } from '../src/world';
import type { WorldCompute } from '../src/compute';
import { AoiGrid } from '../src/aoi';

const s = parseSpace(readFileSync(new URL('../../../docs/space.example.json', import.meta.url), 'utf8'));
const map = spatialMap(20261127, s);
const at = { x: 14074, z: -70 };

it('服务端拒绝越界、超距和水中目标，闪避、跳跃与狼均不能穿河', () => {
  for (const skill of ['jump', 'dodge'] as const) {
    const w = new World(map);
    const id = w.join('A', { send() {} }, 0, at);
    expect(w.moveTo(id, 14080, -70)).toBe(false);
    expect(w.moveTo(id, 16001, -70)).toBe(false);
    expect(w.moveTo(id, 14074, NaN)).toBe(false);
    expect(() => w.spawnMonster(14080, -70)).toThrow();
    const wolf = w.spawnMonster(14084, -70);
    expect(w.useSkill(id, skill, 100, { x: 1, z: 0 })).toBe(true);
    for (let i = 1; i <= 30; i++) {
      w.tick(100 + i * 50);
      const p = w.getVitals(id)!, m = w.getMonster(wolf)!;
      expect(p.x).toBeLessThan(14077);
      expect(isWalkable(map, m.x, m.z)).toBe(true);
    }
  }
});

it('掉头后丢弃迟到结果，不采用失效穿墙折线', () => {
  const replies: ((bad?: boolean) => void)[] = [];
  const finder = new Pathfinder(map);
  const compute: WorldCompute = {
    pathCapacity: 8, hasPaths: true,
    submit(jobs, done) {
      replies.push(bad => done(jobs, jobs.map(j => ({ ...j, path: bad ? [j.from, j.to]
        : finder.findPath(j.from.x, j.from.z, j.to.x, j.to.z) }))));
    },
  };
  const w = new World(map, Math.random, undefined, compute);
  const id = w.join('A', { send() {} }, 0, at);
  w.moveTo(id, 14086, -70); w.tick(200);
  w.moveTo(id, 14085, -71); w.tick(400);
  expect(replies).toHaveLength(2);
  replies[1](true); replies[0]();
  w.tick(500);
  expect(w.getVitals(id)).toMatchObject(at);
  w.moveTo(id, 14086, -70); w.tick(700);
  w.moveTo(id, 14069, -70); w.tick(900);
  replies[2]();
  for (let i = 1; i <= 30; i++) w.tick(900 + i * 50);
  expect(w.getVitals(id)).toMatchObject({ x: 14069, z: -70 });
});

it('非方形视野按原点分格，远端同步不截断，过期线程结果触发宽关键帧修复', () => {
  const g = new AoiGrid(map.size, 32, s.bounds);
  expect(g.rows).toBe(24);
  expect(g.neighbors(g.cellAt(-900, -300))).not.toContain(g.cellAt(-900, -50));
  const frames: Uint8Array[] = [];
  let late: (() => void) | undefined;
  const planner = new SnapshotPlanner();
  const w = new World(map, Math.random, undefined, {
    hasPaths: false, pathCapacity: 0, submit() {},
    sync: { status: 'idle', run(input, done) { late = () => done(planner.build(input)); } },
  });
  const id = w.join('A', { send() {}, sendSnapshot(bytes) { frames.push(bytes); return true; } }, 0, at);
  const id2 = w.join('B', { send() {} }, 0, { x: 14086, z: -64 });
  w.requestKeyframe(id);
  w.tick(50); w.tick(100);
  w.requestKeyframe(id);
  late!();
  expect(w.syncStats.repairedFrames).toBeGreaterThan(0);
  const frame = decodeSnapshot(frames[0], 4)!;
  expect(frame.base).toBe(0);
  expect(frame.entities.find(e => e[0] === id2)?.slice(1, 3)).toEqual([14086, -64]);
});
