import { expect, it } from 'vitest';
import { decodeSnapshot } from '@mmo/shared';
import { SnapshotPlanner, type SyncInput } from '../src/snapshots';

it('近邻增量、丢帧后的完整帧和视野退出使用相同的宽坐标', () => {
  const planner = new SnapshotPlanner();
  const input: SyncInput = {
    seq: 1, time: 0, cols: 800, snapshot: 4,
    actors: [{ cell: 437, player: true, snap: [1, 14015.98, -4, 0, 100],
      viewer: { revision: 1, base: 0, target: 0, attacker: 0 } },
    { cell: 438, player: true, snap: [2, 14016, -3, 1, 100] },
    { cell: 438, player: false, snap: [3, 14018, -3, 1, 110000] }],
  };
  function read(seq: number, base: number) {
    input.seq = seq;
    input.actors[0].viewer!.base = base;
    const batch = planner.build(input);
    return decodeSnapshot(batch.bytes, 4)!;
  }
  expect(read(1, 0).entities).toEqual(input.actors.map(a => a.snap));
  expect(read(2, 1).entities).toHaveLength(1);
  expect(read(3, 1).entities).toHaveLength(3);
  input.actors[1].cell = 440;
  expect(read(4, 0).entities.map(e => e[0])).toEqual([1, 3]);
});
