// 视图跟随空间实例。构建器只替换同目录的 ./noRenderer，默认运行无需外部模块。
import { bindGeometry, type Geometry, type Space } from '@mmo/shared';
import type { Camera, Scene, WebGLRenderer } from 'three';
import type { createLandscape } from '../landscape';
import type { TerrainProvider } from './ground';

export type RegionLayer = ReturnType<typeof createLandscape> & {
  draw(renderer: WebGLRenderer, scene: Scene, camera: Camera): void;
  peersFrom(views: readonly { root: { position: { x: number; z: number } } }[]): void;
};
interface RegionView {
  geometry: Geometry;
  atlas: HTMLCanvasElement;
  ground: TerrainProvider;
  mount(scene: Scene, renderer: WebGLRenderer): RegionLayer;
}
const ready = new WeakMap<Space, RegionView>();

/** A trusted build dependency, never resolved from user data. Resources are owned by one scene. */
export async function prepareRegion(space: Space, signal?: AbortSignal) {
  if (ready.has(space)) return;
  if (!import.meta.env.WORLD_GEOMETRY) throw new Error('Missing renderer');
  const provider = await import('./noRenderer');
  signal?.throwIfAborted();
  const view: RegionView = await provider.prepare(signal);
  signal?.throwIfAborted();
  if (ready.has(space)) return;
  bindGeometry(space, view.geometry);
  ready.set(space, view);
}

export function regionView(space: Space): RegionView {
  const view = ready.get(space);
  if (!view) throw new Error('Unbound scene');
  return view;
}
