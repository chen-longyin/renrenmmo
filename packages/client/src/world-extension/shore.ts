import * as THREE from 'three';
import { bridgeDecks, heightAt, type Point, type Space } from '@mmo/shared';
import type { EnvironmentSpec } from '../../config/world-extension/environmentConfig';
import type { EnvironmentFactory, WorldEnvironment } from '../scene';
import type { Soundscape } from '../valleyAudio';
import { Grove } from './grove';

/** 同一服务器时钟下，晚加入的玩家也看到相同天色。固定时间供美术对照。 */
export function daylight(spec: EnvironmentSpec, seconds: number) {
  const hours = spec.hour + (spec.daySeconds ? 24 * (seconds % spec.daySeconds) / spec.daySeconds : 0);
  const phase = (hours - 6) * Math.PI / 12;
  const elevation = Math.sin(phase);
  const day = THREE.MathUtils.smoothstep(elevation, -.2, .55);
  return { day, elevation, phase };
}

const daySky = new THREE.Color(0xd3e5ec);
const moon = new THREE.Color(0x899fe1);
const amber = new THREE.Color(0xffbb65);
const noon = new THREE.Color(0xffedce);

export const shore = (spec: EnvironmentSpec): EnvironmentFactory => space => new Shore(space, spec);

class Shore implements WorldEnvironment {
  readonly group = new THREE.Group();
  readonly light = {
    sky: new THREE.Color(), sun: new THREE.Color(), offset: new THREE.Vector3(),
    sunPower: 0, skyPower: 0, haze: 1,
  };
  readonly vignette: number;
  private readonly grove?: Grove;
  private readonly lantern = new THREE.PointLight(0xffa64d, 0, 11);
  private readonly glow = new THREE.Mesh(new THREE.SphereGeometry(.13, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffba59 }));
  private readonly waters;
  private night = false;

  constructor(space: Space, private readonly spec: EnvironmentSpec) {
    this.vignette = spec.finish ? .24 : 0;
    if (spec.foliage) {
      this.grove = new Grove(space);
      this.group.add(this.grove.group);
    }
    this.waters = space.blocks.filter(r => r.kind === 'water');
    const deck = bridgeDecks(space)[0];
    if (deck) {
      const x = deck.x + .14;
      this.lantern.position.set(x, heightAt(space, x) + 1.42, deck.z - .22);
      this.glow.position.copy(this.lantern.position);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(.045, .07, 1.36, 6),
        new THREE.MeshStandardMaterial({ color: 0x513120 }));
      post.position.copy(this.lantern.position).y -= .74;
      this.group.add(this.lantern, this.glow, post);
    }
  }

  readonly soundscape = (at: Point): Soundscape => {
    if (!this.spec.ambience) return { theme: 'valley' };
    const river = this.waters.some(r => Math.hypot(
      Math.max(0, r.x - at.x, at.x - r.x - r.w),
      Math.max(0, r.z - at.z, at.z - r.z - r.d),
    ) < 10);
    return { theme: 'valley', backdrop: this.night ? 'forest' : 'birds', nearby: river ? 'river' : undefined };
  };

  update(at: Point, seconds: number, reduced: boolean): void {
    const { day, elevation, phase } = daylight(this.spec, seconds);
    this.night = day < .4;
    this.light.sun.setHex(0xffa666).lerp(noon, Math.max(0, elevation)).lerp(moon, 1 - day);
    this.light.sky.setHex(0x5567a3).lerp(daySky, day);
    this.light.offset.set(31 * Math.cos(phase), 14 + 33 * Math.abs(elevation), 19);
    this.light.skyPower = .67 + day * .69;
    this.light.sunPower = .58 + day * 1.63;
    this.light.haze = .69 + .31 * day;
    this.lantern.intensity = 23 * (1 - day);
    this.glow.material.color.setScalar(.38 + 2 * (1 - day)).multiply(amber);
    this.grove?.update(at, reduced);
  }

  dispose(): void {
    this.grove?.dispose();
    this.lantern.dispose();
    if (!this.glow.parent) {
      this.glow.geometry.dispose();
      this.glow.material.dispose();
    }
    for (const item of this.group.children) {
      if (item instanceof THREE.Mesh) {
        item.geometry.dispose();
        item.material.dispose();
      }
    }
    this.group.removeFromParent();
    this.group.clear();
  }
}
