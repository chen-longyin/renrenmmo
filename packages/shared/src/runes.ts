/**
 * 符文：装备词条的唯一来源。铁匠按配方收一次材料刻出三个候选符文，
 * 玩家三选一存进符文袋（不占背包格子），再随时免费镶嵌到装备上或拆下来。
 * 这里只有纯规则，存档读写、服务器校验和客户端预检共用同一份。
 */
import { AFFIX_KINDS, RUNE_KIND_NAMES, MAX_AFFIXES, affixValue } from './affixes';
import type { Affix, AffixKind } from './affixes';
import { BAG_SIZE, ITEMS, affixMaxTier, isEquipSlot, isItemId } from './items';
import type { EquipSlot, ItemId } from './items';
import { bagTotals, cloneSlots, takeFromBag } from './bag';
import type { Bag } from './bag';

export type RuneTier = 1 | 2 | 3;
export type RuneId = `${AffixKind}_${RuneTier}`;
/** 符文袋按「种类_档位」计数，不占背包格子。 */
export type RunePouch = Partial<Record<RuneId, number>>;
export const RUNE_TIERS: readonly RuneTier[] = [1, 2, 3];
export const RUNE_IDS: readonly RuneId[] = AFFIX_KINDS.flatMap((kind) =>
  RUNE_TIERS.map((tier) => `${kind}_${tier}` as RuneId));
/** 单种符文最多存这么多，只防脏数据把存档撑爆。 */
export const RUNE_POUCH_LIMIT = 999;
/** 每次刻符文给出的候选数；三选一，其余作废。 */
export const RUNE_CANDIDATES = 3;

export { RUNE_KIND_NAMES } from './affixes';
export const RUNE_KIND_EFFECTS: Readonly<Record<AffixKind, string>> = {
  critRate: '暴击率', critDamage: '暴击伤害', lifesteal: '吸血', thorns: '反甲', threat: '仇恨',
};
const TIER_MARKS = ['', 'Ⅰ', 'Ⅱ', 'Ⅲ'] as const;

export function runeId(affix: Affix): RuneId {
  return `${affix.kind}_${affix.tier}`;
}
/** 从符文袋的键还原出符文；键不合法时返回 null。 */
export function parseRuneId(id: string): Affix | null {
  const [kind, tier] = id.split('_');
  if (!AFFIX_KINDS.includes(kind as AffixKind) || (tier !== '1' && tier !== '2' && tier !== '3')) return null;
  return { kind: kind as AffixKind, tier: Number(tier) as RuneTier };
}
export function runeName(affix: Affix): string {
  return `${RUNE_KIND_NAMES[affix.kind]}符文 ${TIER_MARKS[affix.tier]}`;
}
export function runeEffect(affix: Affix): string {
  return `${RUNE_KIND_EFFECTS[affix.kind]} +${Math.round(affixValue(affix) * 100)}%`;
}

/** 严格读一条符文：必须正好是种类加档位两个字段，值都要合法。 */
export function readRune(value: unknown): Affix | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { kind, tier } = value as { kind?: unknown; tier?: unknown };
  if (Object.keys(value).length !== 2 || !AFFIX_KINDS.includes(kind as AffixKind)) return null;
  if (tier !== 1 && tier !== 2 && tier !== 3) return null;
  return { kind: kind as AffixKind, tier };
}

/** 读存档或协议里的符文袋：非法键与非法数量一律丢弃。 */
export function readRunePouch(value: unknown): RunePouch {
  const pouch: RunePouch = {};
  if (!value || typeof value !== 'object') return pouch;
  for (const id of RUNE_IDS) {
    const count = (value as Record<string, unknown>)[id];
    if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 1)
      pouch[id] = Math.min(count, RUNE_POUCH_LIMIT);
  }
  return pouch;
}
export function copyRunePouch(pouch: RunePouch): RunePouch {
  return { ...pouch };
}
export function runeCount(pouch: RunePouch, affix: Affix): number {
  return pouch[runeId(affix)] ?? 0;
}
export function pouchSize(pouch: RunePouch): number {
  return RUNE_IDS.reduce((sum, id) => sum + (pouch[id] ?? 0), 0);
}

/** 每件装备的镶嵌槽数：沿用 `maxAffixes`，十二套阶级套装件 1 个，其余（含拾荒者套装）2 个。 */
export function runeSockets(item: ItemId): number {
  return ITEMS[item].maxAffixes ?? MAX_AFFIXES;
}

export type RuneErrorReason =
  | 'invalid' | 'dead' | 'busy' | 'distance' | 'faction'
  | 'level' | 'gold' | 'materials' | 'offer'
  | 'full' | 'duplicate' | 'tier' | 'none';
