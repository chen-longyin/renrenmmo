import { describe, expect, it } from 'vitest';
import {
  defaultAppearance, emptyMap, ITEMS, readQuestState, THORNS_ARMOR_BREAK_MS, totalXpForLevel,
} from '@mmo/shared';
import type { AffixMap, BagSlots, Equipment, GameMap, RunePouch, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';

const map = emptyMap(256);
const forgeMap: GameMap = {
  ...emptyMap(256),
  sites: {
    objects: [{ id: 'forge_test', kind: 'forge', name: '村庄铁匠', model: 'Anvil_Log', faction: 'stonewatch',
      x: 50, z: 50, at: { x: 50, z: 51.5 } }],
    props: [],
  },
};

function conn() {
  const messages: ServerMsg[] = [];
  return { messages, send(msg: ServerMsg) { messages.push(msg); } };
}
interface Extra { equipment?: Equipment; equipmentAffixes?: AffixMap; slots?: BagSlots; runes?: RunePouch }
const profile = (characterId: number, xp = 0, extra: Extra = {}) => ({
  characterId, xp, faction: 'stonewatch' as const, appearance: defaultAppearance('male'),
  quests: readQuestState(undefined, 1), ...extra,
});
/** 词条与暴击都用固定随机源，掉落随机序列保持可控。 */
const world = (lootRandom: () => number = () => 0.5, affixRandom: () => number = () => 0,
  critRandom: () => number = () => 1, source: GameMap = map) =>
  new World(source, lootRandom, undefined, undefined, Math.random, affixRandom, critRandom);

describe('装备掉落不再带词条', () => {
  it('掉落的装备不带词条，词条只来自符文', () => {
    const w = world(() => 0);
    const id = w.spawnMonster(100.5, 100.5, 'slime', 4);
    w['dropLoot'](w['monsters'].find((m) => m.id === id)!, 0);
    const equipment = [...w['drops'].values()].filter((drop) => ITEMS[drop.item].slot);
    expect(equipment.length).toBeGreaterThan(0);
    for (const drop of equipment) expect(drop.affixes).toBeUndefined();
  });
});

describe('暴击', () => {
  const strike = (critRandom: () => number, charged = false) => {
    const w = world(() => 0.5, () => 0, critRandom);
    const monsterId = w.spawnMonster(100.5, 100.5);
    const c = conn();
    const id = w.join('测试者', c, 0, { x: 101.5, z: 100.5 }, undefined, { battle_sigil: 2 }, null,
      profile(1, totalXpForLevel(3)));
    if (charged) expect(w.useSkill(id, 'chargedStrike', 0)).toBe(true);
    w.setTarget(id, monsterId);
    w.tick(0);
    return c.messages.find((m) => m.t === 'hit' && m.from === id);
  };

  it('基础 5% 暴击、150% 暴击伤害，可与蓄力重击叠加', () => {
    expect(strike(() => 1)).toMatchObject({ damage: 12 });
    expect(strike(() => 0)).toMatchObject({ damage: 18, skillFx: { crit: true } });
    expect(strike(() => 0.05)).toMatchObject({ damage: 12 });
    expect(strike(() => 0, true)).toMatchObject({ damage: 29, skillFx: { chargedStrike: true, crit: true } });
  });

  it('装备词条提高暴击率与暴击伤害', () => {
    const w = world(() => 0.5, () => 0, () => 0.1);
    const monsterId = w.spawnMonster(100.5, 100.5, 'wolf', 2);
    const c = conn();
    const id = w.join('暴击者', c, 0, { x: 101.5, z: 100.5 }, undefined, {}, null,
      profile(1, 0, { equipment: { mainHand: 'blade_5' },
        equipmentAffixes: { mainHand: [{ kind: 'critRate', tier: 3 }, { kind: 'critDamage', tier: 3 }] } }));
    w.setTarget(id, monsterId);
    w.tick(0);
    // 暴击率 5% + 6% = 11% > 0.1；暴击伤害 150% + 30% = 180%，5 阶剑单击 34 → 61。
    expect(c.messages.find((m) => m.t === 'hit' && m.from === id)).toMatchObject({ damage: 61, skillFx: { crit: true } });
  });
});

describe('吸血与反甲', () => {
  const setup = (equipment: Equipment, affixes: AffixMap, hp = 50) => {
    const w = world();
    const c = conn();
    const id = w.join('词条者', c, 0, { x: 101.5, z: 100.5 }, hp, {}, null,
      profile(1, 0, { equipment, equipmentAffixes: affixes }));
    const monsterId = w.spawnMonster(100.5, 100.5, 'demon', 20);
    return { w, c, id, player: w['players'].get(id)!, monster: w['monsters'].find((m) => m.id === monsterId)! };
  };

  it('吸血按实际造成伤害回血，单次不超过最大生命的 4%', () => {
    const { w, c, player, monster } = setup({ mainHand: 'axe_5' }, { mainHand: [{ kind: 'lifesteal', tier: 3 }] });
    w['dealDamage'](player, monster, 100, 0);
    expect(player.hp).toBe(54);
    expect(c.messages).toContainEqual({ t: 'heal', id: player.id, amount: 4, source: 'lifesteal' });
    // 单次上限：打 5000 也只回 4 点。
    w['dealDamage'](player, monster, 5000, 0);
    expect(player.hp).toBe(58);
  });

  it('PvP 中吸血减半，实际回血也不影响正在交战的怪物', () => {
    const w = world();
    const attackerId = w.join('攻击者', conn(), 0, { x: 80.5, z: 80.5 }, 50, {}, null,
      profile(1, 0, { equipment: { mainHand: 'axe_5' }, equipmentAffixes: { mainHand: [{ kind: 'lifesteal', tier: 3 }] } }));
    const victimId = w.join('受击者', conn(), 0, { x: 82.5, z: 80.5 }, 100, {}, null,
      { ...profile(2), faction: 'tidebound' as const });
    const attacker = w['players'].get(attackerId)!;
    const m = w['monstersById'].get(w.spawnMonster(81, 81, 'demon', 20))!;
    w['dealDamage'](attacker, m, 1, 0);
    const before = m.threat.get(attackerId)!.threat;
    w['dealDamage'](attacker, w['players'].get(victimId)!, 100, 0);
    expect(attacker.hp).toBe(52);
    expect(m.threat.get(attackerId)!.threat).toBe(before);
  });

  it('倒地时触发的反甲保留伤害贡献，不重新写入已清掉的仇恨', () => {
    const { w, player } = setup({ chest: 'plate_chest_4' }, { chest: [{ kind: 'thorns', tier: 3 }] }, 1);
    const m = w['monstersById'].get(w.spawnMonster(101, 101, 'demon', 20, undefined, true))!;
    w['dealDamage'](player, m, 10, 0);
    w['dealDamage'](m, player, 50, 100);
    expect(player.dead).toBe(true);
    expect(m.rewards!.freeze(m.maxHp, 100).active.get(player.characterId)?.damage).toBe(14);
    expect(m.threat.has(player.id)).toBe(false);
  });

  it('反甲只对近战生效，反弹减伤前伤害并让攻击者破甲 2 秒，坚守翻倍', () => {
    const { w, player, monster } = setup({ chest: 'plate_chest_4' }, { chest: [{ kind: 'thorns', tier: 3 }] });
    const before = monster.hp;
    w['dealDamage'](monster, player, 50, 0, undefined, {}, 'melee');
    // 反弹 = round(50 × 7%) = 4，不超过最大生命的 5%（5 点）。
    expect(monster.hp).toBe(before - 4);
    expect(monster.brokenArmorUntil).toBe(THORNS_ARMOR_BREAK_MS);

    const guarded = monster.hp;
    player.guardUntil = 2;
    w['dealDamage'](monster, player, 50, 1, undefined, {}, 'melee');
    // 坚守翻倍后 7 点，被单次上限 5 点夹住。
    expect(monster.hp).toBe(guarded - 5);

    const ranged = monster.hp;
    w['dealDamage'](monster, player, 50, 2, undefined, {}, 'breath');
    expect(monster.hp).toBe(ranged);
  });

  it('反弹伤害不触发吸血，也不会再次触发反甲', () => {
    const w = world();
    const attackerId = w.join('攻击者', conn(), 0, { x: 80.5, z: 80.5 }, 50, {}, null,
      profile(1, 0, { equipment: { mainHand: 'axe_5' },
        equipmentAffixes: { mainHand: [{ kind: 'lifesteal', tier: 3 }, { kind: 'thorns', tier: 3 }] } }));
    const victimId = w.join('受击者', conn(), 0, { x: 82.5, z: 80.5 }, 100, {}, null,
      { ...profile(2), faction: 'tidebound' as const, equipment: { chest: 'plate_chest_4' },
        equipmentAffixes: { chest: [{ kind: 'thorns', tier: 3 }] } });
    const attacker = w['players'].get(attackerId)!;
    const victim = w['players'].get(victimId)!;
    w['dealDamage'](attacker, victim, 100, 0, undefined, {}, 'melee');
    // 命中被 58 护甲减到 63：吸血 63 × 4% × 0.5 = 1；反弹 100 × 7% × 0.5 = 4，不再回血也不再反弹。
    expect(victim.hp).toBe(37);
    expect(attacker.hp).toBe(47);
  });

  it('切磋中的反甲只判负，不会真的击杀对手', () => {
    const w = world();
    const attackerConn = conn();
    const victimConn = conn();
    const attackerId = w.join('攻击者', attackerConn, 0, { x: 50.5, z: 50.5 }, 3, {}, null, profile(1));
    const victimId = w.join('受击者', victimConn, 0, { x: 51.5, z: 50.5 }, 100, {}, null,
      profile(2, 0, { equipment: { chest: 'plate_chest_4' },
        equipmentAffixes: { chest: [{ kind: 'thorns', tier: 3 }] } }));
    w.duel(attackerId, { t: 'duelInvite', targetId: victimId }, 0);
    const invited = attackerConn.messages.filter((m) => m.t === 'duelState').at(-1);
    expect(invited).toMatchObject({ state: { phase: 'pending' } });
    const duelId = invited?.t === 'duelState' ? invited.state.duelId : 0;
    w.duel(victimId, { t: 'duelReply', duelId, accept: true }, 0);

    const attacker = w['players'].get(attackerId)!;
    w['dealDamage'](attacker, w['players'].get(victimId)!, 100, 1, undefined, {}, 'melee');
    // 反弹足以打死攻击者，但切磋只判负：双方血量回到开局，攻击者没有死亡。
    expect(attacker.dead).toBe(false);
    expect(attacker.hp).toBe(3);
    expect(attacker.lastPvpAt).toBe(-Infinity);
    expect(attackerConn.messages.filter((m) => m.t === 'duelState').at(-1))
      .toMatchObject({ state: { phase: 'ended', reason: 'defeated', result: 'loss' } });
  });

  it('获胜一击的反甲仍按切磋结算，不会让获胜者真实死亡或掉落', () => {
    const w = world();
    const attackerConn = conn(), victimConn = conn();
    const attackerId = w.join('攻击者', attackerConn, 0, { x: 50.5, z: 50.5 }, 2, {}, null, profile(1));
    const victimId = w.join('受击者', victimConn, 0, { x: 51.5, z: 50.5 }, 3, {}, null,
      profile(2, 0, { equipment: { chest: 'plate_chest_4' },
        equipmentAffixes: { chest: [{ kind: 'thorns', tier: 3 }] } }));
    w.duel(attackerId, { t: 'duelInvite', targetId: victimId }, 0);
    const state = attackerConn.messages.filter((m) => m.t === 'duelState').at(-1);
    const duelId = state?.t === 'duelState' ? state.state.duelId : 0;
    w.duel(victimId, { t: 'duelReply', duelId, accept: true }, 0);

    const attacker = w['players'].get(attackerId)!, victim = w['players'].get(victimId)!;
    w['dealDamage'](attacker, victim, 100, 1, undefined, {}, 'melee');
    expect(attacker.dead).toBe(false);
    expect(victim.dead).toBe(false);
    expect([attacker.hp, victim.hp]).toEqual([2, 3]);
    expect([attacker.lastPvpAt, victim.lastPvpAt]).toEqual([-Infinity, -Infinity]);
    expect(w.dropCount).toBe(0);
    expect(attackerConn.messages.filter((m) => m.t === 'duelState').at(-1))
      .toMatchObject({ state: { phase: 'ended', result: 'loss' } });
    expect(victimConn.messages.filter((m) => m.t === 'duelState').at(-1))
      .toMatchObject({ state: { phase: 'ended', result: 'win' } });
  });
});

describe('铁匠符文', () => {
  /** 符文随机源固定为 0：三个候选依次是锋锐、裂伤、汲血，档位都落在各配方的第一档。 */
  const runeWorld = (runeRandom: () => number = () => 0) => world(() => 0.5, runeRandom, () => 1, forgeMap);
  const apprentice = (w: ReturnType<typeof world>, c: ReturnType<typeof conn>, slots: BagSlots, xp = totalXpForLevel(30)) =>
    w.join('铁匠学徒', c, 0, { x: 50, z: 52.5 }, undefined, { gold: 2000 }, null, profile(1, xp, { slots }));

  it('刻符文扣一次材料并给出三个候选，三选一后存进符文袋', () => {
    const w = runeWorld();
    const c = conn();
    const id = apprentice(w, c, [{ item: 'whetstone', count: 3 }, { item: 'chain', count: 2 }]);
    expect(w.runeRoll(id, 'forge_test', 'rune_rough', 0)).toBe(true);
    const player = w['players'].get(id)!;
    expect(player.bag.gold).toBe(1850);
    expect(player.bag.slots.filter((slot) => slot?.item === 'whetstone' || slot?.item === 'chain')).toHaveLength(0);
    const offered = c.messages.filter((m) => m.t === 'runeOffer').at(-1);
    expect(offered).toMatchObject({ recipe: 'rune_rough', candidates: [
      { kind: 'critRate', tier: 1 }, { kind: 'critDamage', tier: 1 }, { kind: 'lifesteal', tier: 1 }] });
    const offerId = offered?.t === 'runeOffer' ? offered.offerId : 0;
    expect(offerId).toBeGreaterThan(0);
    expect(w.runeChoose(id, offerId, 0)).toBe(true);
    // 候选已经作废，同一轮不能再选第二枚。
    expect(w.runeChoose(id, offerId, 1)).toBe(false);
    expect(player.runes).toEqual({ critRate_1: 1 });
    expect(c.messages.filter((m) => m.t === 'runeOffer').at(-1)).toMatchObject({ offerId: 0, candidates: [] });
    expect(c.messages.filter((m) => m.t === 'inv').at(-1)).toMatchObject({ runes: { critRate_1: 1 } });
  });

  it('重新刻会作废上一轮候选，材料不退', () => {
    const w = runeWorld();
    const c = conn();
    const id = apprentice(w, c, [{ item: 'whetstone', count: 6 }, { item: 'chain', count: 4 }]);
    expect(w.runeRoll(id, 'forge_test', 'rune_rough', 0)).toBe(true);
    const first = c.messages.filter((m) => m.t === 'runeOffer').at(-1);
    expect(w.runeRoll(id, 'forge_test', 'rune_rough', 0)).toBe(true);
    const player = w['players'].get(id)!;
    expect(player.bag.gold).toBe(1700);
    const second = c.messages.filter((m) => m.t === 'runeOffer').at(-1);
    const firstId = first?.t === 'runeOffer' ? first.offerId : 0;
    const secondId = second?.t === 'runeOffer' ? second.offerId : 0;
    expect(firstId).toBeGreaterThan(0);
    expect(secondId).toBeGreaterThan(firstId);
    // 旧编号已经失效。
    expect(w.runeChoose(id, firstId, 0)).toBe(false);
  });

  it('镶嵌与拆卸都免费，槽位、同件种类与品质档位都受校验', () => {
    const w = runeWorld();
    const c = conn();
    const id = w.join('镶嵌者', c, 0, { x: 50, z: 52.5 }, undefined, { gold: 100 }, null,
      profile(1, 0, { slots: [{ item: 'blade_1', count: 1 }, { item: 'blade_5', count: 1 }],
        runes: { critRate_1: 1, critRate_3: 1 } }));
    const player = w['players'].get(id)!;
    // 普通品质只能镶Ⅰ档。
    expect(w.runeSocket(id, { item: 'blade_1', index: 0 }, { kind: 'critRate', tier: 3 })).toBe(false);
    expect(w.runeSocket(id, { item: 'blade_1', index: 0 }, { kind: 'critRate', tier: 1 })).toBe(true);
    expect(player.bag.slots[0]?.affixes).toEqual([{ kind: 'critRate', tier: 1 }]);
    // 同一件不能再镶同种符文；袋里的Ⅰ档已经用掉。
    expect(w.runeSocket(id, { item: 'blade_1', index: 0 }, { kind: 'critRate', tier: 1 })).toBe(false);
    // 稀有装备可以镶Ⅲ档。
    expect(w.runeSocket(id, { item: 'blade_5', index: 1 }, { kind: 'critRate', tier: 3 })).toBe(true);
    expect(w.runeUnsocket(id, { item: 'blade_1', index: 0 }, { kind: 'critRate', tier: 1 })).toBe(true);
    expect(player.bag.slots[0]?.affixes).toBeUndefined();
    expect(player.runes).toEqual({ critRate_1: 1 });
    expect(player.bag.gold).toBe(100);
  });

  it('背包内强化过的同款法杖在镶嵌与拆卸后各自保留强化等级', () => {
    const w = runeWorld();
    const stack = { item: 'mage_staff_7', count: 1, enhance: 10 } as const;
    const id = w.join('换符文', conn(), 0, { x: 50, z: 52.5 }, undefined, {}, null,
      profile(1, 0, { slots: [{ ...stack, enhance: 1 }, stack], runes: { critRate_1: 1 } }));
    const target = { item: stack.item, index: 1 };
    const rune = { kind: 'critRate', tier: 1 } as const;
    expect(w.runeSocket(id, target, rune)).toBe(true);
    expect(w.getSaveState(id)!.slots[1]).toEqual({ ...stack, affixes: [rune] });
    expect(w.runeUnsocket(id, target, rune)).toBe(true);
    expect(w.getSaveState(id)!.slots.slice(0, 2)).toEqual([{ ...stack, enhance: 1 }, stack]);
  });

  it('仅符文顺序变化也会保存整理结果，再次整理不重复写入', () => {
    const saved: (BagSlots | undefined)[] = [];
    const w = new World(map, Math.random, {
      save() {},
      transfer(_id, state, _change, confirm) { saved.push(state.slots); confirm('sort', 0); },
    });
    const staff = { item: 'mage_staff_7', count: 1, enhance: 4 } as const;
    const slots: BagSlots = [
      { ...staff, affixes: [{ kind: 'lifesteal', tier: 1 }] },
      { ...staff, affixes: [{ kind: 'critRate', tier: 1 }] },
    ];
    const id = apprentice(w, conn(), slots);
    w.sortInventory(id);
    expect(saved).toEqual([[slots[1], slots[0]]]);
    w.sortInventory(id);
    expect(saved).toHaveLength(1);
  });

  it('已穿戴的装备同样可以镶嵌和拆卸，镶嵌后战斗属性随之更新', () => {
    const w = runeWorld();
    const c = conn();
    const id = w.join('穿戴者', c, 0, { x: 50, z: 52.5 }, undefined, {}, null,
      profile(1, 0, { equipment: { mainHand: 'blade_5' }, runes: { thorns_2: 1 } }));
    const player = w['players'].get(id)!;
    expect(player.stats.thorns).toBe(0);
    expect(w.runeSocket(id, { item: 'blade_5', slot: 'mainHand' }, { kind: 'thorns', tier: 2 })).toBe(true);
    expect(player.equipmentAffixes.mainHand).toEqual([{ kind: 'thorns', tier: 2 }]);
    expect(player.stats.thorns).toBeCloseTo(0.05);
    expect(w.runeUnsocket(id, { item: 'blade_5', slot: 'mainHand' }, { kind: 'thorns', tier: 2 })).toBe(true);
    expect(player.equipmentAffixes.mainHand).toBeUndefined();
    expect(player.runes).toEqual({ thorns_2: 1 });
  });

  it('铁匠强化保留装备上的符文，不丢词条', () => {
    const w = runeWorld();
    const c = conn();
    const id = w.join('强化者', c, 0, { x: 50, z: 52.5 }, undefined, { gold: 1000 }, null,
      profile(1, totalXpForLevel(30), { slots: [
        { item: 'blade_5', count: 1, affixes: [{ kind: 'critRate', tier: 1 }, { kind: 'thorns', tier: 1 }] },
      ] }));
    expect(w.enhance(id, 'forge_test', 0, 'blade_5', 1, 6000, 'gold', 1)).toBe(true);
    const player = w['players'].get(id)!;
    expect(player.bag.slots[0]).toMatchObject({ item: 'blade_5', enhance: 1, affixes: [
      { kind: 'critRate', tier: 1 }, { kind: 'thorns', tier: 1 }] });
    expect(player.runes).toEqual({});
  });

  it('战士不能强化法师专属武器', () => {
    const w = runeWorld();
    const c = conn();
    const id = w.join('战士', c, 0, { x: 50, z: 52.5 }, undefined, { gold: 1000 }, null,
      profile(1, totalXpForLevel(30), { slots: [{ item: 'mage_staff_1', count: 1 }] }));
    expect(w.enhance(id, 'forge_test', 0, 'mage_staff_1', 1, 6000, 'gold', 1)).toBe(false);
    expect(w.getPlayer(id)!.slots[0]).toEqual({ item: 'mage_staff_1', count: 1 });
    expect(w.getPlayer(id)!.items.gold).toBe(1000);
  });

  it('材料、等级、距离或候选编号不对都拒绝，原背包不变', () => {
    const w = runeWorld();
    const c = conn();
    const poor = apprentice(w, c, [{ item: 'whetstone', count: 1 }]);
    expect(w.runeRoll(poor, 'forge_test', 'rune_rough', 0)).toBe(false);
    expect(w['players'].get(poor)!.bag.slots[0]?.count).toBe(1);
    expect(c.messages.at(-1)).toMatchObject({ t: 'runeError', reason: 'materials' });

    const noviceConn = conn();
    const novice = w.join('新手', noviceConn, 0, { x: 50, z: 52.5 }, undefined, { gold: 2000 }, null,
      profile(2, 0, { slots: [{ item: 'whetstone', count: 3 }, { item: 'chain', count: 2 }] }));
    expect(w.runeRoll(novice, 'forge_test', 'rune_rough', 0)).toBe(false);
    expect(noviceConn.messages.at(-1)).toMatchObject({ t: 'runeError', reason: 'level' });

    const farConn = conn();
    const far = w.join('远处的人', farConn, 0, { x: 120, z: 120 }, undefined, { gold: 2000 }, null,
      profile(3, totalXpForLevel(30), { slots: [{ item: 'whetstone', count: 3 }, { item: 'chain', count: 2 }] }));
    expect(w.runeRoll(far, 'forge_test', 'rune_rough', 0)).toBe(false);
    expect(farConn.messages.at(-1)).toMatchObject({ t: 'interactionError', reason: 'distance' });

    expect(w.runeChoose(poor, 12345, 0)).toBe(false);
    expect(w['players'].get(poor)!.runes).toEqual({});
  });
});
