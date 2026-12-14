import * as THREE from 'three';
import { isTwoHandedMelee, ITEMS } from '@mmo/shared';
import type { Equipment, WeaponKind } from '@mmo/shared';
import axeCarry from './axeCarry.json';

export type MotionStyle = 'staff' | 'two-hand';
export type MotionPair = { full: THREE.AnimationAction; upper: THREE.AnimationAction };
// 侧倾转弯仍沿用前跑步态。横移和后退各自匹配烘焙时使用的躯干、腿部动作。
const carryByBase = new Map(Object.entries(axeCarry));
carryByBase.set('Jog_Fwd_LeanL_Loop', axeCarry.Jog_Fwd_Loop);
carryByBase.set('Jog_Fwd_LeanR_Loop', axeCarry.Jog_Fwd_Loop);

export function motionStyle(gear: Equipment): MotionStyle | undefined {
  // 兼容旧档上已经装备的斧盾、锤盾，保留单手姿势，换装时由服务端处理互斥。
  if (!gear.mainHand || gear.offHand) return;
  const def = ITEMS[gear.mainHand];
  if (def.weapon?.kind === 'staff') return 'staff';
  return isTwoHandedMelee(def) ? 'two-hand' : undefined;
}

// 素材共 21 帧，第 6 帧离杖。压短前摇后，投射物用 180 毫秒飞到目标。
export const STAFF_RELEASE_MS = 150;
export const STAFF_BOLT_MS = STAFF_RELEASE_MS * 21 / 6;
export const STAFF_FLIGHT_MS = 180;
const up = new THREE.Vector3(0, 1, 0);
const bladeRotation = new THREE.Quaternion().setFromAxisAngle(up, -Math.PI / 2);

/** 绑定到游戏角色自己的手骨。每个体型的动画包只提供轨道和局部挂点。 */
export class WeaponMotions {
  readonly actions = new Map<string, MotionPair>();
  readonly socket: THREE.Object3D;
  readonly guide?: THREE.Object3D;
  readonly idle: MotionPair;
  readonly run?: THREE.AnimationAction;
  readonly scale: number;
  private readonly arms = new Map<string, THREE.AnimationClip>();
  private readonly carried = new Map<THREE.AnimationAction, THREE.AnimationAction>();
  constructor(readonly style: MotionStyle, body: THREE.Object3D, mixer: THREE.AnimationMixer,
    source: THREE.Object3D, clips: THREE.AnimationClip[], upper: Map<string, THREE.AnimationClip>) {
    const staff = style === 'staff';
    const required = staff ? ['Staff_Idle', 'Staff_Fireball_Release', 'Staff_Burst', 'Staff_Recover', 'Staff_Shield']
      : ['Axe_2H_Idle', 'Axe_2H_Chop', 'Axe_2H_Swing', 'Axe_2H_Heavy'];
    for (const name of staff ? required : [...required, ...Object.values(axeCarry)])
      if (!upper.has(name) || !clips.some(clip => clip.name === name)) throw Error('缺少持械动作 ' + name);
    const markerFor = (name: string) => {
      const marker = source.getObjectByName(name);
      const parent = marker?.parent && body.getObjectByName(marker.parent.name);
      if (!marker || !parent) throw Error('动作挂点缺失 ' + name);
      return { parent, node: marker.clone(false) };
    };
    const socket = markerFor(staff ? 'StaffSocket' : 'AxeSocket');
    const guide = staff ? markerFor('MagicHand_L') : undefined;
    this.socket = socket.node;
    this.scale = this.socket.userData.scale;
    if (!(this.scale > 0) || (!staff && required.slice(1).some(n => !(this.socket.userData.impacts?.[n] > 0))))
      throw Error('持械动作缺少尺寸或命中帧');
    socket.parent.add(this.socket);
    if (guide) {
      this.guide = guide.node;
      guide.parent.add(this.guide);
    }
    const idleName = required[0];
    for (const clip of clips) {
      if (clip.name.startsWith('Axe_1H_')) {
        this.arms.set(clip.name, clip);
        continue;
      }
      // 前跑自带完整步态和握姿，保留混合器默认的全身循环。
      if (staff && clip.name === 'Staff_Run') {
        this.run = mixer.clipAction(clip);
        continue;
      }
      const pair = { full: mixer.clipAction(clip), upper: mixer.clipAction(upper.get(clip.name)!) };
      this.actions.set(clip.name, pair);
      if (clip.name === idleName) continue;
      for (const action of [pair.full, pair.upper]) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
        if (!staff) action.setEffectiveTimeScale(clip.name === 'Axe_2H_Heavy' ? 2 : 1.55);
      }
    }
    this.idle = this.actions.get(idleName)!;
  }

  /** 只替换右臂，保留各方向跑步、左手摆动、呼吸和坐姿。每种基础动作只绑定一次。 */
  carry(base: THREE.AnimationAction | null): THREE.AnimationAction | null {
    if (!base) return null;
    const cached = this.carried.get(base);
    if (cached) return cached;
    const original = base.getClip();
    const name = carryByBase.get(original.name);
    if (!name) return null;
    const arm = this.arms.get(name)!;
    const replaced = new Set(arm.tracks.map(track => track.name));
    const tracks = original.tracks.filter(track => !replaced.has(track.name));
    tracks.push(...arm.tracks);
    const clip = new THREE.AnimationClip(name, original.duration, tracks);
    const action = base.getMixer().clipAction(clip).setEffectiveTimeScale(base.timeScale);
    action.setLoop(base.loop, base.repetitions);
    action.clampWhenFinished = base.clampWhenFinished;
    this.carried.set(base, action);
    return action;
  }

  /** 普攻交替斜斩与横扫，重击和破甲单独使用蓄力动作。 */
  strike(index: number, heavy: boolean) {
    if (this.style !== 'two-hand') return;
    const name = heavy ? 'Axe_2H_Heavy' : index ? 'Axe_2H_Swing' : 'Axe_2H_Chop';
    const pair = this.actions.get(name)!;
    const contact = heavy ? .34 : .25;
    const start = Math.max(0, this.socket.userData.impacts[name] - contact * pair.full.timeScale);
    return { ...pair, contact, start };
  }

  /** 模型沿 +Y。只修正手持副本，沿用七阶木杖、盾牌与掉落各自的原始坐标。 */
  mount(weapon: THREE.Object3D, kind: WeaponKind): void {
    if (this.style === 'staff') {
      weapon.scale.setScalar(.84 * this.scale);
      weapon.quaternion.identity();
      weapon.position.set(0, -.18, .007).multiplyScalar(weapon.scale.x);
    } else {
      // 游戏内双刃斧、双手锤使用同一套 1.18 米的导出尺寸，原点在全长的 28% 处。
      const axe = kind === 'axe';
      weapon.scale.setScalar((axe ? 1.01 : .97) / 1.18 * this.scale);
      weapon.quaternion.copy(bladeRotation);
      if (axe) weapon.quaternion.multiply(new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(-.0287, 1, 0).normalize(), up));
      weapon.position.set(axe ? -.0053 : -.0002, axe ? .21 : .197, 0)
        .multiplyScalar(weapon.scale.x).applyQuaternion(weapon.quaternion);
    }
    this.socket.add(weapon);
  }
}
