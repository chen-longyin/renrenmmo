import { Vector3 } from 'three';
import type { Point } from '@mmo/shared';
import { BOW_FLIGHT_MS, BOW_SHOTS } from './professionPose';
import type { BowShot } from './professionPose';
import type { SkillParticles } from './skillParticles';

interface Archer {
  readonly bowDraw?: BowDraw;
  bowPosition(out: Vector3): void;
}

/** 同一对象也作为本次命中的声音分组，取消时不会误伤前一支在途的箭。 */
export interface BowImpact {
  from: number;
  to: number;
  releaseAt: number;
  impactAt: number;
  cancelled: boolean;
  cancelSound?: (hit: BowImpact) => void;
}

function cancel(hit: BowImpact): void {
  hit.cancelled = true;
  hit.cancelSound?.(hit);
  hit.cancelSound = undefined;
}

/** 多重射击共用松弦点，连射只登记服务器实际确认的各段。 */
export class BowDraw {
  readonly hits: BowImpact[] = [];
  readonly startedAt = performance.now();
  readonly origin = new Vector3();
  releasedAt = -1;
  constructor(readonly skill: BowShot) {}

  releaseTime(now: number, flurryIndex?: number): number | undefined {
    const { releaseMs, cycleMs, count } = BOW_SHOTS[this.skill];
    const first = this.startedAt + releaseMs;
    if (this.skill !== 'flurry') return first;
    if (flurryIndex !== undefined) {
      if (!Number.isInteger(flurryIndex) || flurryIndex < 0 || flurryIndex >= count) return;
      return first + flurryIndex * cycleMs;
    }
    // 旧服没有段号。按收包顺序取未占用、尚未到达落点的最早一段。
    for (let i = 0; i < count; ++i) {
      const at = first + i * cycleMs;
      if (at + BOW_FLIGHT_MS > now && !this.hits.some(h => h.releaseAt === at)) return at;
    }
  }

  finished(now: number): boolean {
    const { cycleMs, count } = BOW_SHOTS[this.skill];
    return now - this.startedAt >= cycleMs * count;
  }

  interrupt(): void {
    for (const hit of this.hits) if (hit.releaseAt > this.releasedAt) cancel(hit);
  }
}

/** 沿用法术批次，箭矢单独使用与骨骼、命中特效相同的单调时钟。 */
export class BowEffects {
  constructor(private readonly height?: import('./world-extension/ground').GroundHeight) {}
  private readonly arrows = Array.from({ length: 32 }, () => ({
    start: new Vector3(), end: new Vector3(), hit: undefined as BowImpact | undefined,
    draw: undefined as BowDraw | undefined, actor: undefined as Archer | undefined,
    target: undefined as Vector3 | undefined, miss: false, launched: false,
  }));
  private readonly point = new Vector3();
  private selfId = 0;
  private selectedId = 0;
  onRelease?: (owner: number, at: Vector3) => void;
  onCancel?: (hit: BowImpact) => void;

  setFocus(selfId: number, selectedId: number): void {
    this.selfId = selfId;
    this.selectedId = selectedId;
  }

  private priority({ from, to }: BowImpact): number {
    if (from === this.selfId) return 3;
    if (from === this.selectedId) return 2;
    return to !== 0 && (to === this.selfId || to === this.selectedId) ? 1 : 0;
  }

  fire(from: number, actor: Archer, to: number, target: Vector3 | undefined, aim: Point, flurryIndex?: number): BowImpact | undefined {
    const draw = actor.bowDraw;
    if (!draw) return;
    const now = performance.now();
    const releaseAt = draw.releaseTime(now, flurryIndex);
    if (releaseAt === undefined) return;
    const impactAt = releaseAt + BOW_FLIGHT_MS;
    if (impactAt <= now) return;
    // 强力射击的 technique 已创建弹道，随后的 hit 只接入命中反馈。
    const prior = draw.hits.find(h => h.releaseAt === releaseAt && h.to === to);
    if (prior) return prior.cancelled ? undefined : prior;
    const hit: BowImpact = { from, to, releaseAt, impactAt, cancelled: false, cancelSound: this.onCancel };
    draw.hits.push(hit);
    let arrow = this.arrows.find(a => !a.hit || a.hit.cancelled || a.hit.impactAt <= now);
    if (!arrow) {
      // 池满只淘汰低优先级的画面，同级优先复用最接近落点的一支。命中反馈仍按原时刻执行。
      arrow = this.arrows.reduce((a, b) => {
        const diff = this.priority(a.hit!) - this.priority(b.hit!);
        return (diff || a.hit!.impactAt - b.hit!.impactAt) <= 0 ? a : b;
      });
      if (this.priority(arrow.hit!) > this.priority(hit)) return hit;
    }
    arrow.hit = hit;
    arrow.actor = actor;
    arrow.draw = draw;
    arrow.target = target;
    arrow.launched = false;
    arrow.miss = !to;
    arrow.end.set(aim.x, (this.height?.(aim.x, aim.z) ?? 0) + (to ? 1.1 : 0), aim.z);
    return hit;
  }

  remove(id?: number): void {
    for (const a of this.arrows) {
      if (!a.hit || (id !== undefined && a.hit.from !== id && a.hit.to !== id)) continue;
      cancel(a.hit);
      a.hit = a.actor = a.draw = a.target = undefined;
    }
  }

  update(batch: SkillParticles, low: boolean, now: number): void {
    let count = 0;
    // 每帧按当前锁定对象分配画面额度。未画出的箭也要按时锁定弹道和播放松弦声。
    for (let rank = 3; rank >= 0; --rank) for (const a of this.arrows) {
      const hit = a.hit, draw = a.draw;
      if (!hit || !draw || this.priority(hit) !== rank) continue;
      if (hit.cancelled || now >= hit.impactAt) {
        a.hit = a.actor = a.draw = a.target = undefined;
        continue;
      }
      if (now < hit.releaseAt - BOW_SHOTS[draw.skill].releaseMs) continue;
      const firstFrame = !a.launched && now >= hit.releaseAt;
      if (!a.launched) {
        if (draw.releasedAt !== hit.releaseAt) {
          a.actor!.bowPosition(draw.origin);
          if (firstFrame) {
            draw.releasedAt = hit.releaseAt;
            this.onRelease?.(hit.from, draw.origin);
          }
        }
        a.start.copy(draw.origin);
        if (firstFrame) {
          // 只在松弦帧取一次终点。空射保留原方向，不能向跑动前的固定坐标收拢。
          if (a.miss) a.end.multiplyScalar(10).add(a.start);
          else if (a.target) a.end.set(a.target.x, a.target.y + 1.1, a.target.z);
          a.launched = true;
          a.actor = a.target = undefined;
          hit.cancelSound = undefined;
        }
      }
      if (++count > (low ? 10 : 24)) continue;
      const progress = Math.max(0, (now - hit.releaseAt) / BOW_FLIGHT_MS);
      // 慢帧下箭头已向前飞了一段，首帧仍让拖尾连到当前握点。
      const samples = low ? 3 : 7;
      const spacing = firstFrame ? Math.max(.05, progress / (samples - 1)) : .05;
      for (let i = 0; i < samples; i++) {
        const t = Math.max(0, progress - i * spacing);
        this.point.lerpVectors(a.start, a.end, t);
        const size = (draw.skill === 'powerShot' ? .46 : .25) * (1 - i * .1);
        batch.quad('light_01', this.point, size, size, i ? 0x4de194 : 0xfff5ae, .95 - .5 * progress * progress);
        if (!t) break;
      }
    }
  }
}
