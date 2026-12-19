import { expect, it } from 'vitest';
import { parseSpace, validSpaceRoute } from '../src';
import example from '../../../docs/space.example.json';

it('空间路径必须与请求端点完全匹配，逐段通过复核且受长度上限约束', () => {
  const s = parseSpace(JSON.stringify(example));
  const from = { x: 14076, z: -64 }, to = { x: 14085, z: -64 };
  expect(validSpaceRoute(s, [from, to], from, to)).toBe(true);
  expect(validSpaceRoute(s, [from], from, to)).toBe(false);
  expect(validSpaceRoute(s, [from, to], from, { ...to, x: to.x + .01 })).toBe(false);
  expect(validSpaceRoute(s, [from, { x: 14080, z: -72 }, to], from, to)).toBe(false);
  expect(validSpaceRoute(s, [...Array(258).fill(from), to], from, to)).toBe(false);
});
