import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { emptyMap, readBag, REGEN_DELAY_MS, Terrain } from '@mmo/shared';
import type { BossStatus, Village } from '@mmo/shared';
import { Footprints } from '../src/footprints';
import { Game } from '../src/game';
import { channelFor, SoundThrottle, variant } from '../src/sound';
import { renderSound, SOUND_IDS } from '../src/synth';
import { rangedImpactCue, region, SONGS, stepCue, ValleyAudio } from '../src/valleyAudio';
import cues from '../src/assets/audio/cues.json';
import manifest from '../src/assets/audio/manifest.json';

const homes: Village[] = [
  { faction: 'stonewatch', name: '石溪村', x: 18, z: 30 },
  { faction: 'tidebound', name: '晨渡村', x: 109, z: 30 },
];
const field = { x: 63, z: 31 };
const dragon = { x: 63, z: 99 };

describe('七桥之声', () => {
  it('入夜仅更换自然底声，保留村庄、流水、营火和战斗音轨', () => {
    const map = emptyMap(128), play = vi.fn();
    const music = new ValleyAudio(map, homes, dragon);
    expect(music.update(0, homes[1], null, 0, play, undefined, true))
      .toMatchObject({ theme:'tidebound', backdrop:'night', nearby:'river' });
    expect(music.update(300, homes[1], null, 300, play, undefined, false))
      .toMatchObject({ theme:'tidebound', backdrop:'birds', nearby:'river' });
    expect(region(map,homes,field,undefined,true)).toMatchObject({theme:'valley',backdrop:'night'});
    const camp: typeof map = { ...map, sites: { objects:[{id:'hearth_dew',kind:'hearth',model:'FirePit',name:'野外营火',...field,at:field}],props:[] } };
    expect(region(camp,homes,field,new Set(['hearth_dew']),true))
      .toEqual({ theme:'valley', backdrop:'night', nearby:'fire' });
    expect(region(camp,homes,field,new Set(),true).nearby).toBeUndefined();
    expect(music.update(600, dragon, {phase:'alive',enrageAt:550} as BossStatus, 600, play, undefined, true))
      .toMatchObject({ theme:'dragon', backdrop:'night', rhythm:'fury' });
  });
  it('每次过境要停留满两秒才换曲，河岸和村庄的环境层可以先改变', () => {
    const map = emptyMap(128), play = vi.fn();
    const music = new ValleyAudio(map, homes, dragon);
    expect(music.update(0, homes[0], null, 0, play)).toMatchObject({ theme: 'stonewatch', backdrop: 'birds' });
    expect(music.update(120, field, null, 0, play)).toBeUndefined();
    expect(music.update(250, field, null, 0, play)?.theme).toBe('stonewatch');
    expect(music.update(500, homes[0], null, 0, play)?.theme).toBe('stonewatch');
    expect(music.update(1000, homes[1], null, 0, play)).toMatchObject({ theme: 'stonewatch', nearby: 'river' });
    expect(music.update(2700, homes[1], null, 0, play)?.theme).toBe('stonewatch');
    expect(music.update(3000, homes[1], null, 0, play)?.theme).toBe('tidebound');
    expect(play).not.toHaveBeenCalled();
    map.terrain[31 * 128 + 61] = Terrain.Water;
    map.terrain[31 * 128 + 63] = Terrain.Forest;
    expect(region(map, homes, field)).toEqual({ theme: 'valley', backdrop: 'forest', nearby: 'river' });
    expect(region({ ...map, landmarks: [{ ...field, kind: 'ruins', name: '旧哨站' }] }, homes, field).theme).toBe('ruins');
  });

  it('持续交战后才叠加战鼓，单次命中、脱战、倒地都不延续节奏', () => {
    const music = new ValleyAudio(emptyMap(128), homes, dragon);
    const rhythm = (now: number) => music.update(now, field, null, now, vi.fn())?.rhythm;
    music.hit(0, false, false);
    expect(rhythm(4000)).toBeUndefined();
    music.hit(4100, false, false);
    expect(rhythm(4300)).toBe('pursuit');
    music.hit(4500, true, false);
    expect(rhythm(4600)).toBe('fury');
    expect(rhythm(4500 + REGEN_DELAY_MS)).toBeUndefined();
    music.hit(13000, false, false);
    expect(rhythm(13000)).toBeUndefined();
    music.hit(17500, false, false);
    expect(rhythm(17500)).toBe('pursuit');
    music.resetBattle();
    expect(rhythm(17501)).toBeUndefined();
  });

  it('全图广播不打断远处音乐，近场巨龙战仅进场咆哮一次，狂暴看服务器时间，结算去重', () => {
    const music = new ValleyAudio(emptyMap(128), homes, dragon);
    const play = vi.fn();
    const boss: BossStatus = { phase: 'alive', level: 20, defeats: 0, enrageAt: 9000 };
    expect(music.update(0, field, boss, 8000, play)?.theme).toBe('valley');
    expect(music.update(250, dragon, { ...boss, enrageAt: undefined }, 8500, play)?.theme).toBe('valley');
    const active = music.update(500, dragon, boss, 8999, play);
    expect(active?.theme).toBe('dragon');
    expect(active?.rhythm).toBeUndefined();
    expect(music.update(750, dragon, boss, 9000, play)?.rhythm).toBe('fury');
    const done: BossStatus = { phase: 'settling', level: 20, defeats: 0 };
    music.bossEnded(done, play);
    expect(music.update(1000, dragon, done, 9010, play)?.theme).toBe('valley');
    expect(play.mock.calls).toEqual([['roar'], ['victory']]);
  });

  it('脚下地面、桥的材质和靴子各有音色，双脚同帧着地只响一次，即便足印贴图缺失', () => {
    const map = { ...emptyMap(8), bridges: [{ x: 3, z: 0, w: 1, d: 1, style: 'timber' as const }] };
    map.terrain.set([Terrain.Grass, Terrain.Road, Terrain.Bank, Terrain.Bridge, Terrain.Bridge]);
    for (const [x, name] of ['Grass', 'Dirt', 'Wet', 'Wood', 'Stone'].entries()) {
      expect(stepCue(map, x, 0, false)).toBe('bare' + name);
      expect(stepCue(map, x, 0, true)).toBe('step' + name);
    }
    const prints = new Footprints(map, new Uint8Array(64), new Set());
    const step = prints.onStep = vi.fn();
    prints.update(100, new THREE.Camera(), {
      root: new THREE.Group(),
      sampleFeet: (_, emit) => { for (const side of [-1, 1]) emit(3, 0, 0, side, true, 1, true); },
    }, []);
    expect(step).toHaveBeenCalledExactlyOnceWith(3, 0, true, true);
  });

  it('金币入袋只触发一段原版双响，首次同步、重复确认和取仓不响', () => {
    const game: Game = Object.create(Game.prototype);
    const play = vi.fn();
    Object.assign(game, { sound: { play }, hud: { setInventory: vi.fn() }, military: { setInventory: vi.fn() } });
    game['onInventory'](readBag({ gold: 4 }), {});
    game['onInventory'](readBag({ gold: 9 }), {}, false, false, undefined, {}, {}, { item: 'gold', amount: 5 });
    expect(play).not.toHaveBeenCalled();
    game['onInventory'](readBag({ gold: 12 }), {});
    game['onInventory'](readBag({ gold: 12 }), {});
    expect(play).toHaveBeenCalledExactlyOnceWith('coin');
    expect(channelFor('coin')).toBe('ui');
    expect(cues.sfx).not.toHaveProperty('coin');
    expect(cues.foley.layers.coin.map(c => [c.at, c.hz])).toEqual([[0, 2640], [.075, 3520]]);
    expect(cues.foley.mix.coin).toEqual({ gain: .7, jitter: .03 });
  });

  it('原版近战按设备采样率合成，图集不覆盖，跑步音量与环境声分开配平', () => {
    for (const id of ['punch', 'slash', 'hurt', 'claw'] as const) {
      expect(cues.foley.layers[id].length).toBeGreaterThan(0);
      expect(cues.sfx).not.toHaveProperty(id);
      expect(channelFor(id)).toBe('combat');
    }
    expect(cues.foley.mix.slash).toEqual({ gain: .6, jitter: .06 });
    expect(cues.foley.mix.step.gain).toBeGreaterThan(.4);
    expect(rangedImpactCue({ guarded: true, chargedStrike: true }, false)).toBe('block');
    expect(rangedImpactCue({ absorbed: 12 }, false)).toBe('absorb');
    expect(rangedImpactCue({ chargedStrike: true }, false)).toBe('heavy');
    expect(rangedImpactCue({ spell: 'frostBolt' }, true)).toBe('iceHit');
    expect(rangedImpactCue(undefined, true)).toBe('spellImpact');
    expect(rangedImpactCue(undefined, false)).toBeNull();
  });

  it.each([
    ['剑', 'blade', {}, 'slash'],
    ['斧', 'axe', { chargedStrike: true, crit: true }, 'slash'],
    ['锤', 'hammer', { armorBreak: true, guarded: true }, 'slash'],
    ['徒手', undefined, {}, 'punch'],
    ['震退', 'axe', { repel: true }, 'punch'],
  ] as const)('%s 在命中时只播放一次原声，接触不叠音，空挥同样使用原声', (_, weaponKind, fx, cue) => {
    const game: Game = Object.create(Game.prototype);
    const playAt = vi.fn(), hit = vi.fn();
    const self = { root: new THREE.Group(), attack: vi.fn(() => true), armed: !!weaponKind, weaponKind };
    const target = { root: new THREE.Group(), flash: vi.fn(), reactToHit: vi.fn() };
    target.root.position.set(3, 0, 2);
    Object.assign(game, { selfId: 1, sparks: { hit }, playAt, net: { serverNow: () => 0 },
      skillEffects: { impact: vi.fn() }, viewOf: (id: number) => id === 1 ? self : target,
      floating: { spawn: vi.fn() } });
    game['onHit'](1, 2, 20, undefined, fx);
    expect(playAt).toHaveBeenCalledExactlyOnceWith(cue, 3, 2, true);
    hit.mock.calls[0][0].onImpact();
    expect(playAt).toHaveBeenCalledOnce();
    expect(target.flash).toHaveBeenCalledOnce();
    game['onAttackMiss'](1, { x: 0, z: 1 });
    expect(playAt).toHaveBeenLastCalledWith(weaponKind ? 'slash' : 'punch', 0, 0, true);
    expect(playAt).toHaveBeenCalledTimes(2);
  });

  it('怪物打本人用受击声，打其他玩家用利爪声，接触不再补播受伤音', () => {
    const game: Game = Object.create(Game.prototype);
    const playAt = vi.fn(), hit = vi.fn();
    const wolf = { root: new THREE.Group(), attack: () => false, inForeground: true };
    const self = { root: new THREE.Group(), flash: vi.fn(), reactToHit: vi.fn() };
    Object.assign(game, { selfId: 1, selfMaxHp: 100, sparks: { hit }, playAt,
      viewOf: (id: number) => id === 2 ? wolf : self, remotes: new Map([[2, { kind: 'monster', monsterKind: 'wolf' }]]),
      floating: { spawn: vi.fn() } });
    game['onHit'](2, 1, 30);
    expect(playAt).toHaveBeenCalledExactlyOnceWith('hurt', 0, 0, true);
    hit.mock.calls[0][0].onImpact();
    game['onHit'](2, 3, 16);
    hit.mock.calls[1][0].onImpact();
    expect(playAt.mock.calls.map(([id]) => id)).toEqual(['hurt', 'claw']);
  });

  it('恢复读条、迟到的中断不重播，取消时停止咏唱，护盾有独立的释放音', () => {
    const game: Game = Object.create(Game.prototype);
    const playAt = vi.fn(), cancel = vi.fn();
    const actor = { root: new THREE.Group(), setMageCast: vi.fn(), releaseSpell: vi.fn() };
    Object.assign(game, { selfId: 1, playAt, viewOf: () => actor, net: { serverNow: () => 0 },
      sound: { cancel }, mageEffects: { release: vi.fn(), cast: vi.fn() }, castVersions: new Map() });
    const cast = { id: 1, skill: 'arcaneBurst' as const, center: field, start: 0, until: 2000 };
    game['setMageCast'](2, cast, 1, true);
    game['setMageCast'](2, cast, 1);
    expect(playAt).not.toHaveBeenCalled();
    game['setMageCast'](2, { ...cast, id: 2 }, 2);
    cancel.mockClear();
    game['setMageCast'](2, null, 1);
    expect(cancel).not.toHaveBeenCalled();
    game['setMageCast'](2, null, 2);
    expect(cancel).toHaveBeenCalledExactlyOnceWith('cast-2');
    for (const skill of ['arcaneShield', 'arcaneBurst', 'fireBolt', 'frostBolt'] as const)
      game['onSpellRelease']({ t: 'spellRelease', skill, id: 2, from: field, to: field });
    expect(playAt.mock.calls.map(([id]) => id)).toEqual(['channel', 'shield', 'burst', 'fireCast', 'iceCast']);
  });

  it('远处声音不占本人最后四个名额，连续取样不会重复同一版', () => {
    const throttle = new SoundThrottle();
    for (let i = 0; i < 10; i++) expect(throttle.tryStart('claw', i * 50, .2, false)).toBe(true);
    expect(throttle.tryStart('punch', 500, .2, false)).toBe(false);
    for (let i = 0; i < 4; i++) expect(throttle.tryStart('slash', 500 + i * 50)).toBe(true);
    expect(throttle.tryStart('coin', 800)).toBe(false);
    for (const i of [0,1,2]) for (const rnd of [0,.6,.999])
      expect(variant(3, i, () => rnd)).not.toBe(i);
    expect((['victory', 'slash', 'stepDirt', 'rune'] as const).map(channelFor))
      .toEqual(['music','combat','ambient','ui']);
  });

  it('游戏发布包的每个文件都匹配素材指纹，短音间有保护区，下载量和常驻采样符合预算', () => {
    const files: Record<string, { bytes: number; sha256: string }> = manifest.files;
    for (const [name, { bytes, sha256 }] of Object.entries(files)) {
      const data = readFileSync(new URL('../src/assets/audio/' + name, import.meta.url));
      expect(data.length, name).toBe(bytes);
      expect(createHash('sha256').update(data).digest('hex'), name).toBe(sha256);
    }
    for (const [name, n] of Object.entries({ ...SONGS, pursuit: 1, fury: 1 }))
      for (let i = 0; i < n; i++) expect(files[name + '-' + i + '.mp3']).toBeDefined();
    for (const name of ['wind','forest','birds','river','fire','waste','rift','night','sfx','events'])
      expect(files[name + '.mp3']).toBeDefined();
    expect(Object.values(files).reduce((sum,file) => sum + file.bytes, 0)).toBeLessThan(20_000_000);
    expect(files['title-0.mp3'].bytes + files['sfx.mp3'].bytes + files['events.mp3'].bytes).toBeLessThan(2_000_000);
    let bankSeconds = 0;
    for (const bank of [cues.sfx, cues.events]) {
      let end = 0;
      for (const [offset, duration] of Object.values(bank).flat()) {
        expect(offset - end).toBeGreaterThan(.03);
        expect(duration).toBeGreaterThan(0);
        end = offset + duration;
      }
      bankSeconds += end + .04;
    }
    const fallback = SOUND_IDS.reduce((sum,id) => sum + renderSound(id, id in cues.foley.layers ? 96000 : 24000).byteLength, 0);
    // 两首交叉淡化，每首当前与下一段，两条战鼓，四层环境声，两张短音图集。
    const pcm = 4 * (6 * 10.06 * 32000 * 2 + (4 * 10 + bankSeconds) * 24000) + fallback;
    expect(pcm).toBeLessThan(32_000_000);
  });
});

it('同一帧预排的四击独立防重，仍受十四个短声的并发限制', () => {
  const throttle = new SoundThrottle();
  for (let i=0; i<10; i++) expect(throttle.tryStart('claw',i*50,.45,false)).toBe(true);
  for (let i=0; i<4; i++) {
    expect(throttle.tryStart('chopWood',500,1,true,false,i)).toBe(true);
    expect(throttle.tryStart('chopWood',500,1,true,false,i)).toBe(false);
  }
  expect(throttle.tryStart('coin',501)).toBe(false);
  throttle.finish();
  expect(throttle.tryStart('coin',501)).toBe(true);
});
