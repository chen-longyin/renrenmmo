import * as THREE from 'three';
import type { SkillHitFx, WeaponKind } from '@mmo/shared';
import type { Enchantment } from './enchantments';

const TRAIL_SAMPLES = 14;
const TRAIL_LIFETIME = 0.16;
const SWEEP_END = 0.38;
const CONTACT_TIME = 0.17;
const BURST_LIFETIME = 0.24;
const MAX_BURSTS = 16;

const bladeColors = [0x4897af, 0x99d9ed, 0xfff6d8].map(color => new THREE.Color(color));
const axeColors = [0xa86736, 0xffba72, 0xffedbc].map(color => new THREE.Color(color));
const chargedColors = [0xe08924, 0xffcf50, 0xfff4bb].map(color => new THREE.Color(color));
const furyColors = [0xd63215, 0xff7e24, 0xffe3a1].map(color => new THREE.Color(color));
const enchantColors = new Map<Enchantment, THREE.Color[]>();
function enchantPalette(enchantment: Enchantment): THREE.Color[] {
  let colors = enchantColors.get(enchantment);
  if (!colors) {
    colors = [new THREE.Color(enchantment.color).multiplyScalar(.55), new THREE.Color(enchantment.color), new THREE.Color(enchantment.core)];
    enchantColors.set(enchantment, colors);
  }
  return colors;
}

export interface WeaponEdge { inner: THREE.Vector3; tip: THREE.Vector3 }

