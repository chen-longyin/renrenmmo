import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it, vi } from 'vitest';
import { defaultAppearance } from '@mmo/shared';
import { readCombatPack } from '../combatPack';
import manifest from '../combat-manifest.json';
import axeCarry from '../src/axeCarry.json';
import axeGuard from '../src/axeGuard.json';
import { CharacterAssets } from '../src/entities';
import { WeaponMotions, motionStyle } from '../src/weaponMotions';
import type { MotionStyle } from '../src/weaponMotions';

// 只跳过贴图解码，保留游戏 GLB 的实际骨架、步态与坐姿。
const loader = new GLTFLoader().register(parser => {
  parser.loadTextureImage = async () => new THREE.Texture();
  return { name: 'test-texture' };
});
const read = (path: string) => readFileSync(new URL('../public/models/' + path, import.meta.url));
const pack = readCombatPack();

describe('持械动作包', () => {
  it('六种体型各自使用素材库发布的双手和法杖动作', () => {
    expect(manifest.assets).toHaveLength(12);
    for (const type of ['Regular', 'Teen', 'Superhero']) for (const sex of ['Male', 'Female']) {
      const body = sex.toLowerCase() + (type === 'Superhero' ? '' : '_' + type.toLowerCase());
      for (const [source, directory] of [['Staff', 'staff'], ['TwoHandAxe', 'two-hand']]) {
        const asset = manifest.assets.find(a => a.source === source + '/' + type + '_' + sex);
        expect(asset).toMatchObject({
          file: directory + '/human_' + body + '.glb', retargeted: false, sourceSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
        });
        if (directory === 'staff') expect(asset?.clips).toContain('Staff_Run');
        else expect(asset?.clips).toEqual(expect.arrayContaining([...Object.values(axeCarry), ...Object.values(axeGuard)]));
      }
    }
  });

  it('未安装时不请求专用文件，基础动画仍可使用', async () => {
    expect(readCombatPack('off').size).toBe(0);
    vi.stubEnv('HAS_COMBAT_PACK', '');
    try {
      const assets = new CharacterAssets();
      const load = vi.spyOn(assets['loader'], 'loadAsync');
      for (const style of ['staff', 'two-hand'] as const)
        expect(await assets.loadWeaponMotions(defaultAppearance('male'), style)).toBeNull();
      expect(load).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('拒绝残缺或内容与版本不符的动作包', () => {
    const root = fileURLToPath(new URL('../../../test/', import.meta.url));
    mkdirSync(root, { recursive: true });
    const folder = mkdtempSync(root + 'combat-pack-');
    try {
      const first = manifest.assets[0];
      expect(() => readCombatPack(folder)).toThrow(/ENOENT/);
      mkdirSync(folder + '/staff');
      writeFileSync(folder + '/' + first.file, Buffer.alloc(first.bytes));
      expect(() => readCombatPack(folder)).toThrow(/清单不一致/);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('兼容旧档，已穿盾时保留单手姿势，卸盾后切换双手动作', () => {
    expect(motionStyle({ mainHand: 'mage_staff_1' })).toBe('staff');
    expect(motionStyle({ mainHand: 'mage_pistol_7' })).toBeUndefined();
    expect(motionStyle({ mainHand: 'axe_2' })).toBe('two-hand');
    expect(motionStyle({ mainHand: 'dragon_hammer', offHand: 'shield_1' })).toBeUndefined();
    expect(motionStyle({ mainHand: 'dragon_hammer' })).toBe('two-hand');
  });

  it.runIf(pack.size > 0).each(['human_male', 'human_female', 'human_male_regular', 'human_female_regular', 'human_male_teen', 'human_female_teen'])(
    '%s 的两套动作与游戏骨架一致，斧锤挥击时双手持续贴合', async name => {
      const file = name + '.glb';
      const { scene: body, animations: baseClips } = await loader.parseAsync(
        Uint8Array.from(read('characters-v2/' + file)).buffer, '');
      for (const style of ['staff', 'two-hand'] as MotionStyle[]) {
        const entry = manifest.assets.find(a => a.file === style + '/' + file)!;
        const bytes = pack.get(entry.file)!;
        expect(bytes.length).toBe(entry.bytes);
        expect(bytes.length).toBeLessThan(384 * 1024);
        expect(createHash('sha256').update(bytes).digest('hex')).toBe(entry.sha256);
        const { scene, animations } = await loader.parseAsync(Uint8Array.from(bytes).buffer, '');
        expect(animations.map(clip => clip.name)).toEqual(entry.clips);
        const mixer = new THREE.AnimationMixer(body);
        const bones = new Set<string>();
        scene.getObjectByName('spine_01')!.traverse(node => bones.add(node.name));
        const upper = new Map(animations.map(clip => [clip.name, new THREE.AnimationClip(clip.name + '_upper', clip.duration,
          clip.tracks.filter(t => bones.has(t.name.split('.')[0])))]));
        const motions = new WeaponMotions(style, body, mixer, scene, animations, upper);
        const { socket } = motions;
        expect(socket.parent?.name).toBe('hand_r');
        expect(bones.has(socket.name)).toBe(true);
        const names = new Set(animations.flatMap(a => a.tracks.map(t => t.name.split('.')[0])));
        expect([...names].filter(id => !body.getObjectByName(id))).toEqual([]);
        const weapon = new THREE.Group();
        motions.mount(weapon, style === 'staff' ? 'staff' : 'axe');
        if (style === 'staff') {
          expect(motions.guide?.parent?.name).toBe('hand_l');
          const run = motions.run!;
          expect(run.getClip().duration).toBeCloseTo(28/30);
          expect(run.loop).toBe(THREE.LoopRepeat);
          const pos = (name: string) => body.getObjectByName(name)!.getWorldPosition(new THREE.Vector3());
          run.play();
          mixer.setTime(2/30);
          const grip = pos('StaffSocket');
          expect(pos('ball_l').y).toBeLessThan(.03);
          expect(pos('ball_r').y).toBeGreaterThan(.2);
          mixer.setTime(16/30);
          expect(pos('ball_r').y).toBeLessThan(.03);
          expect(pos('ball_l').y).toBeGreaterThan(.2);
          expect(pos('StaffSocket').distanceTo(grip)).toBeGreaterThan(.2);
          mixer.setTime(30/30);
          expect(pos('StaffSocket').distanceTo(grip)).toBeLessThan(.001);
          run.stop();
          continue;
        }
        const { palms, spacing } = socket.userData;
        const hands = ['hand_r', 'hand_l'].map(id => body.getObjectByName(id)!);
        const palm = new THREE.Vector3(), grip = new THREE.Vector3();
        const leg = ['thigh_r', 'calf_r', 'foot_r'].map(bone => body.getObjectByName(bone)!);
        // 按体型归一化。在挂点局部空间从柄尾向前，给大腿、小腿及护甲留出间隙。
        const shaft = new THREE.Ray(new THREE.Vector3(0, -.11 * motions.scale, 0), new THREE.Vector3(0, 1, 0));
        for (const [source, name] of Object.entries(axeCarry)) {
          const arm = animations.find(c => c.name === name)!;
          const right = new Set<string>();
          body.getObjectByName('clavicle_r')!.traverse(node => right.add(node.name));
          expect(arm.tracks.every(t => right.has(t.name.split('.')[0]))).toBe(true);
          const original = baseClips.find(c => c.name === source)!;
          expect(original.duration).toBeCloseTo(arm.duration, 5);
          const base = mixer.clipAction(original);
          const action = motions.carry(base)!;
          expect(action.getClip().name).toBe(name);
          expect(action.getClip().tracks).toContain(original.tracks.find(t => t.name === 'hand_l.quaternion'));
          expect(motions.carry(base)).toBe(action);
          action.play();
          let max = 0, gap = Infinity;
          const shoulder = body.getObjectByName('upperarm_r')!;
          const swing = new THREE.Box3();
          for (let frame = 0; frame < arm.duration * 60; frame++) {
            mixer.setTime(frame / 60);
            hands[0].localToWorld(palm.fromArray(palms[0]));
            socket.localToWorld(grip.set(0, spacing, 0));
            max = Math.max(max, palm.distanceTo(grip));
            const [hip, knee, foot] = leg.map(joint => socket.worldToLocal(joint.getWorldPosition(new THREE.Vector3())));
            gap = Math.min(gap, shaft.distanceSqToSegment(hip!, knee!), shaft.distanceSqToSegment(knee!, foot!));
            if (source.startsWith('Jog_')) {
              const wrist = hands[0].getWorldPosition(new THREE.Vector3());
              const elbow = hands[0].parent!.getWorldPosition(new THREE.Vector3());
              const pivot = shoulder.getWorldPosition(new THREE.Vector3());
              const bend = elbow.clone().sub(pivot).angleTo(wrist.clone().sub(elbow));
              expect(THREE.MathUtils.radToDeg(bend), name).toBeGreaterThan(20);
              swing.expandByPoint(wrist.sub(pivot).divideScalar(motions.scale));
            }
          }
          expect(max, name).toBeLessThan(.003);
          expect(Math.sqrt(gap) / motions.scale, name).toBeGreaterThan(.14);
          if (!swing.isEmpty()) expect(swing.max.z - swing.min.z, name).toBeGreaterThan(source === 'Jog_Fwd_Loop' ? .36 : .24);
          action.stop();
        }
        for (const [source, name] of Object.entries(axeGuard)) {
          const guard = animations.find(c => c.name === name)!;
          const base = mixer.clipAction(baseClips.find(c => c.name === source)!);
          const action = motions.carry(base, 'double')!;
          expect(action).toBe(motions.carry(base, 'double'));
          expect(action).not.toBe(motions.carry(base));
          expect(action.getClip().name).toBe(name);
          expect(base.getClip().duration).toBeCloseTo(guard.duration, 5);
          const lower = (track: THREE.KeyframeTrack) => !bones.has(track.name.split('.')[0]);
          expect(guard.tracks.some(lower)).toBe(false);
          expect(action.getClip().tracks.filter(lower)).toEqual(base.getClip().tracks.filter(lower));
          // 测量实际合成动作，排除骨盆位移。半帧采样也要保持双手贴合。
          const pos = (id: string) => body.getObjectByName(id)!.getWorldPosition(new THREE.Vector3());
          const torso = new THREE.Box3();
          let max = 0;
          action.play();
          for (let frame = 0; frame < guard.duration * 60; frame++) {
            mixer.setTime(frame / 60);
            const axis = pos('neck_01').sub(pos('pelvis'));
            const left = pos('upperarm_l'), right = pos('upperarm_r');
            torso.expandByPoint(new THREE.Vector3(
              THREE.MathUtils.radToDeg(Math.atan2(axis.z, axis.y)),
              (left.z - right.z) / motions.scale,
              (pos('AxeSocket').y - (right.y + left.y) / 2) / motions.scale,
            ));
            for (const [i, hand] of hands.entries()) {
              hand.localToWorld(palm.fromArray(palms[i]));
              socket.localToWorld(grip.set(0, i ? 0 : spacing, 0));
              max = Math.max(max, palm.distanceTo(grip));
            }
          }
          expect(max, name).toBeLessThan(.003);
          const { x: lean, y: turn, z: bounce } = torso.getSize(new THREE.Vector3());
          expect(lean, name).toBeGreaterThan(1);
          expect(turn, name).toBeGreaterThan(.04);
          expect(bounce, name).toBeGreaterThan(.02);
          if (name === 'Axe_2H_Run') {
            expect(torso.min.x).toBeGreaterThan(8);
            expect(torso.max.x).toBeLessThan(22);
          }
          action.stop();
          // 换握时脚步保持同一进度，柄尾从右腿外侧绕过。覆盖前摆和回摆两种起点。
          const single = motions.carry(base)!;
          for (const [from, to] of [[single, action], [action, single]] as const) {
            const fade = .15;
            from.play().fadeOut(fade);
            to.play().fadeIn(fade);
            from.time = to.time = from === single ? 0 : guard.duration / 2;
            motions.blendGrip(from, to, fade);
            let gap = Infinity;
            for (let i = 0; i < 9; i++) {
              mixer.update(fade / 9);
              const [hip, knee] = leg.map(joint => socket.worldToLocal(joint.getWorldPosition(new THREE.Vector3())));
              gap = Math.min(gap, shaft.distanceSqToSegment(hip, knee));
            }
            expect(Math.sqrt(gap) / motions.scale, name).toBeGreaterThan(.14);
            from.stop();
            to.stop();
          }
        }
        for (const { full, upper: part } of motions.actions.values()) {
          for (const action of [full, part]) {
            action.setEffectiveTimeScale(1).play();
            let max = 0;
            for (let frame = 0; frame < action.getClip().duration * 60; frame++) {
              mixer.setTime(frame / 60);
              for (const [i, hand] of hands.entries()) {
                hand.localToWorld(palm.fromArray(palms[i]));
                socket.localToWorld(grip.set(0, i ? 0 : spacing, 0));
                max = Math.max(max, palm.distanceTo(grip));
              }
            }
            expect(max, action.getClip().name).toBeLessThan(.003);
            action.stop();
          }
        }
      }
    });
});
