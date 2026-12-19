import { expect, it, vi } from 'vitest';
import { firstHitRecorder } from '../src/world-extension/firstHit';

it('无可保存状态或入队失败时不消耗首击，成功后同一在线实例仅入队一次', () => {
  const player = { id: 51, characterId: 9 };
  const save = vi.fn().mockImplementationOnce(() => { throw new Error('queue'); });
  const snapshot = vi.fn().mockReturnValueOnce(undefined).mockReturnValue({ hp: 93 });
  const accept = firstHitRecorder(snapshot, save);
  accept(player);
  expect(save).not.toHaveBeenCalled();
  expect(() => accept(player)).toThrow('queue');
  accept(player);
  accept(player);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith(9, { hp: 93 });
  expect(snapshot).toHaveBeenCalledTimes(3);
  accept({ ...player });
  expect(save).toHaveBeenCalledTimes(3);
});
