import { VALLEY_DAY_MS, VALLEY_NOON_MS, valleyPhase } from '@mmo/shared';

/** 只平滑天色，绝不能让表现层修正网络校时或服务器的结算时间。 */
export class DayClock {
  private anchor?: number;
  private at?: number;
  private phase = VALLEY_NOON_MS;

  align(dayPhaseMs: number, serverTime: number) {
    this.anchor = dayPhaseMs - serverTime;
    this.at = undefined;
  }

  sample(now: number, serverTime: number) {
    if (this.anchor === undefined) return this.phase;
    const target = valleyPhase(this.anchor + serverTime);
    const dt = this.at === undefined ? Infinity : now - this.at;
    this.at = now;
    // 回到前台和重连直接重新定位，普通校时每秒最多校正 100 毫秒。
    if (dt < 0 || dt > 2000) return this.phase = target;
    const half = VALLEY_DAY_MS / 2;
    const correction = valleyPhase(target - this.phase - dt + half) - half;
    const step = Math.abs(correction) > 2000 ? correction : Math.max(-dt * .1, Math.min(dt * .1, correction));
    return this.phase = valleyPhase(this.phase + dt + step);
  }
}
