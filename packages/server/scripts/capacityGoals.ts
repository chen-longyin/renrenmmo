interface ScenarioResult {
  scenario: string;
  count: number;
  atRally: number;
  hits: number;
  pickups: number;
  pvpHits: number;
}

/** 单场与整套压测按当前档位判定，只有千人团战使用 60% 的集结门槛。 */
export function meetsScenarioGoal({ scenario, count, atRally, hits, pickups, pvpHits }: ScenarioResult): boolean {
  if (scenario === 'mixed') return hits > 0 && pickups > 0;
  const requiredPercent = scenario === 'battle' && count === 1000 ? 60 : 70;
  return atRally * 100 >= count * requiredPercent && (scenario !== 'battle' || pvpHits > 0);
}
