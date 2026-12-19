import * as THREE from 'three';
import type { AvatarSpec } from '../../config/world-extension/avatarConfig';
import type { AvatarModel, EquipSlot } from '@mmo/shared';
import { equipmentBindings } from '../skinnedEquipment';
import { CLOTHING_COVERS, type BodyLayer } from '../equipmentModels';
import catalog from '../outfitCatalog.json';

/** 挂点语义归宿主。只读模型，不调整骨头、根节点、武器尺寸或动画时轴。 */
export const humanRig = {
  melee: 'Weapon_R', pistol: 'Pistol_R', shieldAndBow: 'Shield_L',
  quiver: 'spine_02', hair: 'Head', left: 'hand_l', right: 'hand_r',
} as const;
const baseSlots = ['chest', 'hands', 'legs', 'feet'] as const;

export function clothingFile(spec: AvatarSpec, model: AvatarModel): string {
  return `${catalog.directory}/${model}_${spec.clothing}.glb`;
}

type Source = { scene: THREE.Object3D; animations: readonly THREE.AnimationClip[] };

export function clothingParts(spec: AvatarSpec, body: Source, clothing: THREE.Object3D) {
  // 损坏的基础骨架、动作或贴图不得触发遮盖身体。原有实例和握持走宿主回退。
  if (!Object.values(humanRig).every(name => body.scene.getObjectByName(name))) return null;
  const required = ['Idle_Loop', 'Jog_Fwd_Loop', 'Sword_Attack', 'Punch_Jab', 'Roll', 'Jump_Loop', 'Death01'];
  if (!required.every(name => body.animations.some(clip => clip.name === name && clip.tracks.length))) return null;
  const slots = baseSlots.map(slot => ({
    slot, trim: false, parts: ['Outfit_' + slot], covers: CLOTHING_COVERS[slot]!,
  }));
  if (spec.detail === 'shoulders') slots.push({ slot: 'chest', trim: true, parts: ['Outfit_shoulders'], covers: [] });
  const bindings = equipmentBindings(body.scene, clothing, slots.flatMap(layer => layer.parts));
  if (!bindings || bindings.some(({ original }) =>
    [original.material].flat().some(m => !(m instanceof THREE.MeshStandardMaterial && m.map?.image)))) return null;
  return slots;
}

export interface ClothingLayer {
  slot: EquipSlot;
  trim: boolean;
  parts: THREE.Object3D[];
  covers: readonly BodyLayer[];
}

export function showClothing(layer: ClothingLayer, equipped: boolean, detail: boolean): boolean {
  const visible = !equipped && (!layer.trim || detail);
  for (const part of layer.parts) part.visible = visible;
  return visible;
}

export function bindClothing(style: AvatarSpec, body: Source, source: THREE.Object3D,
  bind: (parts: readonly string[], covers: readonly BodyLayer[]) => Pick<ClothingLayer, 'parts' | 'covers'> | null,
): ClothingLayer[] | null {
  const layers = clothingParts(style, body, source);
  if (!layers) return null;
  const result: ClothingLayer[] = [];
  for (const { slot, trim, parts, covers } of layers) {
    const layer = bind(parts, covers);
    if (!layer) continue;
    layer.parts[0].name = 'clothing_' + (trim ? 'shoulders' : slot);
    result.push({ slot, trim, ...layer });
  }
  return result;
}
