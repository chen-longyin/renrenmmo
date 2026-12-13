/**
 * 怪物身上的仇恨表：清空、单条删除，以及嘲讽和治疗档位判定。
 * 纯规则在 shared/src/threat.ts，这里只操作 Monster 上的字段。
 */
import { decayThreat, TAUNT_FLAT, TAUNT_MARGIN, TAUNT_MS, THREAT_ATTACKED_MS, THREAT_MAX,
  THREAT_STATE_TOP, THREAT_SWITCH_MIN_MS, threatThreshold } from '@mmo/shared';
import type { ThreatOwn } from '@mmo/shared';
import type { Monster, Player } from './entity';

/** 脱战、死亡、重生时清空整张表，连同受击记录和嘲讽状态。 */
export function clearThreat(m: Monster): void {
  m.threat.clear();
  m.lastAttacked.clear();
  m.tauntUntil = 0;
  m.tauntBy = null;
}

/** 玩家死亡、离场、断线或进入安全区时，从这只怪的表里删掉他。 */
export function forgetThreat(m: Monster, playerId: number): void {
  if (m.tauntBy === playerId) {
    m.tauntBy = null;
    m.tauntUntil = 0;
  }
  if (m.targetId === playerId) m.nextThinkAt = 0;
  m.threat.delete(playerId);
  m.lastAttacked.delete(playerId);
}

/** 这只怪最近是否在打这名玩家；治疗仇恨按它分两档。 */
export function isAttackedBy(m: Monster, playerId: number, now: number): boolean {
  return m.targetId === playerId || (m.lastAttacked.get(playerId) ?? -Infinity) >= now - THREAT_ATTACKED_MS;
}

/** 嘲讽：把仇恨拉到「当前最高 × 1.1」与「自身 + 50」里较大的一个，并强制目标一段时间。 */
export function applyTaunt(m: Monster, p: Player, now: number, validIds: readonly number[]): void {
  let top = 0;
  for (const id of validIds) {
    const entry = m.threat.get(id);
    if (entry) top = Math.max(top, decayThreat(entry, now));
  }
  const own = m.threat.get(p.id);
  const threat = Math.max(top * TAUNT_MARGIN, (own ? decayThreat(own, now) : 0) + TAUNT_FLAT);
  m.threat.set(p.id, { threat: Math.min(THREAT_MAX, threat), lastAt: now });
  m.tauntBy = p.id;
  m.tauntUntil = now + TAUNT_MS;
}

/** 一轮每只怪只遍历一次仇恨表。排名固定三人，逐个插入避免全表排序。 */
export function threatSummary(m: Monster, now: number, valid: (id: number) => boolean) {
  const values = new Map<number, number>();
  const best: { playerId: number; threat: number }[] = [];
  let total = 0;
  for (const [playerId, entry] of m.threat) {
    if (!valid(playerId)) continue;
    const threat = decayThreat(entry, now);
    total += threat;
    values.set(playerId, threat);
    const index = best.findIndex(b => threat > b.threat || (threat === b.threat && playerId < b.playerId));
    if (index >= 0) best.splice(index, 0, { playerId, threat });
    else if (best.length < THREAT_STATE_TOP) best.push({ playerId, threat });
    if (best.length > THREAT_STATE_TOP) best.pop();
  }
  const top = best.map(({ playerId, threat }) => ({ playerId, share: total ? threat / total : 0 }));
  const held = values.get(m.targetId);
  const threshold = threatThreshold(held ?? 0);
  const tauntUntil = m.tauntBy === m.targetId && m.tauntUntil > now ? m.tauntUntil : 0;
  const canSwitch = !tauntUntil && !m.motion && now - m.threatSwitchAt >= THREAT_SWITCH_MIN_MS;
  return {
    top, tauntUntil,
    own(id: number): ThreatOwn | null {
      const threat = values.get(id);
      if (threat === undefined || held === undefined) return null;
      return { threat, share: total ? threat / total : 0,
        danger: id === m.targetId ? 1 : Math.min(1, threat / threshold),
        warning: canSwitch && id !== m.targetId && id === top[0]?.playerId && threat >= threshold };
    },
  };
}
