import { SONGS } from './valleyAudio';
import type { Soundscape, Theme } from './valleyAudio';

export type Channel = 'music' | 'combat' | 'ambient' | 'ui';
export type Buses = Record<Channel, GainNode>;

/** 联网通知可以提前唤醒一次重试。切场或静音时同时释放监听和定时器。 */
function waitForRetry(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(done, delay);
    function done() {
      clearTimeout(timer);
      globalThis.removeEventListener?.('online', done);
      signal.removeEventListener('abort', done);
      resolve();
    }
    globalThis.addEventListener?.('online', done);
    signal.addEventListener('abort', done);
  });
}

/** Vite 将每段单独加内容哈希。以固定采样率解码，手机的设备频率不影响缓存大小。 */
export async function loadAudio(name: string, signal: AbortSignal, stereo = false): Promise<AudioBuffer> {
  const url = new URL(`./assets/audio/${name}.mp3`, import.meta.url);
  // 在原请求的生命周期内重试，避免重复加载已成功的图集或补播过期的短音。
  let delay = 2000;
  for (;;) {
    signal.throwIfAborted();
    const response = await fetch(url, { signal }).catch(() => undefined);
    if (response?.ok) {
      const data = await response.arrayBuffer().catch(() => undefined);
      signal.throwIfAborted();
      if (data && data.byteLength !== 0) {
        const decoder = new OfflineAudioContext(stereo ? 2 : 1, 1, stereo ? 32000 : 24000);
        return decoder.decodeAudioData(data);
      }
    } else if (response && response.status >= 400 && response.status < 500 &&
        response.status !== 408 && response.status !== 429) {
      throw new Error('音频未加载 ' + name);
    }
    signal.throwIfAborted();
    await waitForRetry(delay, signal);
    delay = Math.min(30000, delay * 2);
  }
}

const SEGMENT = 10;
const BEAT = SEGMENT / 16; // 每段四小节，每小节四拍。
const OVERLAP = .06;
type Slot = keyof Soundscape;
interface MusicClock {
  origin?: number;
  hasRhythm(): boolean;
}

/** 四条音轨共用设备时钟。每条只提前排下一段，切场时同时撤销未完成请求与排程。 */
class Layer {
  readonly controller = new AbortController();
  readonly gain: GainNode;
  private sources = new Set<AudioBufferSourceNode>();
  private timer?: ReturnType<typeof setTimeout>;
  private closing = false;

  constructor(private readonly ctx: AudioContext, readonly slot: Slot, readonly name: string,
    output: GainNode, private readonly remove: () => void, private readonly clock: MusicClock) {
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(output);
  }

  private get level(): number {
    return this.slot === 'theme' ? 1 : this.slot === 'rhythm' ? .86 : this.slot === 'nearby' ? .38 : .28;
  }

