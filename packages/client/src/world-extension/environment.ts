import type * as THREE from 'three';
import type { Point, Space } from '@mmo/shared';
import type { Soundscape } from '../valleyAudio';
import type { ValleyLight } from '../valleyLight';

/** 宿主只借出地理数据。描述与场景同寿命，扩展拿不到输入、网络或渲染器。 */
export interface WorldEnvironment {
  readonly group: THREE.Group;
  readonly light: {
    sky: THREE.Color; sun: THREE.Color; offset: THREE.Vector3;
    sunPower: number; skyPower: number; haze: number;
  };
  readonly soundscape?: (at: Point) => Soundscape;
  readonly vignette?: number;
  update(at: Point, serverSeconds: number, reduced: boolean): void;
  dispose(): void;
}
export type EnvironmentFactory = (space: Space) => WorldEnvironment;

export function applyEnvironmentLight(light: WorldEnvironment['light'], target: ValleyLight,
  fog: THREE.Fog, scene: THREE.Scene): void {
  target.sun.color.copy(light.sun);
  target.sun.position.copy(target.sun.target.position).add(light.offset);
  target.sun.intensity = light.sunPower;
  target.ambient.intensity = light.skyPower;
  target.ambient.color.copy(light.sky);
  fog.color.copy(light.sky);
  (scene.background as THREE.Color).copy(light.sky);
}
