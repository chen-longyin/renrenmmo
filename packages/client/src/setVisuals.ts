import type * as THREE from 'three';
import { MilitaryGlow } from './militaryGlow';
import { EQUIPMENT_SETS, setEffects, qualifyingPieces } from '@mmo/shared';
import type { Equipment, SetGlowDef, SetId } from '@mmo/shared';

export interface SetGlowChoice {
  set: SetId;
  pieces: number;
  glow: SetGlowDef;
}

/**
 * 混搭时只显示阶位更高的一套；2 件才开始有光，0 层套装不发光。
 * 这个函数不碰 DOM，方便单测检查发光分级。
 */
export function bestSetGlow(gear: Equipment): SetGlowChoice | null {
  const source = setEffects(gear)[2];
  if (!source?.glow.layers) return null;
  return { set: source.id, pieces: qualifyingPieces(gear, source.id), glow: source.glow };
}

export class SetGlow extends MilitaryGlow {
  constructor(parent: THREE.Object3D, equipment: Equipment, source: THREE.Object3D) {
    const choice = bestSetGlow(equipment);
    if (!choice) throw Error('当前装备未激活军装光效');
    super(parent, { ...choice, tier: EQUIPMENT_SETS[choice.set].tier }, source);
  }
}
