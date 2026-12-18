import { STRIKE_TIME, strikeNumber } from './miningPose';
import type { ChestState } from '@mmo/shared';

/** 初次同步、重连和重复广播均不重放领取特效。 */
export function chestOpened(before: ChestState | undefined, after: ChestState): boolean {
  return !!before && after.phase === 'cooldown' && after.generation > before.generation;
}

interface Track { timer?:ReturnType<typeof setTimeout>; cancel:()=>void }

/** 本人站定后由 Web Audio 一次排好余下的节拍，避免主线程长帧吞掉落点。
 * 旁人的声音只提前排一击，以便跟随观察者移动更新声像，并控制并发量。 */
export class StrikeSounds {
  private readonly active = new Map<number,Track>();
  start(id:number, ageMs:number, durationMs:number, schedule:(seconds:number, beat:number)=>void, cancel:()=>void, own=false) {
    this.stop(id);
    const start = performance.now()-Math.max(0,ageMs);
    const track:Track = {cancel};
    if (own) {
      const elapsed = Math.max(0, ageMs) / 1000;
      if (elapsed * 1000 >= durationMs) return;
      this.active.set(id,track);
      for (let beat = strikeNumber(elapsed); (beat + STRIKE_TIME) * 1000 < durationMs; beat++)
        schedule(beat + STRIKE_TIME - elapsed,beat);
      track.timer = setTimeout(() => this.active.delete(id),durationMs - elapsed * 1000);
      return;
    }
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
