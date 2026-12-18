import { randomUUID } from 'node:crypto';
import { FACTION_NAMES, RELIC, riverBank, IRON_ISLE, bagRoom, mentorPosition, patrolSites, putInBag } from '@mmo/shared';
import type { CarrierMarker, GameMap, Point, RelicChannel, RelicRequest, RelicStatus, ServerMsg } from '@mmo/shared';
import type { Player } from './entity';
import type { Cargo, Depot, RelicChange, RelicSave } from './relicStore';
import { relicWorldKey } from './relicStore';

interface RelicHost {
  character(id: number): Player | undefined;
  near(p: Player, point: Point): boolean;
  broadcast(msg: ServerMsg): void;
  notice(text: string): void;
  carrier(p: Player, until: number): void;
  guard(point: Point): number;
  escorts(p: Player, now?: number): Player[];
  save(change: RelicChange, p: Player | undefined, reward: boolean, confirm: () => void, escorts: Player[]): void;
}
interface Channel { p: Player; action: RelicChannel; cargo?: Cargo; until: number; at: Point }
const pointOf = (p: Point): Point => ({ x: p.x, z: p.z });

export class RelicTransport {
  readonly site: Point;
  private depot?: Depot;
  private readonly key: string;
  private readonly cargo = new Map<string, Cargo>();
  private readonly channels = new Map<number, Channel>();
  private readonly forcedDrops = new Map<number, Point>();
  private readonly routes = new Map<string, { distance: number; passed: Set<number>; credits: Map<number, number> }>();
  private guardId = 0;
  private defeated = false;
  private writing = false;
  private settlingPlayer?: Player;
  private markers: CarrierMarker[] = [];
  private nextMarkers = 0;
  constructor(private readonly map: GameMap, private readonly host: RelicHost) {
    this.site = map.expansion?.relic ?? patrolSites(map).northBridge;
    this.key = relicWorldKey(map.seed);
  }
  restore(save: RelicSave): void {
    this.depot = { ...save.depot };
    for (const c of save.cargo) this.cargo.set(c.id, { ...c });
    if (save.depot.guard) this.guardId = this.host.guard(this.site);
  }
  guardDied(id: number): boolean {
    if (id !== this.guardId) return false;
    this.defeated = true;
    this.guardId = 0;
    return true;
  }
  welcome(p: Player): void {
    if (!this.depot) return;
    p.conn.send({ t: 'relicStatus', status: this.status() });
    p.conn.send({ t: 'relicMarkers', markers: this.markers });
  }
  private status(): RelicStatus {
    const { stock, guard, nextRefill } = this.depot!;
    const ground = [...this.cargo.values()].filter(c => c.owner === null)
      .map(({ id, x, z, expires }) => ({ id, x, z, expires }));
    return { stock, guard, nextRefill, ground };
  }
  private held(p: Player): Cargo | undefined {
    return p.relicId ? this.cargo.get(p.relicId) : undefined;
  }
  hasOrAcquiring(p: Player): boolean { return !!p.relicId || this.settlingPlayer === p; }
  channeling(p: Player): boolean { return this.channels.has(p.id); }
  lose(p: Player): void {
    this.cancel(p);
    if (this.hasOrAcquiring(p) && !this.forcedDrops.has(p.characterId)) this.forcedDrops.set(p.characterId, pointOf(p));
  }
  cancel(p: Player, reason?: string): void {
    if (!this.channels.delete(p.id)) return;
    p.conn.send({ t: 'relicChannel', action: null, until: 0 });
    if (reason) p.conn.send({ t: 'villageHint', text: reason });
  }
  private problem(p: Player, action: RelicChannel, now: number, cargo?: Cargo): string | undefined {
    if (!this.depot || !p.faction || p.dead || p.disconnectedUntil !== null || p.level < RELIC.minLevel) return `搬运物资需要达到 ${RELIC.minLevel} 级并存活。`;
    if (p.motion || p.path || p.moving || p.pendingTarget || p.pathJobSeq !== null) return '请先站定。';
    if (action === 'deliver') {
      if (!this.held(p)) return '身上没有封印物资。';
      if (!this.host.near(p, mentorPosition(this.map.size, p.faction))) return '请到本村导师身边交付。';
      const peaceLeft = p.lastCombatAt + RELIC.peaceMs - now;
      if (peaceLeft > 0) return '交付需要脱离战斗，请再等 ' + Math.ceil(peaceLeft / 1000) + ' 秒。';
      if (bagRoom(p.bag, 'gold') < RELIC.gold) return '请先为交付奖励腾出金币空间。';
      return;
    }
    if (this.hasOrAcquiring(p)) return '每人只能携带一份物资。';
    if (action === 'take') {
      if (!this.host.near(p, this.site)) return '请靠近北二桥的物资箱。';
      if (!this.depot.stock) return '物资已被取完，请等待补充。';
      if (this.depot.guard) return '请先击败遗迹守卫。';
    } else {
      // 同一份物资可在原地反复易手，读条只对开始时的那次落地有效。
      if (!cargo || this.cargo.get(cargo.id)?.revision !== cargo.revision || cargo.owner !== null || now >= cargo.expires)
        return '这份物资已经离开地面。';
      if (!this.host.near(p, cargo)) return '请靠近地上的封印物资。';
    }
  }
  request(p: Player, r: RelicRequest, now: number): void {
    if (r.action === 'cancel') { this.cancel(p); return; }
    if (!this.depot || p.dead || p.disconnectedUntil !== null) return;
    if (r.action === 'drop') {
      if (this.held(p)) this.lose(p);
      return;
    }
    const active = this.channels.get(p.id);
    if (active) {
      p.conn.send({ t: 'relicChannel', action: active.action, until: active.until });
      return;
    }
    const cargo = r.action === 'pickup' ? this.cargo.get(r.cargo) : undefined;
    const text = this.settlingPlayer === p ? '正在确认上一笔物资操作，请稍后再试。' : this.problem(p, r.action, now, cargo);
    if (text) {
      p.conn.send({ t: 'relicChannel', action: null, until: 0 });
      p.conn.send({ t: 'villageHint', text });
      return;
    }
    const ms = r.action === 'take' ? RELIC.takeMs : r.action === 'deliver' ? RELIC.deliveryMs : RELIC.pickupMs;
    const until = now + ms;
    this.channels.set(p.id, { p, action: r.action, cargo, until, at: pointOf(p) });
    p.conn.send({ t: 'relicChannel', action: r.action, until });
  }
  /** 单个世界只同时提交一次物资轮次。参与者的背包复用已有角色事务队列。 */
  private commit(change: Partial<Omit<RelicChange, 'key' | 'before'>>, p?: Player, reward = false): void {
    const prev = this.depot!;
    const op = { key: this.key, before: prev.revision, stock: prev.stock, guard: prev.guard, nextRefill: prev.nextRefill, ...change };
    this.writing = true;
    this.settlingPlayer = p;
    const route = op.cargo && this.routes.get(op.cargo.id);
    const escorts = p && reward && route ? this.host.escorts(p, this.now).filter(m => (route.credits.get(m.characterId) ?? 0) >= 2) : [];
    this.host.save(op, p, reward, () => {
      this.depot = { stock: op.stock, guard: op.guard, nextRefill: op.nextRefill, revision: op.before + 1 };
      if (op.cargo) {
        const c = op.cargo, old = this.cargo.get(c.id);
        if (old?.owner && (op.remove || old.owner !== c.owner)) {
          const carrier = this.host.character(old.owner);
          if (carrier) { carrier.relicId = undefined; carrier.relicUntil = undefined; this.host.carrier(carrier, 0); }
        }
        if (old?.owner === null) {
          for (const ch of this.channels.values()) {
            if (ch.cargo?.id === old.id && ch.cargo.revision === old.revision)
              this.cancel(ch.p, op.remove ? '这份物资已经过期。' : '这份物资已被他人拾取。');
          }
        }
        // 放下、过期或易手后，新一段运输不能继承前一段的检查线。
        this.routes.delete(c.id);
        if (op.remove) this.cargo.delete(c.id);
        else {
          this.cargo.set(c.id, c);
          const carrier = c.owner ? this.host.character(c.owner) : undefined;
          if (carrier) this.trackRoute(c, carrier);
          if (carrier) { carrier.relicId = c.id; carrier.relicUntil = c.expires; this.host.carrier(carrier, c.expires); }
        }
      }
      if (!prev.guard && op.guard) this.guardId = this.host.guard(this.site);
      this.writing = false;
      this.settlingPlayer = undefined;
      this.host.broadcast({ t: 'relicStatus', status: this.status() });
      if (op.notice) this.host.notice(op.notice);
      if (reward) p?.conn.send({ t: 'villageHint', text: '物资已交付，获得 60 金币、10 功勋。' });
    }, escorts);
  }
  private finish(ch: Channel, now: number): void {
    const { p, action } = ch;
    this.cancel(p);
    const text = this.problem(p, action, now, ch.cargo);
    if (text) { p.conn.send({ t: 'villageHint', text }); return; }
    const faction = p.faction!;
    if (action === 'deliver') {
      const c = this.held(p)!;
      putInBag(p.bag, 'gold', RELIC.gold);
      p.assets = { ...p.assets, merit: p.assets.merit + RELIC.merit, earned: p.assets.earned + RELIC.merit };
      this.commit({ cargo: { ...c, revision: c.revision + 1 }, remove: true }, p, true);
      return;
    }
    const old = ch.cargo;
    const cargo: Cargo = { id: old?.id ?? randomUUID(), revision: (old?.revision ?? 0) + 1,
      owner: p.characterId, faction, expires: old?.expires ?? now + RELIC.lifetimeMs, ...pointOf(p) };
    const notice = !old || old.faction !== faction ? FACTION_NAMES[faction] + '的' + p.name + '在' +
      (old ? this.region(p) + '夺得了' : '北二桥取得了') + '封印物资。' : undefined;
    this.commit({ cargo, notice, stock: this.depot!.stock - (old ? 0 : 1) }, p);
  }
  private region(p: Point): string {
    if (Math.hypot(p.x - this.site.x, p.z - this.site.z) < 10) return '北二桥附近';
    if (riverBank(this.map, p.x, p.z) === 'island') return IRON_ISLE.name;
    const regions = [...this.map.landmarks, ...this.map.bridges.map(b =>
      ({ x: b.x+b.w/2, z: b.z+b.d/2, name: b.name ?? '河桥' }))];
    const distance = (at: Point) => Math.hypot(p.x-at.x, p.z-at.z);
    return (regions.sort((a,b) => distance(a)-distance(b))[0]?.name ?? '河谷') + '附近';
  }
  private now = 0;
  private trackRoute(c: Cargo, p: Player): void {
    const at = mentorPosition(this.map.size, c.faction);
    const distance = Math.hypot(p.x - at.x, p.z - at.z);
    const route = this.routes.get(c.id);
    if (!route) {
      this.routes.set(c.id, { distance, passed: new Set(), credits: new Map() });
      return;
    }
    for (const line of [170, 105, 40]) {
      if (route.distance <= line || distance > line || route.passed.has(line)) continue;
      route.passed.add(line);
      for (const mate of this.host.escorts(p)) {
        route.credits.set(mate.characterId, (route.credits.get(mate.characterId) ?? 0) + 1);
      }
    }
    route.distance = distance;
  }
  tick(now: number): void {
    this.now = now;
    const d = this.depot;
    if (!d) return;
    for (const c of this.cargo.values()) {
      const p = c.owner && this.host.character(c.owner);
      if (p && !p.dead && p.disconnectedUntil === null) this.trackRoute(c, p);
    }
    if (now >= this.nextMarkers) {
      this.nextMarkers = now + RELIC.markerMs;
      const markers: CarrierMarker[] = [];
      const center = (n: number) => {
        const start = Math.floor(n / RELIC.cell) * RELIC.cell;
        return start + Math.min(RELIC.cell, this.map.size - start) / 2;
      };
      for (const c of this.cargo.values()) {
        const p = c.owner ? this.host.character(c.owner) : undefined;
        if (p) markers.push({ x: center(p.x), z: center(p.z), faction: c.faction });
      }
      if (JSON.stringify(markers) !== JSON.stringify(this.markers)) {
        this.markers = markers;
        this.host.broadcast({ t: 'relicMarkers', markers });
      }
    }
    if (this.writing) return;
    if (this.defeated) { this.defeated = false; this.commit({ guard: false }); return; }
    for (const c of this.cargo.values()) if (now >= c.expires) {
      this.commit({ cargo: { ...c, revision: c.revision + 1 }, remove: true }); return;
    }
    for (const [id, pos] of this.forcedDrops) {
      this.forcedDrops.delete(id);
      const c = [...this.cargo.values()].find(c => c.owner === id);
      if (c) { this.commit({ cargo: { ...c, ...pos, revision: c.revision + 1, owner: null } }); return; }
    }
    if (now >= d.nextRefill) {
      const steps = 1 + Math.floor((now - d.nextRefill) / RELIC.refillMs);
      const nextRefill = d.nextRefill + steps * RELIC.refillMs;
      if (d.stock < RELIC.stock) {
        this.commit({ stock: Math.min(RELIC.stock, d.stock + steps), guard: d.guard || !d.stock, nextRefill });
        return;
      }
      // 满库经过的整轮可由旧截止时间推算。下次取货时一起保存，空闲世界不用写账。
      d.nextRefill = nextRefill;
    }
    for (const ch of this.channels.values()) {
      if (ch.p.dead || ch.p.x !== ch.at.x || ch.p.z !== ch.at.z) this.cancel(ch.p);
      else if (now >= ch.until && !ch.p.lootWrites) { this.finish(ch, now); if (this.writing) return; }
    }
  }
}
