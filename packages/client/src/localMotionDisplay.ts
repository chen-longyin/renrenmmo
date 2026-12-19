import { CORRECTION_THRESHOLD, DODGE_DISTANCE, JUMP_DISTANCE, JUMP_REPLY_GRACE_MS, SKILLS, straightMotionDestination } from '@mmo/shared';
import type { CombatMotion, Pathfinder, Point } from '@mmo/shared';

interface Route { points: Point[]; length: number }
type PredictedSkill = 'jump' | 'dodge';
type MotionDisplayState =
  | { phase: 'prepare'; skill: PredictedSkill; start: number; last: number; until: number; run?: Route }
  | { phase: 'travel'; route: Route | null; firstFrame?: number; until: number }
  | { phase: 'stop'; from: Point; distance: number; start: number; until: number }
  | { phase: 'recover'; last: number; until: number };

const RECOVERY_MS = 150;

// 头尾各用一成时间匀加减速，中段匀速。低帧率时避免把大半校正挤在中间一帧。
function stopProgress(t: number): number {
  const ramp = .1;
  const speed = 1 / (1 - ramp);
  if (t < ramp) return speed * t * t / (2 * ramp);
  if (t > 1 - ramp) return 1 - speed * (1 - t) * (1 - t) / (2 * ramp);
  return speed * (t - ramp / 2);
}

/** 本人脚下实际画出的位置。寻路、快照比较和交互距离始终读取 LocalPlayer 的模拟位置。 */
export class LocalMotionDisplay implements Point {
  x = 0;
  z = 0;
  yaw?: number;
  private pendingSkill?: PredictedSkill;
  private state?: MotionDisplayState;
  /** 跳跃等待期间可以记住新的普通移动目的地。 */
  get awaitingReply(): boolean { return this.pendingSkill === 'jump'; }
  get awaitingDodge(): boolean { return this.pendingSkill === 'dodge'; }
  get dodgeInputBlocked(): boolean { return this.awaitingDodge && this.preparing; }
  get awaitingMotion(): boolean { return this.pendingSkill !== undefined; }
  get preparing(): boolean { return this.state?.phase === 'prepare'; }

  constructor(private readonly finder: Pathfinder) {}

  reset(x: number, z: number): void {
    this.x = x; this.z = z;
    this.yaw = undefined;
    this.state = undefined;
    this.pendingSkill = undefined;
  }

  prepare(yaw: number, now: number, speedFactor = 1): void {
    this.prepareMotion('jump', yaw, now, speedFactor);
  }

  prepareDodge(yaw: number, now: number, speedFactor = 1): void {
    this.prepareMotion('dodge', yaw, now, speedFactor);
  }

  private prepareMotion(skill: PredictedSkill, yaw: number, now: number, speedFactor: number): void {
    this.pendingSkill = skill;
    this.yaw = yaw;
    // 只预测画面：与服务端用同一条逐段阻挡规则，真实坐标仍等待权威确认。
    const from = { x: this.x, z: this.z };
    const distance = skill === 'jump' ? JUMP_DISTANCE : DODGE_DISTANCE;
    const to = straightMotionDestination(from, { x: Math.sin(yaw), z: Math.cos(yaw) }, distance * speedFactor,
      (x, z, nx, nz) => this.finder.lineOfSight(x, z, nx, nz));
    const length = Math.hypot(to.x - from.x, to.z - from.z);
    const run = length > 0 ? { points: [from, to], length } : undefined;
    this.state = { phase: 'prepare', skill, start: now, last: now, until: now + SKILLS[skill].durationMs, run };
  }

  reject(now: number, skill: PredictedSkill = 'jump'): void {
    if (this.pendingSkill !== skill) return;
    this.pendingSkill = undefined;
    if (this.state?.phase === 'prepare') this.recover(now);
  }

  accept(motion: CombatMotion, now: number): void {
    const requested = this.pendingSkill === motion.skill;
    // 被震退会抢占预备姿势，之前发出的跳跃或闪避仍要等自己的应答。
    if (requested) this.pendingSkill = undefined;
    if (!requested) {
      this.state = undefined;
      this.yaw = undefined;
      return;
    }
    if (now >= motion.until) {
      this.recover(now);
      return;
    }
    const dx = motion.to.x - motion.from.x, dz = motion.to.z - motion.from.z;
    this.yaw = Math.atan2(dx, dz);
    // 从上一帧实际画出的位置和时间接上，确认到达的那一帧也有前进量。
    const firstFrame = this.state?.phase === 'prepare' && this.state.run
      ? (this.state.last === this.state.start ? now : this.state.last) : undefined;
    const limit = Math.max(motion.skill === 'jump' ? JUMP_DISTANCE : DODGE_DISTANCE, Math.hypot(dx, dz)) + CORRECTION_THRESHOLD;
    this.state = { phase: 'travel', route: this.routeTo(motion.to, limit), firstFrame, until: motion.until };
  }

