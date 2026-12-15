import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MONSTER_KINDS, STATE_DEAD, STATE_IDLE } from '@mmo/shared';
import type { MonsterKind } from '@mmo/shared';
import cues from '../src/assets/audio/cues.json';
import { Game } from '../src/game';
import { HitSparks } from '../src/meleeEffects';
import { DEFAULT_SETTINGS } from '../src/settings';
import { SoundPlayer } from '../src/sound';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function setup() {
  vi.stubGlobal('window', { addEventListener: vi.fn() });
  vi.stubGlobal('document', { addEventListener: vi.fn(), hidden: false });
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const sound = new SoundPlayer(DEFAULT_SETTINGS);
  const source = () => ({
    start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), onended: () => {},
    playbackRate: { value: 1 }, buffer: undefined,
  });
  const sources: ReturnType<typeof source>[] = [];
  const gains: { value: number }[] = [];
  const banks = new Map([['sfx', 'samples'], ['events', 'events']]);
  Object.assign(sound, {
    ctx: {
      state: 'running', get currentTime() { return 10 + now / 1000; },
      createBufferSource: () => { const s = source(); sources.push(s); return s; },
      createGain: () => { const gain = { value: 0 }; gains.push(gain); return { gain, connect: vi.fn(), disconnect: vi.fn() }; },
    },
    buses: { combat: {}, music: {} }, banks, buffers: new Map([['monsterDeath', 'thud'], ['playerDeath', 'melody']]),
  });
  const game = Object.create(Game.prototype) as Game;
  const scene = new THREE.Scene(), sparks = new HitSparks(scene, () => now);
  const remotes = new Map();
  const targeting = { targetId: 2 };
  const play = vi.spyOn(sound, 'play');
  Object.assign(game, {
    sound, sparks, remotes, selfId: 1, targeting, local: { x: 0, z: 0 },
    rig: { camera: new THREE.OrthographicCamera() }, projected: new THREE.Vector3(),
    mageEffects: { remove: vi.fn() }, skillEffects: { remove: vi.fn() }, telegraphs: { remove: vi.fn() },
    castVersions: new Map(),
  });
  function add(id: number, kind?: MonsterKind, clip?: string) {
    const root = new THREE.Group();
    scene.add(root);
    const view = { root, setHp: vi.fn(), setDead: vi.fn(), dispose: () => root.removeFromParent(),
      deathContactTime: clip === 'Death01' || clip === 'Death02' ? cues.foley.falls.impactSeconds[clip] : 0 };
    remotes.set(id, { view, kind: kind ? 'monster' : 'player', monsterKind: kind, dead: false,
      buffer: { push: vi.fn() } });
    return view;
  }
  function snap(id: number, distance = 1, dead = true) {
    game.handleMessage({ t: 'snap', time: now, entities: [[id, distance, 0, dead ? STATE_DEAD : STATE_IDLE, dead ? 0 : 20]] });
  }
  function step(ms: number, dt = 0) { now = ms; sparks.update(dt); }
  return { game, sound, scene, banks, sources, gains, play, add, snap, step, sparks };
}

