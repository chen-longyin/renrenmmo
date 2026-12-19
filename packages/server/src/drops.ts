import type { Drop } from './entity';

function protection(drop: Drop) {
  return drop.persistent ?? drop.pvp;
}

interface DropCell {
  shared: Drop[];
  owners: Map<number, Drop[]>;
}

/**
 * 地上物品的空间索引。
 *
 * AOI 的格子很大（一格里可能有几十个物品），而拾取只关心脚边一两米，
 * 所以另外按小格子存一份，每个玩家只需看拾取范围覆盖的小格。
 * 其他角色独占的物品仍会在画面里出现，只从拾取候选里排除。
 */
export class DropGrid {
  private readonly cols: number;
  private readonly cells = new Map<number, DropCell>();
  private readonly exclusive = new Set<Drop>();

  constructor(
    mapSize: number,
    private readonly cellSize: number,
    private readonly origin?: { x: number; z: number },
  ) {
    this.cols = Math.ceil(mapSize / cellSize);
  }

  add(drop: Drop, now: number): void {
    const key = this.keyAt(drop.x, drop.z);
    let cell = this.cells.get(key);
    if (!cell) {
      cell = { shared: [], owners: new Map() };
      this.cells.set(key, cell);
    }
    const protectedDrop = protection(drop);
    if (protectedDrop && now < protectedDrop.publicAt) {
      const owner = protectedDrop.ownerId;
      const mine = cell.owners.get(owner);
      if (mine) mine.push(drop);
      else cell.owners.set(owner, [drop]);
      this.exclusive.add(drop);
    } else {
      cell.shared.push(drop);
    }
  }

  remove(drop: Drop): void {
    const key = this.keyAt(drop.x, drop.z);
    const cell = this.cells.get(key);
    if (!cell) return;
    const owner = this.exclusive.delete(drop) ? protection(drop)!.ownerId : undefined;
    const list = owner === undefined ? cell.shared : cell.owners.get(owner)!;
    const index = list.indexOf(drop);
    if (index < 0) return;
    list[index] = list[list.length - 1];
    list.pop();
    if (!list.length && owner !== undefined) cell.owners.delete(owner);
    if (!cell.shared.length && !cell.owners.size) this.cells.delete(key);
  }

  /** 开放时只移动一次索引，围在同一堆战利品旁的其他人不用逐人逐堆检查归属。 */
  publishDue(now: number): void {
    for (const drop of this.exclusive) {
      if (protection(drop)!.publicAt > now) continue;
      this.remove(drop);
      this.add(drop, now);
    }
  }

  /** 只返回拾取半径覆盖的小格中已公开或归这个角色的物品。 */
  near(x: number, z: number, radius: number, owner: number, out: Drop[]): Drop[] {
    out.length = 0;
    const xmin = this.clamp(Math.floor((x - (this.origin?.x ?? 0) - radius) / this.cellSize));
    const xmax = this.clamp(Math.floor((x - (this.origin?.x ?? 0) + radius) / this.cellSize));
    const zmin = this.clamp(Math.floor((z - (this.origin?.z ?? 0) - radius) / this.cellSize));
    const zmax = this.clamp(Math.floor((z - (this.origin?.z ?? 0) + radius) / this.cellSize));
    for (let nz = zmin; nz <= zmax; nz++) {
      for (let nx = xmin; nx <= xmax; nx++) {
        const cell = this.cells.get(nz * this.cols + nx);
        if (!cell) continue;
        for (const drop of cell.shared) out.push(drop);
        const mine = cell.owners.get(owner);
        if (mine) for (const drop of mine) out.push(drop);
      }
    }
    return out;
  }

  private keyAt(x: number, z: number): number {
    return this.clamp(Math.floor((z - (this.origin?.z ?? 0)) / this.cellSize)) * this.cols + this.clamp(Math.floor((x - (this.origin?.x ?? 0)) / this.cellSize));
  }

  private clamp(c: number): number {
    return Math.min(this.cols - 1, Math.max(0, c));
  }
}
