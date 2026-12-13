import { describe, expect, it } from 'vitest';
import {
  addThreat, AFFIX_KINDS, chooseThreatTarget, combatStats, decayThreat, lootOwnerParty, pickBlendOwner, RUNE_CANDIDATES,
  rollRuneCandidates, RUNE_RECIPES, THREAT_DECAY_DELAY_MS, THREAT_MAX, THREAT_RUNE_CAP, THREAT_SWITCH_FLAT,
  THREAT_SWITCH_MIN_MS, THREAT_SWITCH_MARGIN, threatRuneBonus, validThreatIds,
} from '../src';
import type { ScoredLootCandidate, ThreatTable } from '../src';

const table = (...entries: [number, number, number][]): ThreatTable =>
  new Map(entries.map(([playerId, threat, lastAt]) => [playerId, { threat, lastAt }]));

describe('仇恨产生与衰减', () => {
  it('同一玩家的仇恨累加，单条夹到上限，非正数不入表', () => {
    const threat = table();
    addThreat(threat, 1, 10, 1000);
    addThreat(threat, 1, 5, 2000);
    addThreat(threat, 2, 0, 2000);
    addThreat(threat, 2, -3, 2000);
    expect(threat.get(1)).toEqual({ threat: 15, lastAt: 2000 });
    expect(threat.has(2)).toBe(false);
    addThreat(threat, 1, THREAT_MAX * 2, 3000);
    expect(threat.get(1)!.threat).toBe(THREAT_MAX);
  });

  it('8 秒内不衰减，之后每秒 5%；惰性结算不改原条目，重复读取不会重复扣', () => {
    const entry = { threat: 100, lastAt: 0 };
    expect(decayThreat(entry, THREAT_DECAY_DELAY_MS)).toBe(100);
    expect(decayThreat(entry, THREAT_DECAY_DELAY_MS + 1000)).toBeCloseTo(95, 10);
    expect(decayThreat(entry, THREAT_DECAY_DELAY_MS + 2000)).toBeCloseTo(90.25, 10);
    expect(decayThreat(entry, THREAT_DECAY_DELAY_MS + 2000)).toBeCloseTo(90.25, 10);
    expect(entry).toEqual({ threat: 100, lastAt: 0 });
  });

  it('对已经衰减的条目继续加仇恨时，从衰减后的有效值往上加', () => {
    const threat = table([1, 100, 0]);
    addThreat(threat, 1, 10, THREAT_DECAY_DELAY_MS + 10_000);
    // 100 衰减 10 秒后是 59.87，再加 10；这一笔之后从此刻重新计时。
    expect(decayThreat(threat.get(1)!, THREAT_DECAY_DELAY_MS + 10_000)).toBeCloseTo(100 * 0.95 ** 10 + 10, 10);
    expect(threat.get(1)!.lastAt).toBe(THREAT_DECAY_DELAY_MS + 10_000);
  });
});

describe('目标选择', () => {
  const now = 100_000;

  it('没有有效条目时返回 0；只有一个有效条目时就是它', () => {
    const threat = table([1, 50, now], [2, 80, now]);
    expect(chooseThreatTarget(threat, [], now, 1, 0)).toBe(0);
    expect(chooseThreatTarget(threat, validThreatIds(threat, id => id === 2), now, 0, 0)).toBe(2);
  });

  it('候选要达到「当前 × 1.1 + 5」才换，否则保持当前目标', () => {
    const threat = table([1, 100, now], [2, 100 * THREAT_SWITCH_MARGIN + THREAT_SWITCH_FLAT - 0.01, now]);
    expect(chooseThreatTarget(threat, [1, 2], now, 1, now - 10_000)).toBe(1);
    threat.set(2, { threat: 100 * THREAT_SWITCH_MARGIN + THREAT_SWITCH_FLAT, lastAt: now });
    expect(chooseThreatTarget(threat, [1, 2], now, 1, now - 10_000)).toBe(2);
  });

  it('两次切换至少间隔 1.5 秒；当前目标失效时直接换，不受间隔限制', () => {
    const threat = table([1, 10, now], [2, 500, now]);
    expect(chooseThreatTarget(threat, [1, 2], now, 1, now - THREAT_SWITCH_MIN_MS + 1)).toBe(1);
    expect(chooseThreatTarget(threat, [1, 2], now, 1, now - THREAT_SWITCH_MIN_MS)).toBe(2);
    expect(chooseThreatTarget(threat, [2], now, 1, now)).toBe(2);
  });

  it('平局取实体编号小者，比较用的是衰减后的仇恨', () => {
    expect(chooseThreatTarget(table([3, 40, now], [2, 40, now]), [2, 3], now, 0, 0)).toBe(2);
    // 旧仇恨已经衰减，候选的 30 反而更高。
    const threat = table([1, 40, now - THREAT_DECAY_DELAY_MS - 10_000], [2, 30, now]);
    expect(chooseThreatTarget(threat, [1, 2], now, 0, 0)).toBe(2);
  });

  it('有效名单按调用方的判断过滤', () => {
    const threat = table([1, 5, now], [2, 5, now], [3, 5, now]);
    expect(validThreatIds(threat, id => id !== 2)).toEqual([1, 3]);
  });
});

