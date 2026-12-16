import { describe, expect, it } from 'vitest';
import {
  RUNE_CANDIDATES, RUNE_RECIPES, addRune, bagTotals, payRuneRoll, readBag, readRune, readRunePouch,
  readRuneTarget, rollRuneCandidates, runeCount, runeId, runeRollProblem, runeSockets, runesCarriedByForge,
  socketProblem, socketRune, unsocketProblem, unsocketRune,
} from '../src';
import type { Affix, RunePouch } from '../src';

const sequence = (...values: number[]) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)]!;
};
const recipe = (id: string) => RUNE_RECIPES.find((entry) => entry.id === id)!;

describe('符文候选', () => {
  it('每次刻出三个种类不重复的候选，档位按配方权重', () => {
    // 读取顺序固定：第一个候选的种类、档位，第二个候选的种类、档位……
    // 候选池是五种（锋锐、裂伤、汲血、棘甲、威慑），每次去掉已抽中的种类。
    expect(rollRuneCandidates(recipe('rune_rough'), sequence(0, 0, 0, 0.99, 0, 0.5))).toEqual([
      { kind: 'critRate', tier: 1 }, { kind: 'critDamage', tier: 2 }, { kind: 'lifesteal', tier: 1 },
    ]);
    for (const entry of RUNE_RECIPES) {
      for (let i = 0; i < 200; i++) {
        const candidates = rollRuneCandidates(entry, Math.random);
        expect(candidates).toHaveLength(RUNE_CANDIDATES);
        expect(new Set(candidates.map((candidate) => candidate.kind)).size).toBe(RUNE_CANDIDATES);
        // 权重为 0 的档位永远不会出现。
        for (const candidate of candidates) expect(entry.tierChances[candidate.tier - 1]).toBeGreaterThan(0);
      }
    }
  });

  it('符文与符文袋读取严格：非法字段一律丢弃', () => {
    expect(readRune({ kind: 'critRate', tier: 2 })).toEqual({ kind: 'critRate', tier: 2 });
    expect(readRune({ kind: 'critRate', tier: 4 })).toBeNull();
    expect(readRune({ kind: 'nope', tier: 1 })).toBeNull();
    expect(readRune({ kind: 'critRate', tier: 1, extra: 1 })).toBeNull();
    expect(readRune(['critRate', 1])).toBeNull();
    expect(readRunePouch({ critRate_1: 2, critRate_9: 1, thorns_3: 0, lifesteal_2: 1.5 }))
      .toEqual({ critRate_1: 2 });
    expect(readRunePouch(undefined)).toEqual({});
  });

  it('符文袋按种类加档位计数', () => {
    expect(runeId({ kind: 'thorns', tier: 2 })).toBe('thorns_2');
    expect(addRune({}, { kind: 'thorns', tier: 2 })).toEqual({ thorns_2: 1 });
    expect(runeCount({ thorns_2: 3 }, { kind: 'thorns', tier: 2 })).toBe(3);
    expect(runeCount({}, { kind: 'thorns', tier: 2 })).toBe(0);
  });
});

