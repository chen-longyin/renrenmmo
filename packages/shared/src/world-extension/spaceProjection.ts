import type { Point } from '../pathfinding';
import { inside, type Space } from './space';

/** 画布坐标仍用 x/z，画布下方为正 Z。空白区永远不产生移动意图。 */
export class SpaceProjection {
  constructor(readonly center: Point, readonly side: number, readonly scale: number) {
    if (!Number.isFinite(side * scale) || side <= 0 || scale <= 0) throw new RangeError('Invalid projection');
  }

  static overview(s: Space, side: number): SpaceProjection {
    const r = s.display;
    return new SpaceProjection({ x: r.x + r.w / 2, z: r.z + r.d / 2 }, side, side / Math.max(r.w, r.d));
  }

  project(p: Point): Point {
    return { x: this.side / 2 + (p.x - this.center.x) * this.scale,
      z: this.side / 2 + (p.z - this.center.z) * this.scale };
  }

  unproject(s: Space, p: Point): Point | null {
    if (p.x < 0 || p.z < 0 || p.x >= this.side || p.z >= this.side) return null;
    const x = this.center.x + (p.x - this.side / 2) / this.scale;
    const z = this.center.z + (p.z - this.side / 2) / this.scale;
    return inside(s.bounds, x, z) ? { x, z } : null;
  }

  clamp(s: Space): Point {
    const r = s.display, half = this.side / (2 * this.scale);
    const axis = (v: number, min: number, span: number) => span < 2 * half ? min + span / 2 :
      Math.max(min + half, Math.min(min + span - half, v));
    return { x: axis(this.center.x, r.x, r.w), z: axis(this.center.z, r.z, r.d) };
  }
}
