import { expect, it } from 'vitest';
import { decodeClientMsg, decodeSnapshot, encodeSnapshot, mulberry32 } from '../src';
import type { SnapshotFrame } from '../src';

const golden: SnapshotFrame = { seq: 1, base: 0, time: 1,
  entities: [[1, 1310.70, 0.02, 1, 110000]] };

it('旧河谷黄金帧保持小端、原长度和每个字节', () => {
  expect([...encodeSnapshot(golden)]).toEqual([
    0x53, 3, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 240, 63,
    1, 0, 0, 0, 255, 255, 1, 0, 1, 176, 173, 1, 0,
  ]);
});

it.each([3, 4] as const)('v%d 十万点往返、关键帧和增量帧每轴误差最多一厘米', version => {
  const r = mulberry32(20261127);
  let max = 0;
  for (let seq = 1; seq <= 1000; seq++) {
    const next = () => version === 3 ? r() * 1310.7 : (r() - 0.5) * 48000;
    const entities: SnapshotFrame['entities'] = Array.from({ length: 100 },
      (_, i) => [i + 1, next(), next(), 1, 110000]);
    const bytes = encodeSnapshot({ seq, time: seq, base: seq % 20 ? seq - 1 : 0, entities }, version);
    const out = decodeSnapshot(bytes, version)!;
    if (!out || out.entities.length !== 100 || bytes.length !== (version === 3 ? 1320 : 1720)) throw Error('frame');
    for (const [id, x, z, , hp] of out.entities) {
      if (hp !== 110000) throw Error('hp');
      max = Math.max(max, Math.abs(x - entities[id - 1][1]), Math.abs(z - entities[id - 1][2]));
    }
  }
  expect(max).toBeLessThanOrEqual(.010000001);
});

it('溢出拒绝，宽格式支持负值、极限、旧上限两侧、错帧和坏实体', () => {
  const encode = (x: number, version: 3 | 4) =>
    encodeSnapshot({ ...golden, entities: [[2, x, 1, 1, 110000]] }, version);
  for (const x of [NaN, Infinity, -Infinity, -2147483649 / 50, 2147483648 / 50]) {
    expect(() => encode(x, 4)).toThrow();
    expect(() => encode(x, 3)).toThrow();
  }
  for (const x of [-2147483648 / 50, -0.02, 1310.72, 14000.5, 2147483647 / 50]) {
    expect(() => encode(x, 3)).toThrow();
    const bytes = encode(x, 4);
    expect(decodeSnapshot(bytes, 4)?.entities[0]).toEqual([2, x, 1, 1, 110000]);
    expect(decodeSnapshot(bytes)).toBeNull();
    expect(decodeSnapshot(bytes.slice(1), 4)).toBeNull();
    bytes[32] = 3;
    expect(decodeSnapshot(bytes, 4)).toBeNull();
    bytes[32] = 1;
    bytes[20] = 0;
    expect(decodeSnapshot(bytes, 4)).toBeNull();
  }
  expect(decodeSnapshot(encode(1310.7, 3), 4)).toBeNull();
});

it('仅命名世界能声明支持宽坐标，不能猜测未知版本', () => {
  const join = { t: 'join', token: 'a'.repeat(64), mapVersion: 15, snapshot: 4 };
  expect(decodeClientMsg(JSON.stringify(join))).toBeNull();
  expect(decodeClientMsg(JSON.stringify({ ...join, world: 'v1.test', snapshot: 5 }))).toBeNull();
  expect(decodeClientMsg(JSON.stringify({ ...join, world: 'v1.test' }))).toMatchObject(join);
});