/** 给玩家看的失败原因。 */
export const RUNE_ERRORS: Readonly<Record<RuneErrorReason, string>> = {
  invalid: '这个操作不可用',
  dead: '倒下或离线时不能操作',
  busy: '请等待当前操作结束',
  distance: '请走近并确保中间没有障碍',
  faction: '请前往己方村庄铁匠',
  level: '角色等级不足',
  gold: '金币不足',
  materials: '刻符文材料不足',
  offer: '这轮候选已经失效，请重新刻',
  full: '镶嵌槽或符文袋已满',
  duplicate: '同一件装备不能镶两枚同种符文',
  tier: '这枚符文的档位超过装备品质上限',
  none: '符文袋里没有这枚符文',
};

/**
 * 镶嵌前校验：装备要能镶嵌、槽位没满、同件不重复种类、档位不超过品质上限、袋里有这枚符文。
 * 档位上限沿用品质规则（普通 1 档、精良 2 档、稀有与传奇 3 档），符文再强也压不出原来的数值范围。
 */
export function socketProblem(item: ItemId, current: readonly Affix[], rune: Affix, pouch: RunePouch): RuneErrorReason | null {
  if (!ITEMS[item].slot) return 'invalid';
  if (current.length >= runeSockets(item)) return 'full';
  if (current.some((affix) => affix.kind === rune.kind)) return 'duplicate';
  if (rune.tier > affixMaxTier(item)) return 'tier';
  if (runeCount(pouch, rune) < 1) return 'none';
  return null;
}

/** 拆卸前校验：这件装备上必须正好镶着这枚符文，符文袋不能已经装满。 */
export function unsocketProblem(item: ItemId, current: readonly Affix[], rune: Affix, pouch: RunePouch): RuneErrorReason | null {
  if (!ITEMS[item].slot) return 'invalid';
  if (!current.some((affix) => affix.kind === rune.kind && affix.tier === rune.tier)) return 'invalid';
  if (runeCount(pouch, rune) >= RUNE_POUCH_LIMIT) return 'full';
  return null;
}

/** 镶嵌：返回新的符文列表与符文袋，原来的两个都不变。 */
export function socketRune(item: ItemId, current: readonly Affix[], rune: Affix, pouch: RunePouch):
  { affixes: Affix[]; pouch: RunePouch } | null {
  if (socketProblem(item, current, rune, pouch)) return null;
  const id = runeId(rune);
  const next: RunePouch = { ...pouch, [id]: pouch[id]! - 1 };
  if (!next[id]) delete next[id];
  return { affixes: [...current, { kind: rune.kind, tier: rune.tier }], pouch: next };
}

/** 拆卸：符文回到符文袋，装备上的词条少一条。 */
export function unsocketRune(item: ItemId, current: readonly Affix[], rune: Affix, pouch: RunePouch):
  { affixes: Affix[]; pouch: RunePouch } | null {
  if (unsocketProblem(item, current, rune, pouch)) return null;
  const id = runeId(rune);
  return {
    affixes: current.filter((affix) => !(affix.kind === rune.kind && affix.tier === rune.tier)),
    pouch: { ...pouch, [id]: (pouch[id] ?? 0) + 1 },
  };
}

/** 往符文袋里存一枚符文；袋满时返回 null。 */
export function addRune(pouch: RunePouch, rune: Affix): RunePouch | null {
  const id = runeId(rune);
  const count = pouch[id] ?? 0;
  if (count >= RUNE_POUCH_LIMIT) return null;
  return { ...pouch, [id]: count + 1 };
}

/**
 * 打造时原装备上的符文怎么分：能跟着新装备走的留下，其余的（超出槽位或品质档位上限）还给玩家，
 * 不能凭空消失。同一件上的符文本来就不同种，顺序保持不变。
 */
export function runesCarriedByForge(output: ItemId, carried: readonly Affix[]):
  { kept: Affix[]; returned: Affix[] } {
  const max = runeSockets(output);
  const kept: Affix[] = [], returned: Affix[] = [];
  const kinds = new Set<AffixKind>();
  for (const affix of carried) {
    if (kept.length < max && !kinds.has(affix.kind) && affix.tier <= affixMaxTier(output)) {
      kinds.add(affix.kind);
      kept.push({ kind: affix.kind, tier: affix.tier });
    } else returned.push({ kind: affix.kind, tier: affix.tier });
  }
  return { kept, returned };
}

export interface RuneRecipe {
  readonly id: string;
  readonly name: string;
  readonly level: number;
  readonly gold: number;
  readonly materials: readonly { readonly item: ItemId; readonly count: number }[];
  /** 三个档位各自出现的概率，和为 1；0 表示这一档不会出现。 */
  readonly tierChances: readonly [number, number, number];
  readonly description: string;
}

