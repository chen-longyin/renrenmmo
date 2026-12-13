import { describe, expect, it } from 'vitest';
import { threatMeter } from '../src/threatMeter';

describe('普攻仇恨危险度', () => {
  const own = { share: .01, threat: 45, danger: 1, warning: true };
  it.each([[.699, 'safe'], [.70, 'rising'], [.9, 'high'], [.9999, 'high'], [1, 'critical']] as const)
    ('按实际门槛比例 %f 分色，不按总占比猜测', (danger, level) => {
      const meter = threatMeter({ ...own, danger, warning: danger === 1 }, false, false);
      expect(meter.level).toBe(level);
      expect(meter.percent).toBe(Math.floor(danger * 100));
    });
  it('锁定期间不提前宣告换目标，区分本人和他人嘲讽', () => {
    expect(threatMeter(own, true, false).text).toBe('正在攻击你');
    expect(threatMeter(own, false, true).text).toBe('嘲讽中');
    expect(threatMeter(own, true, true).text).toBe('嘲讽中 · 攻击你');
    expect(threatMeter({ ...own, warning: false }, false, false).text).toContain('达到门槛');
    expect(threatMeter(own, false, false).text).toContain('仇恨过高');
  });
});
