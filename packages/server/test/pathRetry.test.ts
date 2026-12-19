import { describe, expect, it } from 'vitest';
import { emptyMap, MOVE_SPEED, Pathfinder, TICK_MS } from '@mmo/shared';
import type { WorldCompute } from '../src/compute';
import { World } from '../src/world';

function turnAtWall() {
  const map = emptyMap(128);
  map.blocked[60 * map.size + 60] = 1;
  const finder = new Pathfinder(map);
  const replies: (() => void)[] = [];
  const pool: WorldCompute = {
    hasPaths: true, pathCapacity: 1,
    submit(jobs, done) {
      const results = jobs.map(job => ({ ...job,
        path: finder.findPath(job.from.x, job.from.z, job.to.x, job.to.z),
      }));
      replies.push(() => done(jobs, results));
    },
  };
  const world = new World(map, () => .5, undefined, pool);
  const id = world.join('拐角', { send() {} }, 0, { x: 59.5, z: 57.5 });
  const position = () => world.getVitals(id)!;
  world.moveTo(id, 67.5, 57.5, 0);
  world.tick(50);
  world.tick(100);
  world.moveTo(id, 58.5, 67.5, 149);
  world.tick(150);
  // 等待首次结果时仍可沿旧路向东走。走过这一小段后，通向首个拐点的路被墙挡住。
  expect(position().x).toBeCloseTo(59.5 + .15 * MOVE_SPEED, 8);
  expect(replies).toHaveLength(1);
  return { world, id, position, replies };
}

describe('行进中点地改变绕墙目标', () => {
  it('首段失效后固定重算起点，等待额度和后台结果时都不沿旧路走', () => {
    const { world, position, replies } = turnAtWall();
    const x = position().x;
    replies[0]();
    world.tick(200);
    expect(replies).toHaveLength(1);
    expect(position().x).toBe(x);
    world.tick(250);
    expect(replies).toHaveLength(2);
    world.tick(300);
    expect(position()).toMatchObject({ x, z: 57.5 });
    replies[1]();
    for (let t = 350; t <= 3000; t += TICK_MS) {
      const { x, z } = position();
      world.tick(t);
      const p = position();
      expect(Math.hypot(p.x - x, p.z - z)).toBeLessThanOrEqual(MOVE_SPEED * TICK_MS / 1000 + 1e-8);
      expect(Math.floor(p.x) === 60 && Math.floor(p.z) === 60).toBe(false);
    }
    expect(replies).toHaveLength(2);
    expect(position()).toMatchObject({ x: 58.5, z: 67.5 });
  });

  it.each(['停步', '改点'])('重算期间%s后，迟到的路径不能接管角色', action => {
    const { world, id, position, replies } = turnAtWall();
    replies[0]();
    world.tick(200);
    world.tick(250);
    const to = action === '改点' ? 62.5 : position().x;
    if (action === '改点') world.moveTo(id, to, 57.5, 260);
    else world.setTarget(id, 0, 4, true, false, 260);
    replies[1]();
    for (let t = 300; t <= 1000; t += TICK_MS) world.tick(t);
    expect(position()).toMatchObject({ x: to, z: 57.5 });
  });
});