/**
 * 三档配方拉开材料价值：低档用铁匠铺里最常见的磨刀石和铁链，
 * 中档要守军骨片和裂隙结晶，最高档只有龙心余烬能稳定刻出三档符文。
 */
export const RUNE_RECIPES: readonly RuneRecipe[] = [
  {
    id: 'rune_rough', name: '粗刻符文', level: 5, gold: 150,
    materials: [{ item: 'whetstone', count: 3 }, { item: 'chain', count: 2 }],
    tierChances: [0.7, 0.3, 0],
    description: '刻出三个候选，档位在Ⅰ到Ⅱ之间；三选一存入符文袋。',
  },
  {
    id: 'rune_fine', name: '精雕符文', level: 15, gold: 320,
    materials: [{ item: 'refined_iron', count: 2 }, { item: 'guard_bone', count: 2 }, { item: 'rift_crystal', count: 1 }],
    tierChances: [0, 0.65, 0.35],
    description: '刻出三个候选，档位在Ⅱ到Ⅲ之间；三选一存入符文袋。',
  },
  {
    id: 'rune_dragon', name: '龙纹符文', level: 25, gold: 600,
    materials: [{ item: 'rift_crystal', count: 3 }, { item: 'dragon_ember', count: 2 }],
    tierChances: [0, 0, 1],
    description: '刻出三个候选，全部是Ⅲ档；三选一存入符文袋。',
  },
];

/** 刻符文前的费用校验；世界层另行检查距离、阵营、存活与忙碌。 */
export function runeRollProblem(bag: Bag, level: number, recipeId: string): RuneErrorReason | null {
  const recipe = RUNE_RECIPES.find((entry) => entry.id === recipeId);
  if (!recipe) return 'invalid';
  if (level < recipe.level) return 'level';
  if (bag.gold < recipe.gold) return 'gold';
  const totals = bagTotals(bag);
  if (recipe.materials.some(({ item, count }) => (totals[item] ?? 0) < count)) return 'materials';
  return null;
}

/** 在副本上扣掉一次刻符文的费用，失败时原背包不变。材料不退，所以只在真正开刻时调用。 */
export function payRuneRoll(bag: Bag, recipeId: string): Bag | null {
  const recipe = RUNE_RECIPES.find((entry) => entry.id === recipeId);
  if (!recipe) return null;
  const totals = bagTotals(bag);
  if (bag.gold < recipe.gold || recipe.materials.some(({ item, count }) => (totals[item] ?? 0) < count)) return null;
  const result: Bag = { gold: bag.gold - recipe.gold, slots: cloneSlots(bag.slots) };
  for (const { item, count } of recipe.materials) takeFromBag(result, item, count);
  return result;
}

/**
 * 抽三个候选：种类不重复（重复的候选对玩家没有意义），档位按配方的权重抽。
 * 随机数读取顺序固定为「第一个候选的种类、档位，第二个候选的种类、档位……」，测试按这个顺序给数。
 */
export function rollRuneCandidates(recipe: RuneRecipe, random: () => number): Affix[] {
  const kinds = [...AFFIX_KINDS];
  const candidates: Affix[] = [];
  for (let i = 0; i < RUNE_CANDIDATES && kinds.length; i++) {
    const kind = kinds.splice(Math.floor(random() * kinds.length), 1)[0]!;
    const roll = random();
    const tier: RuneTier = roll < recipe.tierChances[0] ? 1
      : roll < recipe.tierChances[0] + recipe.tierChances[1] ? 2 : 3;
    candidates.push({ kind, tier });
  }
  return candidates;
}

/** 符文要镶到哪一件装备上：背包里的某一格，或者已经穿在身上的某个部位。 */
export type RuneTarget = { readonly item: ItemId; readonly index: number } | { readonly item: ItemId; readonly slot: EquipSlot };

/** 严格读镶嵌目标：必须是装备，并且只能带背包格序号或装备部位中的恰好一个。 */
export function readRuneTarget(value: unknown): RuneTarget | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { item, index, slot } = value as { item?: unknown; index?: unknown; slot?: unknown };
  if (!isItemId(item) || !ITEMS[item].slot) return null;
  const hasIndex = index !== undefined, hasSlot = slot !== undefined;
  if (hasIndex === hasSlot) return null;
  if (hasIndex)
    return typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < BAG_SIZE
      ? { item, index } : null;
  return isEquipSlot(slot) && ITEMS[item].slot === slot ? { item, slot } : null;
}
