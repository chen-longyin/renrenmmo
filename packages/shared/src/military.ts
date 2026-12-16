import { copyBag } from './relics';
import { putInBag } from './bag';
import type { Bag } from './bag';
import type { Faction } from './villages';

import { MAJOR, MILITARY_LEVEL_GAP, MILITARY_RANKS } from './militaryRanks';
export * from './militaryRanks';
export const MILITARY_SUPPLY_MIN = 30;
export const MILITARY_POINTS = { delivery: 4, escort: 2, dragon: 4, weekly: 8, assist: 5 } as const;
export const MILITARY_BOARDS = ['total', 'transport', 'combat'] as const;
export type MilitaryBoard = typeof MILITARY_BOARDS[number];
export const MILITARY_TITLES = { total: '三军之冠', transport: '护运先锋', combat: '破阵勇士' } as const;
export const MILITARY_MIN = { total: 120, transport: 24, combat: 20, escortTitle: 60, battleTitle: 40, opponents: 3 } as const;

/** 只按累计军功和其中的对战军功授衔。未授衔没有编号，列兵仍为 0。 */
export function militaryRank(total: number, combat: number): number | undefined {
  for (let i = MILITARY_RANKS.length - 1; i >= 0; i--) {
    const rank = MILITARY_RANKS[i];
    if (total >= rank.total && combat >= rank.combat) return i;
  }
}

export function withinMilitaryLevelGap(level: number, opponentLevel: number): boolean {
  return level - opponentLevel <= MILITARY_LEVEL_GAP;
}

export function killPoints(ownRank: number | undefined, enemyRank: number | undefined): number {
  // 仅在计算军衔差时，把未授衔视为比列兵低一档。
  const difference = (enemyRank ?? -1) - (ownRank ?? -1);
  return Math.max(4, Math.min(20, 10 + 2 * difference));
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

export interface MilitaryStatus {
  /** 所有阵营角色都有进度。未授衔时不下发 rank，也不显示头顶徽章。 */
  rank?: number;
  title?: MilitaryBoard;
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
