import * as THREE from 'three';
import { isTwoHandedMelee, ITEMS } from '@mmo/shared';
import type { Equipment, WeaponKind } from '@mmo/shared';
import axeCarry from './axeCarry.json';
import axeGuard from './axeGuard.json';

export type MotionStyle = 'staff' | 'two-hand';
export type MotionPair = { full: THREE.AnimationAction; upper: THREE.AnimationAction };
// 侧倾转弯仍沿用前跑步态。横移和后退各自匹配烘焙时使用的躯干、腿部动作。
const carryByBase = new Map(Object.entries(axeCarry));
carryByBase.set('Jog_Fwd_LeanL_Loop', axeCarry.Jog_Fwd_Loop);
carryByBase.set('Jog_Fwd_LeanR_Loop', axeCarry.Jog_Fwd_Loop);
const guardByBase = new Map(Object.entries(axeGuard));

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
  private readonly layers = new Map<string, THREE.AnimationClip>();
  private readonly carried = new Map<THREE.AnimationAction, THREE.AnimationAction>();
  private readonly guarded = new Map<THREE.AnimationAction, THREE.AnimationAction>();
  private gripChange?: THREE.AnimationAction;
  constructor(readonly style: MotionStyle, body: THREE.Object3D, mixer: THREE.AnimationMixer,
    source: THREE.Object3D, clips: THREE.AnimationClip[], upper: Map<string, THREE.AnimationClip>) {
    const staff = style === 'staff';
    const required = staff ? ['Staff_Idle', 'Staff_Fireball_Release', 'Staff_Burst', 'Staff_Recover', 'Staff_Shield']
      : ['Axe_2H_Idle', 'Axe_2H_Chop', 'Axe_2H_Swing', 'Axe_2H_Heavy'];
    for (const name of staff ? required : [...required, ...Object.values(axeCarry), ...Object.values(axeGuard)])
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
    if (!(this.scale > 0) || (!staff && (!this.socket.userData.gripArc ||
      required.slice(1).some(n => !(this.socket.userData.impacts?.[n] > 0)))))
      throw Error('持械动作缺少尺寸、换手过渡或命中帧');
    socket.parent.add(this.socket);
    if (guide) {
      this.guide = guide.node;
      guide.parent.add(this.guide);
    }
    const idleName = required[0];
    for (const clip of clips) {
      if (clip.name.startsWith('Axe_1H_') || clip.name.startsWith('Axe_2H_Run')) {
        this.layers.set(clip.name, clip);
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

  /** 单手只替换右臂，双手跑动替换整个上身。与原步态合成一段循环，共用播放进度。 */
  carry(base: THREE.AnimationAction | null, grip: 'single' | 'double' = 'single'): THREE.AnimationAction | null {
    if (!base) return null;
    const cache = grip === 'double' ? this.guarded : this.carried;
    const cached = cache.get(base);
    if (cached) return cached;
    const original = base.getClip();
    const name = (grip === 'double' ? guardByBase : carryByBase).get(original.name);
    if (!name) return null;
    const layer = this.layers.get(name)!;
    const replaced = new Set(layer.tracks.map(track => track.name));
    const tracks = original.tracks.filter(track => !replaced.has(track.name));
    tracks.push(...layer.tracks);
    const clip = new THREE.AnimationClip(name, original.duration, tracks);
    const action = base.getMixer().clipAction(clip).setEffectiveTimeScale(base.timeScale);
    action.setLoop(base.loop, base.repetitions);
    action.clampWhenFinished = base.clampWhenFinished;
    cache.set(base, action);
    return action;
  }

  /** 直接混合两种握姿会让柄尾穿过腿甲。只在换手期间沿素材库的弧线抬肘。 */
  blendGrip(from: THREE.AnimationAction | null, to: THREE.AnimationAction | null, fade: number): void {
    const before = from?.getClip().name ?? '', after = to?.getClip().name ?? '';
    const guard = (name: string) => name === 'Axe_2H_Idle' || name.startsWith('Axe_2H_Run');
    if (!guard(after) && !after.startsWith('Axe_1H_')) {
      this.gripChange?.stop();
      return;
    }
    // 受击时左手暂时松开。从坐姿直接起跑，右臂要绕过尚未放下的膝盖。
    const lift = (before.startsWith('Axe_1H_') || before.startsWith('Hit_')) && guard(after);
    const lower = guard(before) && after.startsWith('Axe_1H_');
    const stand = before === 'Axe_1H_Rest' && after.startsWith('Axe_1H_Run');
    if (!lift && !lower && !stand) return;
    if (!this.gripChange) {
      const times = Array.from({ length: 9 }, (_, i) => i / 8);
      const tracks = ['upperarm_r', 'lowerarm_r'].map(bone => {
        const peak = new THREE.Quaternion().fromArray(this.socket.userData.gripArc[bone]);
        const values = times.flatMap(t => new THREE.Quaternion().slerp(peak, Math.sin(Math.PI * t)).toArray());
        return new THREE.QuaternionKeyframeTrack(bone + '.quaternion', times, values);
      });
      const clip = new THREE.AnimationClip('Axe_GripChange', 1, tracks, THREE.AdditiveAnimationBlendMode);
      this.gripChange = this.idle.full.getMixer().clipAction(clip).setLoop(THREE.LoopOnce, 1);
    }
    this.gripChange.reset().setEffectiveWeight(stand ? .6 : 1).setDuration(fade).play();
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
    applyMotionMount(weapon, this.style, kind, this.scale);
    this.socket.add(weapon);
  }
}

/** 预览导出和客户端共同使用动作包定义的局部坐标系。 */
export function applyMotionMount(weapon: THREE.Object3D, style: MotionStyle, kind: WeaponKind, scale: number): void {
  if (style === 'staff') {
    weapon.scale.setScalar(.84 * scale);
    weapon.quaternion.identity();
    weapon.position.set(0, -.18, .007).multiplyScalar(weapon.scale.x);
  } else {
    // 游戏内双刃斧、双手锤使用同一套 1.18 米的导出尺寸，原点在全长的 28% 处。
    const axe = kind === 'axe';
    weapon.scale.setScalar((axe ? 1.01 : .97) / 1.18 * scale);
    weapon.quaternion.copy(bladeRotation);
    if (axe) weapon.quaternion.multiply(new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(-.0287, 1, 0).normalize(), up));
    weapon.position.set(axe ? -.0053 : -.0002, axe ? .21 : .197, 0)
      .multiplyScalar(weapon.scale.x).applyQuaternion(weapon.quaternion);
  }
}

export function handScale(item: keyof typeof ITEMS, bodyScale: number): number {
  return Math.max(.88, bodyScale) * (ITEMS[item].classOnly === 'knight' ? .85 : 1);
}

export function quiverTransform(bag: THREE.Object3D, bodyScale: number): void {
  bag.position.set(-.04, .045, -.21).applyQuaternion(bag.quaternion);
  bag.rotateZ(.41);
  bag.scale.setScalar(Math.max(.85, bodyScale));
}
