import { carriedItems, ITEM_IDS, ITEMS } from '@mmo/shared';
import type { Equipment, Inventory, ItemId, WarehouseBagChange } from '@mmo/shared';
import type { GameSettings, VolumeKey } from './settings';
import cues from './assets/audio/cues.json';
import { AudioTracks, loadAudio } from './audioTracks';
import type { Buses, Channel } from './audioTracks';
import { TITLE } from './valleyAudio';
import type { Cue, Soundscape } from './valleyAudio';
import { renderSound, SOUND_IDS } from './synth';
import type { SoundId } from './synth';

const MASTER_VOLUME = 0.6;
/** 离自己这么远的声音就听不到了。和画面拉到最远时看得到的范围差不多。 */
export const HEARING_DISTANCE = 30;
/** 最多同时响这么多个声音，再多的不播。 */
const MAX_VOICES = 14;
/** 同一种声音两次之间至少隔这么久。一群人围着打的时候，同时到的几下只响一下。 */
const MIN_REPEAT_MS = 45;
const FALLS = cues.foley.falls;

/** 每种声音播放时的音量，以及每次播放时音高随机浮动的幅度（让连续的几下听起来不完全一样）。 */
const MIX: Record<SoundId, { gain: number; jitter: number }> = {
  spellCast: { gain: .32, jitter: .025 }, spellImpact: { gain: .4, jitter: .03 }, shieldBreak: { gain: .28, jitter: .015 },
  gunshot: { gain: .58, jitter: .018 },
  reloadStart: { gain: .3, jitter: .012 },
  reloadEnd: { gain: .34, jitter: .012 },
  chestUnlock: { gain: .3, jitter: .02 },
  chestOpen: { gain: .4, jitter: .02 },
  forge: { gain: .4, jitter: .03 },
  campfire: { gain: .12, jitter: .08 },
  ...cues.foley.mix,
  monsterDeath: FALLS.monster,
  playerDeath: { gain: 0.6, jitter: 0 },
  respawn: { gain: 0.5, jitter: 0 },
  pickup: { gain: 0.45, jitter: 0.03 },
  drink: { gain: 0.5, jitter: 0 },
  equip: { gain: 0.45, jitter: 0.03 },
  unequip: { gain: 0.4, jitter: 0.03 },
  trade: { gain: 0.45, jitter: 0.04 },
  click: { gain: 0.25, jitter: 0 },
};

/** 离自己 distance 远的声音还剩多大音量：脚边是 1，越远越小，到 HEARING_DISTANCE 正好是 0。 */
export function distanceVolume(distance: number): number {
  if (!(distance < HEARING_DISTANCE)) return 0;
  const near = 1 - Math.max(0, distance) / HEARING_DISTANCE;
  return near * near;
}

/** 把已确认的仓库变化从行囊差分中扣除，其他同时发生的拾取或消耗仍保留。 */
export function inventoryFeedbackDelta(
  before: Inventory, after: Inventory, item: ItemId, warehouseChange?: WarehouseBagChange,
): number {
  return (after[item] ?? 0) - (before[item] ?? 0) - (warehouseChange?.item === item ? warehouseChange.amount : 0);
}

/**
 * 背包从 before 变成 after（weapon 是手里的武器）时该响什么声音，没什么可响的返回 null。
 * 背包变化通常靠前后比较；主动丢弃量随确认回执排除，不能当成饮用：
 * 金币和物品一增一减是买卖，治疗用品或药剂减少是使用，只是多了东西就是捡到的。
 * 仓库确认的增减量也从差分中扣除；装备和卸下时总数不变，声音跟着 weapon 消息走。
 */
