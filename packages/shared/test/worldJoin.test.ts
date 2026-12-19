import { expect, it } from 'vitest';
import { decodeClientMsg, MAP_LAYOUT_VERSION } from '../src';

it('入场消息只接受有限长度的世界绑定并保留原版消息', () => {
  const join = { t: 'join', token: 'abc', mapVersion: MAP_LAYOUT_VERSION };
  const read = (world?: unknown) => decodeClientMsg(JSON.stringify({ ...join, world }));
  expect(read()).toEqual(join);
  expect(read('v1.brook')).toEqual({ ...join, world: 'v1.brook' });
  for (const x of [false, 2, {}, [], null, '', '../', 'a'.repeat(225)]) expect(read(x)).toBeNull();
});
