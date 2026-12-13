import { RELIC } from '@mmo/shared';
import type { Faction, Point } from '@mmo/shared';
import type { Queryable } from './characters';

export interface Cargo extends Point { id: string; revision: number; owner: number | null; faction: Faction; expires: number }
export interface Depot { revision: number; stock: number; guard: boolean; nextRefill: number }
export interface RelicSave { depot: Depot; cargo: Cargo[] }
export interface RelicChange extends Omit<Depot, 'revision'> {
  key: string; before: number; cargo?: Cargo; remove?: true; notice?: string;
}
export function relicWorldKey(seed: number): string { return 'northBridge:' + seed; }
export function isRelicConflict(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'PR001';
}
export function storedChange(c: RelicChange, origin = performance.timeOrigin): string {
  return JSON.stringify({ ...c, nextRefill: c.nextRefill + origin,
    ...(c.cargo && { cargo: { ...c.cargo, expires: c.cargo.expires + origin } }) });
}
export async function writeRelicChange(db: Queryable, id: string, change: RelicChange): Promise<void> {
  await db.query('SELECT apply_relic_change($1::uuid,$2::jsonb)', [id, storedChange(change)]);
}
/** 地图迁移和启动恢复都只把当前世界内未过期的随身物资放到持有人的存档位置。 */
export async function releaseRelicCargo(db: Queryable, key: string, now: number): Promise<void> {
  await db.query(`UPDATE relic_cargo r SET owner_id = NULL, x = COALESCE(c.x,r.x), z = COALESCE(c.z,r.z)
    FROM characters c WHERE r.world_key = $1 AND r.expires > $2 AND r.owner_id = c.id`, [key, now]);
}
/** 在接纳连接之前恢复；角色位置和持货关系来自上次已经提交的存档。 */
export async function loadRelics(db: Queryable, key: string, now = Date.now(), origin = performance.timeOrigin): Promise<RelicSave> {
  await db.query('INSERT INTO relic_depots(world_key,stock,guarded,next_refill) VALUES ($1,$2,true,$3) ON CONFLICT DO NOTHING',
    [key, RELIC.stock, now + RELIC.refillMs]);
  await db.query('DELETE FROM relic_cargo WHERE world_key = $1 AND expires <= $2', [key, now]);
  await releaseRelicCargo(db, key, now);
  const { rows: [d] } = await db.query('SELECT revision::float8, stock, guarded, next_refill FROM relic_depots WHERE world_key = $1', [key]);
  const { rows } = await db.query('SELECT id,revision,faction,x,z,expires FROM relic_cargo WHERE world_key = $1', [key]);
  return { depot: { revision: Number(d.revision), stock: Number(d.stock), guard: Boolean(d.guarded), nextRefill: Number(d.next_refill) - origin },
    cargo: rows.map(r => ({ id: String(r.id), revision: Number(r.revision), owner: null, faction: r.faction as Faction,
      x: Number(r.x), z: Number(r.z), expires: Number(r.expires) - origin })) };
}