/** 每次挥击只留下刀身外段最近几帧的位置。网格固定在起刀处，角色转身不会带着旧刀光一起转。 */
export class WeaponTrail {
  private readonly geometry = new THREE.BufferGeometry();
  private readonly positions = new THREE.Float32BufferAttribute(TRAIL_SAMPLES * 3 * 3, 3).setUsage(THREE.DynamicDrawUsage);
  private readonly colors = new THREE.Float32BufferAttribute(TRAIL_SAMPLES * 3 * 4, 4).setUsage(THREE.DynamicDrawUsage);
  private readonly mesh = new THREE.Mesh(this.geometry, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    toneMapped: false,
  }));
  private readonly history = Array.from({ length: TRAIL_SAMPLES }, () => ({
    at: -Infinity, inner: new THREE.Vector3(), tip: new THREE.Vector3(),
  }));
  private readonly toLocal = new THREE.Matrix4();
  private readonly edgeMatrix = new THREE.Matrix4();
  private readonly middle = new THREE.Vector3();
  private palette = bladeColors;
  private lifetime = TRAIL_LIFETIME;
  private count = 0;
  private time = Infinity;

  constructor() {
    const indices: number[] = [];
    for (let i = 0; i < TRAIL_SAMPLES - 1; i++) {
      const a = i * 3;
      for (let j = a; j < a + 2; j++) indices.push(j, j + 1, j + 3, j + 1, j + 4, j + 3);
    }
    this.geometry.setIndex(indices);
    this.geometry.setAttribute('position', this.positions);
    this.geometry.setAttribute('color', this.colors);
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, 0), 3);
    this.mesh.name = '挥砍轨迹';
    this.mesh.visible = false;
  }

  start(owner: THREE.Object3D, kind: 'blade' | 'axe', skillFx?: SkillHitFx, enchantment?: Enchantment): void {
    this.clear();
    if (!owner.parent) return;
    owner.parent.add(this.mesh);
    this.mesh.position.copy(owner.position);
    this.mesh.updateWorldMatrix(true, false);
    this.toLocal.copy(this.mesh.matrixWorld).invert();
    this.palette = skillFx?.chargedStrike ? chargedColors : skillFx?.battleFury ? furyColors :
      enchantment ? enchantPalette(enchantment) : kind === 'axe' ? axeColors : bladeColors;
    this.lifetime = skillFx?.chargedStrike ? .24 : skillFx?.battleFury ? .2 : TRAIL_LIFETIME;
    this.time = 0;
  }

  get sampling(): boolean { return this.time <= SWEEP_END; }

  update(dt: number, socket: THREE.Object3D | null, edge?: WeaponEdge): void {
    if (this.time === Infinity) return;
    this.time += dt;
    if (this.time >= SWEEP_END + this.lifetime) {
      this.clear();
      return;
    }
    // 数组从新到旧。高刷新率下限制采样频率，拖尾长度只取决于时间。
    while (this.count && this.time - this.history[this.count - 1].at >= this.lifetime) this.count--;
    if (socket && edge && this.time <= SWEEP_END && (!this.count || this.time - this.history[0].at >= 1 / 100)) {
      const sample = this.history.pop()!;
      this.history.unshift(sample);
      this.count = Math.min(this.count + 1, TRAIL_SAMPLES);
      socket.updateWorldMatrix(true, false);
      this.edgeMatrix.multiplyMatrices(this.toLocal, socket.matrixWorld);
      sample.inner.copy(edge.inner).applyMatrix4(this.edgeMatrix);
      sample.tip.copy(edge.tip).applyMatrix4(this.edgeMatrix);
      sample.at = this.time;
    }
    this.mesh.visible = this.count >= 2;
    if (!this.mesh.visible) return;
    for (let i = 0; i < this.count; i++) {
      const { at, inner, tip } = this.history[i];
      const fade = 1 - (this.time - at) / this.lifetime;
      this.middle.lerpVectors(inner, tip, 0.82);
      const j = i * 3;
      this.positions.setXYZ(j, inner.x, inner.y, inner.z);
      this.positions.setXYZ(j + 1, this.middle.x, this.middle.y, this.middle.z);
      this.positions.setXYZ(j + 2, tip.x, tip.y, tip.z);
      const [base, body, edge] = this.palette;
      this.colors.setXYZW(j, base.r, base.g, base.b, 0);
      this.colors.setXYZW(j + 1, body.r, body.g, body.b, fade * 0.58);
      this.colors.setXYZW(j + 2, edge.r, edge.g, edge.b, fade * 0.95);
    }
    this.positions.needsUpdate = this.colors.needsUpdate = true;
    this.geometry.setDrawRange(0, (this.count - 1) * 12);
  }

  clear(): void {
    this.mesh.visible = false;
    this.count = 0;
    this.time = Infinity;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** 尖细的立体碎光从接触点向外飞散，从正上方看也有轮廓。 */
function sparkGeometry(): THREE.BufferGeometry {
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const core = new THREE.Color(0xfff7da), tip = new THREE.Color(0xffa349);
  const ray = new THREE.Vector3(), side = new THREE.Vector3(), across = new THREE.Vector3(), point = new THREE.Vector3();
  for (let i = 0; i < 8; i++) {
    const angle = i * 2.4;
    ray.set(Math.cos(angle), 0.16 + (i % 4) * 0.41, Math.sin(angle)).normalize();
    side.crossVectors(ray, THREE.Object3D.DEFAULT_UP).normalize();
    across.crossVectors(ray, side);
    const length = 0.47 + ((i * 7) % 5) * 0.10;
    const start = positions.length / 3;
    positions.push(...point.copy(ray).multiplyScalar(0.07).toArray());
    for (let j = 0; j < 3; j++) {
      const turn = j * Math.PI * 2 / 3;
      point.copy(ray).multiplyScalar(length * 0.52)
        .addScaledVector(side, Math.cos(turn) * 0.042).addScaledVector(across, Math.sin(turn) * 0.042);
      positions.push(...point.toArray());
      const a = start + 1 + j, b = start + 1 + (j + 1) % 3;
      indices.push(start, b, a, a, b, start + 4);
    }
    positions.push(...point.copy(ray).multiplyScalar(length).toArray());
    for (const color of [core, core, core, core, tip]) colors.push(color.r, color.g, color.b);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

interface Burst {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  age: number;
  size: number;
  opacity: number;
  serial: number;
}

interface Contact {
  bow?: { readonly cancelled: boolean };
  target: THREE.Object3D;
  attacker?: THREE.Object3D;
  height: number;
  kind?: WeaponKind;
  onImpact?: () => void;
}

const burstSize: Record<WeaponKind, number> = { bow: .7, hammer: 1.2, axe: 1.04, blade: 0.94, pistol: 0.65, staff: 0.8 };

/** 每个命中都触发受击反馈，多人近战的碎光只占用最近十六个网格。 */
export class HitSparks {
  private readonly geometry = sparkGeometry();
  private readonly bursts: Burst[] = [];
  private readonly pending: (Contact & { yaw: number; flight: boolean; delay: number; impactAt: number })[] = [];
  private sequence = 0;

  constructor(private readonly scene: THREE.Scene, private readonly now: () => number = () => performance.now()) {}

  hit({ from, swing, contactTime, ...contact }: Contact & { from?: THREE.Vector3; swing: boolean; contactTime?: number }): void {
    const { position } = contact.target;
    const yaw = from ? Math.atan2(from.x - position.x, from.z - position.z) : 0;
    const delay = contactTime ?? (swing ? CONTACT_TIME : 0);
    this.pending.push({ ...contact, yaw, flight: !swing && delay > 0, delay, impactAt: this.now() + delay * 1000 });
  }

  cancelFor(actor: THREE.Object3D): void {
    let waiting = 0;
    for (const contact of this.pending)
      if (contact.target !== actor && contact.attacker !== actor) this.pending[waiting++] = contact;
    this.pending.length = waiting;
  }

  /** 快照有时早于挥击接触或星辉弹落点。用与命中特效相同的时间轴，慢帧也不延后接触。 */
  timeToImpact(target: THREE.Object3D): number {
    const now = this.now();
    let remaining = 0;
    for (const hit of this.pending) {
      if (hit.target !== target || hit.bow?.cancelled) continue;
      const seconds = (hit.impactAt - now) / 1000;
      remaining = Math.max(remaining, Math.min(hit.delay, seconds));
    }
    return remaining;
  }

  private emit({ target, height, kind }: Contact, yaw: number, age: number): void {
    let burst = this.bursts.find(entry => entry.age >= BURST_LIFETIME);
    if (!burst && this.bursts.length < MAX_BURSTS) {
      const mesh = new THREE.Mesh(this.geometry, new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, toneMapped: false,
      }));
      mesh.name = '命中碎光';
      this.scene.add(mesh);
      burst = { mesh, age: 0, size: 1, opacity: 1, serial: 0 };
      this.bursts.push(burst);
    }
    burst ??= this.bursts.reduce((oldest, entry) => entry.serial < oldest.serial ? entry : oldest);
    const mesh = burst.mesh;
    mesh.position.copy(target.position);
    mesh.position.x += Math.sin(yaw) * 0.26;
    mesh.position.y += height * 0.58;
    mesh.position.z += Math.cos(yaw) * 0.26;
    burst.serial = this.sequence++;
    mesh.rotation.set(0, yaw + (burst.serial % 7) * 0.76, 0.23);
    mesh.material.color.setHex(kind ? 0xffeed1 : 0xb6a68b);
    burst.size = kind ? burstSize[kind] : 0.54;
    burst.opacity = kind ? 1 : 0.65;
    burst.age = age;
  }

  update(dt: number): void {
    for (const burst of this.bursts) burst.age += dt;
    const now = this.now();
    let waiting = 0;
    for (const contact of this.pending) {
      // 动画 dt 会被截断；用实际经过时间丢弃后台期间错过的接触，避免恢复后补播。
      const remaining = (contact.impactAt - now) / 1000;
      if (contact.bow?.cancelled || remaining <= -BURST_LIFETIME || !contact.target.parent || (contact.attacker && !contact.attacker.parent)) continue;
      // 挥击随骨骼动画推进。弹道按真实时间飞行，慢帧下第一帧经过落点即可闪光。
      contact.delay = contact.flight ? remaining : contact.delay - dt;
      if (contact.delay > 0) {
        this.pending[waiting++] = contact;
      } else {
        // 出招期间对手可能移动，闪色、数字和碎光都在接触这一帧落位。
        contact.onImpact?.();
        this.emit(contact, contact.yaw, -contact.delay);
      }
    }
    this.pending.length = waiting;
    for (const burst of this.bursts) {
      const t = burst.age / BURST_LIFETIME;
      burst.mesh.visible = t < 1;
      if (!burst.mesh.visible) continue;
      burst.mesh.scale.setScalar(burst.size * (0.2 + 0.8 * (1 - (1 - t) ** 2)));
      burst.mesh.material.opacity = burst.opacity * (1 - t * t);
    }
  }

  dispose(): void {
    for (const { mesh } of this.bursts) {
      mesh.removeFromParent();
      mesh.material.dispose();
    }
    this.bursts.length = 0;
    this.pending.length = 0;
    this.geometry.dispose();
  }
}