describe('掉落归属', () => {
  const candidate = (characterId: number, damage: number, score: number, canEquip = true): ScoredLootCandidate =>
    ({ characterId, damage, score, canEquip });
  const sequence = (...values: number[]) => {
    let i = 0;
    return () => values[Math.min(i++, values.length - 1)]!;
  };

  it('没有候选时返回 null；没有可装备者时退回全体', () => {
    expect(pickBlendOwner([], sequence(0))).toBeNull();
    expect(pickBlendOwner([candidate(1, 10, 10, false), candidate(2, 90, 90, false)], sequence(0.99))).toBe(2);
  });

  it('优先在能装备的人里抽：伤害和贡献各占一份权重，只读一次随机数', () => {
    // 第 2 个伤害和贡献都最高，但不能装备，被排除。
    expect(pickBlendOwner([candidate(1, 0, 0), candidate(2, 100, 100, false)], sequence(0.99))).toBe(1);
    const random = sequence(0.3, 0.9);
    expect(pickBlendOwner([candidate(1, 100, 0), candidate(2, 0, 100)], random)).toBe(1);
    expect(random()).toBe(0.9);
  });

  it('伤害和贡献都按占比混合：同伤害时贡献高的人更容易抽到', () => {
    const candidates = [candidate(1, 50, 10), candidate(2, 50, 90)];
    // 两人权重都是 0.35 + 0.3 × 占比：第 1 个 0.38，第 2 个 0.62。
    expect(pickBlendOwner(candidates, sequence(0.37))).toBe(1);
    expect(pickBlendOwner(candidates, sequence(0.39))).toBe(2);
  });

  it('伤害和贡献全为 0 时退化为等概率', () => {
    const candidates = [candidate(1, 0, 0), candidate(2, 0, 0), candidate(3, 0, 0)];
    expect(pickBlendOwner(candidates, sequence(0))).toBe(1);
    expect(pickBlendOwner(candidates, sequence(0.5))).toBe(2);
    expect(pickBlendOwner(candidates, sequence(0.99))).toBe(3);
  });

  it('归属队伍取队伍贡献总和最高者，平局取队伍编号小者；没有队伍时返回 null', () => {
    expect(lootOwnerParty([])).toBeNull();
    expect(lootOwnerParty([{ partyId: 3, score: 100 }, { partyId: 2, score: 250 }, { partyId: 1, score: 250 }])).toBe(1);
    expect(lootOwnerParty([{ partyId: 4, score: 0 }, { partyId: 5, score: 1 }])).toBe(5);
  });
});

describe('仇恨符文', () => {
  it('各装备位的仇恨符文相加，并夹到上限', () => {
    expect(threatRuneBonus({})).toBe(0);
    expect(threatRuneBonus({ mainHand: [{ kind: 'threat', tier: 1 }], chest: [{ kind: 'threat', tier: 3 }, { kind: 'thorns', tier: 3 }] }))
      .toBeCloseTo(0.4, 10);
    const all = Object.fromEntries(AFFIX_KINDS.map(kind => [kind, [{ kind: 'threat' as const, tier: 3 as const }]]));
    expect(threatRuneBonus(all)).toBe(THREAT_RUNE_CAP);
  });

  it('仇恨符文不进战斗属性', () => {
    const stats = combatStats({ mainHand: 'blade_5' }, { mainHand: [{ kind: 'threat', tier: 3 }] });
    expect(stats).toMatchObject({ critRate: 0.05, critDamage: 1.5, lifesteal: 0, thorns: 0 });
  });

  it('候选池多了仇恨符文，仍然每次三个且种类不重复', () => {
    expect(AFFIX_KINDS).toContain('threat');
    const recipe = RUNE_RECIPES.find(entry => entry.id === 'rune_dragon')!;
    let sawThreat = false;
    for (let i = 0; i < 300; i++) {
      const candidates = rollRuneCandidates(recipe, Math.random);
      expect(candidates).toHaveLength(RUNE_CANDIDATES);
      expect(new Set(candidates.map(entry => entry.kind)).size).toBe(RUNE_CANDIDATES);
      if (candidates.some(entry => entry.kind === 'threat')) sawThreat = true;
    }
    expect(sawThreat).toBe(true);
  });
});

it('当前 100 点的换目标门槛精确包含 115 点', () => {
  const now = 100_000;
  expect(chooseThreatTarget(table([1, 100, now], [2, 115, now]), [1, 2], now, 1, 0)).toBe(2);
});