export function inventorySound(
  before: Inventory,
  gearBefore: Equipment | ItemId | null,
  after: Inventory,
  gearAfter: Equipment | ItemId | null,
  discarded?: { item: ItemId; count: number },
  warehouseChange?: WarehouseBagChange,
): SoundId | null {
  const gold = inventoryFeedbackDelta(before, after, 'gold', warehouseChange);
  const previous = carriedItems(before, typeof gearBefore === 'string' ? { mainHand: gearBefore } : gearBefore ?? {});
  const next = carriedItems(after, typeof gearAfter === 'string' ? { mainHand: gearAfter } : gearAfter ?? {});
  // 只有已确认的丢弃量从比较基线扣除；同批的真正使用、交易和拾取仍按净变化反馈。
  if (discarded) previous[discarded.item] = Math.max(0, (previous[discarded.item] ?? 0) - discarded.count);
  let consumed = false;
  let gained = false;
  let lost = false;
  for (const id of ITEM_IDS) {
    if (id === 'gold') continue;
    // 手里的那一件也算进去，这样把武器拿起来、收回去不算多了或者少了一件。
    const delta = inventoryFeedbackDelta(previous, next, id, warehouseChange);
    if (delta < 0 && (ITEMS[id].heal || ITEMS[id].manaRestore || ITEMS[id].useEffect === 'rations' || ITEMS[id].useEffect === 'fireResist')) consumed = true;
    if (delta > 0) gained = true;
    else if (delta < 0) lost = true;
  }
  if ((gold < 0 && gained) || (gold > 0 && lost)) return 'trade';
  if (consumed && gold === 0) return 'drink';
  if (gold > 0) return 'coin';
  if (gained) return 'pickup';
  return null;
}

/** 限制同时响的声音数量，以及同一种声音重复的频率。 */
export class SoundThrottle {
  private readonly last = new Map<string, { at: number; volume: number }>();
  private active = 0;

  full(important: boolean): boolean {
    return this.active >= MAX_VOICES - (important ? 0 : 4);
  }

  /**
   * 现在能不能再响一个 id。能的话记一笔，等它响完要调用 finish。
   * 刚响过同一种声音时，只有比刚才那一下更响的才放行：
   * 远处别人的一拳不能把紧跟着的自己的一拳挡掉，反过来则没关系。
   */
  tryStart(id: Cue, now: number, volume = 1, own = true, replacing = false, workBeat?: number): boolean {
    if (!replacing && this.full(own)) return false;
    // 同一轮伐木或采矿的各击在同一帧提交、实际播放相隔一秒。每一击仍占一个短音名额。
    const key = workBeat === undefined ? id : id + ':' + workBeat;
    const last = this.last.get(key);
    if (last && now - last.at < MIN_REPEAT_MS) {
      if (volume <= last.volume) return false;
      // 时间不更新：这段时间里放行过的最响的那一下说了算，间隔还是从第一下算起。
      last.volume = volume;
    } else {
      this.last.set(key, { at: now, volume });
    }
    this.active++;
    return true;
  }

  finish(): void {
    if (this.active > 0) this.active--;
  }
}

const UI = new Set<Cue>(['click','equip','unequip','trade','coin','rare','drink','pickup','chestUnlock',
  'chestOpen','forge','forgeDown','forgeHold','rune']);
const IMPORTANT = new Set<Cue>(['breath','slam','roar','ancientDragonDeath']);
type Bank = 'sfx' | 'events';
const PRIORITY: Partial<Record<Cue, number>> = {
  discover: 1, levelUp: 2, chapter: 3, legendary: 4, victory: 5, fallen: 6,
};
const sheet: Record<string, number[][]> = { ...cues.sfx, ...cues.events };

export function channelFor(id: Cue): Channel {
  if (id in cues.events) return 'music';
  if (id === 'campfire' || id === 'anvil' || id.startsWith('step') || id.startsWith('bare') || id === 'land') return 'ambient';
  return UI.has(id) ? 'ui' : 'combat';
}

/** 新音色共用同类旧声效的增益与应急音色。没有合适替代的提示宁可静默。 */
function fallback(id: Cue): SoundId | undefined {
  if (id in MIX) return id as SoundId;
  if (/^(step|bare)/.test(id)) return 'step';
  if (id.endsWith('Death')) return 'monsterDeath';
  if (id.endsWith('Cast')) return 'spellCast';
  if (id === 'iceHit' || id === 'fireHit' || id === 'burstHit') return 'spellImpact';
  if (id === 'land') return 'punch';
  if (id === 'wound') return 'hurt';
  if (id === 'forgeDown' || id === 'forgeHold' || id === 'rune') return 'forge';
  if (id === 'rare' || id === 'legendary') return 'pickup';
}

