import { AOI_CELL_SIZE, encodeSnapshot, MAX_VISIBLE_PLAYERS } from '@mmo/shared';
import type { SnapEntity } from '@mmo/shared';

export interface SyncActor {
  snap: SnapEntity;
  cell: number;
  player: boolean;
  viewer?: { revision: number; base: number; stable?: boolean; target: number; attacker: number; duel?: number };
}
export interface SyncInput { snapshot?: 4; rows?: number; seq: number; time: number; cols: number; actors: SyncActor[] }
interface Recipient { id: number; revision: number; offset: number; length: number; first: number; count: number; keep: boolean }
export interface SyncBatch { seq: number; time: number; recipients: Recipient[]; ids: Uint32Array; bytes: Uint8Array }

const distance2 = (a: SnapEntity, x: number, z: number) => (a[1] - x) ** 2 + (a[2] - z) ** 2;
const MICRO = AOI_CELL_SIZE / 8;

/** 只读一帧的世界。只在已提交的基线上生成增量，慢连接能独立切回关键帧。 */
export class SnapshotPlanner {
  private prev = new Map<number, SnapEntity>();
  private members = new Map<number, Set<number>>();
  private seq = 0;

  build({ snapshot, seq, time, cols, rows = cols, actors }: SyncInput): SyncBatch {
    const cells = new Map<number, SyncActor[]>(), byId = new Map<number, SyncActor>();
    const snapshots = new Map<number, SnapEntity>(), changed = new Set<number>();
    for (const actor of actors) {
      const s = actor.snap, id = s[0], old = this.prev.get(id);
      if (!old || old[1] !== s[1] || old[2] !== s[2] || old[3] !== s[3] || old[4] !== s[4]) changed.add(id);
      snapshots.set(id, s);
      byId.set(id, actor);
      let cell = cells.get(actor.cell);
      if (!cell) cells.set(actor.cell, cell = []);
      cell.push(actor);
    }
    const neighborhoods = new Map<number, { players: SyncActor[]; monsters: SyncActor[]; cells: Set<number> }>();
    const shortlists = new Map<number, { actors: SyncActor[]; ids: Set<number> }>();
    const membership = new Map<number, Set<number>>();
    const parts: Uint8Array[] = [], recipients: Recipient[] = [], ids: number[] = [];
    let offset = 0;
    for (const { snap: self, cell, viewer } of actors) {
      if (!viewer) continue;
      const [id, x, z] = self;
      let near = neighborhoods.get(cell);
      if (!near) {
        near = { players: [], monsters: [], cells: new Set() };
        const cx = cell % cols, cz = Math.floor(cell / cols);
        for (let j = Math.max(0, cz - 1); j <= Math.min(rows - 1, cz + 1); j++) {
          for (let i = Math.max(0, cx - 1); i <= Math.min(cols - 1, cx + 1); i++) {
            const c = j * cols + i;
            near.cells.add(c);
            for (const a of cells.get(c) ?? []) (a.player ? near.players : near.monsters).push(a);
          }
        }
        neighborhoods.set(cell, near);
      }
      const old = this.members.get(id);
      let candidates = near.players;
      const selected = new Set<number>();
      for (const pin of [viewer.duel ?? 0, viewer.target, viewer.attacker]) {
        const a = byId.get(pin);
        if (a?.player && pin !== id && near.cells.has(a.cell)) selected.add(pin);
      }
      const crowded = candidates.length > MAX_VISIBLE_PLAYERS + 1;
      // 每半秒轮流重选最近的人，单挑、锁定目标和跨格离场在这一帧就生效。
      if (crowded && old && (seq + id) % 5 !== 0) {
        for (const other of old) {
          if (selected.size >= MAX_VISIBLE_PLAYERS) break;
          const a = byId.get(other);
          if (a && near.cells.has(a.cell)) selected.add(other);
        }
      }
      if (crowded && selected.size < MAX_VISIBLE_PLAYERS) {
        // 同一小格共享候选，在出生点也不必让每位观察者都排序整座村子。
        const mx = Math.floor(x / MICRO), mz = Math.floor(z / MICRO);
        const key = (cell * (cols * 8 + 1) + mz) * (cols * 8 + 1) + mx;
        let shortlist = shortlists.get(key);
        if (!shortlist) {
          const sx = (mx + 0.5) * MICRO, sz = (mz + 0.5) * MICRO;
          const actors = candidates.slice().sort((a, b) => distance2(a.snap, sx, sz) - distance2(b.snap, sx, sz)
            || a.snap[0] - b.snap[0]).slice(0, MAX_VISIBLE_PLAYERS * 2);
          shortlist = { actors, ids: new Set(actors.map(a => a.snap[0])) };
          shortlists.set(key, shortlist);
        }
        const retention = 2;
        const ranked = shortlist.actors.map(a => ({ a, score: Math.sqrt(distance2(a.snap, x, z)) - (old?.has(a.snap[0]) ? retention : 0) }));
        // 候选按小格中心截取。站在格边时，紧挨着自己的老邻居仍要参与距离比较。
        if (old) for (const other of old) {
          if (shortlist.ids.has(other)) continue;
          const a = byId.get(other);
          if (a && near.cells.has(a.cell)) ranked.push({ a, score: Math.sqrt(distance2(a.snap, x, z)) - retention });
        }
        ranked.sort((a, b) => a.score - b.score || a.a.snap[0] - b.a.snap[0]);
        candidates = ranked.map(({ a }) => a);
      }
      for (const a of candidates) {
        if (selected.size >= MAX_VISIBLE_PLAYERS) break;
        if (a.snap[0] !== id) selected.add(a.snap[0]);
      }
      membership.set(id, selected);
      const base = viewer.base === this.seq && this.seq < seq ? this.seq : 0;
      const entities = [self];
      const first = ids.length;
      let keep = Boolean(base && viewer.stable && old?.size === selected.size);
      for (const other of selected) {
        const known = old?.has(other);
        if (!known) keep = false;
        if (!base || changed.has(other) || !known) entities.push(snapshots.get(other)!);
      }
      if (!keep) for (const other of selected) ids.push(other);
      for (const a of near.monsters) if (!base || changed.has(a.snap[0])) entities.push(a.snap);
      const bytes = encodeSnapshot({ seq, base, time, entities }, snapshot);
      recipients.push({ id, revision: viewer.revision, offset, length: bytes.length, first, count: keep ? 0 : selected.size, keep });
      offset += bytes.length;
      parts.push(bytes);
    }
    this.members = membership;
    this.prev = snapshots;
    this.seq = seq;
    const bytes = new Uint8Array(offset);
    for (let i = 0; i < parts.length; i++) bytes.set(parts[i], recipients[i].offset);
    return { seq, time, recipients, bytes, ids: Uint32Array.from(ids) };
  }
}
