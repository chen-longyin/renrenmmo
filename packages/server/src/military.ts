import {
  FACTIONS, MILITARY_BOARDS, MILITARY_POINTS, MILITARY_RANKS,
  eligibleForTitle, killPoints, militaryRank, nonKillPoints, weekKey, withinMilitaryLevelGap,
} from '@mmo/shared';
import type { Faction, MilitaryBoard, MilitaryStandings, MilitaryStatus, MilitaryWeek } from '@mmo/shared';

export interface Participant { characterId: number; name: string; faction?: Faction; level: number }
export type MilitarySource = keyof typeof MILITARY_POINTS | 'kill' | 'supply';
export interface MilitaryEvent {
  id: number;
  faction: Faction;
  name: string;
  week: string;
  at: number;
  source: MilitarySource;
  points: number;
  opponent?: number;
  supplyRank?: number;
}
export interface Winner { id: number; name: string; faction: Faction; board: MilitaryBoard }
export interface Results { week: string; winners: Winner[] }
export interface MilitarySave {
  totals: { id: number; total: number; combat: number }[];
  open: MilitaryEvent[];
  recent: { id: number; opponent: number; at: number }[];
  results: Results[];
}
interface Career {
  total: number;
  combat: number;
  history: Record<MilitaryBoard, number>;
  title?: { board: MilitaryBoard; week: string };
}
interface Entry {
  id: number;
  name: string;
  faction: Faction;
  current: MilitaryWeek;
  reached: Record<MilitaryBoard, number>;
  defeated: Set<number>;
}
interface Round {
  entries: Map<number, Entry>;
  pending: number;
  closing: boolean;
  rankings: Map<Faction, Record<MilitaryBoard, Entry[]>>;
}
const emptyWeek = (): MilitaryWeek => ({ total: 0, combat: 0, transport: 0, opponents: 0, claimed: false });
const zeroes = () => ({ total: 0, combat: 0, transport: 0 });
const byBoard = <T>(fn: (board: MilitaryBoard) => T) =>
  ({ total: fn('total'), transport: fn('transport'), combat: fn('combat') });
const day = (at: number) => Math.floor((at + 8 * 3600000) / 86400000);
const pairKey = (a: number, b: number) => a < b ? a + '/' + b : b + '/' + a;
const combatEvent = (e: MilitaryEvent) => e.source === 'kill' || e.source === 'assist';
const isTransport = (source: MilitarySource): source is 'delivery' | 'escort' => source === 'delivery' || source === 'escort';
// 在途晋升或对战间隔可能让候选暂时为零。存档和通知只使用最终有效的记录。
export const paysMilitary = (e: MilitaryEvent) => e.points > 0 || isTransport(e.source) || e.source === 'supply';
const openRound = (): Round => ({ entries: new Map(), pending: 0, closing: false, rankings: new Map() });
export const PAIR_INTERVAL = 30 * 60000;

function rankings(round: Round, faction: Faction) {
  let result = round.rankings.get(faction);
  if (!result) {
    const entries = [...round.entries.values()].filter(e => e.faction === faction);
    result = byBoard(board => entries.filter(e => e.current[board] > 0).sort((a, b) =>
      b.current[board] - a.current[board] || a.reached[board] - b.reached[board] || a.id - b.id));
    round.rankings.set(faction, result);
  }
  return result;
}

function winners(round: Round): Winner[] {
  const chosen: Winner[] = [];
  for (const faction of FACTIONS) {
    const lists = rankings(round, faction);
    for (const board of MILITARY_BOARDS) {
      const best = lists[board].find(e => eligibleForTitle(board, e.current) && !chosen.some(w => w.id === e.id));
      if (best) chosen.push({ id: best.id, name: best.name, faction, board });
    }
  }
  return chosen;
}

/** 同一世界的记分只在主线程发生。排队时预留分数和互刷间隔，确认后才更新玩家可见的军衔和榜单。 */
export class MilitaryLedger {
  private readonly careers = new Map<number, Career>();
  private readonly rounds = new Map<string, Round>();
  // 只保存已确认的两次得分。尚可撤销的预留从双方的 pending 读取。
  private readonly pairs = new Map<string, number[]>();
  private readonly ordered = new Set<MilitaryEvent>();
  private readonly pending = new Map<number, Set<MilitaryEvent>>();
  private lastDay = -1;
  private lastWeek = '';

  restore(save: MilitarySave): void {
    for (const { id, total, combat } of save.totals) Object.assign(this.career(id), { total, combat });
    for (const e of save.open) this.recordWeek(e);
    for (const { id, opponent, at } of save.recent) this.recordPair(id, opponent, at);
    for (const result of save.results) this.applyResults(result);
  }

  private career(id: number): Career {
    let career = this.careers.get(id);
    if (!career) {
      career = { total: 0, combat: 0, history: zeroes() };
      this.careers.set(id, career);
    }
    return career;
  }

