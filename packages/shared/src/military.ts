import { copyBag } from './relics';
import { putInBag } from './bag';
import type { Bag } from './bag';
import type { Faction } from './villages';

export const MILITARY_LEVEL = 15;
export const MILITARY_LEVEL_GAP = 5;
export const MILITARY_RANKS = [
  { name: '列兵', total: 0, combat: 0, tier: 1 },
  { name: '上等兵', total: 40, combat: 0, tier: 1 },
  { name: '下士', total: 100, combat: 0, tier: 2 },
  { name: '中士', total: 180, combat: 0, tier: 2 },
  { name: '上士', total: 280, combat: 0, tier: 2 },
  { name: '少尉', total: 400, combat: 0, tier: 3 },
  { name: '中尉', total: 540, combat: 0, tier: 3 },
  { name: '上尉', total: 700, combat: 0, tier: 3 },
  { name: '少校', total: 880, combat: 0, tier: 4 },
  { name: '中校', total: 1080, combat: 0, tier: 4 },
  { name: '上校', total: 1300, combat: 0, tier: 4 },
  { name: '少将', total: 1540, combat: 300, tier: 5 },
  { name: '中将', total: 1800, combat: 450, tier: 5 },
  { name: '上将', total: 2080, combat: 600, tier: 5 },
  { name: '元帅', total: 2400, combat: 800, tier: 6 },
] as const;
export const MAJOR = 8;
export const MILITARY_SUPPLY_MIN = 30;
export const MILITARY_POINTS = { delivery: 4, escort: 2, dragon: 4, weekly: 8, assist: 5 } as const;
export const MILITARY_BOARDS = ['total', 'transport', 'combat'] as const;
export type MilitaryBoard = typeof MILITARY_BOARDS[number];
export const MILITARY_TITLES = { total: '三军之冠', transport: '护运先锋', combat: '破阵勇士' } as const;
export const MILITARY_MIN = { total: 120, transport: 24, combat: 20, escortTitle: 60, battleTitle: 40, opponents: 3 } as const;

/** 军衔在协议和数组中均从零开始。角色等级不足时不授衔。 */
export function militaryRank(total: number, combat: number): number {
  for (let i = MILITARY_RANKS.length - 1; i > 0; i--) {
    const rank = MILITARY_RANKS[i];
    if (total >= rank.total && combat >= rank.combat) return i;
  }
  return 0;
}

export function killPoints(ownRank: number, enemyRank: number): number {
  return Math.max(4, Math.min(20, 10 + 2 * (enemyRank - ownRank)));
}

export function nonKillPoints(total: number, source: keyof typeof MILITARY_POINTS): number {
  return Math.max(0, Math.min(MILITARY_POINTS[source], MILITARY_RANKS[MAJOR].total - total));
}

export function militarySupplyItems(rank: number) {
  return [['rations', 2], ['potion', 2], ['battle_sigil', MILITARY_RANKS[rank].tier]] as const;
}

export function militarySupplies(bag: Bag, rank: number): Bag | null {
  const next = copyBag(bag);
  for (const [item, count] of militarySupplyItems(rank)) {
    if (putInBag(next, item, count) !== count) return null;
  }
  return next;
}

export interface MilitaryBadge { rank: number; title?: MilitaryBoard }
export interface MilitaryWeek {
  total: number;
  combat: number;
  transport: number;
  opponents: number;
  claimed: boolean;
  /** 仅本周已领取时返回，旧领取记录可能没有此字段。 */
  claimedRank?: number;
}
export function eligibleForTitle(board: MilitaryBoard, week: MilitaryWeek): boolean {
  const min = MILITARY_MIN;
  switch (board) {
    case 'total': return week.total >= min.total && week.transport >= min.transport && week.combat >= min.combat;
    case 'transport': return week.transport >= min.escortTitle;
    case 'combat': return week.combat >= min.battleTitle && week.opponents >= min.opponents;
  }
}

export interface MilitaryStatus extends MilitaryBadge {
  total: number;
  combat: number;
  week: string;
  current: MilitaryWeek;
  history: Record<MilitaryBoard, number>;
}
export interface MilitaryStandings {
  faction: Faction;
  week: string;
  boards: Record<MilitaryBoard, {
    rows: { name: string; score: number; eligible: boolean }[];
    place: number | null;
  }>;
}

export type MilitaryRequest = { t: 'militaryBoard' } | { t: 'claimMilitary'; week: string };
export type MilitaryMessage =
  | { t: 'militaryStatus'; status: MilitaryStatus; notice?: string }
  | { t: 'militaryBadge'; id: number; badge: MilitaryBadge }
  | { t: 'militaryBoard'; standings: MilitaryStandings }
  | { t: 'militaryError'; text: string };
