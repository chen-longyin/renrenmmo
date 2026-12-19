import { describe, expect, it, vi } from 'vitest';
import { armoredDamage, ARMOR_BREAK_MS, ARMOR_BREAK_MULTIPLIER, defaultAppearance, DUEL_BREAK_RANGE, DUEL_DURATION_MS, DUEL_INVITE_MS, DUEL_INVITE_COOLDOWN_MS, levelDamage,
  emptyMap, MAX_TOTAL_XP, MAX_VISIBLE_PLAYERS, SKILLS, villagePositions } from '@mmo/shared';
import type { DuelState, Faction, Inventory, ServerMsg } from '@mmo/shared';
import type { Player } from '../src/entity';
import { World } from '../src/world';
import type { WorldPersistence } from '../src/world';

function setup(persistence?: WorldPersistence, attacker: 'archer' | 'adventurer' = 'adventurer',
  weapon: 'pistol_1' | 'mage_pistol_7' | 'bow_7' = 'pistol_1') {
  const map = emptyMap(256);
  map.blocked[80 * map.size + 81] = 1;
  const world = new World(map, () => .99, persistence);
  const players = (world as unknown as { players: Map<number, Player> }).players;
  const add = (name: string, faction: Faction = 'stonewatch', x = 50.5, hp = 100, items: Inventory = {}) => {
    const messages: ServerMsg[] = [];
    const id = world.join(name, { send: m => messages.push(m) }, 0, { x, z: 50.5 }, hp, items, null,
      { characterId: players.size + 1, faction, classId: name === '甲' ? attacker : 'adventurer',
        equipment: name === '甲' && attacker === 'archer' ? { mainHand: weapon } : {}, appearance: defaultAppearance('male'), xp: MAX_TOTAL_XP });
    return { id, p: players.get(id)!, messages };
  };
  const a = add('甲', 'stonewatch', 50.5, 100, { gold: 1000, potion: 10, battle_sigil: 20, sword: 1 });
  const b = add('乙', 'stonewatch', 51.5, 80, { gold: 1000, potion: 10, battle_sigil: 20, sword: 1 });
  const states = (who = a) => who.messages.flatMap(m => m.t === 'duelState' ? [m.state] : []);
  const invite = (now = 0) => {
    world.duel(a.id, { t: 'duelInvite', targetId: b.id }, now);
    return states().at(-1)!.duelId;
  };
  const begin = (now = 0) => {
    const duelId = invite(now);
    world.duel(b.id, { t: 'duelReply', duelId, accept: true }, now);
    return duelId;
  };
  return { world, map, a, b, add, states, invite, begin };
}

function lastError(messages: ServerMsg[]) { return messages.filter(m => m.t === 'duelError').at(-1); }
function endState(states: DuelState[]) { return states.at(-1); }

