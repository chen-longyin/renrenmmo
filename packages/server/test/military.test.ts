import { describe, expect, it } from 'vitest';
import {
  BAG_SIZE, MILITARY_RANKS, defaultAppearance, emptyMap, mentorPosition, readBag, totalXpForLevel, weekKey,
  type Faction, type ServerMsg,
} from '@mmo/shared';
import { CharacterStore } from '../src/characters';
import { MilitaryLedger, PAIR_INTERVAL, paysMilitary, type MilitaryEvent, type Results } from '../src/military';
import { World, type WorldPersistence } from '../src/world';

const monday = Date.parse('2026-12-14T00:00:00+08:00'), day = 86400000;
const participant = (characterId: number, faction: Faction = 'stonewatch', level = 25) =>
  ({ characterId, name: '旅者' + characterId, faction, level });

function setup(store?: WorldPersistence) {
  const clock = { at: monday };
  const map = emptyMap(256);
  const world = new World(map, () => .99, store, undefined, undefined, undefined, () => .99, () => clock.at);
  const { ledger } = world.military;
  const mentor = mentorPosition(map.size, 'stonewatch');
  function add(id: number, faction: Faction = 'stonewatch', level = 25, point = { x: 50.5, z: 51.5 }) {
    const messages: ServerMsg[] = [];
    const entity = world.join('旅者' + id, {send: m => messages.push(m)}, 0, point, undefined, {}, null,
      {characterId: id, faction, xp: totalXpForLevel(level), appearance: defaultAppearance('male')});
    return { p: world['players'].get(entity)!, messages };
  }
  const latest = (messages: ServerMsg[]) => messages.filter(m => m.t === 'militaryStatus').at(-1);
  const status = (id: number) => ledger.status(id, clock.at);
  const seed = (...totals: [number, number, number][]) => ledger.restore({
    totals: totals.map(([id, total, combat]) => ({id,total,combat})), results: [], open: [], recent: [],
  });
  return { world, ledger, add, mentor, status, clock, latest, seed };
}

