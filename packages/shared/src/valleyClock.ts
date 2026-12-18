/** 一轮一小时，起点取服务端整点。只有表现层读取这个相位，冷却仍走原有单调时钟。 */
const MINUTE = 60_000;
export const VALLEY_DAY_MS = 60 * MINUTE;
export const VALLEY_NOON_MS = 22.5 * MINUTE;
export const DAY_PERIODS = [
  { name: '黎明', start: 0, end: 5 },
  { name: '白昼', start: 5, end: 40 },
  { name: '黄昏', start: 40, end: 45 },
  { name: '夜晚', start: 45, end: 60 },
] as const;

export function valleyPhase(ms: number) {
  const value = ms % VALLEY_DAY_MS;
  return value < 0 ? value + VALLEY_DAY_MS : value || 0;
}

export function dayPeriod(phase: number) {
  const minute = valleyPhase(phase) / MINUTE;
  return DAY_PERIODS.find(p => minute < p.end) ?? DAY_PERIODS[0];
}

const smooth = (t: number) => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);

/** 日月共用一盏带阴影的平行光。沿整圈连续移动，换向点保持同一角速度。 */
export function valleySky(phase: number) {
  const minute = valleyPhase(phase) / MINUTE;
  const setting = minute > VALLEY_NOON_MS / MINUTE;
  const progress = setting ? (45 - minute) / 5 : minute / 5;
  const night = 1 - smooth(progress * 2);
  const day = smooth(progress * 2 - 1);
  const twilight = 1 - night - day;
  const elapsed = minute < 2.5 ? minute + 57.5 : minute - 2.5;
  const moon = elapsed >= 40;
  const t = moon ? (elapsed - 40) / 20 : elapsed / 40;
  // 日弧 40 分钟，月弧 20 分钟。交接处每分钟转 π/30 弧度。
  const angle = Math.PI * ((moon ? 1 : 0) + t + (moon ? -1 : 1) * t * (1 - t) * (1 - 2 * t) / 3);
  const z = Math.sin(angle);
  const reach = 1.04 - .51 * z * z;
  return {
    night, twilight, setting,
    // 光源相对于单位高度的水平偏移，太阳从地图东侧升起。
    x: Math.cos(angle) * reach, z: z * reach,
    lamps: 1 - smooth((progress - .23) / .49),
  };
}