describe('同阵营单挑', () => {
  it.each(['mage_pistol_7', 'pistol_1', 'bow_7'] as const)('切磋制胜一击在恢复血量前结算 %s 的专注与星火', weapon => {
    const { world, a, b, begin, states } = setup(undefined, 'archer', weapon);
    begin();
    a.p.focus = 10;
    a.p.firearm.rounds = 8;
    if (weapon === 'mage_pistol_7') Object.assign(a.p.firearm, { charge: 2, chargeUntil: 3000 });
    b.p.hp = 10;
    world.setTarget(a.id, b.id, 1, false, true);
    world.attackInput(a.id, true, 100);
    expect(endState(states())).toMatchObject({ phase: 'ended', result: 'win' });
    expect(b.p.hp).toBe(80);
    expect(a.p.focus).toBe(16);
    expect(a.p.firearm.charge).toBe(weapon === 'mage_pistol_7' ? 3 : 0);
    if (weapon === 'mage_pistol_7') expect(a.p.firearm.chargeUntil).toBe(8100);
  });

  it('对手护盾全额吸收时消耗弹药，不恢复专注或叠加星火', () => {
    const { world, a, b, begin } = setup(undefined, 'archer', 'mage_pistol_7');
    begin();
    a.p.focus = 10;
    a.p.firearm.rounds = 8;
    b.p.shieldUntil = 5000;
    b.p.shieldAmount = 1000;
    world.setTarget(a.id, b.id, 1, false, true);
    world.attackInput(a.id, true, 100);
    expect(b.p.shieldAmount).toBeLessThan(1000);
    expect(b.p.hp).toBe(80);
    expect(a.p.focus).toBe(10);
    expect(a.p.firearm).toMatchObject({ rounds: 7, charge: 0 });
  });

  it('未同意时免伤，只有收件人能接受，开始后双方均能选择对方', () => {
    const { world, a, b, invite, states } = setup();
    expect(world.setTarget(a.id, b.id, 1)).toBe(false);
    const duelId = invite();
    expect(states()).toEqual([{ phase: 'pending', duelId, opponentId: b.id, opponentName: '乙', incoming: false, until: DUEL_INVITE_MS }]);
    expect(states(b).at(-1)).toMatchObject({ phase: 'pending', incoming: true });
    expect(world.setTarget(a.id, b.id, 2)).toBe(false);
    world.duel(a.id, { t: 'duelReply', duelId, accept: true });
    expect(lastError(a.messages)).toMatchObject({ reason: 'expired' });
    world.duel(b.id, { t: 'duelReply', duelId, accept: true });
    expect(states().at(-1)).toMatchObject({ phase: 'active', until: DUEL_DURATION_MS });
    expect(a.p.targetId).toBe(0); expect(b.p.targetId).toBe(0);
    expect(world.setTarget(a.id, b.id, 3)).toBe(true);
    expect(world.setTarget(b.id, a.id, 1)).toBe(true);
    world.tick(0);
    expect(a.p.hp).toBeLessThan(100); expect(b.p.hp).toBeLessThan(80);
    expect(a.p.lastPvpAt).toBe(-Infinity); expect(b.p.lastPvpAt).toBe(-Infinity);
  });

  it.each(['self', 'enemy', 'dead', 'offline', 'distance', 'safe', 'wall'] as const)('拒绝不合条件的邀请：%s', kind => {
    const { world, a, b, map } = setup();
    let targetId = b.id;
    if (kind === 'self') targetId = a.id;
    if (kind === 'enemy') Object.assign(b.p, { faction: 'tidebound' });
    if (kind === 'dead') b.p.dead = true;
    if (kind === 'offline') world.disconnect(b.id);
    if (kind === 'distance') b.p.x = a.p.x + 12.01;
    if (kind === 'safe') Object.assign(b.p, villagePositions(map.size)[0]);
    if (kind === 'wall') { a.p.x = 80.5; b.p.x = 82.5; a.p.z = b.p.z = 80.5; }
    world.duel(a.id, { t: 'duelInvite', targetId });
    expect(lastError(a.messages)).toBeDefined();
    expect(b.messages.some(m => m.t === 'duelState')).toBe(false);
  });

  it('接受时复核距离，拒绝和超时不治疗，旧编号不能用于新邀请', () => {
    const s = setup(); let duelId = s.invite();
    s.b.p.x += 13; s.b.p.hp = 40;
    s.world.duel(s.b.id, { t: 'duelReply', duelId, accept: true });
    expect(lastError(s.b.messages)).toMatchObject({ reason: 'distance' });
    expect(s.b.p.hp).toBe(40);
    s.b.p.x = 51.5;
    duelId = s.invite(DUEL_INVITE_COOLDOWN_MS);
    s.world.duel(s.b.id, { t: 'duelReply', duelId, accept: false }, DUEL_INVITE_COOLDOWN_MS);
    expect(endState(s.states())).toMatchObject({ phase: 'ended', reason: 'declined' });
    const nextId = s.invite(2 * DUEL_INVITE_COOLDOWN_MS);
    s.world.duel(s.b.id, { t: 'duelReply', duelId, accept: true }, 2 * DUEL_INVITE_COOLDOWN_MS);
    expect(lastError(s.b.messages)).toMatchObject({ reason: 'expired' });
    s.world.duel(s.b.id, { t: 'duelReply', duelId: nextId, accept: true }, 2 * DUEL_INVITE_COOLDOWN_MS + DUEL_INVITE_MS);
    expect(endState(s.states())).toMatchObject({ phase: 'ended', reason: 'expired' });
  });

  it('一人只能保留一份邀请，限频并防止旁人伪造同意和认输', () => {
    const s = setup(), c = s.add('丙'), duelId = s.invite();
    s.world.duel(s.a.id, { t: 'duelInvite', targetId: c.id }, 1);
    expect(lastError(s.a.messages)).toMatchObject({ reason: 'cooldown' });
    s.world.duel(c.id, { t: 'duelInvite', targetId: s.b.id });
    expect(lastError(c.messages)).toMatchObject({ reason: 'busy' });
    s.world.duel(c.id, { t: 'duelReply', duelId, accept: true });
    s.world.duel(c.id, { t: 'duelSurrender', duelId });
    expect(lastError(c.messages)).toMatchObject({ reason: 'expired' });
    expect(endState(s.states())).toMatchObject({ phase: 'pending' });
    s.world.duel(s.a.id, { t: 'duelCancel', duelId });
    expect(endState(s.states())).toMatchObject({ reason: 'cancelled' });
  });

  it('密集人群中持续保留单挑对手，不依赖已经选敌，且仍遵守视野人数上限', () => {
    const s = setup(); s.b.p.x = 62.5;
    for (let i = 0; i < MAX_VISIBLE_PLAYERS + 10; i++) s.add(`旁观者${i}`);
    const duelId = s.begin();
    expect(s.a.p.targetId).toBe(0);
    for (let now = 0; now < 1000; now += 50) {
      s.world.tick(now);
      expect(s.a.p.visiblePlayers.has(s.b.id)).toBe(true);
      expect(s.b.p.visiblePlayers.has(s.a.id)).toBe(true);
      expect(s.a.p.visiblePlayers.size).toBeLessThanOrEqual(MAX_VISIBLE_PLAYERS);
      expect(s.b.p.visiblePlayers.size).toBeLessThanOrEqual(MAX_VISIBLE_PLAYERS);
      expect(s.b.p.observers.has(s.a.p)).toBe(true);
    }
    expect(s.world.syncStats.repairedFrames).toBe(0);
    s.world.duel(s.a.id, { t: 'duelSurrender', duelId }, 1000);
    for (let now = 1000; now < 2000; now += 50) s.world.tick(now);
    expect(s.a.p.visiblePlayers.has(s.b.id)).toBe(false);
  });

  it('致命命中只扣到 1 点，立即结算并恢复血量，不死亡、不丢任何物品或产生死亡事务', () => {
    const save = vi.fn(), transfer = vi.fn();
    const s = setup({ save, transfer }); const beforeA = s.world.getPlayer(s.a.id)!, beforeB = s.world.getPlayer(s.b.id)!;
    s.begin(); s.b.p.hp = 7;
    s.world.setTarget(s.a.id, s.b.id, 1); s.world.tick(0);
    expect(s.b.messages.filter(m => m.t === 'hit').at(-1)).toMatchObject({ damage: 6 });
    expect(s.b.p.hp).toBe(80); expect(s.a.p.hp).toBe(100);
    expect(s.b.p.dead).toBe(false); expect(s.b.p.respawnAt).toBe(0); expect(s.b.p.diedInPvp).toBe(false);
    expect(s.world.getPlayer(s.b.id)?.items).toEqual(beforeB.items);
    expect(s.world.getPlayer(s.a.id)?.items).toEqual(beforeA.items);
    expect(s.world.dropCount).toBe(0); expect(transfer).not.toHaveBeenCalled();
    expect(endState(s.states())).toMatchObject({ result: 'win', reason: 'defeated' });
    expect(endState(s.states(s.b))).toMatchObject({ result: 'loss' });
    expect(s.a.p.targetId).toBe(0); expect(s.b.p.targetId).toBe(0);
    expect(s.world.setTarget(s.a.id, s.b.id, 2)).toBe(false);
    expect(save).toHaveBeenCalledWith(s.b.p.characterId, expect.objectContaining({ hp: 80 }));
    s.world.disconnect(s.a.id, 100); expect(s.world.canLeave(s.a.id, 100)).toBe(true);
  });

  it('认输恢复血量但不回退更高的药剂治疗；周期与事务存档不保存切磋伤势', () => {
    const saved: number[] = [];
    const s = setup({ save: (_id, state) => saved.push(state.hp ?? 0), transfer: (_id, state, _change, confirm) => {
      saved.push(state.hp ?? 0); confirm('item', 10000);
    } });
    const duelId = s.begin(); s.a.p.hp = 20; s.b.p.hp = 120;
    expect(s.world.getPlayer(s.a.id)?.hp).toBe(20);
    expect(s.world.getVitals(s.a.id)?.hp).toBe(100);
    expect(s.world.getSaveState(s.a.id)?.hp).toBe(100);
    s.a.p.nextPotionAt = 0;
    expect(s.world.useItem(s.a.id, 'potion', 1000)).toBe(true);
    expect(s.world.getPlayer(s.a.id)?.items.potion).toBe(9);
    expect(saved.at(-1)).toBe(100);
    s.world.duel(s.a.id, { t: 'duelSurrender', duelId }, 1000);
    expect(s.a.p.hp).toBe(100); expect(s.b.p.hp).toBe(120);
    expect(endState(s.states())).toMatchObject({ reason: 'surrender', result: 'loss' });
  });

  it('切磋中卸装：存档先截断开局血量，确认后才降低实战上限，认输不恢复超额生命', () => {
    const pending: Parameters<WorldPersistence['transfer']>[] = [];
    const { world, a, begin } = setup({ save() {}, transfer: (...args) => pending.push(args) });
    const base = a.p.maxHp;
    a.p.bag.slots[0] = { item: 'blade_1', count: 1 };
    expect(world.equip(a.id, 'blade_1', 0)).toBe(true);
    pending.shift()![3]('穿戴', 1);
    expect(a.p.maxHp).toBe(base + 2);
    a.p.hp = a.p.maxHp;
    const duelId = begin(2);
    a.p.hp = 20;
    expect(world.getVitals(a.id)?.hp).toBe(base + 2);
    expect(world.unequip(a.id)).toBe(true);
    expect(a.p).toMatchObject({ hp: 20, maxHp: base + 2 });
    expect(pending[0][1].hp).toBe(base);
    expect(world.getVitals(a.id)?.hp).toBe(base);
    pending.shift()![3]('卸下', 3);
    expect(a.p).toMatchObject({ hp: 20, maxHp: base });
    world.duel(a.id, { t: 'duelSurrender', duelId }, 4);
    expect(a.p.hp).toBe(base);
  });

  it('游侠在单挑中射击也消耗弹药', () => {
    const s = setup(undefined, 'archer'); s.begin(); s.world.setTarget(s.a.id, s.b.id);
    s.a.p.firearm.rounds = 8;
    s.world.tick(0);
    expect(s.a.p.firearm.rounds).toBe(7); expect(s.b.p.hp).toBeLessThan(80);
  });
  it('战士破甲与震退沿用护甲和技能消耗，结束后不再震退友方', () => {
    const s = setup(); s.begin(); s.world.setTarget(s.a.id, s.b.id);
    expect(s.world.useSkill(s.a.id, 'armorBreak', 100)).toBe(true);
    s.world.tick(100);
    expect(s.b.p.brokenArmorUntil).toBeGreaterThan(100);
    s.b.p.hp = 2;
    expect(s.world.useSkill(s.a.id, 'repel', 200)).toBe(true);
    expect(endState(s.states())).toMatchObject({ result: 'win' });
    expect(s.b.p.motion).toBeUndefined(); expect(s.b.p.brokenArmorUntil).toBeUndefined();
    expect(s.world.getPlayer(s.a.id)?.items.battle_sigil).toBe(20);
    expect(s.a.p.skillCooldowns.repel).toBe(200 + SKILLS.repel.cooldownMs);
  });

  it('第三方破甲先中断切磋，保留新破甲并按降低后的护甲结算伤害', () => {
    const s = setup(); s.begin(); s.a.p.hp = 1; s.a.p.stats.armor = 100;
    const c = s.add('敌人', 'tidebound', 50.5, 100, { battle_sigil: 10 });
    c.p.stats.critRate = 0; // 下方按普通伤害核对破甲，避免随机暴击改变期望血量。
    s.world.setTarget(c.id, s.a.id);
    expect(s.world.useSkill(c.id, 'armorBreak', 0)).toBe(true);
    s.world.tick(0);
    expect(endState(s.states())).toMatchObject({ reason: 'interrupted' });
    expect(s.a.p.brokenArmorUntil).toBe(ARMOR_BREAK_MS);
    expect(s.a.p.hp).toBe(100 - armoredDamage(levelDamage(c.p.stats.damage, c.p.level), 100 * ARMOR_BREAK_MULTIPLIER));
  });

  it.each(['distance', 'safeZone', 'timeout', 'disconnected'] as const)('%s 中断不判胜负，恢复双方血量', reason => {
    const s = setup(); s.begin(); s.a.p.hp = s.b.p.hp = 10;
    if (reason === 'distance') s.b.p.x = s.a.p.x + DUEL_BREAK_RANGE + .01;
    if (reason === 'safeZone') Object.assign(s.b.p, villagePositions(s.map.size)[0]);
    if (reason === 'disconnected') s.world.disconnect(s.b.id, 1);
    else s.world.tick(reason === 'timeout' ? DUEL_DURATION_MS : 1);
    expect(endState(s.states())).toMatchObject({ phase: 'ended', reason, result: 'cancelled' });
    expect(s.a.p.hp).toBeGreaterThanOrEqual(100); expect(s.b.p.hp).toBeGreaterThanOrEqual(80);
  });

  it('第三方攻击先中断并恢复，再结算其真实伤害；正常 PvP 依旧会掉落', () => {
    const s = setup(); s.begin(); s.a.p.hp = 1; s.b.p.hp = 1;
    const c = s.add('敌人', 'tidebound', 50.5);
    s.world.setTarget(c.id, s.a.id); s.world.tick(0);
    expect(endState(s.states())).toMatchObject({ reason: 'interrupted', result: 'cancelled' });
    expect(s.a.p.hp).toBeGreaterThan(1); expect(s.a.p.hp).toBeLessThan(100); expect(s.b.p.hp).toBe(80);
    expect(s.a.p.lastPvpAt).toBe(0);
    s.a.p.hp = 1; c.p.nextAttackAt = 0; s.world.tick(50);
    expect(s.a.p.dead).toBe(true); expect(s.a.p.diedInPvp).toBe(true);
    expect(s.world.getPlayer(s.a.id)?.items.gold).toBe(900);
  });

  it('怪物伤害中断单挑；重连或直接离场不能保留单挑授权', () => {
    const s = setup(); s.begin(); s.world.spawnMonster(50.5, 51.5); s.world.tick(0);
    expect(endState(s.states())).toMatchObject({ reason: 'interrupted' });
    const t = setup(); t.begin(); t.b.p.hp = 1;
    const messages: ServerMsg[] = [];
    t.world.reconnect(t.b.id, { send: m => messages.push(m) }, 100);
    expect(t.b.p.hp).toBe(80); expect(t.world.setTarget(t.a.id, t.b.id)).toBe(false);
    expect(messages.some(m => m.t === 'duelState' && m.state.phase === 'active')).toBe(false);
    const u = setup(); u.begin(); u.a.p.hp = 1; u.world.leave(u.b.id);
    expect(u.a.p.hp).toBe(100); expect(endState(u.states())).toMatchObject({ reason: 'disconnected' });
  });

  it('距离、墙体与闪避仍参与伤害判定，其他同阵营玩家保持免伤', () => {
    const s = setup(), c = s.add('旁观者'); s.begin();
    expect(s.world.setTarget(s.a.id, c.id)).toBe(false);
    s.world.setTarget(s.a.id, s.b.id); s.b.p.x = 55; s.world.tick(0); expect(s.b.p.hp).toBe(80);
    s.a.p.x = 80.5; s.b.p.x = 82.5; s.a.p.z = s.b.p.z = 80.5;
    s.world.tick(50); expect(s.b.p.hp).toBe(80);
    s.a.p.x = 50.5; s.b.p.x = 51.5; s.a.p.z = s.b.p.z = 50.5;
    s.b.p.dodgeUntil = 1000; s.world.tick(100); expect(s.b.p.hp).toBe(80);
    expect(s.b.p.lastPvpAt).toBe(-Infinity);
  });
});
