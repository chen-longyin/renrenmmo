import {
  MILITARY_LEVEL, MILITARY_RANKS, MILITARY_SUPPLY_MIN, MILITARY_TITLES, militarySupplies, weekKey,
} from '@mmo/shared';
import type { Bag, Faction, MilitaryBadge, MilitaryRequest } from '@mmo/shared';
import type { Player } from './entity';
import { MilitaryLedger, type MilitaryEvent, type Participant, type Results } from './military';

interface Host {
  find(id: number): Player | undefined;
  players(): Iterable<Player>;
  badge(p: Player, badge: MilitaryBadge): void;
  notice(faction: Faction, text: string): void;
  save(result: Results, confirm: () => void): void;
  nearMentor(p: Player): boolean;
  supply(p: Player, bag: Bag, rank: number, events: MilitaryEvent[]): void;
}
interface Hit { attacker: Participant; at: number; damage: number }
const WINDOW = 15000;

export class MilitaryService {
  readonly ledger = new MilitaryLedger();
  private readonly hits = new WeakMap<Player, Hit[]>();
  private readonly foughtAt = new WeakMap<Player, number>();
  private readonly protectedUntil = new Map<number, number>();
  private readonly lastBoard = new WeakMap<Player, number>();

  constructor(private readonly host: Host, private readonly clock: () => number) {}

  /** 三条扣血路径都记录实扣值，单挑、零伤害、过量伤害不参与。按永久编号合并。 */
  hit(attacker: Player, target: Player, damage: number, now: number): void {
    if (damage <= 0 || !attacker.faction || !target.faction || attacker.faction === target.faction) return;
    this.foughtAt.set(attacker, now);
    const list = this.hits.get(target) ?? [];
    while (list.length && list[0].at < now - WINDOW) list.shift();
    const { characterId, name, faction, level } = attacker;
    list.push({ attacker: { characterId, name, faction, level }, at: now, damage });
    this.hits.set(target, list);
  }

  respawn(p: Player, now: number): void {
    this.hits.delete(p);
    this.foughtAt.delete(p);
    this.protectedUntil.set(p.characterId, now + 30000);
  }

  defeat(p: Player, now: number): MilitaryEvent[] {
    const list = this.hits.get(p);
    this.hits.delete(p);
    if (!list || now < (this.protectedUntil.get(p.characterId) ?? -Infinity) ||
        (!p.relicId && (this.foughtAt.get(p) ?? -Infinity) < now - WINDOW)) return [];
    const contributors = new Map<number, Hit>();
    for (const hit of list) {
      if (hit.at < now - WINDOW) continue;
      const id = hit.attacker.characterId;
      const prior = contributors.get(id);
      contributors.set(id, { ...hit, damage: hit.damage + (prior?.damage ?? 0) });
    }
    const at = this.clock();
    // 先判定主攻归属，再过滤等级、重复对手等个人限制，不能把受限主攻的分数转给助攻。
    const ranked = [...contributors.values()].filter(hit => hit.damage * 10 >= p.maxHp)
      .sort((a, b) => b.damage - a.damage || a.attacker.characterId - b.attacker.characterId);
    const events: MilitaryEvent[] = [];
    let assists = 0;
    // 前置事务撤销后，原助攻者可能晋升少校。保留后续候选，初算和重算都只让实际得分者占名额。
    for (const [i, { attacker }] of ranked.entries()) {
      const actor = this.host.find(attacker.characterId) ?? attacker;
      const reward = this.ledger.reserve(actor, i === 0 ? 'kill' : 'assist', at, p, assists);
      events.push(...reward);
      if (i && reward[0]?.points) assists++;
    }
    return events;
  }

  publish(p: Player, notice?: string, entering = false): void {
    if (p.publishedLevel < MILITARY_LEVEL || !p.faction) return;
    const status = this.ledger.status(p.characterId, this.clock());
    const previous = p.military;
    p.military = { rank: status.rank, title: status.title };
    p.conn.send({ t: 'militaryStatus', status, notice });
    // 初次入场由 enter 携带徽章。原实体重连时，已有的观察者不会再收到 enter。
    if (entering && !previous) return;
    if (previous?.rank !== status.rank || previous.title !== status.title) {
      this.host.badge(p, p.military);
    }
  }

  confirm(events: readonly MilitaryEvent[]): void {
    for (const event of events) {
      const result = this.ledger.confirm(event);
      if (!result) continue;
      const player = this.host.find(event.id);
      if (player) this.publish(player, result.notice);
      const rank = result.promoted;
      if (rank !== undefined && MILITARY_RANKS[rank].tier > MILITARY_RANKS[rank - 1].tier && MILITARY_RANKS[rank].tier >= 5) {
        this.host.notice(event.faction, event.name + ' 晋升为' + MILITARY_RANKS[rank].name + '！');
      }
    }
  }

  roll(now: number): void {
    for (const [id, until] of this.protectedUntil) if (now >= until) this.protectedUntil.delete(id);
    this.ledger.roll(this.clock(), this.host.save, result => {
      for (const p of this.host.players()) this.publish(p);
      if (result && result.week === weekKey(this.clock() - 7 * 86400000)) {
        for (const w of result.winners) this.host.notice(w.faction, w.name + ' 荣获本周称号「' + MILITARY_TITLES[w.board] + '」。');
      }
    });
  }

  request(p: Player, msg: MilitaryRequest): void {
    const fail = (text: string) => p.conn.send({ t: 'militaryError', text });
    if (!p.faction || p.publishedLevel < MILITARY_LEVEL) return fail('军衔在 15 级解锁。');
    const at = this.clock();
    if (msg.t === 'militaryBoard') {
      const last = this.lastBoard.get(p);
      if (last !== undefined && at - last < 1000 && weekKey(last) === weekKey(at)) return;
      this.lastBoard.set(p, at);
      p.conn.send({ t: 'militaryBoard', standings: this.ledger.standings(p.characterId, p.faction, at) });
      return;
    }
    if (p.dead || p.disconnectedUntil !== null || !this.host.nearMentor(p)) return fail('请到本村战团导师身边领取。');
    if (p.moving || p.motion || p.path || p.pendingTarget || p.pathJobSeq !== null || p.mageCast) return fail('请先站定。');
    if (p.lootWrites || this.ledger.busy(p.characterId)) return fail('正在保存上一笔操作，请稍后再试。');
    const status = this.ledger.status(p.characterId, at);
    if (msg.week !== status.week) { this.publish(p); return fail('本周军需已刷新。'); }
    if (status.current.claimed) return fail('本周军需已经领取。');
    if (status.current.total < MILITARY_SUPPLY_MIN) return fail('本周军功不足。');
    const bag = militarySupplies(p.bag, status.rank);
    if (!bag) return fail('行囊空间不足，请先腾出位置。');
    this.host.supply(p, bag, status.rank, this.ledger.reserve(p, 'supply', at));
  }
}
