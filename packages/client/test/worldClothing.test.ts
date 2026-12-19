import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { AVATAR_MODELS, BODY_TYPES, defaultAppearance, type ItemId, type Appearance } from '@mmo/shared';
import farm from '../../../docs/farm.avatar.json';
import trail from '../../../docs/trail.avatar.json';
import { configuredAvatar, type AvatarSpec } from '../config/world-extension/avatarConfig';
import { CharacterAssets, EntityView } from '../src/entities';
import { loadItemModel, type ItemAssets } from '../src/drops';
import { clothingFile, clothingParts, humanRig } from '../src/world-extension/worldClothing';
import { defaultCreationAppearance } from '../src/characterCreationDefaults';

const profiles = [farm, trail].map(json => configuredAvatar(JSON.stringify(json), true)!);
const weapons = ['sword', 'axe_3', 'shield_1', 'bow_1', 'mage_staff_1', 'pistol_1'] as const;
const items: ItemAssets = {};
const views: EntityView[] = [];
class Label {
  style = {}; classList = { toggle() {} }; parentNode = null;
  ownerDocument = { defaultView: { Element: Label } };
  setAttribute() {} append() {} appendChild() {} remove() {}
}

// Node 没有图像解码器。骨架、蒙皮、动作、材质引用和挂点都读真实发布 GLB。
beforeEach(() => {
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 2, height: 2, close() {} }));
  vi.stubGlobal('document', { createElement: () => new Label(), createTextNode: (data: string) => ({ data }) });
  vi.spyOn(GLTFLoader.prototype, 'loadAsync').mockImplementation(async path => {
    const file = path.split('/models/').pop()!;
    const bytes = fs.readFileSync(new URL('../public/models/' + file, import.meta.url));
    return new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  });
});
afterEach(() => {
  for (const view of views.splice(0)) view.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function actor(style?: AvatarSpec, remote = false, appearance: Appearance = defaultAppearance('male')) {
  const assets = new CharacterAssets(style);
  const outfit = await assets.load(appearance);
  expect(outfit).toBeTruthy();
  if (style) await new Promise<void>(resolve => assets.watchClothing(appearance.model, () => resolve()));
  const view = new EntityView({ id: 42, name: 'tester', kind: 'player', hp: 100, maxHp: 100, appearance },
    !remote, assets, items);
  views.push(view);
  if (remote) {
    view.installPendingOutfit();
    view.installPendingEquipment(8);
  }
  return { view, assets, outfit: outfit! };
}

describe('外观包', () => {
  it('只有已绑定世界可选，拒绝路径、动作、骨架替换、非法装饰和额外字段', () => {
    expect(configuredAvatar(undefined, false)).toBeNull();
    expect(() => configuredAvatar(JSON.stringify(farm), false)).toThrow();
    for (const changes of [{ clothing: '../x' }, { rig: 'custom' }, { detail: 'shoulders' },
      { rate: 1.5 }, { starter: 'unknown' }, { revision: 2 }, { offset: 2 }]) {
      expect(() => configuredAvatar(JSON.stringify({ ...farm, ...changes }), true)).toThrow();
    }
    expect(defaultCreationAppearance(profiles[1].starter)).toMatchObject({ body: 'regular', hair: 'ponytail' });
  });

  it('两套外观覆盖全部六种体型，不占装备槽，远景只减装饰', async () => {
    for (const profile of profiles) for (const model of AVATAR_MODELS) for (const body of BODY_TYPES) {
      const appearance = defaultAppearance(model, body);
      const { view } = await actor(profile, true, appearance);
      expect(view.characterAppearance).toEqual(appearance);
      expect(view.equipmentCount).toBe(0);
      for (const part of ['chest', 'hands', 'legs', 'feet']) {
        expect(view.root.getObjectByName('clothing_' + part)?.visible, model + body + part).toBe(true);
      }
      const trim = view.root.getObjectByName('clothing_shoulders');
      if (profile.detail === 'base') expect(trim).toBeUndefined();
      else {
        expect(trim?.visible).toBe(false);
        view.setForeground(true);
        expect(trim?.visible).toBe(true);
        view.setReducedDetail(true);
        expect(trim?.visible).toBe(false);
        view.setReducedDetail(false);
        expect(trim?.visible).toBe(true);
      }
    }
  });

  it('缺动作、挂点或纹理时不遮盖原身体', async () => {
    const { outfit } = await actor();
    const style = profiles[0];
    const cloth = (await new GLTFLoader().loadAsync('/models/' + clothingFile(style, 'male'))).scene;
    const model = outfit.model;
    expect(clothingParts(style, model, cloth)).toHaveLength(4);
    expect(clothingParts(style, { ...model, animations: [] }, cloth)).toBeNull();
    const socket = model.scene.getObjectByName(humanRig.shieldAndBow)!;
    socket.name = 'missing';
    expect(clothingParts(style, model, cloth)).toBeNull();
    socket.name = humanRig.shieldAndBow;
    cloth.traverse(n => { if (n instanceof THREE.SkinnedMesh) for (const m of [n.material].flat()) m.map = null; });
    expect(clothingParts(style, model, cloth)).toBeNull();
  });

  it('真实装备优先，换装和卸下不创建重复挂点', async () => {
    for (const id of weapons) expect(await loadItemModel(items, id), id).toBeTruthy();
    for (const style of profiles) {
      const { view, assets } = await actor(style);
      const weapon = (id: ItemId, socket: string) => {
        view.setEquipment({ mainHand: id });
        const prop = view.root.getObjectByName('item_' + id)!;
        expect(prop?.parent?.name, id).toBe(socket);
        expect(view.root.getObjectsByProperty('name', prop.name)).toHaveLength(1);
      };
      weapon('sword', 'Weapon_R');
      weapon('axe_3', 'Weapon_R');
      weapon('pistol_1', 'Pistol_R');
      weapon('mage_staff_1', 'Weapon_R');
      weapon('bow_1', 'Shield_L');
      expect(await assets.loadEquipment('mail_chest_2', 'male')).toBeTruthy();
      view.setEquipment({ chest: 'mail_chest_2', mainHand: 'sword', offHand: 'shield_1' });
      expect(view.root.getObjectByName('item_shield_1')?.parent?.name).toBe('Shield_L');
      expect(view.root.getObjectByName('clothing_chest')?.visible).toBe(false);
      expect(view.root.getObjectByName('clothing_legs')?.visible).toBe(true);
      expect(view.equipmentCount).toBe(3);
      view.setEquipment({});
      expect(view.root.getObjectByName('clothing_chest')?.visible).toBe(true);
      expect(view.root.getObjectByName('item_shield_1')).toBeUndefined();
    }
  });

  it('固定 60 Hz 回放，逐帧对照八向跑停、平砍、弓、闪避、跳跃、受击与死而复生', async () => {
    for (const item of weapons) await loadItemModel(items, item);
    const group = await Promise.all([undefined, ...profiles].map(style => actor(style)));
    let time = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => time);
    const names = ['hand_l', 'hand_r', 'Head', 'Weapon_R', 'Shield_L', 'Pistol_R', 'foot_l', 'foot_r'];
    const actors = group.map(({ view }) => ({
      view, joints: names.map(name => view.root.getObjectByName(name)!),
    }));
    const seen = new Set<string>();
    function tick(frames: number) {
      for (let frame = 0; frame < frames; frame++) {
        time += 1000 / 60;
        const samples = actors.map(({ view, joints }) => {
          view.update(1 / 60);
          view.root.updateMatrixWorld(true);
          const current = Reflect.get(view, 'current') as THREE.AnimationAction;
          const upper = Reflect.get(view, 'overlay') as THREE.AnimationAction | null;
          seen.add(current.getClip().name);
          return [current.getClip().name, current.time, upper?.getClip().name, upper?.time,
            view.alive, view.meleeContactTime, view.root.position.y,
            ...joints.flatMap(node => node.matrixWorld.elements)];
        });
        expect(samples[1]).toEqual(samples[0]);
        expect(samples[2]).toEqual(samples[0]);
      }
    }
    const all = (apply: (view: EntityView) => void) => actors.forEach(({ view }) => apply(view));
    all(v => v.place(0, 0));
    for (let i = 0; i < 8; i++) {
      const yaw = Math.PI * i / 4;
      all(v => v.setPose(Math.sin(yaw), Math.cos(yaw), true, yaw, 0));
      tick(12);
      all(v => v.setPose(Math.sin(yaw), Math.cos(yaw), false));
      tick(6);
    }
    all(v => { v.setEquipment({ mainHand: 'sword' }); v.attack(2, 5); });
    tick(90);
    all(v => { v.flash(); v.reactToHit(); });
    tick(60);
    for (const move of ['dodge', 'jump'] as const) {
      all(v => v.setCombatPose(move, time + 800, 800));
      tick(60);
    }
    all(v => { v.setEquipment({ mainHand: 'bow_1' }); v.setPose(1, 2, true); v.performTechnique('attack', 3, 4); });
    tick(48);
    all(v => v.setDead(true));
    tick(90);
    all(v => { v.setDead(false); v.place(0, 1); });
    tick(25);
    expect([...seen]).toEqual(expect.arrayContaining(['Roll', 'Sword_Attack', 'Jump_Loop']));
    expect([...seen].some(name => name.startsWith('Death'))).toBe(true);
    expect(actors.every(a => a.view.alive)).toBe(true);
  });

  it('卸载后到达的装饰不会挂回，取消等待不更换角色实例', async () => {
    const assets = new CharacterAssets(profiles[1]);
    const appearance = defaultAppearance('male');
    await assets.load(appearance);
    const stop = vi.fn();
    let callback: Parameters<CharacterAssets['watchClothing']>[1] | undefined;
    vi.spyOn(assets, 'watchClothing').mockImplementation((_model, ready) => { callback = ready; return stop; });
    const view = new EntityView({ id: 4, name: 'late', kind: 'player', hp: 10, maxHp: 10, appearance }, true, assets, {});
    view.dispose();
    expect(stop).toHaveBeenCalledOnce();
    callback!({ scene: new THREE.Group(), height: 1, animations: [] });
    expect(view.root.getObjectByName('clothing_chest')).toBeUndefined();
  });
});