  async start(index = 0, scheduled?: number): Promise<void> {
    const theme = this.slot === 'theme';
    const music = theme || this.slot === 'rhythm';
    const rests = theme && this.name !== 'dragon' && this.name !== 'title';
    const file = music ? this.name + '-' + index : this.name;
    const signal = this.controller.signal;
    try {
      const buffer = await loadAudio(file, signal, music);
      if (signal.aborted) return;
      const now = this.ctx.currentTime;
      let at = Math.max(now+.015, scheduled ?? now);
      // 12 秒留白不是整拍。新一轮以本次首段为准，若战鼓还在循环则让旋律等到下一拍。
      if (music) {
        const origin = this.clock.origin ??= at;
        if (theme && (at !== scheduled || (rests && index === 0))) {
          if (this.clock.hasRhythm()) at = origin + Math.ceil((at - origin) / BEAT) * BEAT;
          this.clock.origin = at;
        }
      }
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = !theme;
      source.loopEnd = SEGMENT;
      const envelope = this.ctx.createGain();
      source.connect(envelope);
      envelope.connect(this.gain);
      this.sources.add(source);
      source.onended = () => {
        this.sources.delete(source);
        source.disconnect();
        envelope.disconnect();
      };
      // 连续循环的曲目在首尾已经做交叉淡化，避免每圈重置整条音轨的音量。
      if (scheduled === undefined || (rests && index === 0)) {
        this.gain.gain.setValueAtTime(0,at);
        this.gain.gain.linearRampToValueAtTime(this.level, at + (theme ? 3 : 1.1));
      }
      if (!theme) {
        const offset = this.slot === 'rhythm' ? ((at - this.clock.origin!) % SEGMENT + SEGMENT) % SEGMENT : 0;
        source.start(at,offset);
        return;
      }
      const next = (index+1) % SONGS[this.name as Theme];
      const pause = !next && rests ? 12 : 0;
      envelope.gain.setValueAtTime(0,at);
      envelope.gain.linearRampToValueAtTime(1,at+OVERLAP);
      envelope.gain.setValueAtTime(1,at+SEGMENT-(pause ? 2 : 0));
      envelope.gain.linearRampToValueAtTime(0,at+SEGMENT+OVERLAP);
      source.start(at,0,SEGMENT+OVERLAP);
      const due = at+SEGMENT+pause;
      this.timer = setTimeout(() => { void this.start(next,due); }, Math.max(0,due-now-3)*1000);
    } catch {
      if (!signal.aborted) this.end(0);
    }
  }

  end(fade: number): void {
    if (this.closing && fade) return;
    this.closing = true;
    this.controller.abort();
    clearTimeout(this.timer);
    if (fade && this.sources.size) {
      const now = this.ctx.currentTime;
      const gain = this.gain.gain;
      const current = gain.value;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(current, now);
      gain.linearRampToValueAtTime(0,now+fade);
      this.timer = setTimeout(() => this.end(0),fade*1000+40);
      return;
    }
    for (const source of this.sources) source.stop();
    this.sources.clear();
    this.gain.disconnect();
    this.remove();
  }
}

export class AudioTracks {
  private current = new Map<Slot, Layer>();
  private readonly clock: MusicClock = { hasRhythm: () => this.current.has('rhythm') };
  private fading = new Map<Slot, Layer>();
  private failed = new Map<string,number>();

  constructor(private readonly ctx: AudioContext, private readonly buses: Buses) {}

  update(scene: Soundscape, music: boolean, ambient: boolean): void {
    if (!music || (!scene.rhythm && this.current.get('theme')?.name !== scene.theme)) {
      this.clock.origin = undefined;
    }
    for (const slot of ['theme','rhythm','backdrop','nearby'] as const) {
      const song = slot === 'theme' || slot === 'rhythm';
      const enabled = song ? music : ambient;
      // 手动关闭时立即撤掉正在渐弱的旧曲，快速重开时不让旧声音串回来。
      if (!enabled) this.fading.get(slot)?.end(0);
      const name = enabled ? scene[slot] : undefined;
      const old = this.current.get(slot);
      if (old?.name === name) continue;
      if (old) {
        this.fading.get(slot)?.end(0);
        this.current.delete(slot);
        this.fading.set(slot,old);
        old.end(!enabled ? 0 : slot === 'theme' ? 3 : 1.2);
      }
      if (!name || (this.failed.get(name) ?? 0) > performance.now()) continue;
      const layer = new Layer(this.ctx,slot,name,this.buses[song ? 'music' : 'ambient'], () => {
        if (this.fading.get(slot) === layer) this.fading.delete(slot);
        if (this.current.get(slot) === layer) {
          this.current.delete(slot);
          this.failed.set(name,performance.now()+30000);
        }
      }, this.clock);
      this.current.set(slot,layer);
      void layer.start();
    }
  }

  stop(): void {
    const layers = [...this.current.values(), ...this.fading.values()];
    this.clock.origin = undefined;
    this.current.clear();
    this.fading.clear();
    for (const layer of layers) layer.end(0);
  }
}
