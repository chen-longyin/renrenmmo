import type { Queryable } from './characters';
import { PAIR_INTERVAL, type MilitaryEvent, type MilitarySave, type Results } from './military';

/** 已封榜的周只需要累计军功和获奖名单。跨北京零点的半小时仍计入双向冷却。 */
export async function loadMilitary(db: Queryable, now = Date.now()): Promise<MilitarySave> {
  const midnight = Math.floor((now + 8 * 3600000) / 86400000) * 86400000 - 8 * 3600000;
  const totals = await db.query(`SELECT character_id AS id, sum(points)::float8 AS total,
    COALESCE(sum(points) FILTER (WHERE opponent IS NOT NULL),0)::float8 AS combat
    FROM military_events GROUP BY character_id`, []);
  const open = await db.query(`SELECT e.character_id AS id, c.name, e.faction, e.week,
    e.at_ms::float8 AS at, e.source, e.points, e.opponent, e.supply_rank AS "supplyRank" FROM military_events e
    JOIN characters c ON c.id = e.character_id
    WHERE NOT EXISTS (SELECT 1 FROM military_results r WHERE r.week = e.week) ORDER BY e.week, e.at_ms`, []);
  const recent = await db.query(`SELECT character_id AS id, opponent, at_ms::float8 AS at FROM military_events
    WHERE opponent IS NOT NULL AND at_ms >= $1 ORDER BY at_ms`, [Math.min(midnight, now - PAIR_INTERVAL)]);
  const results = await db.query('SELECT week, winners FROM military_results ORDER BY week', []);
  return { totals: totals.rows as MilitarySave['totals'], recent: recent.rows as MilitarySave['recent'],
    open: open.rows as unknown as MilitaryEvent[], results: results.rows as unknown as Results[] };
}

export async function saveResults(db: Queryable, results: Results): Promise<void> {
  await db.query('INSERT INTO military_results (week, winners) VALUES ($1, $2::jsonb) ON CONFLICT DO NOTHING',
    [results.week, JSON.stringify(results.winners)]);
}