  private round(week: string): Round {
    let round = this.rounds.get(week);
    if (!round) { round = openRound(); this.rounds.set(week, round); }
    return round;
  }

  status(id: number, at: number): MilitaryStatus {
    const { total, combat, title, history } = this.careers.get(id) ?? { total: 0, combat: 0, history: zeroes(), title: undefined };
    const week = weekKey(at);
    return { rank: militaryRank(total, combat), total, combat, history: { ...history }, week,
      ...(title && title.week === weekKey(at - 7 * 86400000) && { title: title.board }),
      current: { ...(this.rounds.get(week)?.entries.get(id)?.current ?? emptyWeek()) } };
  }

  standings(id: number, faction: Faction, at: number): MilitaryStandings {
    const week = weekKey(at), lists = rankings(this.round(week), faction);
    return { week, faction, boards: byBoard(board => ({
      rows: lists[board].slice(0, 30).map(e => ({
        name: e.name, score: e.current[board], eligible: eligibleForTitle(board, e.current),
      })),
      place: (lists[board].findIndex(e => e.id === id) + 1) || null,
    })) };
  }

  private recordPair(id: number, opponent: number, at: number): void {
    const key = pairKey(id, opponent), times = this.pairs.get(key) ?? [];
    times.unshift(at);
    if (times.length > 2) times.pop();
    this.pairs.set(key, times);
  }

  private projected(id: number) {
    let { total, combat } = this.careers.get(id) ?? { total: 0, combat: 0 };
    this.pending.get(id)?.forEach(e => { total += e.points; if (combatEvent(e)) combat += e.points; });
    return { total, rank: militaryRank(total, combat) };
  }

  busy(id: number): boolean { return this.pending.has(id); }

  private pairReady(id: number, opponent: number, at: number, includePending = false): boolean {
    const today = day(at);
    let count = 0;
    const blocked = (prior: number) => {
      if (day(prior) === today) count++;
      return at - prior < PAIR_INTERVAL || count >= 2;
    };
    if (this.pairs.get(pairKey(id, opponent))?.some(blocked)) return false;
    if (!includePending) return true;
    for (const [actor, target] of [[id, opponent], [opponent, id]]) {
      for (const e of this.pending.get(actor) ?? []) {
        if (e.opponent === target && e.points > 0 && blocked(e.at)) return false;
      }
    }
    return true;
  }

  /** 只读冻结的身份与发生时间，按队列中先前的有效记录计分。 */
  private stage(e: MilitaryEvent, assists: number): void {
    const { total, rank } = this.projected(e.id);
    if (e.source === 'supply') {
      // 领取时本人没有其他在途奖励，重排不能改变已经放入背包的实物。
      e.supplyRank ??= rank;
    } else if (e.opponent !== undefined && !this.pairReady(e.id, e.opponent, e.at, true)) {
      e.points = 0;
    } else if (e.source === 'kill') {
      e.points = killPoints(rank, this.projected(e.opponent!).rank);
    } else {
      e.points = e.source === 'assist' && assists >= 3 ? 0 : nonKillPoints(total, e.source);
    }
    const pending = this.pending.get(e.id) ?? new Set<MilitaryEvent>();
    pending.add(e);
    this.pending.set(e.id, pending);
  }

  reserve(p: Participant, source: MilitarySource, at: number, enemy?: Participant, assists = 0): MilitaryEvent[] {
    // 世界时钟可能含小数毫秒，存档和排名统一使用整数毫秒。
    at = Math.floor(at);
    const id = p.characterId;
    if (!p.faction) return [];
    if (source === 'kill' || source === 'assist') {
      // 已确认的间隔直接拒绝。仅被预留挡住的反向击杀或助攻交给 stage，保留撤销后重算的机会。
      if (!enemy?.faction || enemy.faction === p.faction || !withinMilitaryLevelGap(p.level, enemy.level) ||
          !this.pairReady(id, enemy.characterId, at)) return [];
    }
    // 已确认的军衔不会回退。仅因在途奖励达到少校时，仍保留非击杀候选。
    if (source !== 'kill' && source !== 'supply' && !isTransport(source) &&
        !nonKillPoints(this.careers.get(id)?.total ?? 0, source)) return [];
    const event: MilitaryEvent = { id, name: p.name, faction: p.faction, week: weekKey(at), at, source, points: 0,
      ...(enemy && { opponent: enemy.characterId }) };
    this.ordered.add(event);
    this.stage(event, assists);
    this.round(event.week).pending++;
    return [event];
  }

  private release(e: MilitaryEvent): boolean {
    if (!this.ordered.delete(e)) return false;
    const pending = this.pending.get(e.id)!;
    pending.delete(e);
    if (!pending.size) this.pending.delete(e.id);
    this.round(e.week).pending--;
    return true;
  }