describe('倒地声与最后一次接触', () => {
  it.each(MONSTER_KINDS)('%s 只在首次倒地时触发，进入视野时已倒地不补播', kind => {
    const { game, add, snap, step, play, sources, gains } = setup();
    add(2, kind);
    game['setRemoteDead'](game['remotes'].get(2)!, true, true);
    snap(2); step(1);
    expect(play).not.toHaveBeenCalled();
    snap(2, 1, false); snap(2); snap(2); step(10); snap(2); step(80);
    const cue = `${kind}Death` as const;
    expect(play).toHaveBeenCalledExactlyOnceWith(cue, 1, expect.any(Number), true, 'fall-2', 0);
    expect(cues.sfx[cue]).toHaveLength(kind === 'ancientDragon' ? 2 : 3);
    expect(cues.sfx[cue]).toContainEqual(sources[0].start.mock.calls[0].slice(1));
    expect(gains[0].value).toBe(kind === 'ancientDragon' ? .65 : .38);
  });

  it.each([.17, .33])('按 %s 秒的接触时间排程，只等待剩余时间', delay => {
    const { sparks, play, sources, add, snap, step } = setup();
    const target = add(2, 'wolf').root;
    const impact = vi.fn();
    sparks.hit({ target, swing: true, contactTime: delay, height: 1, onImpact: impact });
    // 模拟慢帧，实际过了 120 毫秒，渲染只前进了 50 毫秒。
    step(120, .05); snap(2);
    expect(sources[0].start.mock.calls[0][0]).toBeCloseTo(10 + delay);
    step(340, delay);
    expect(impact).toHaveBeenCalledOnce();
    expect(play).toHaveBeenCalledOnce();
    sparks.dispose();
  });

  it('没有 hit 不等，延迟接触最多等 350 毫秒，不同目标互不影响', () => {
    const { sparks, play, add, snap, sources, step } = setup();
    sparks.hit({ target: add(2,'bull').root, swing: true, height: 2, contactTime: .5 });
    add(3,'ghost'); snap(2); snap(3);
    expect(sources.map(s => s.start.mock.calls[0][0])).toEqual([10.35, 0]);
    step(515, .51);
    expect(play.mock.calls.map(([id]) => id)).toEqual(['bullDeath', 'ghostDeath']);
    sparks.dispose();
  });

  it.each([6, 8, 60])('每秒 %i 帧时星辉弹落点与倒地声对齐，反甲和追加伤害不重复发声', fps => {
    const { game, scene, add, snap, play, sources, step, sparks } = setup();
    const target = Object.assign(add(2, 'demon'), { headY: 1, flash: vi.fn(), reactToHit: vi.fn() });
    Object.assign(game, {
      selfView: { weaponKind: 'staff', shoot: vi.fn(), root: new THREE.Group() },
      net: { serverNow: () => 0 }, mageEffects: { release: vi.fn() }, floating: { spawn: vi.fn() },
    });
    scene.add(game['selfView']!.root);
    const hit = { t: 'hit' as const, from: 1, to: 2, damage: 20 };
    game.handleMessage({ ...hit, shot: { origin: { x: 0, z: 0 }, target: { x: 1, z: 0 }, interval: 1100, staff: true } });
    game.handleMessage({ ...hit, skillFx: { set: 'spellEcho' } });
    game.handleMessage({ ...hit, skillFx: { thorns: true } });
    target.flash.mockClear();
    const dt = Math.min(.1, 1 / fps);
    step(1000 / fps, dt);
    snap(2); snap(2);
    expect(play.mock.calls.map(([id]) => id)).toEqual(['spellCast', 'spellImpact', 'demonDeath']);
    expect(sources[1].start.mock.calls[0][0]).toBeCloseTo(10.33);
    expect(sources[2].start.mock.calls[0][0]).toBeCloseTo(10.33);
    for (let frame = 2; frame <= fps; frame++) {
      const now = frame * 1000 / fps;
      step(now, dt);
      expect(target.flash).toHaveBeenCalledTimes(now < 330 ? 0 : 1);
    }
    expect(play).toHaveBeenCalledTimes(3);
    sparks.dispose();
  });

  it.each([3, 4])('飞行途中实体 %i 离场，只撤销涉及它的待播命中', id => {
    const { add, sound, sources, game, step } = setup();
    add(3); add(4, 'demon');
    sound.play('fireHit', 1, 0, true, { from: 3, to: 4 }, .33);
    sound.play('crit', 1, 0, true, { from: 3, to: 4 }, .33);
    sound.play('iceHit', 1, 0, true, { from: 6, to: 5 }, .33);
    step(100);
    expect(sound.pendingImpactDelay(4)).toBeCloseTo(.23);
    game.handleMessage({ t: 'leave', ids: [id] });
    expect(sound.pendingImpactDelay(4)).toBe(0);
    expect(sound.pendingImpactDelay(5)).toBeCloseTo(.23);
    step(400);
    sound.cancelImpactsFor(5);
    expect(sources.map(s => s.stop.mock.calls.length)).toEqual([1, 1, 0]);
  });

  it('战斗静音后重新打开，不补播飞行中的命中或倒地声', () => {
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: true } });
    const { sound, sources, add, snap, step } = setup();
    const settings = sound['settings'];
    add(2, 'slime');
    sound.play('fireHit', 1, 0, true, { from: 1, to: 2 }, .33);
    step(120);
    snap(2);
    expect(sources[1].start.mock.calls[0][0]).toBeCloseTo(10.33);
    sound.setSettings({ ...settings, combatVolume: 0 });
    sound.setSettings(settings);
    step(400);
    snap(2);
    expect(sources.map(s => s.stop.mock.calls.length)).toEqual([1, 1]);
  });

  it.each([['Death01', .933], ['Death02', 1.133]] as const)('%s 用音频时钟提前播放衣料声，落地不播本人旋律', (clip, at) => {
    const { add, snap, step, sources, play, gains } = setup();
    add(2, undefined, clip);
    snap(2);
    expect(sources[0].start.mock.calls[0][0]).toBeCloseTo(10+at-.1);
    step(1800); snap(2);
    expect(play).toHaveBeenCalledExactlyOnceWith('otherPlayerDeath', 1, expect.any(Number), true, 'fall-2', at);
    expect(gains[0].value).toBe(.42);
  });

  it('离场和退出世界撤销排程，听距外和后台不发声', () => {
    const { game, add, snap, sound, sources } = setup();
    add(2,undefined,'Death01'); snap(2); game.handleMessage({ t: 'leave', ids: [2] });
    expect(sources[0].stop).toHaveBeenCalledOnce();
    add(2,'demon'); snap(2, 31);
    add(3,'wolf'); snap(3); sound.leaveWorld();
    expect(sources[1].stop).toHaveBeenCalledOnce();
    add(4,'bull'); Object.assign(document, { hidden: true }); snap(4);
    expect(sources).toHaveLength(2);
  });

  it('分别调零战斗和音乐只撤销对应的排程，两个开关都关闭时停止全部声音', () => {
    const { add, snap, sound, sources, step } = setup();
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: true } });
    const settings = sound['settings'];
    add(2, undefined, 'Death01'); snap(2);
    sound.play('victory');
    sound.setSettings({ ...settings, combatVolume: 0 });
    expect(sources[0].stop).toHaveBeenCalledOnce();
    expect(sources[1].stop).not.toHaveBeenCalled();
    sound.setSettings({ ...settings, musicVolume: 0 });
    expect(sources[1].stop).toHaveBeenCalledOnce();
    sound.setSettings(settings);
    step(100);
    add(3, undefined, 'Death02'); snap(3);
    sound.play('victory');
    Object.assign(sound['ctx']!, { suspend: vi.fn().mockResolvedValue(undefined) });
    sound.setSettings({ ...settings, sfxEnabled: false, musicEnabled: false });
    expect(sources).toHaveLength(4);
    for (const source of sources) expect(source.stop).toHaveBeenCalledOnce();
  });

  it('关闭音效撤销战斗、脚步和界面声音，保留音乐短曲，反向切换后不补播', () => {
    const { sound, sources, step } = setup();
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: true } });
    const effects = () => {
      sound.play('otherPlayerDeath', 1, 0, true, 'fall-2', 1);
      sound.play('stepGrass');
      sound.play('click');
    };
    effects();
    sound.play('victory');
    expect(sources).toHaveLength(4);
    sound.setSettings({ ...DEFAULT_SETTINGS, sfxEnabled: false });
    for (const source of sources.slice(0, 3)) expect(source.stop).toHaveBeenCalledOnce();
    expect(sources[3].stop).not.toHaveBeenCalled();
    step(100);
    effects();
    expect(sources).toHaveLength(4);
    sound.setSettings({ ...DEFAULT_SETTINGS, musicEnabled: false });
    expect(sources[3].stop).toHaveBeenCalledOnce();
    sound.play('victory');
    expect(sources).toHaveLength(4);
    effects();
    expect(sources).toHaveLength(7);
    sound.setSettings(DEFAULT_SETTINGS);
    for (const source of sources.slice(4)) expect(source.stop).not.toHaveBeenCalled();
    expect(sources).toHaveLength(7);
  });
});