export function variant(count: number, previous: number | undefined, random = Math.random): number {
  if (count < 2) return 0;
  if (previous === undefined) return Math.floor(random()*count);
  return (previous+1+Math.floor(random()*(count-1))) % count;
}

type Settings = Pick<GameSettings, 'sfxEnabled' | 'musicEnabled' | VolumeKey>;
/** 字符串标识互斥的连续音效。飞行中的法术可同时命中，按双方实体撤销。 */
export type SoundGroup = string | { from: number; to: number } | { workBeat: number };
interface Voice {
  channel: Channel;
  group?: SoundGroup;
  when: number;
  volume: number;
  distantCombat: boolean;
  fall: boolean;
}
const LEVELS: Partial<Record<Cue, number>> = {
  land: .36, roll: .37, jump: .31, anvil: .13, breath: .78, slam: .76, roar: .58, crit: .26,
  charge: .19, shield: .32, absorb: .24, burst: .55, channel: .33, block: .48, fallen: .91, victory: 1,
};

/** 单设备、四路混音。短音从已解码图集立即播放，慢请求不会延迟补响。 */
export class SoundPlayer {
  private ctx?: AudioContext;
  private master?: GainNode;
  private buses?: Buses;
  private tracks?: AudioTracks;
  private scene = TITLE;
  private banks = new Map<Bank, AudioBuffer>();
  private requests = new Map<Bank, AbortController>();
  private buffers = new Map<SoundId,AudioBuffer>();
  private last = new Map<Cue,number>();
  private readonly playing = new Map<AudioBufferSourceNode, Voice>();
  private throttle = new SoundThrottle();
  private event?: { source: AudioBufferSourceNode; priority: number };
  private failed = false;
  private resting = false;

