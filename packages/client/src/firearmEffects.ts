import * as THREE from 'three';
import type { SkillHitFx } from '@mmo/shared';

const MAX_SHOTS = 24;
const LIFE = .12;

/** 命中扫描的短暂光迹，不参与碰撞或伤害；拥挤场景复用固定数量的显示对象。 */
export class FirearmEffects {
  private readonly texture = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}effects/spark_04.png`);
  private readonly shots: {
    flash: THREE.Sprite;
    trace: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
    age: number;
    strength: number;
  }[] = [];
  private cursor = 0;

  constructor(private readonly scene: THREE.Scene) {}

  shoot(from: THREE.Vector3, to: THREE.Vector3, skillFx?: SkillHitFx): void {
    const index = this.cursor++ % MAX_SHOTS;
    let shot = this.shots[index];
    if (!shot) {
      const flash = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.texture, color: 0xffc875, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, toneMapped: false,
      }));
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(6, 3).setUsage(THREE.DynamicDrawUsage));
      const trace = new THREE.Line(geometry, new THREE.LineBasicMaterial({
        color: 0xffda9a, transparent: true, opacity: .65, depthWrite: false, toneMapped: false,
      }));
      flash.name = '手枪枪口火光';
      trace.name = '手枪瞬时弹道';
      trace.frustumCulled = false;
      this.scene.add(flash, trace);
      shot = { flash, trace, age: 0, strength: 1 };
      this.shots[index] = shot;
    }
    shot.age = 0;
    shot.flash.position.copy(from);
    const charged = skillFx?.chargedStrike || skillFx?.overcharge;
    shot.strength = charged ? 1.8 : skillFx?.battleFury ? 1.4 : 1;
    shot.flash.scale.setScalar(.32 * shot.strength);
    shot.flash.material.color.setHex(charged ? 0xffdc6b : skillFx?.battleFury ? 0xff682c : 0xffc875);
    shot.trace.material.color.setHex(charged ? 0xffe69a : skillFx?.battleFury ? 0xff9545 : 0xffda9a);
    shot.flash.material.rotation = (this.cursor % 7) * .91;
    const positions = shot.trace.geometry.getAttribute('position');
    positions.setXYZ(0, from.x, from.y, from.z);
    positions.setXYZ(1, to.x, to.y, to.z);
    positions.needsUpdate = true;
    shot.flash.visible = shot.trace.visible = true;
    shot.flash.material.opacity = 1;
    shot.trace.material.opacity = Math.min(1, .65 * shot.strength);
  }

  update(dt: number): void {
    for (const shot of this.shots) {
      shot.age += dt;
      shot.flash.visible = shot.age < .065;
      shot.trace.visible = shot.age < LIFE;
      shot.flash.material.opacity = Math.max(0, 1 - shot.age / .065);
      shot.trace.material.opacity = Math.max(0, Math.min(1, .65 * shot.strength) * (1 - shot.age / LIFE));
    }
  }

  dispose(): void {
    for (const { flash, trace } of this.shots) {
      flash.removeFromParent(); trace.removeFromParent();
      flash.material.dispose(); trace.material.dispose(); trace.geometry.dispose();
    }
    this.texture.dispose();
  }
}
