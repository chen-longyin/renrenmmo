export const MILITARY_LEVEL = 15;
export const MILITARY_LEVEL_GAP = 5;
export const MILITARY_RANKS = [
  { name: '列兵', total: 0, combat: 0, tier: 1 },
  { name: '上等兵', total: 40, combat: 0, tier: 1 },
  { name: '下士', total: 100, combat: 0, tier: 2 },
  { name: '中士', total: 180, combat: 0, tier: 2 },
  { name: '上士', total: 280, combat: 0, tier: 2 },
  { name: '少尉', total: 400, combat: 0, tier: 3 },
  { name: '中尉', total: 540, combat: 0, tier: 3 },
  { name: '上尉', total: 700, combat: 0, tier: 3 },
  { name: '少校', total: 880, combat: 0, tier: 4 },
  { name: '中校', total: 1080, combat: 0, tier: 4 },
  { name: '上校', total: 1300, combat: 0, tier: 4 },
  { name: '少将', total: 1540, combat: 300, tier: 5 },
  { name: '中将', total: 1800, combat: 450, tier: 5 },
  { name: '上将', total: 2080, combat: 600, tier: 5 },
  { name: '元帅', total: 2400, combat: 800, tier: 6 },
  { name: '大元帅', total: 3000, combat: 2120, tier: 7 },
] as const;
export const MAJOR = 8;
