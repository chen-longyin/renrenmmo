import { describe, expect, it } from 'vitest';
import { meetsScenarioGoal } from '../scripts/capacityGoals';

describe('容量测试场景验收', () => {
  const battle = { scenario: 'battle', count: 1000, atRally: 600, hits: 1, pickups: 0, pvpHits: 1 };

  it('千人团战在 600 人集结时达标，599 人不达标，仍须有 PvP 命中', () => {
    expect(meetsScenarioGoal(battle)).toBe(true);
    expect(meetsScenarioGoal({ ...battle, atRally: 599 })).toBe(false);
    expect(meetsScenarioGoal({ ...battle, pvpHits: 0 })).toBe(false);
  });

  it.each([
    ['battle', 500, 350],
    ['battle', 999, 700],
    ['village', 1000, 700],
  ] as const)('%s 场景 %i 人仍要求至少 %i 人集结', (scenario, count, minimum) => {
    const result = { ...battle, scenario, count, pvpHits: scenario === 'battle' ? 1 : 0 };
    expect(meetsScenarioGoal({ ...result, atRally: minimum - 1 })).toBe(false);
    expect(meetsScenarioGoal({ ...result, atRally: minimum })).toBe(true);
  });

  it('混合玩法只检查命中和拾取，无需集结或 PvP 命中', () => {
    const mixed = { ...battle, scenario: 'mixed', atRally: 0, pvpHits: 0, pickups: 1 };
    expect(meetsScenarioGoal(mixed)).toBe(true);
    expect(meetsScenarioGoal({ ...mixed, hits: 0 })).toBe(false);
    expect(meetsScenarioGoal({ ...mixed, pickups: 0 })).toBe(false);
  });
});