  /** 只平滑可靠停步确认的短直线差值。仍跟随模拟位置，不另外保存一个待抵达的目标。 */
  easeStop(x: number, z: number, now: number): void {
    if (this.state || this.pendingSkill) return;
    const distance = Math.hypot(x - this.x, z - this.z);
    if (distance > .6 || !this.finder.lineOfSight(this.x, this.z, x, z)) return;
    const duration = Math.min(240, 100 + 360 * distance);
    this.state = { phase: 'stop', from: { x: this.x, z: this.z }, distance, start: now, until: now + duration };
  }

  cancelStop(): void {
    if (this.state?.phase === 'stop') this.state = undefined;
  }

  update(simulated: Point, now: number): void {
    const state = this.state;
    if (!state) this.yaw = undefined;
    if (state?.phase === 'stop' && now < state.until) {
      const t = Math.max(0, (now - state.start) / (state.until - state.start));
      // 按整段长度安排显示进度，避免模拟位置对齐最后两厘米时产生第二次跳变。
      // 若慢帧使模拟落后，显示最多走到本帧已校正的位置。
      const dx = simulated.x - state.from.x, dz = simulated.z - state.from.z;
      const available = Math.hypot(dx, dz);
      const travel = state.distance * stopProgress(t);
      const k = available > travel ? travel / available : 1;
      this.x = state.from.x + dx * k;
      this.z = state.from.z + dz * k;
      return;
    }
    if (state?.phase === 'prepare') {
      if (state.run) {
        this.sample(state.run, Math.max(0, Math.min(1, (now - state.start) / SKILLS[state.skill].durationMs)));
        state.last = now;
      }
      // 网络稍慢时先停在预览落点，等确认接上，避免退回普通跑步位置后再次前冲。
      if (now >= state.until + JUMP_REPLY_GRACE_MS) this.recover(now);
      return;
    }
    if (state?.phase === 'travel' && now < state.until && state.route) {
      state.firstFrame ??= now;
      this.sample(state.route, (now - state.firstFrame) / (state.until - state.firstFrame));
      return;
    }
    if (state?.phase === 'recover' && now < state.until) {
      const fraction = Math.max(0, (now - state.last) / (state.until - state.last));
      state.last = now;
      if (this.finder.lineOfSight(this.x, this.z, simulated.x, simulated.z)) {
        this.x += (simulated.x - this.x) * fraction;
        this.z += (simulated.z - this.z) * fraction;
        return;
      }
      const route = this.routeTo(simulated, Infinity);
      if (route) { this.sample(route, fraction); return; }
    }
    if (state && now >= state.until) { this.state = undefined; this.yaw = undefined; }
    this.x = simulated.x; this.z = simulated.z;
  }

  private recover(now: number): void {
    this.yaw = undefined;
    this.state = { phase: 'recover', last: now, until: now + RECOVERY_MS };
  }

  private routeTo(to: Point, limit: number): Route | null {
    const direct = Math.hypot(to.x - this.x, to.z - this.z);
    if (this.finder.lineOfSight(this.x, this.z, to.x, to.z))
      return { points: [{ x: this.x, z: this.z }, to], length: direct };
    // 低帧率下服务器有时已跑在前面。直达可以平滑接上，绕墙的视觉修正只允许短路。
    if (direct > limit) return null;
    const points = this.finder.findPath(this.x, this.z, to.x, to.z);
    if (!points) return null;
    let length = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      length += Math.hypot(b.x - a.x, b.z - a.z);
      if (length > limit || !this.finder.lineOfSight(a.x, a.z, b.x, b.z)) return null;
    }
    return { points, length };
  }

  private sample(route: Route, fraction: number): void {
    let distance = route.length * fraction;
    for (let i = 1; i < route.points.length; i++) {
      const a = route.points[i - 1], b = route.points[i];
      const segment = Math.hypot(b.x - a.x, b.z - a.z);
      if (segment > 0 && distance < segment) {
        this.x = a.x + (b.x - a.x) * distance / segment;
        this.z = a.z + (b.z - a.z) * distance / segment;
        return;
      }
      distance -= segment;
    }
    const end = route.points[route.points.length - 1];
    this.x = end.x; this.z = end.z;
  }
}
