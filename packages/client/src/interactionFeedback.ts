import { STRIKE_TIME, strikeNumber } from './miningPose';
import type { ChestState } from '@mmo/shared';

/** 初次同步、重连和重复广播均不重放领取特效。 */
export function chestOpened(before: ChestState | undefined, after: ChestState): boolean {
  return !!before && after.phase === 'cooldown' && after.generation > before.generation;
}

interface Track { timer?:ReturnType<typeof setTimeout>; cancel:()=>void }

/** 每个角色只排下一击。浏览器掉帧仍由 Web Audio 对时，后台恢复时跳过已经过去的节拍。 */
export class StrikeSounds {
  private readonly active = new Map<number,Track>();
  start(id:number, ageMs:number, durationMs:number, schedule:(seconds:number, beat:number)=>void, cancel:()=>void) {
    this.stop(id);
    const start = performance.now()-Math.max(0,ageMs);
    const track:Track = {cancel};
    const next = () => {
      const elapsed = (performance.now()-start)/1000;
      const beat = strikeNumber(elapsed), due = beat+STRIKE_TIME;
      if (due*1000>=durationMs) { this.active.delete(id); return; }
      const delay = due-elapsed;
      schedule(delay,beat);
      track.timer = setTimeout(next, (delay+.08)*1000);
    };
    this.active.set(id,track);
    next();
  }
  stop(id:number) {
    const track = this.active.get(id);
    if (!track) return;
    clearTimeout(track.timer);
    track.cancel();
    this.active.delete(id);
  }
  clear() {
    for (const id of this.active.keys()) this.stop(id);
  }
}