  /** 只在宝箱明确冲突时撤销。普通网络重试保留原分数，写库队列保证关联军功不会越过前置事务。 */
  cancel(events: readonly MilitaryEvent[]): void {
    let removed = false;
    for (const e of events) {
      if (!this.release(e)) continue;
      removed = true;
    }
    if (!removed) return;
    // 所有队列持有同一个事件对象，原位重算才能让数据库与确认通知读到相同结果。
    this.pending.clear();
    let previous: MilitaryEvent | undefined, assists = 0;
    for (const e of this.ordered) {
      if (e.source !== 'assist' || previous?.opponent !== e.opponent || previous?.at !== e.at) assists = 0;
      this.stage(e, assists);
      if (e.source === 'assist' && e.points) assists++;
      previous = e;
    }
  }

  confirm(e: MilitaryEvent): { notice: string; promoted?: number } | undefined {
    if (!this.release(e) || !paysMilitary(e)) return;
    if (e.opponent !== undefined) this.recordPair(e.id, e.opponent, e.at);
    const career = this.career(e.id);
    const old = militaryRank(career.total, career.combat);
    career.total += e.points;
    if (combatEvent(e)) career.combat += e.points;
    this.recordWeek(e);
    const rank = militaryRank(career.total, career.combat);
    if (e.source === 'supply') return { notice: '本周军需补给已放入行囊。' };
    const delta = e.points - 10;
    const detail = e.source === 'kill' ? (delta ? '（军衔加减分 ' + (delta > 0 ? '+' : '') + delta + '）' : '（同衔）') : '';
    const label = { kill: '主攻', assist: '助攻', escort: '护送', delivery: '交付', dragon: '巨龙', weekly: '悬赏全清' }[e.source];
    const transport = isTransport(e.source) ? '护运积分 +' + MILITARY_POINTS[e.source] : '';
    const promoted = rank !== undefined && (old === undefined || rank > old);
    const promotion = !promoted ? '' : old === undefined
      ? `恭喜获得${MILITARY_RANKS[rank].name}军衔` : `晋升${MILITARY_RANKS[rank].name}`;
    const text = [e.points ? '军功 +' + e.points + detail : '', transport, promotion].filter(Boolean);
    return { notice: label + ' · ' + text.join(' · '), ...(promoted && { promoted: rank }) };
  }

  private recordWeek(e: MilitaryEvent): void {
    const round = this.round(e.week);
    let entry = round.entries.get(e.id);
    if (!entry) {
      entry = { id: e.id, faction: e.faction, name: e.name, current: emptyWeek(), reached: zeroes(), defeated: new Set() };
      round.entries.set(e.id, entry);
    }
    const { current, reached, defeated } = entry;
    if (e.points) { current.total += e.points; reached.total = Math.max(reached.total, e.at); }
    if (combatEvent(e)) {
      current.combat += e.points;
      reached.combat = Math.max(reached.combat, e.at);
      if (e.source === 'kill' && e.opponent) defeated.add(e.opponent);
      current.opponents = defeated.size;
    }
    if (e.source === 'delivery' || e.source === 'escort') {
      current.transport += MILITARY_POINTS[e.source];
      reached.transport = Math.max(reached.transport, e.at);
    }
    if (e.source === 'supply') {
      current.claimed = true;
      if (e.supplyRank != null) current.claimedRank = e.supplyRank;
    }
    round.rankings.delete(e.faction);
  }

  private applyResults(result: Results): void {
    for (const winner of result.winners) {
      const career = this.career(winner.id);
      career.history[winner.board]++;
      if (!career.title || career.title.week < result.week) career.title = { board: winner.board, week: result.week };
    }
  }

  /** 周一先切换到新榜。尚在重试的上周事件全部确认后再封榜，停服漏过的周也会补结算。 */
  roll(at: number, save: (result: Results, done: () => void) => void, publish: (result?: Results) => void): void {
    const week = weekKey(at);
    if (this.lastDay !== day(at)) {
      // 跨日后重算仍按事件发生时间判断间隔，保留未结算对手的历史。
      const pendingPairs = new Set<string>();
      for (const e of this.ordered) if (e.opponent !== undefined) pendingPairs.add(pairKey(e.id, e.opponent));
      for (const [key, pair] of this.pairs) {
        if (!pendingPairs.has(key) && day(pair[0]) !== day(at) && at - pair[0] >= PAIR_INTERVAL) this.pairs.delete(key);
      }
      this.lastDay = day(at);
    }
    if (this.lastWeek !== week) {
      if (this.lastWeek) publish();
      this.lastWeek = week;
    }
    for (const [key, round] of this.rounds) {
      if (key >= week || round.pending || round.closing) continue;
      round.closing = true;
      const result = { week: key, winners: winners(round) };
      save(result, () => {
        if (!this.rounds.delete(key)) return;
        this.applyResults(result);
        publish(result);
      });
    }
  }
}
