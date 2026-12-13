import type { QualityMode } from './settings';

const WARMUP_MS = 1800;
const WINDOW_MS = 1600;
const SLOW_FRAME_MS = 38;
const SLOW_WINDOWS = 3;
const SUSPENDED_MS = 3000;

/** 慢帧需要持续多个采样窗口才降档。单次加载卡顿、切回页面不会触发。 */
export class RenderQuality {
  private last = -Infinity;
  private started = 0;
  private windowStart = 0;
  private frames = 0;
  private slow = 0;
  private reduced = false;
  private mode: QualityMode = 'auto';

  get lowDetail(): boolean {
    return this.reduced;
  }

  /** 触屏自动档先控制贴图显存；仍然可以在设置中主动选择精细。 */
  detailedSurfaces(touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches): boolean {
    return !this.reduced && (!touch || this.mode === 'high');
  }

  /** 仅切换模式时重置采样。自动和精细可能只需要切换贴图。 */
  setMode(mode: QualityMode): boolean {
    if (this.mode === mode) return false;
    this.mode = mode;
    this.last = -Infinity;
    this.reduced = mode === 'low';
    return true;
  }

  /** 只在需要重新分配缓冲区的一帧返回 true。刷新页面后会重新评估。 */
  update(now: number, visible: boolean): boolean {
    if (this.mode !== 'auto' || this.reduced) return false;
    const gap = now - this.last;
    this.last = now;
    if (!visible || gap > SUSPENDED_MS) {
      this.started = this.windowStart = now;
      this.frames = this.slow = 0;
      return false;
    }
    if (now - this.started < WARMUP_MS) {
      this.windowStart = now;
      return false;
    }
    this.frames++;
    const elapsed = now - this.windowStart;
    if (elapsed < WINDOW_MS) return false;
    this.slow = elapsed / this.frames > SLOW_FRAME_MS ? this.slow + 1 : 0;
    this.frames = 0;
    this.windowStart = now;
    this.reduced = this.slow >= SLOW_WINDOWS;
    return this.reduced;
  }
}