describe('军功结算与重连', () => {
  it('升级跨过 15 级直到满级都不授衔，旧功勋不折算，重连仍可查看零军功进度', () => {
    const { world, add, latest } = setup();
    const { p, messages } = add(1, 'stonewatch', 14);
    expect(latest(messages)?.status.total).toBe(0);
    expect(latest(messages)?.status.rank).toBeUndefined();
    p.assets.merit = p.assets.earned = 800;
    for (const level of [15, 30]) {
      world['awardXp'](p, totalXpForLevel(level) - p.xp);
      expect(p.publishedLevel).toBe(level);
      expect(p.military).toBeUndefined();
    }
    expect(messages.filter(m => m.t === 'militaryStatus')).toHaveLength(1);
    expect(messages.some(m => m.t === 'militaryBadge')).toBe(false);
    const peer = add(2);
    const info = peer.messages.flatMap(m => m.t === 'enter' ? m.entities : []).find(e => e.id === p.id);
    expect(info).toBeDefined();
    expect(info).not.toHaveProperty('military');
    const next: ServerMsg[] = [];
    world.reconnect(p.id, {send: m => next.push(m)}, 10);
    expect(latest(next)?.status.total).toBe(0);
    expect(latest(next)?.status.rank).toBeUndefined();
  });

  it('1 级首次获得军功，确认后才显示列兵并通知已有观察者，重连和升级不重复授衔', () => {
    const { world, add, latest } = setup();
    const { p, messages } = add(1, 'stonewatch', 1);
    const peer = add(2, 'tidebound', 1);
    const badges = () => peer.messages.filter(m => m.t === 'militaryBadge' && m.id === p.id);
    world.military.hit(peer.p, p, 1, 10);
    world.military.hit(p, peer.p, peer.p.maxHp, 20);
    const reward = world.military.defeat(peer.p, 20);
    expect(reward[0].points).toBe(10);
    expect(p.military).toBeUndefined();
    expect(badges()).toEqual([]);
    world.military.confirm(reward);
    world.military.confirm(reward);
    expect(latest(messages)).toMatchObject({ status: { rank: 0, total: 10, combat: 10 },
      notice: expect.stringContaining('恭喜获得列兵军衔') });
    expect(messages.filter(m => m.t === 'militaryStatus' && m.notice)).toHaveLength(1);
    expect(messages.some(m => m.t === 'systemNotice')).toBe(false);
    const later = add(3);
    expect(later.messages.flatMap(m => m.t === 'enter' ? m.entities : []).find(e => e.id === p.id))
      .toMatchObject({ military: { rank: 0 } });
    const next: ServerMsg[] = [];
    world.reconnect(p.id, {send: m => next.push(m)}, 10);
    world['awardXp'](p, totalXpForLevel(30));
    expect(latest(next)?.status.rank).toBe(0);
    expect(latest(next)?.notice).toBeUndefined();
    expect(badges()).toEqual([{ t: 'militaryBadge', id: p.id, badge: { rank: 0 } }]);
  });

  it('同样的军功在 1、14、15、30 级均可授予大元帅', () => {
    const { add, seed, latest } = setup();
    for (const level of [1, 14, 15, 30]) {
      seed([level, 3000, 2120]);
      const { p, messages } = add(level, 'stonewatch', level);
      expect(p.military?.rank).toBe(15);
      expect(latest(messages)?.status).toMatchObject({ rank: 15, total: 3000, combat: 2120 });
    }
  });

  it('多人战斗按实扣伤害认定主攻，最后一击照常获得战利品，确认前不发布，少校以上助攻为零', () => {
    const writes: Parameters<WorldPersistence['transfer']>[] = [];
    const { world, add, status, seed, latest } = setup({ save() {}, transfer(...args) { writes.push(args); } });
    seed([1, 879, 0], [3, 880, 0], [4, 1300, 420]);
    const main = add(1), last = add(2), major = add(3), target = add(4, 'tidebound');
    const victim = target.p;
    victim.bag.gold = 200;
    victim.hp = victim.maxHp = 100;
    world['dealDamage'](victim, main.p, 1, 10);
    world['dealDamage'](main.p, victim, 62, 20);
    world['applySetDamage'](major.p, victim, 20, 30, 'block');
    world['applyReflectedDamage'](victim, 400, 40, last.p);
    expect(victim.dead).toBe(true);
    expect(writes).toHaveLength(1);
    expect(writes[0][2]).toMatchObject({kind: 'death', stacks: [{ownerId: 2}], military: [
      { id: 1, source: 'kill', points: 16, opponent: 4 }, { id: 2, source: 'assist', points: 5 },
    ]});
    expect(status(1).total).toBe(879);
    writes[0][3]('kill', 50);
    expect(latest(main.messages)?.notice).toContain('晋升少校');
    expect(status(1)).toMatchObject({ rank: 8, total: 895, combat: 16, current: { opponents: 1 } });
    expect(status(2)).toMatchObject({ total: 5, current: { opponents: 0 } });
    expect(status(3).total).toBe(880);
    expect(major.messages.some(m => m.t === 'militaryBadge' && m.id === main.p.id && m.badge.rank === 8)).toBe(true);
  });

  it('未反击、过期伤害、复活保护均不给分，携货者没有附加分，同伤按永久编号，最多三助攻', () => {
    const { world, add } = setup();
    const victim = add(1, 'tidebound').p;
    const members = [6,5,4,3,2,7,8].map(id => add(id).p);
    const service = world.military;
    victim.maxHp = 100;
    service.hit(members[0], victim, 100, 0);
    expect(service.defeat(victim, 1000)).toEqual([]);
    victim.relicId = '物资';
    service.respawn(victim, 1000);
    service.hit(members[0], victim, 100, 20000);
    expect(service.defeat(victim, 30999)).toEqual([]);
    service.hit(members[5], victim, 100, 15999);
    for (const m of members.slice(0, 5)) service.hit(m, victim, 18, 30000);
    service.hit(members[6], victim, 9, 30000);
    const events = service.defeat(victim, 31000);
    expect(events.map(e => [e.id, e.source, e.points])).toEqual([
      [2,'kill',10],[3,'assist',5],[4,'assist',5],[5,'assist',5],[6,'assist',0],
    ]);
    expect(events.filter(paysMilitary).map(e => e.id)).toEqual([2,3,4,5]);
    service.confirm(events);
    expect(service.ledger.busy(6)).toBe(false);
    expect(service.ledger.reserve(victim, 'kill', monday + 1, members[0])[0]?.points).toBe(10);
    expect(service.defeat(victim, 31001)).toEqual([]);
  });

  it('对战没有最低等级，仅排除非敌方和比对手高出超过 5 级的得分者', () => {
    const enemy = participant(2, 'tidebound', 1);
    for (const source of ['kill','assist'] as const) {
      const ledger = new MilitaryLedger();
      expect(ledger.reserve(participant(1, 'stonewatch', 7), source, monday, enemy)).toEqual([]);
      expect(ledger.reserve(participant(1), source, monday, participant(2))).toEqual([]);
      expect(ledger.reserve(participant(1, 'stonewatch', 6), source, monday, enemy)[0].points).toBe(source === 'kill' ? 10 : 5);
      expect(ledger.reserve(participant(3, 'stonewatch', 1), source, monday, participant(4, 'tidebound', 30)))
        .toHaveLength(1);
    }
  });

  it('预留首次授衔影响后续双方分差，撤销时按未授衔重算，不提前发布徽章', () => {
    const { ledger, add, world } = setup();
    const { p } = add(1, 'stonewatch', 1);
    const pending = ledger.reserve(p, 'escort', monday);
    const own = ledger.reserve(p, 'kill', monday + 1, participant(2, 'tidebound', 1));
    const enemy = ledger.reserve(participant(3, 'tidebound', 1), 'kill', monday + 2, p);
    expect([own[0].points, enemy[0].points]).toEqual([8, 12]);
    ledger.cancel(pending);
    expect([own[0].points, enemy[0].points]).toEqual([10, 12]);
    ledger.cancel(own);
    expect(enemy[0].points).toBe(10);
    world.military.confirm([...pending, ...own, ...enemy]);
    expect(p.military).toBeUndefined();
  });

  it('跨日不重置 30 分钟间隔，同一对角色主攻助攻双向每日两次，未确认时已预留', () => {
    const ledger = new MilitaryLedger(), a = participant(1), b = participant(2, 'tidebound');
    const at = monday - 1;
    const [event] = ledger.reserve(a, 'assist', at, b);
    const [blocked] = ledger.reserve(b, 'kill', at + 1, a);
    expect(blocked.points).toBe(0);
    expect(ledger.confirm(event)).toBeTruthy();
    expect(ledger.confirm(event)).toBeUndefined();
    expect(ledger.confirm(blocked)).toBeUndefined();
    expect(ledger.status(2, monday).total).toBe(0);
    expect(ledger.reserve(b, 'kill', at + 2, a)).toEqual([]);
    const [first] = ledger.reserve(b, 'kill', at + PAIR_INTERVAL, a);
    const [second] = ledger.reserve(a, 'kill', at + PAIR_INTERVAL * 2, b);
    const [third] = ledger.reserve(b, 'assist', at + PAIR_INTERVAL * 3, a);
    expect([first.points, second.points, third.points]).toEqual([12, 10, 0]);
    ledger.confirm(first);
    ledger.cancel([second]);
    expect(third.points).toBe(5);
    ledger.confirm(third);
    expect(ledger.reserve(a, 'kill', at + PAIR_INTERVAL * 4, b)).toEqual([]);
    expect(ledger.reserve(b, 'assist', monday + day, a)[0].points).toBe(5);
  });

  it.each([false, true])('反甲导致双方同时倒地，只为首笔有效击杀记分，前置宝箱冲突为 %s', async conflict => {
    const writes: MilitaryEvent[] = [];
    const store = new CharacterStore({ async query(_, params) {
      if (conflict && params[17] === 'chest_test') return { rows: [] };
      writes.push(...JSON.parse(params[33] as string));
      return { rows: [{ settled_at: 10000 }] };
    } });
    const { world, add, ledger, status } = setup({ save() {}, transfer(...args) { store.queueLoot(...args); } });
    const a = add(1).p, b = add(2, 'tidebound').p;
    store.onChestConflict = (_id, _key, _obj, discarded) => {
      ledger.cancel(discarded);
      world.leave(b.id);
    };
    b.hp = Math.ceil(b.maxHp * .24);
    b.stats.thorns = .3;
    world['transferLoot'](b, { kind: 'chest', worldKey: 'test', objectId: 'chest_test',
      generation: 0, cooldownMs: 50, stacks: [] }, 9999, () => {});
    world['dealDamage'](b, a, a.hp - 1, 10000);
    world['dealDamage'](a, b, b.hp, 10001);
    expect(a.dead && b.dead).toBe(true);
    expect([status(1).total, status(2).total]).toEqual([0, 0]);
    await store.flush();
    const [winner, loser] = conflict ? [b, a] : [a, b];
    expect(writes).toMatchObject([{ id: winner.characterId, opponent: loser.characterId, source: 'kill', points: 10 }]);
    expect(status(winner.characterId)).toMatchObject({ total: 10, combat: 10, current: { opponents: 1 } });
    expect(status(loser.characterId).total).toBe(0);
    expect(ledger.busy(1) || ledger.busy(2)).toBe(false);
    expect(ledger.reserve(loser, 'kill', monday + 1, winner)).toEqual([]);
  });

  it('撤销双向间隔后按原伤害顺序恢复助攻，挤出名额的候选不占用间隔', () => {
    const { world, ledger, add, status } = setup();
    const target = add(1, 'tidebound').p;
    target.maxHp = 100;
    const team = [2, 3, 4, 5, 6].map(id => add(id).p);
    const earlier = ledger.reserve(target, 'kill', monday - 1, team[1]);
    world.military.hit(target, team[0], 1, 100);
    team.forEach((ally, i) => world.military.hit(ally, target, 22 - i, 101));
    const events = world.military.defeat(target, 101);
    const paid = () => events.filter(paysMilitary).map(e => e.id);
    expect(paid()).toEqual([2, 4, 5, 6]);
    ledger.cancel(earlier);
    expect(paid()).toEqual([2, 3, 4, 5]);
    world.military.confirm(events);
    expect(status(3).combat).toBe(5);
    expect(status(6).combat).toBe(0);
    expect(ledger.reserve(target, 'kill', monday + 1, team[1])).toEqual([]);
    expect(ledger.reserve(target, 'kill', monday + 1, team[4])[0].points).toBe(10);
  });

  it('上周的反向击杀补分晋升少校时，本周按原伤害顺序递补第四名助攻', () => {
    const { world, ledger, add, status, seed } = setup();
    seed([3, 879, 100]);
    const target = add(1, 'tidebound').p, rival = add(8, 'tidebound').p;
    const team = [2, 3, 4, 5, 7, 6].map(id => add(id).p);
    const captain = team[1];
    const first = ledger.reserve(rival, 'kill', monday - 1, captain);
    const reverse = ledger.reserve(captain, 'kill', monday - 1, rival);
    expect(reverse[0].points).toBe(0);

    target.maxHp = 100;
    world.military.hit(target, team[0], 1, 100);
    team.forEach((ally, i) => world.military.hit(ally, target, 19 - i, 101));
    const events = world.military.defeat(target, 101);
    const assists = () => events.filter(e => e.source === 'assist' && paysMilitary(e)).map(e => [e.id, e.points]);
    expect(assists()).toEqual([[3, 1], [4, 5], [5, 5]]);
    ledger.cancel(first);
    expect(reverse[0].points).toBe(4);
    expect(assists()).toEqual([[4, 5], [5, 5], [7, 5]]);
    world.military.confirm([...reverse, ...events]);
    expect(status(3)).toMatchObject({ total: 883, rank: 8, combat: 104, current: { combat: 0 } });
    expect(ledger.status(3, monday - 1).current.combat).toBe(4);
    expect(status(7).current.combat).toBe(5);
    expect(status(6).current.combat).toBe(0);
    expect(team.every(p => !ledger.busy(p.characterId))).toBe(true);
    expect(ledger.reserve(target, 'kill', monday + 1, team[4])).toEqual([]);
    expect(ledger.reserve(target, 'kill', monday + 1, team[5])[0]?.points).toBe(10);
  });

  it('跨日清理后撤销无关奖励，不会让原本在间隔内的反向击杀补分', () => {
    const ledger = new MilitaryLedger(), a = participant(1), b = participant(2, 'tidebound');
    const [first] = ledger.reserve(a, 'kill', monday - PAIR_INTERVAL - 2, b);
    const [reverse] = ledger.reserve(b, 'kill', monday - PAIR_INTERVAL - 1, a);
    ledger.confirm(first);
    const unrelated = ledger.reserve(participant(3), 'delivery', monday);
    ledger.roll(monday, (_, done) => done(), () => {});
    ledger.cancel(unrelated);
    expect(ledger.confirm(reverse)).toBeUndefined();
    expect(ledger.status(2, monday).total).toBe(0);
    expect(ledger.reserve(b, 'kill', monday, a)[0].points).toBe(12);
  });

  it('并发护运到 880 后只增加护运积分，助攻和补领巨龙凭据不再计分', () => {
    const {ledger, seed, status, world, add} = setup();
    seed([1,879,0]);
    const {p} = add(1);
    const escort = ledger.reserve(p, 'escort', monday);
    const delivery = ledger.reserve(p, 'delivery', monday);
    expect(escort[0].points).toBe(1);
    expect(delivery[0].points).toBe(0);
    const tentative = [...ledger.reserve(p, 'assist', monday, participant(2, 'tidebound')),
      ...ledger.reserve(p, 'weekly', monday), ...ledger.reserve(p, 'dragon', monday)];
    expect(tentative.filter(paysMilitary)).toEqual([]);
    world.military.confirm([...escort, ...delivery, ...tentative]);
    expect(ledger.busy(1)).toBe(false);
    expect(ledger.reserve(p, 'assist', monday, participant(2, 'tidebound'))).toEqual([]);
    expect(status(1)).toMatchObject({ total: 880, rank: 8, current: { total: 1, transport: 6 } });
    const b = add(2);
    const reward = {worldKey: '巨龙', encounter: 1, characterId: 2, xp: 0, gold: 0, sigils: 0, embers: 0, items: [], story: false};
    world['grantDragonReward'](b.p, reward, 0);
    expect(status(2).total).toBe(0);
    world['grantDragonReward'](b.p, {...reward, encounter: 2, gold: 120}, 1);
    expect(status(2).total).toBe(0);
  });

  it.each(['断线滞留', '离场'])('巨龙击败时统一记分，%s后跨周补领不改变周榜', mode => {
    let at = monday - 250;
    const bridge = { x: 176, z: 125, w: 8, d: 6 };
    const map = { ...emptyMap(256), bridges: [bridge, bridge] };
    const closed: string[] = [], claimed: number[] = [];
    const battles: Parameters<NonNullable<WorldPersistence['settleDragon']>>[] = [];
    const world = new World(map, () => 0, {
      save() {},
      settleDragon(...args) { battles.push(args); },
      transfer(id, _, op, done) {
        if (op.kind === 'dragon') {
          expect(op.military).toBeUndefined();
          claimed.push(id);
        }
        done('tx' + id, 80000);
      },
      results(r, done) { closed.push(r.week); done(); },
    }, undefined, undefined, undefined, () => 1, () => at);
    const boss = world['monstersById'].get(world.spawnWorldBoss()!)!;
    const join = (characterId: number) => world.join('旅者' + characterId, { send() {} }, 0, boss, undefined, {}, null,
      { characterId, faction: 'stonewatch', xp: totalXpForLevel(characterId === 1 ? 10 : 25), appearance: defaultAppearance('female') });
    const first = join(1), next = join(2), player = world['players'].get(first)!;
    world.military.roll(79000);
    boss.hp = 2700;
    world['dealDamage'](player, boss, 1900, 79998);
    if (mode === '断线滞留') {
      world['dealDamage'](boss, player, player.hp, 79999);
      world.disconnect(first, 79999);
    } else world.leave(first);
    world['dealDamage'](world['players'].get(next)!, boss, 800, 80000);
    const [[battle, confirm]] = battles;
    expect(battle.military?.map(e => [e.id, e.week, e.points])).toEqual([[1, weekKey(at), 4], [2, weekKey(at), 4]]);
    expect(world.military.ledger.status(1, at).total).toBe(0);
    expect(claimed).toEqual([2]);
    at = monday + 750;
    world.military.roll(81000);
    expect(closed).toEqual([]);
    confirm(81000);
    expect(world.military.ledger.status(1, monday - 1).current.total).toBe(4);
    world.military.roll(81001);
    expect(closed).toEqual([weekKey(monday - 1)]);
    if (mode === '断线滞留') world.reconnect(first, { send() {} }, 81002);
    else join(1);
    expect(claimed).toEqual([2, 1]);
    for (const id of claimed) expect(world.military.ledger.status(id, at)).toMatchObject({ total: 4, current: { total: 0 } });
  });

  it('将官及元帅公告只进入本阵营，跨周不降级', () => {
    const {ledger, seed, clock, add, world, status} = setup();
    seed([1,1539,659], [2,2399,1519]);
    const ally = add(5), enemy = add(6,'tidebound');
    for (const id of [1,2]) {
      const { p } = add(id);
      world.military.confirm(ledger.reserve(p, 'kill', monday, enemy.p));
    }
    expect(ally.messages.filter(m => m.t === 'systemNotice').map(m => m.text)).toEqual(['旅者1 晋升为少将！','旅者2 晋升为元帅！']);
    expect(enemy.messages.filter(m => m.t === 'systemNotice')).toHaveLength(0);
    clock.at += day * 7;
    expect(status(2).rank).toBe(MILITARY_RANKS.findIndex(r => r.name === '元帅'));
    expect(status(2).current.total).toBe(0);
  });
});