describe('镶嵌与拆卸', () => {
  it('镶嵌受槽位、同件种类、品质档位与库存限制，拆卸把符文放回袋里', () => {
    const pouch: RunePouch = { critRate_1: 1, critDamage_3: 1 };
    const crit: Affix = { kind: 'critRate', tier: 1 };
    expect(socketProblem('potion', [], crit, pouch)).toBe('invalid');
    // 普通品质只能镶Ⅰ档。
    expect(socketProblem('blade_1', [], { kind: 'critDamage', tier: 3 }, pouch)).toBe('tier');
    expect(socketProblem('blade_5', [crit], crit, pouch)).toBe('duplicate');
    expect(socketProblem('blade_5', [crit, { kind: 'thorns', tier: 1 }], { kind: 'lifesteal', tier: 1 }, pouch))
      .toBe('full');
    expect(socketProblem('blade_5', [], crit, {})).toBe('none');

    const socketed = socketRune('blade_5', [], crit, pouch)!;
    expect(socketed.affixes).toEqual([crit]);
    expect(socketed.pouch).toEqual({ critDamage_3: 1 });
    // 纯函数：原来的符文袋不变。
    expect(pouch).toEqual({ critRate_1: 1, critDamage_3: 1 });
    expect(runeSockets('dragonspawn_head')).toBe(2);
    expect(runeSockets('mil_adventurer_7_head')).toBe(1);
    expect(runeSockets('sundrake_head')).toBe(2);

    const taken = unsocketRune('blade_5', socketed.affixes, crit, socketed.pouch)!;
    expect(taken.affixes).toEqual([]);
    expect(taken.pouch).toEqual({ critRate_1: 1, critDamage_3: 1 });
    // 只能拆下装备上实际镶着的那一枚。
    expect(unsocketProblem('blade_5', socketed.affixes, { kind: 'critRate', tier: 2 }, socketed.pouch))
      .toBe('invalid');
  });

  it('镶嵌目标只能是装备，并且只能带背包格或部位之一', () => {
    expect(readRuneTarget({ item: 'blade_5', index: 3 })).toEqual({ item: 'blade_5', index: 3 });
    expect(readRuneTarget({ item: 'blade_5', slot: 'mainHand' })).toEqual({ item: 'blade_5', slot: 'mainHand' });
    expect(readRuneTarget({ item: 'blade_5', index: 3, slot: 'mainHand' })).toBeNull();
    expect(readRuneTarget({ item: 'blade_5' })).toBeNull();
    expect(readRuneTarget({ item: 'potion', index: 0 })).toBeNull();
    expect(readRuneTarget({ item: 'blade_5', index: 40 })).toBeNull();
    expect(readRuneTarget({ item: 'blade_5', slot: 'chest' })).toBeNull();
  });

  it('打造时新装备带不走的符文要还给玩家', () => {
    const carried: Affix[] = [{ kind: 'critRate', tier: 1 }, { kind: 'thorns', tier: 1 }];
    expect(runesCarriedByForge('blade_2', carried)).toEqual({ kept: carried, returned: [] });
    // 套装件只有 1 个符文槽：第二枚还给玩家。
    expect(runesCarriedByForge('mil_adventurer_1_head', carried)).toEqual({
      kept: [{ kind: 'critRate', tier: 1 }], returned: [{ kind: 'thorns', tier: 1 }],
    });
    // 普通品质的新装备带不走 Ⅱ 档符文。
    expect(runesCarriedByForge('blade_1', [{ kind: 'thorns', tier: 2 }]).returned)
      .toEqual([{ kind: 'thorns', tier: 2 }]);
  });
});

describe('刻符文费用', () => {
  it('费用在副本上扣，材料或金币不足时原背包不变', () => {
    const rich = readBag({ gold: 1000, whetstone: 3, chain: 2 });
    expect(runeRollProblem(rich, 5, 'rune_rough')).toBeNull();
    expect(runeRollProblem(rich, 4, 'rune_rough')).toBe('level');
    expect(runeRollProblem(readBag({ gold: 100, whetstone: 3, chain: 2 }), 5, 'rune_rough')).toBe('gold');
    expect(runeRollProblem(readBag({ gold: 1000, whetstone: 2, chain: 2 }), 5, 'rune_rough')).toBe('materials');
    expect(runeRollProblem(rich, 30, 'nope')).toBe('invalid');

    const paid = payRuneRoll(rich, 'rune_rough')!;
    expect(bagTotals(paid)).toEqual({ gold: 850 });
    expect(bagTotals(rich)).toEqual({ gold: 1000, whetstone: 3, chain: 2 });
    expect(payRuneRoll(readBag({ gold: 0 }), 'rune_rough')).toBeNull();
  });
});
