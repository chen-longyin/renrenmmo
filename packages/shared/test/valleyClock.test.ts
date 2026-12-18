import { expect, it } from 'vitest';
import { dayPeriod, VALLEY_DAY_MS, valleyPhase, valleySky } from '../src/valleyClock';

it('一小时内四段天色依次为五、三十五、五、十五分钟，跨日和负偏移都可归一化', () => {
  expect(valleyPhase(VALLEY_DAY_MS * 318 + 8123.5)).toBe(8123.5);
  expect(valleyPhase(-0.5)).toBe(3_599_999.5);
  const counts: Record<string, number> = {};
  for (let m = 0; m < 60; m++) {
    const period = dayPeriod(m * 60000);
    counts[period.name] = (counts[period.name] ?? 0) + 1;
    expect(dayPeriod((m + 1) * 60000 - .001)).toBe(period);
  }
  expect(counts).toEqual({ 黎明:5, 白昼:35, 黄昏:5, 夜晚:15 });
  expect(dayPeriod(VALLEY_DAY_MS).name).toBe('黎明');
});

it('日出东方，日落西边，日月交替、黎明及整点前后的光照和阴影连续', () => {
  expect(valleySky(150_000)).toMatchObject({ twilight:1, x:1.04, setting:false });
  expect(valleySky(2_550_000)).toMatchObject({ twilight:1, x:-1.04, setting:true });
  expect(valleySky(3_150_000)).toMatchObject({ night:1, lamps:1 });
  expect(valleySky(1_350_000)).toMatchObject({ night:0, twilight:0, lamps:0 });
  let last = valleySky(-1000);
  let drift = 0, darkest = 0, longest = 0;
  for (let t = 0; t <= VALLEY_DAY_MS; t += 1000) {
    const s = valleySky(t);
    drift = Math.max(drift, Math.hypot(s.x-last.x,s.z-last.z),
      Math.abs(s.night-last.night), Math.abs(s.twilight-last.twilight), Math.abs(s.lamps-last.lamps));
    darkest = Math.max(darkest, s.night + s.twilight);
    longest = Math.max(longest, Math.hypot(s.x,s.z));
    last = s;
  }
  expect(drift).toBeLessThan(.012);
  expect(darkest).toBe(1);
  expect(longest).toBeCloseTo(1.04);
});