describe('阵营周榜与补给', () => {
  it('跨周后先重连再切榜，旁观者也立即收到一次旧称号移除通知', () => {
    const { world, clock, ledger, add, latest } = setup();
    clock.at = monday - 300;
    ledger.restore({ totals: [{ id: 1, total: 40, combat: 40 }], open: [], recent: [], results: [{
      week: weekKey(clock.at - 7 * day), winners: [{ id: 1, name: '旅者1', faction: 'stonewatch', board: 'combat' }],
    }] });
    world.military.roll(50);
    const { p } = add(1);
    const peer = add(2);
    const entry = peer.messages.flatMap(m => m.t === 'enter' ? m.entities : []).find(e => e.id === p.id);
    expect(entry).toMatchObject({ military: { title: 'combat' } });
    const badges = () => peer.messages.filter(m => m.t === 'militaryBadge' && m.id === p.id);
    const messages: ServerMsg[] = [];
    const reconnect = () => world.reconnect(p.id, { send: m => messages.push(m) }, 380);
    reconnect();
    expect(badges()).toHaveLength(0);
    clock.at = monday + 30;
    reconnect();
    expect(latest(messages)?.status.week).toBe(weekKey(monday));
    expect(latest(messages)?.status.title).toBeUndefined();
    expect(badges()).toEqual([{ t: 'militaryBadge', id: p.id, badge: { rank: 1 } }]);
    clock.at = monday + 700;
    world.military.roll(1050);
    expect(badges()).toHaveLength(1);
  });

  it('同周查榜限频，切周后的首次查询不受上一周影响', () => {
    const { world, clock, add } = setup();
    clock.at = monday - 100;
    const { p, messages } = add(1);
    for (const at of [monday - 100, monday + 100]) {
      clock.at = at;
      world.military.roll(at);
      world.militaryAction(p.id, { t: 'militaryBoard' });
      world.militaryAction(p.id, { t: 'militaryBoard' });
    }
    expect(messages.filter(m => m.t === 'militaryBoard').map(m => m.standings.week))
      .toEqual([weekKey(monday - 1), weekKey(monday)]);
  });

  it('北京跨周先清本周分、等旧事务确认才封榜，三榜按先后顺延，称号只保留一周', () => {
    const pending: {result: Results; done: () => void}[] = [];
    const { world, ledger, add, status, clock, seed } = setup({save() {}, transfer() {}, results(result, done) { pending.push({result, done}); }});
    const a = add(1), b = add(2), c = add(3), other = add(4, 'tidebound');
    const credit = (events: MilitaryEvent[]) => world.military.confirm(events);
    for (const {p} of [a,b,c,other]) {
      for (let i = 0; i < 15; i++) credit(ledger.reserve(p, 'delivery', clock.at));
      // 60 护运积分，再击败 6 名同衔对手，恰好达到总榜的 120 军功门槛。
      for (let i = 0; i < 6; i++) {
        const enemy = participant(100 * p.characterId + i, p.faction === 'stonewatch' ? 'tidebound' : 'stonewatch');
        seed([enemy.characterId, status(p.characterId).total, 0]);
        credit(ledger.reserve(p, 'kill', clock.at, enemy));
      }
      expect(status(p.characterId).current.total).toBe(120);
    }
    const late = ledger.reserve(a.p, 'escort', clock.at);
    expect(ledger.standings(3, 'stonewatch', monday).boards.total.place).toBe(3);
    world.military.roll(0);
    clock.at += day * 7;
    world.military.roll(5);
    expect(status(1).current.total).toBe(0);
    expect(pending).toHaveLength(0);
    credit(late);
    world.military.roll(6); world.military.roll(7);
    expect(pending).toHaveLength(1);
    expect(pending[0].result.winners.map(w => [w.board,w.id])).toEqual([['total',1],['transport',2],['combat',3],['total',4]]);
    expect(status(1).title).toBeUndefined();
    pending[0].done(); pending[0].done();
    expect(status(1)).toMatchObject({title:'total',history:{total:1}});
    expect(a.messages.filter(m => m.t === 'systemNotice')).toHaveLength(3);
    expect(other.messages.filter(m => m.t === 'systemNotice')).toHaveLength(1);
    clock.at += day * 7;
    world.military.roll(8);
    expect(status(1).title).toBeUndefined();
    expect(status(1).history.total).toBe(1);
    expect(a.p.military?.title).toBeUndefined();
  });

  it('榜单同分先达到者在前，完全同分按编号；仅返回 30 名及本人位置', () => {
    const ledger = new MilitaryLedger();
    for (let i = 33; i >= 1; i--) {
      const [e] = ledger.reserve(participant(i), 'delivery', monday + (i === 12 ? 0 : 1));
      ledger.confirm(e);
    }
    const list = ledger.standings(33, 'stonewatch', monday).boards.transport;
    expect(list.rows).toHaveLength(30);
    expect(list.rows.slice(0, 3).map(r => r.name)).toEqual(['旅者12','旅者1','旅者2']);
    expect(list.place).toBe(33);
    expect(ledger.standings(33, 'tidebound', monday).boards.total.rows).toEqual([]);
  });

  it('1 级未授衔可查榜，护送满 30 军功后可领列兵军需，晋升不补领', () => {
    const { world, ledger, add, mentor, status } = setup();
    const { p, messages } = add(1, 'stonewatch', 1, mentor);
    const claim = { t: 'claimMilitary', week: weekKey(monday) } as const;
    world.militaryAction(p.id, { t: 'militaryBoard' });
    expect(messages.at(-1)).toMatchObject({ t: 'militaryBoard', standings: { boards: { total: { rows: [] } } } });
    world.militaryAction(p.id, claim);
    expect(messages.at(-1)).toMatchObject({ t: 'militaryError', text: expect.stringContaining('不足') });
    for (let n = 0; n < 15; n++) world.military.confirm(ledger.reserve(p, 'escort', monday));
    world.militaryAction(p.id, claim);
    expect(status(1)).toMatchObject({ rank: 0, current: { total: 30, claimed: true, claimedRank: 0 } });
    for (let n = 0; n < 5; n++) world.military.confirm(ledger.reserve(p, 'escort', monday));
    expect(status(1)).toMatchObject({ rank: 1, current: { claimed: true, claimedRank: 0 } });
    world.militaryAction(p.id, claim);
    expect(messages.at(-1)).toMatchObject({ t: 'militaryError', text: expect.stringContaining('已经领取') });
    expect(world.getPlayer(p.id)?.items).toMatchObject({ potion: 2, rations: 2, battle_sigil: 1 });
  });

  it('领取校验导师、周键、30 分、容量和在途操作，断线换实体后仍然每周一次', () => {
    const writes: Parameters<WorldPersistence['transfer']>[] = [];
    const {world, add, mentor, clock, status, ledger, seed} = setup({save() {},transfer(...args) { writes.push(args); }});
    seed([1,850,0]);
    const {p, messages} = add(1);
    const claim = {t: 'claimMilitary', week: weekKey(clock.at)} as const;
    world.militaryAction(p.id, claim);
    expect(messages.at(-1)).toMatchObject({t:'militaryError',text:expect.stringContaining('导师')});
    Object.assign(p, mentor);
    world.militaryAction(p.id, claim);
    expect(messages.at(-1)).toMatchObject({t:'militaryError',text:expect.stringContaining('不足')});
    for (let i = 0; i < 8; i++) world.military.confirm(ledger.reserve(p, 'delivery', clock.at));
    world.militaryAction(p.id, { ...claim, week:weekKey(clock.at - day) });
    p.bag = readBag({sword: BAG_SIZE - 2});
    world.militaryAction(p.id, claim);
    expect(messages.at(-1)).toMatchObject({t:'militaryError',text:expect.stringContaining('行囊')});
    expect(writes).toHaveLength(0);
    p.bag = readBag({});
    world.militaryAction(p.id, claim);
    world.militaryAction(p.id, claim);
    expect(writes).toHaveLength(1);
    expect(writes[0][1].items).toMatchObject({potion:2, rations:2, battle_sigil:4});
    expect(Object.values(world.growth.totals).some(row => row['items.military'])).toBe(false);
    expect(status(1).current).toMatchObject({total:30, transport:32, claimed:false});
    world.leave(p.id);
    const next = add(1,'stonewatch',25,mentor);
    world.militaryAction(next.p.id, claim);
    expect(writes).toHaveLength(1);
    writes[0][3]('claim',0);
    expect(Object.values(world.growth.totals).map(row => row['items.military'])).toContain(8);
    expect(status(1).current).toMatchObject({ claimed: true, claimedRank: 8 });
    world.militaryAction(next.p.id, claim);
    expect(next.messages.at(-1)).toMatchObject({t:'militaryError',text:expect.stringContaining('已经领取')});
    clock.at += 7*day;
    expect(status(1).current.claimed).toBe(false);
    expect(status(1).current.claimedRank).toBeUndefined();
    expect(writes).toHaveLength(1);
  });
});