describe('倒地混音', () => {
  const crowd = ['fireHit','iceHit','burstHit','spellImpact','block','absorb','crit','gunshot',
    'roll','jump','shield','charge','taunt','battleFury'] as const;

  it.each([10, 14])('占满 %i 个声道时新倒地声仍能替换较远的声音，旧回调不重复释放名额', limit => {
    const { sound, sources } = setup();
    const own = limit === 14;
    sound.play('wolfDeath', .15, 0, false, 'fall-3');
    sound.play('bullDeath', .3, 0, false, 'fall-4');
    for (const id of crowd.slice(0, limit - 2)) sound.play(id, .6, 0, own);
    expect(sources).toHaveLength(limit);
    sound.play('slimeDeath', own ? 1 : .45, 0, own, 'fall-2');
    expect(sources[0].stop).toHaveBeenCalledOnce();
    expect(sources[1].stop).not.toHaveBeenCalled();
    expect(sources).toHaveLength(limit + 1);
    expect(cues.sfx.slimeDeath).toContainEqual(sources[limit].start.mock.calls[0].slice(1));
    sources[0].onended();
    sound.play('taunt', 1, 0, own);
    expect(sources).toHaveLength(limit + 1);
    sources[1].onended();
    sound.play('taunt', 1, 0, own);
    expect(sources).toHaveLength(limit + 2);
  });

  it('锁定目标优先替换远处战斗声，保留本人声音和巨龙预警', () => {
    const { sound, sources, add, snap } = setup();
    sound.play('breath', .05, 0, false);
    sound.play('roll', .04, 0, true);
    sound.play('gunshot', .2, 0, false);
    for (const id of crowd) sound.play(id, 1);
    expect(sources).toHaveLength(14);
    add(2, 'wolf'); snap(2);
    expect(sources).toHaveLength(15);
    expect(sources.filter(s => s.stop.mock.calls.length)).toEqual([sources[2]]);
  });

  it('短时间重复同类声音被拦截时不能误停另一只怪的声音', () => {
    const { sound, sources } = setup();
    sound.play('wolfDeath', 1);
    sound.play('bullDeath', .2, 0, false);
    sound.play('wolfDeath', .6, 0, false);
    expect(sources).toHaveLength(2);
    expect(sources[1].stop).not.toHaveBeenCalled();
  });

  it('同帧优先锁定与近处目标，巨龙另计，旧声音结束释放名额', () => {
    const { sources, add, game, sound } = setup();
    add(3, 'wolf'); add(4, 'bull'); add(5, 'ancientDragon'); add(2, 'slime');
    game.handleMessage({ t: 'snap', time: 10, entities: [
      [3, 6, 0, STATE_DEAD, 0], [4, 2, 0, STATE_DEAD, 0],
      [5, 3, 0, STATE_DEAD, 0], [2, 15, 0, STATE_DEAD, 0],
    ] });
    expect(sources).toHaveLength(3);
    for (const [i, key] of (['slimeDeath','bullDeath','ancientDragonDeath'] as const).entries())
      expect(cues.sfx[key]).toContainEqual(sources[i].start.mock.calls[0].slice(1));
    sound.play('ghostDeath', .9);
    expect(sources[1].stop).toHaveBeenCalledOnce();
    sources[0].onended();
    sound.play('wolfDeath', .3);
    expect(sources).toHaveLength(5);
  });

  it('连续击杀不重复同一采样，图集未加载时其他玩家只用低沉落地声', () => {
    const { sound, sources, banks, step } = setup();
    sound.play('wolfDeath'); step(100); sound.play('wolfDeath');
    expect(sources[0].start.mock.calls[0]).not.toEqual(sources[1].start.mock.calls[0]);
    sources[0].onended(); sources[1].onended();
    banks.clear();
    sound.play('otherPlayerDeath', 1, 0, true, 'fall-2', .933); sound.play('playerDeath');
    expect(sources[2].start.mock.calls[0][0]).toBeCloseTo(10.1 + .933);
    expect(sources.slice(-2).map(s => s.buffer)).toEqual(['thud', 'melody']);
  });

  it('胜利音乐给巨龙腾出起音时间，倒地短曲可以打断它', () => {
    const { sound, sources } = setup();
    sound.play('victory'); sound.play('levelUp');
    expect(sources).toHaveLength(1);
    expect(sources[0].start).toHaveBeenCalledWith(10.75, ...cues.events.victory[0]);
    sound.play('fallen');
    expect(sources[0].stop).toHaveBeenCalledOnce();
    expect(sources[1].start).toHaveBeenCalledWith(0, ...cues.events.fallen[0]);
  });
});
