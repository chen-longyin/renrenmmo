import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { describe, expect, it, vi } from 'vitest';
import { defaultAppearance } from '@mmo/shared';
import { readCombatPack } from '../combatPack';
import manifest from '../combat-manifest.json';
import { CharacterAssets } from '../src/entities';
import { WeaponMotions, motionStyle } from '../src/weaponMotions';
import type { MotionStyle } from '../src/weaponMotions';

const loader = new GLTFLoader();
const read = (path: string) => readFileSync(new URL('../public/models/' + path, import.meta.url));
const pack = readCombatPack();

/** 直接使用已发布身体的骨长与层级，剥离需要浏览器解码的网格和贴图。 */
async function skeleton(body: string) {
  const bytes = read('characters-v2/' + body);
  const { asset, scene, scenes, nodes } = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString());
  const bones = nodes.map((n: { name?: string; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }) =>
    ({ name: n.name, children: n.children, translation: n.translation, rotation: n.rotation, scale: n.scale }));
  return (await loader.parseAsync(JSON.stringify({ asset, scene, scenes, nodes: bones }), '')).scene;
}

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
    expect(motionStyle({ mainHand: 'axe_2' })).toBeUndefined();
    expect(motionStyle({ mainHand: 'dragon_hammer', offHand: 'shield_1' })).toBeUndefined();
    expect(motionStyle({ mainHand: 'dragon_hammer' })).toBe('two-hand');
  });

  it.runIf(pack.size > 0).each(['human_male', 'human_female', 'human_male_regular', 'human_female_regular', 'human_male_teen', 'human_female_teen'])(
    '%s 的两套动作与游戏骨架一致，斧锤挥击时双手持续贴合', async name => {
      const file = name + '.glb';
      const body = await skeleton(file);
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