it('明确撤销的交易释放对手、军功和周榜预留，重复撤销不会扣除后来结算的分数', () => {
  const ledger = new MilitaryLedger(), a = participant(1), b = participant(2, 'tidebound');
  const cancelled = ledger.reserve(a, 'kill', monday, b);
  ledger.cancel(cancelled);
  expect(ledger.busy(1)).toBe(false);
  const [next] = ledger.reserve(a, 'kill', monday, b);
  expect(next.points).toBe(10);
  ledger.confirm(next);
  ledger.cancel(cancelled);
  expect(ledger.reserve(a, 'kill', monday + 1, b)).toHaveLength(0);
  const results: Results[] = [];
  ledger.roll(monday + day * 7, (result, done) => { results.push(result); done(); }, () => {});
  expect(results).toHaveLength(1);
  expect(ledger.status(1, monday + day * 7).total).toBe(10);
});

it('宝箱冲突撤销前一次击杀，另一个战败者的事务按实际军衔计分，不阻挡无关角色', async () => {
  const { ledger, seed, status } = setup();
  seed([1, 875, 400], [2, 700, 250], [3, 700, 300]);
  const writes: [number, MilitaryEvent[]][] = [];
  let fail = true;
  const store = new CharacterStore({ async query(_, params) {
    const id = params[1] as number;
    if (id === 2) {
      if (fail) throw Object.assign(new Error('模拟行数据被拒'), { code: '23514' });
      return { rows: [] };
    }
    writes.push([id, JSON.parse(params[33] as string)]);
    return { rows: [{ settled_at: 90000 }] };
  } });
  const state = { x: 50, z: 52, hp: 100, items: {}, weapon: null };
  store.onChestConflict = (_id, _key, _obj, events) => ledger.cancel(events);
  store.queueLoot(2, state, { kind: 'chest', worldKey: 'test', objectId: 'chest_test',
    generation: 0, cooldownMs: 50, stacks: [] }, () => { throw Error('冲突不应确认'); });
  const hits = [2, 3].map(id => {
    const military = ledger.reserve(participant(1), 'kill', monday + id, participant(id, 'tidebound'));
    store.queueLoot(id, state, { kind: 'death', stacks: [], military }, () => ledger.confirm(military[0]));
    return military[0];
  });
  expect(hits.map(m => m.points)).toEqual([10, 8]);
  const other = ledger.reserve(participant(4), 'delivery', monday + 4);
  store.queueLoot(4, state, { kind: 'inventory', military: other }, () => ledger.confirm(other[0]));
  await expect(store.flush()).rejects.toThrow('模拟行数据被拒');
  expect(writes.map(([id]) => id)).toEqual([4]);
  expect(status(1).total).toBe(875);
  expect(status(4).total).toBe(4);
  fail = false;
  await store.flush();
  expect(writes[1]).toMatchObject([3, [{ id: 1, opponent: 3, points: 10, at: monday + 3 }]]);
  expect(status(1)).toMatchObject({ total: 885, combat: 410, current: { total: 10, opponents: 1 } });
  expect(ledger.busy(1)).toBe(false);
  expect(ledger.reserve(participant(1), 'kill', monday + 5, participant(3, 'tidebound'))).toEqual([]);
});

it('撤销预留晋升后按顺序恢复非击杀军功，并更新以此人为对手的军衔差', () => {
  const { ledger, seed, status, world } = setup();
  seed([1, 879, 0], [3, 700, 100]);
  const a = participant(1), b = participant(2, 'tidebound'), c = participant(3, 'tidebound');
  const first = ledger.reserve(a, 'kill', monday, b);
  const [next] = ledger.reserve(c, 'kill', monday + 1, a);
  const [dragon] = ledger.reserve(a, 'dragon', monday + 2);
  const [weekly] = ledger.reserve(a, 'weekly', monday + 3);
  expect([next.points, dragon.points, weekly.points]).toEqual([12, 0, 0]);
  ledger.cancel(first);
  expect([next.points, dragon.points, weekly.points]).toEqual([10, 1, 0]);
  world.military.confirm([next, dragon, weekly]);
  expect(status(1)).toMatchObject({ total: 880, current: { total: 1 } });
  expect(status(3).total).toBe(710);
});
