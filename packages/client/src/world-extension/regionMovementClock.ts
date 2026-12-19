import { MOVE_SPEED, TICK_MS, type Point } from '@mmo/shared';

/** 每名本地玩家独享，只在流式几何地图创建。仅调整预测时间和停步校正量。 */
export class RegionMovementClock {
  private debt = 0;
  private reserve = false;

  reset(): void {
    this.debt = 0;
    this.reserve = false;
  }

  missedStop(previous: number | undefined, now: number): boolean {
    return previous !== undefined && now - previous > 2 * TICK_MS;
  }

  redirect(origin: Point, old: Point | undefined, next: Point | undefined,
    previous: number | undefined, at: number | undefined, jump: boolean, rtt: number): void {
    if (previous === undefined) this.reserve = at !== undefined && !jump && rtt > TICK_MS;
    if (!this.debt) return;
    if (previous === undefined || at === undefined || jump || !old || !next) {
      this.debt = 0;
      return;
    }
    const ax = old.x - origin.x, az = old.z - origin.z;
    const bx = next.x - origin.x, bz = next.z - origin.z;
    // 只允许同向续段补足漏帧时间。换向、跳跃和鼠标目标不能借用旧方向的时间。
    if (ax * bx + az * bz <= 0 || Math.abs(ax * bz - az * bx) > .01 * Math.hypot(ax, az) * Math.hypot(bx, bz))
      this.debt = 0;
  }

  start(previous: number, now: number, jumpRun: boolean): number {
    const gap = now - previous;
    let start = previous;
    if (!jumpRun) {
      if (gap > 2 * TICK_MS) {
        start = now - TICK_MS;
        this.debt = Math.min(4 * TICK_MS, this.debt + gap - TICK_MS);
      } else if (this.debt > 0 && gap <= TICK_MS) {
        const extra = Math.min(this.debt, gap / 5);
        this.debt -= extra;
        start -= extra;
      }
    }
    if (this.reserve && now - start > TICK_MS / 2) {
      start += TICK_MS / 4;
      this.reserve = false;
    }
    return start;
  }

  correction(step: number, dt: number): number {
    return Math.min(step, MOVE_SPEED * Math.min(1.6 * dt, TICK_MS / 1000));
  }
}