  constructor(private settings: Settings) {
    for (const type of ['pointerdown', 'pointerup', 'keydown', 'touchend'] as const) {
      window.addEventListener(type, this.wake, { capture: true, passive: true });
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.silence();
      else this.wake();
    });
  }

  private channelVolume(channel: Channel): number {
    const enabled = channel === 'music' ? this.settings.musicEnabled : this.settings.sfxEnabled;
    return enabled ? this.settings[`${channel}Volume`] : 0;
  }

  private bankEnabled(bank: Bank): boolean {
    if (bank === 'events') return this.channelVolume('music') > 0;
    return !!(this.channelVolume('combat') || this.channelVolume('ambient') || this.channelVolume('ui'));
  }

  private get quiet(): boolean {
    return !this.settings.volume || document.hidden || (!this.bankEnabled('sfx') && !this.bankEnabled('events'));
  }

  setSettings(settings: Settings): void {
    this.settings = settings;
    if (this.quiet) return this.silence();
    // 关闭一路时连同已排程的命中、倒地或事件短曲一起撤销，重开不补播。
    for (const [source, { channel }] of this.playing) {
      if (!this.channelVolume(channel)) this.stopSource(source);
    }
    this.wake();
    if (this.ctx?.state === 'running') this.onState();
  }

  setScene(scene: Soundscape): void {
    this.scene = scene;
    this.refresh();
  }

  leaveWorld(immediate = false): void {
    if (immediate) this.stopPlayback();
    else this.stopClips();
    this.setScene(TITLE);
  }

  cancel(key: SoundGroup): void {
    for (const [source, { group }] of this.playing) if (key === group) this.stopSource(source);
  }

  cancelImpactsFor(id: number): void {
    if (!this.ctx) return;
    for (const [source, { group, when }] of this.playing) {
      if (typeof group === 'object' && 'from' in group && (group.from === id || group.to === id) && when > this.ctx.currentTime)
        this.stopSource(source);
    }
  }

  /** 用音频设备实际排好的时刻兜底，避免两条消息之间的主线程耗时让倒地声抢先。 */
  pendingImpactDelay(target: number): number {
    if (!this.ctx) return 0;
    let latest = 0;
    for (const { group, when } of this.playing.values())
      if (typeof group === 'object' && 'to' in group && group.to === target) latest = Math.max(latest, when);
    return Math.max(0, latest - this.ctx.currentTime);
  }

  private stopSource(source: AudioBufferSourceNode): void {
    source.stop();
    if (this.event?.source === source) this.event = undefined;
    if (this.playing.delete(source)) this.throttle.finish();
  }

  play(id: Cue, volume = 1, pan = 0, own = true, group?: SoundGroup, delaySeconds = 0): void {
    const ctx = this.ctx;
    const channel = channelFor(id);
    if (this.quiet || !ctx || !this.buses || ctx.state !== 'running' || !(volume > .01) ||
        !this.channelVolume(channel)) return;
    const priority = PRIORITY[id];
    // 巨龙结算、掉落和升级常在同一帧到达，只保留最重要的乐句。
    if (priority && this.event && priority <= this.event.priority) return;
    const base = fallback(id);
    const bank = this.banks.get(channel === 'music' ? 'events' : 'sfx');
    const clips = bank && sheet[id];
    const buffer = clips ? bank : base && this.buffers.get(base);
    if (!buffer) return;
    const important = own || IMPORTANT.has(id);
    const fall = base === 'monsterDeath' && id !== 'ancientDragonDeath';
    let replace: AudioBufferSourceNode | undefined;
    if (base === 'monsterDeath') {
      // 倒地声已满两组时只能替换另一组。总声道满时也可让更远的普通战斗声让位。
      let falls = 0, quietFall = volume, quietCombat = volume;
      let replaceFall: AudioBufferSourceNode | undefined;
      for (const [source, voice] of this.playing) {
        if (voice.fall) {
          falls++;
          if (voice.volume < quietFall) { replaceFall = source; quietFall = voice.volume; }
        }
        if (voice.distantCombat && voice.volume < quietCombat) { replace = source; quietCombat = voice.volume; }
      }
      if (fall && falls >= 2) {
        if (!replaceFall) return;
        replace = replaceFall;
      } else if (!this.throttle.full(important)) {
        replace = undefined;
      }
    }
    // 替换沿用原名额，仍先做重复声检查。未获准的声音不能打断正在播放的声音。
    const beat = own && typeof group === 'object' && 'workBeat' in group ? group.workBeat : undefined;
    if (!this.throttle.tryStart(id, performance.now(), volume, important, !!replace, beat)) return;
    if (replace) this.stopSource(replace);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const mix = id === 'otherPlayerDeath' || id === 'ancientDragonDeath' ? FALLS[id] : base && MIX[base];
    const jitter = channel === 'music' ? 0 : (mix?.jitter ?? .022);
    source.playbackRate.value = 1 + (Math.random()*2-1)*jitter;
    const gain = ctx.createGain();
    gain.gain.value = (LEVELS[id] ?? (channel === 'music' ? .88 : mix?.gain ?? .45)) * Math.min(1,volume);
    source.connect(gain);
    let last: AudioNode = gain;
    if (pan !== 0 && Number.isFinite(pan) && typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1,pan));
      gain.connect(panner);
      last = panner;
    }
    last.connect(this.buses[channel]);
    if (priority) {
      this.event?.source.stop();
      this.event = { source, priority };
    }
    if (typeof group === 'string') this.cancel(group);
    source.onended = () => {
      if (source === this.event?.source) this.event = undefined;
      if (this.playing.delete(source)) this.throttle.finish();
      last.disconnect();
      source.disconnect();
    };
    // 让音频时钟负责排程。图集里的人物撞地前有一小段衣料声，备用低响则直接对齐触地。
    const delay = id === 'victory' ? FALLS.victoryDelaySeconds :
      id === 'otherPlayerDeath' && clips ? Math.max(0, delaySeconds - FALLS.playerLeadSeconds) : delaySeconds;
    const when = delay > 0 ? ctx.currentTime + delay : 0;
    this.playing.set(source, { channel, group, when, volume, fall, distantCombat: !important && channel === 'combat' });
    if (clips) {
      const index = variant(clips.length,this.last.get(id));
      this.last.set(id,index);
      const [offset, duration] = clips[index];
      source.start(when,offset,duration);
    } else if (when) source.start(when);
    else source.start();
  }

  private mix(): void {
    if (!this.ctx || !this.master || !this.buses) return;
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(MASTER_VOLUME*this.settings.volume/100,now,.012);
    for (const channel of Object.keys(this.buses) as Channel[])
      this.buses[channel].gain.setTargetAtTime(this.channelVolume(channel)/100,now,.012);
  }

  private refresh(): void {
    if (this.quiet || this.ctx?.state !== 'running') return;
    this.tracks?.update(this.scene, !!this.channelVolume('music'), !!this.channelVolume('ambient'));
  }

  private readonly wake = (): void => {
    if (this.quiet || this.failed || navigator.userActivation?.hasBeenActive === false) return;
    if (!this.ctx) {
      try {
        this.open();
      } catch {
        this.failed = true;
        return;
      }
    }
    if (this.ctx && (this.ctx.state !== 'running' || this.resting)) {
      this.resting = false;
      void this.ctx.resume().then(this.onState).catch(() => {});
    }
  };

  private readonly onState = (): void => {
    if (this.ctx?.state !== 'running' || this.quiet) {
      this.stopPlayback();
      return;
    }
    // 后台也会收到其他标签页的设置，恢复播放前按最新开关和音量重新混音。
    this.mix();
    for (const bank of ['sfx','events'] as const) {
      if (!this.bankEnabled(bank)) {
        this.requests.get(bank)?.abort();
        this.requests.delete(bank);
        continue;
      }
      if (this.banks.has(bank) || this.requests.has(bank)) continue;
      const request = new AbortController();
      this.requests.set(bank,request);
      void loadAudio(bank,request.signal).then(buffer => {
        if (!request.signal.aborted) this.banks.set(bank,buffer);
      }).catch(() => { /* 保留对应短音的本地回退。 */ }).finally(() => {
        if (this.requests.get(bank) === request) this.requests.delete(bank);
      });
    }
    this.refresh();
  };

  private open(): void {
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 6;
    limiter.ratio.value = 6;
    limiter.attack.value = .003;
    limiter.release.value = .15;
    limiter.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.connect(limiter);
    this.ctx = ctx;
    this.buses = { music:ctx.createGain(), combat:ctx.createGain(), ui:ctx.createGain(), ambient:ctx.createGain() };
    for (const node of Object.values(this.buses)) node.connect(this.master);
    this.tracks = new AudioTracks(ctx,this.buses);
    ctx.onstatechange = this.onState;
    this.onState();
    this.renderFrom(ctx,0);
  }

  private renderFrom(ctx: AudioContext, index: number): void {
    if (index >= SOUND_IDS.length) return;
    const id = SOUND_IDS[index];
    // 近战和金币的噪声与滤波按原版设备采样率计算，其他应急短音仍用 24 kHz。
    const rate = id in cues.foley.layers ? ctx.sampleRate : 24000;
    const samples = renderSound(id, rate);
    const buffer = ctx.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples,0);
    this.buffers.set(id,buffer);
    setTimeout(() => this.renderFrom(ctx,index+1),0);
  }

  private stopClips(): void {
    for (const source of this.playing.keys()) source.stop();
    this.playing.clear();
    this.event = undefined;
    this.throttle = new SoundThrottle();
  }

  private stopPlayback(): void {
    this.stopClips();
    this.tracks?.stop();
    for (const request of this.requests.values()) request.abort();
    this.requests.clear();
  }

  private silence(): void {
    this.stopPlayback();
    if (this.ctx) {
      this.resting = true;
      void this.ctx.suspend().catch(() => {});
    }
  }
}
