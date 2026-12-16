import { isItemId, readAffixes } from '@mmo/shared';
import type { Queryable } from './characters';
import { dragonDropKey, dragonMageDropKey } from './dragonChallenge';
import type { DragonBattle, DragonCycle, DragonReward } from './dragonChallenge';

/** 世界已由其他写入者推进时，不能把依赖本地抽奖结果的角色快照写回去。 */
export class DragonConflictError extends Error {
  constructor() { super('巨龙场次或领奖凭据与存档冲突'); }
}

export async function loadDragonCycle(db: Queryable, key: string): Promise<DragonCycle> {
  await db.query('INSERT INTO world_dragons(world_key) VALUES ($1) ON CONFLICT DO NOTHING', [key]);
  const { rows: [row] } = await db.query(`SELECT defeats, COALESCE(extract(epoch FROM defeated_at)::float8 * 1000, 0) AS until
    FROM world_dragons WHERE world_key = $1`, [key]);
  if (typeof row?.defeats !== 'number' || typeof row.until !== 'number') throw new Error('巨龙轮次存档无效');
  return { defeats: row.defeats, defeatedAt: row.until || null };
}

export async function loadDragonRewards(db: Queryable): Promise<DragonReward[]> {
  const { rows } = await db.query(`SELECT world_key, encounter, character_id, xp, gold, sigils, embers, items, story,
      equipment, equipment_affixes
    FROM dragon_rewards WHERE claimed_by IS NULL ORDER BY world_key, encounter, character_id`, []);
  return rows.map(({ world_key, encounter, character_id, xp, gold, sigils, embers, items, story,
    equipment, equipment_affixes }) => {
    if (typeof world_key !== 'string' || typeof encounter !== 'number' || typeof character_id !== 'number' ||
      typeof xp !== 'number' || typeof gold !== 'number' || typeof sigils !== 'number' ||
      typeof embers !== 'number' || typeof story !== 'boolean' ||
      !Array.isArray(items) || !Array.isArray(equipment_affixes) ||
      !(equipment === null || isItemId(equipment))) throw new Error('巨龙奖励存档无效');
    const materials = items.map((entry: unknown) => {
      const { item, count } = (entry ?? {}) as { item?: unknown; count?: unknown };
      if (!isItemId(item) || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) {
        throw new Error('巨龙奖励存档无效');
      }
      return { item, count };
    });
    return { worldKey: world_key, encounter, characterId: character_id, xp, gold, sigils, embers,
      items: materials, story, equipment,
      equipmentAffixes: equipment ? readAffixes(equipment_affixes, equipment) : [] };
  });
}

/** 同一条语句提交击败次数、全部凭据和装备掉落；回执丢失后沿用原场次。 */
export async function writeDragonBattle(db: Queryable, id: string, battle: DragonBattle): Promise<number | null> {
  const drop = battle.drop;
  if (!drop) throw new Error('巨龙装备掉落尚未确定');
  const drops = [{ stack: drop, key: dragonDropKey(battle) },
    ...(battle.mageDrop ? [{ stack: battle.mageDrop, key: dragonMageDropKey(battle) }] : [])];
  const { rows } = await db.query(`WITH advanced AS (
      UPDATE world_dragons SET defeats = $2, last_battle_id = $3,
        defeated_at = to_timestamp($5::float8 / 1000)
      WHERE world_key = $1 AND defeats = $2::int - 1 RETURNING 1
    ), stamped AS MATERIALIZED (
      SELECT clock_timestamp() AS settled_at FROM advanced
    ), rewards AS (
      INSERT INTO dragon_rewards(world_key, encounter, character_id, xp, gold, sigils, embers, items, story,
        equipment, equipment_affixes)
      SELECT $1, $2, r."characterId", r.xp, r.gold, r.sigils, r.embers, r.items, r.story, r.equipment,
        r."equipmentAffixes" FROM stamped,
        jsonb_to_recordset($4::jsonb) AS r("characterId" int, xp int, gold int, sigils int, embers int,
          items jsonb, story boolean, equipment text, "equipmentAffixes" jsonb)
    ), military_saved AS (
      INSERT INTO military_events(transfer_id,character_id,faction,week,at_ms,source,points)
      SELECT $3, m.id, m.faction, m.week, m.at, 'dragon', m.points
      FROM stamped CROSS JOIN jsonb_to_recordset($7::jsonb) AS m(id int, faction text, week text, at bigint, points int)
      WHERE m.points > 0
    ), created AS (
      INSERT INTO pvp_drops(id, owner_id, item, count, x, z, affixes, enhance, settled_at, public_at, expires_at, party)
      SELECT d.id, d.owner_id, d.item, d.count, d.x, d.z, d.affixes, d.enhance, stamped.settled_at,
        stamped.settled_at + make_interval(secs => d.exclusive_ms / 1000.0),
        stamped.settled_at + make_interval(secs => d.lifetime_ms / 1000.0), d.party
      FROM stamped CROSS JOIN jsonb_to_recordset($6::jsonb) AS d(
        id text, owner_id int, item text, count int, x real, z real, affixes jsonb, enhance int,
        exclusive_ms float8, lifetime_ms float8, party jsonb)
      RETURNING settled_at
    )
    SELECT extract(epoch FROM settled_at)::float8 * 1000 AS settled_at FROM stamped`,
    [battle.worldKey, battle.encounter, id,
      JSON.stringify(battle.rewards.map(reward => ({
        ...reward, equipment: reward.equipment ?? null, equipmentAffixes: reward.equipmentAffixes ?? [],
      }))),
      battle.defeatedAt,
      JSON.stringify(drops.map(({ stack, key }) => ({ ...stack, id: key, owner_id: stack.ownerId,
          affixes: stack.affixes ?? null, enhance: stack.enhance ?? 0, exclusive_ms: stack.exclusiveMs ?? 0,
          lifetime_ms: stack.lifetimeMs, party: stack.party ?? null }))),
      JSON.stringify(battle.military ?? [])]);
  if (rows.length) {
    const settledAt = rows[0]?.settled_at;
    if (typeof settledAt !== 'number') throw new Error('巨龙装备落库时间无效');
    return settledAt;
  }
  // 上一请求可能刚释放行锁，新语句才能看见它提交的凭据。
  const { rows: [prior] } = await db.query(`SELECT extract(epoch FROM d.settled_at)::float8 * 1000 AS settled_at
    FROM world_dragons w LEFT JOIN pvp_drops d ON d.id = $4
    WHERE w.world_key = $1 AND w.defeats = $2 AND w.last_battle_id = $3`,
    [battle.worldKey, battle.encounter, id, dragonDropKey(battle)]);
  if (!prior) throw new DragonConflictError();
  if (prior.settled_at !== null && typeof prior.settled_at !== 'number') throw new Error('巨龙装备落库时间无效');
  return prior.settled_at as number | null;
}
