import { PICKUP_RADIUS } from './constants';
import type { ArmorSlot, Equipment, ItemId } from './items';

/** 套装只覆盖五个防具位；武器和副手不参与计数。 */
export const SET_PIECE_SLOTS = ['head', 'chest', 'hands', 'legs', 'feet'] as const satisfies readonly ArmorSlot[];
export type SetPieceSlot = (typeof SET_PIECE_SLOTS)[number];

export const WARRIOR_TIER_SET_IDS = ['pioneer', 'garrison', 'windstalker', 'breaker', 'oathkeeper', 'dragonspawn'] as const;
/** 法师六套与战士六套同阶同掉率，但走独立的职业掉落池。 */
export const MAGE_TIER_SET_IDS = ['firststar', 'frostwhisper', 'firefly', 'riftweaver', 'moonveil', 'sundrake'] as const;
export const KNIGHT_TIER_SET_IDS = ['squire', 'silverguard', 'bulwark', 'templar', 'dawn', 'dragonvow'] as const;
export const ARCHER_TIER_SET_IDS = ['woodland', 'scout', 'gale', 'shadow', 'falcon', 'dragonfang'] as const;
export const CLASS_SETS = { adventurer: WARRIOR_TIER_SET_IDS, mage: MAGE_TIER_SET_IDS,
  knight: KNIGHT_TIER_SET_IDS, archer: ARCHER_TIER_SET_IDS } as const;
export const TIER_SET_IDS = [...WARRIOR_TIER_SET_IDS, ...MAGE_TIER_SET_IDS, ...KNIGHT_TIER_SET_IDS, ...ARCHER_TIER_SET_IDS] as const;
export const SET_IDS = [...TIER_SET_IDS, 'scavenger'] as const;
export type SetId = (typeof SET_IDS)[number];

export type SetPieceCount = 2 | 3 | 4 | 5;
export const SCAVENGER_ITEMS = [
  'scavenger_head', 'scavenger_chest', 'scavenger_hands', 'scavenger_legs', 'scavenger_feet',
] as const satisfies readonly ItemId[];
export const SCAVENGER_PICKUP_BONUS = 2;
export const SCAVENGER_PICKUPS_PER_REWARD = 6;
export const SCAVENGER_REWARD_SIGILS = 1;
export const SCAVENGER_REWARD_GOLD = 5;
export type SetFxKind =
  | 'ambush'
  | 'block'
  | 'windExtra'
  | 'windHaste'
  | 'breakerSpread'
  | 'oathShield'
  | 'lastStand'
  | 'dragonBlood'
  | 'firstStar'
  | 'frostRing'
  | 'spellEcho'
  | 'riftEcho'
  | 'moonRevive'
  | 'sundrake';

export interface SetEffectDef {
  readonly pieces: SetPieceCount;
  readonly name: string;
  readonly text: string;
}

export interface SetGlowDef {
  /** 基础自发光强度；Ⅰ 阶不发光。 */
  readonly intensity: number;
  /** 发光层数：基础层之外，5 件套再额外加一层。 */
  readonly layers: number;
  readonly color: number;
  readonly particles: number;
  /** 0 无地面环，1 单环，2 双环。 */
  readonly rings: 0 | 1 | 2;
}

export interface EquipmentSetDef {
  readonly id: SetId;
  readonly name: string;
  /** 人物阶级 Ⅰ–Ⅵ；拾荒者是功能套装，用 0 表示无阶级。 */
  readonly tier: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  readonly levelRange: readonly [number, number];
  /** 击杀该等级段普通怪时，任意一件套装的判定概率；命中后五部位等概率。 */
  readonly dropChance: number;
  readonly quality: 'common' | 'fine' | 'rare' | 'legendary';
  readonly description: string;
  readonly color: number;
  readonly glow: SetGlowDef;
  readonly items: Readonly<Record<SetPieceSlot, ItemId>>;
  readonly effects: readonly SetEffectDef[];
}

const slots = (set: SetId): Record<SetPieceSlot, ItemId> => ({
  head: `${set}_head` as ItemId,
  chest: `${set}_chest` as ItemId,
  hands: `${set}_hands` as ItemId,
  legs: `${set}_legs` as ItemId,
  feet: `${set}_feet` as ItemId,
});

const newSuits = [
  ['见习骑士', 0xa8b5bc, '脱战回复 +2/秒', '护甲 +5%', '防御时长 +1 秒'],
  ['白银卫士', 0xb1d7ff, '护甲 +8%', '脱战回复 +2/秒', '圣盾防御额外减伤 5%'],
  ['铁壁骑士', 0x63a0f0, '护甲 +10%', '反甲 +3%', '持盾时近战减伤 8%'],
  ['圣堂守卫', 0xffdb8a, '护甲 +12%', '伤害仇恨 +15%', '圣光冲击伤害 +20%'],
  ['黎明圣盾', 0xffcd57, '护甲 +15%', '脱战回复 +4/秒', '守护誓言和神圣壁垒吸收量 +20%'],
  ['龙誓骑士', 0xf9a53e, '首领减伤 8%', '护甲 +16%', '盾击伤害 +25%'],
  ['林地猎人', 0x91c577, '脱战回复 +1/秒', '专注回复 +1/秒', '强力射击伤害 +10%'],
  ['荒野斥候', 0xe5b370, '护甲 +6%', '移动射击伤害 +5%', '后跃冷却缩短 3 秒'],
  ['游侠之风', 0x50d5ad, '暴击率 +4%', '专注回复 +1/秒', '多重射击额外命中 1 名敌人'],
  ['暗影猎手', 0xb2a2fb, '暴击率 +5%', '暴击伤害 +10%', '疾风连射伤害 +15%'],
  ['苍鹰守望', 0x8bcfea, '护甲 +10%', '标记时长 +2 秒', '猎人印记增伤额外提高 5 个百分点'],
  ['龙牙游侠', 0xff7846, '吸血 +3%', '普攻额外恢复 2 专注', '弓、手枪和魔铳的普通攻击间隔缩短 10%'],
] as const;

function classSuits() {
  const ids = [...KNIGHT_TIER_SET_IDS, ...ARCHER_TIER_SET_IDS];
  const suits = {} as Record<typeof ids[number], EquipmentSetDef>;
  ids.forEach((id, i) => {
    const [name, color, ...bonuses] = newSuits[i]!;
    const n = i % 6;
    suits[id] = { id, name, tier: (n + 1) as EquipmentSetDef['tier'], items: slots(id), color,
      quality: n === 0 ? 'common' : n < 3 ? 'fine' : 'rare',
      levelRange: [Math.max(1, n * 5), n === 5 ? 30 : n * 5 + 4],
      dropChance: [.4, .3, .16, .06, .02, .015][n]!,
      description: name + (i < 6 ? ' · 骑士板甲' : ' · 游侠皮甲'),
      glow: { intensity: n * .075, layers: Math.ceil(n / 2), color, particles: n * 2, rings: n > 3 ? 2 : n > 1 ? 1 : 0 },
      effects: ([2, 4, 5] as const).map((pieces, index) => ({ pieces, name: name + [' · 初显', ' · 共鸣', ' · 觉醒'][index], text: bonuses[index]! })),
    };
  });
  return suits;
}

export const EQUIPMENT_SETS: Readonly<Record<SetId, EquipmentSetDef>> = {
  ...classSuits(),
  pioneer: {
    id: 'pioneer', name: '拓荒者', tier: 1, levelRange: [1, 4], dropChance: 0.4, quality: 'common',
    description: '为新旅人准备的轻便装束，强调恢复与第一次出手的时机。',
    color: 0xd8c7a4,
    glow: { intensity: 0, layers: 0, color: 0xd8c7a4, particles: 0, rings: 0 },
    items: slots('pioneer'),
    effects: [
      { pieces: 2, name: '旅途休整', text: '脱战回复速度 +1.5/秒。' },
      { pieces: 4, name: '野外经验', text: '治疗药水、绷带和口粮的恢复效果 +20%。' },
      { pieces: 5, name: '拓荒一击', text: '脱战满 5 秒后的下一次普攻伤害 +25%，攻击后消耗，12 秒冷却。' },
    ],
  },
  garrison: {
    id: 'garrison', name: '守备军', tier: 2, levelRange: [5, 9], dropChance: 0.3, quality: 'fine',
    description: '旧哨站守军的制式护甲，以双手格挡稳定防线。',
    color: 0x9aa7b3,
    glow: { intensity: 0.08, layers: 1, color: 0x9fb6c8, particles: 0, rings: 1 },
    items: slots('garrison'),
    effects: [
      { pieces: 2, name: '列阵', text: '护甲 +8%。' },
      { pieces: 4, name: '双手格挡', text: '装备双手近战武器时，受到的近战伤害 -6%。' },
      { pieces: 5, name: '盾墙', text: '每 30 秒自动格挡一次攻击，减免 50% 最终伤害；首领震地与吐息不可格挡，PvP 为 35%、45 秒冷却。' },
    ],
  },
  windstalker: {
    id: 'windstalker', name: '猎风者', tier: 3, levelRange: [10, 14], dropChance: 0.16, quality: 'fine',
    description: '猎手在裂隙边缘总结出的轻甲，奖励翻滚后的连续进攻。',
    color: 0x79bfa7,
    glow: { intensity: 0.14, layers: 2, color: 0x74d9c0, particles: 4, rings: 1 },
    items: slots('windstalker'),
    effects: [
      { pieces: 2, name: '追风', text: '暴击率 +4%。' },
      { pieces: 4, name: '翻滚节奏', text: '闪避翻滚后 3 秒内攻击间隔 -10%。' },
      { pieces: 5, name: '疾风连斩', text: '近战暴击时 30% 概率追加一次 50% 伤害斩击，1.5 秒冷却；追加伤害不暴击、不触发吸血、反甲和词条。PvP 为 35%、2 秒冷却。' },
    ],
  },
  breaker: {
    id: 'breaker', name: '破军者', tier: 4, levelRange: [15, 19], dropChance: 0.06, quality: 'rare',
    description: '从裂隙战场回收的重甲，专门撕开已经破碎的防线。',
    color: 0xd07a45,
    glow: { intensity: 0.2, layers: 3, color: 0xff7545, particles: 8, rings: 1 },
    items: slots('breaker'),
    effects: [
      { pieces: 2, name: '乘隙', text: '对破甲目标造成的伤害 +8%。' },
      { pieces: 4, name: '裂甲', text: '破甲打击的破甲持续时间 +2 秒。' },
      { pieces: 5, name: '碎甲连锁', text: '对破甲目标造成伤害时，25% 概率让 4 米内另一个敌人破甲 3 秒，6 秒冷却；切磋中不扩散。' },
    ],
  },
  oathkeeper: {
    id: 'oathkeeper', name: '守誓者', tier: 5, levelRange: [20, 24], dropChance: 0.02, quality: 'rare',
    description: '守桥者留下的誓约重甲，在濒死时替佩戴者承受一次命运。',
    color: 0xd8b25f,
    glow: { intensity: 0.28, layers: 4, color: 0xffd76a, particles: 12, rings: 2 },
    items: slots('oathkeeper'),
    effects: [
      { pieces: 2, name: '守桥誓约', text: '受到首领和精锐的伤害 -8%。' },
      { pieces: 4, name: '誓约护盾', text: '每 12 秒获得可吸收 6% 最大生命的护盾，持续 10 秒，不叠加。' },
      { pieces: 5, name: '不屈誓约', text: '受到致命伤害时免疫本次伤害，生命恢复到 15%，并获得 2 秒 30% 减伤；90 秒冷却。只对 PvE 生效，切磋和 PvP 不触发。' },
    ],
  },
  dragonspawn: {
    id: 'dragonspawn', name: '龙裔', tier: 6, levelRange: [25, 30], dropChance: 0.015, quality: 'rare',
    description: '以巨龙余烬锻造的鳞甲，生命越低，龙血越沸腾。',
    color: 0xa83b36,
    glow: { intensity: 0.38, layers: 5, color: 0xff3d32, particles: 18, rings: 2 },
    items: slots('dragonspawn'),
    effects: [
      { pieces: 2, name: '龙血', text: '吸血 +3%。' },
      { pieces: 4, name: '逆鳞', text: '反甲伤害 +50%，反甲造成的破甲 +1 秒。' },
      { pieces: 5, name: '龙血觉醒', text: '生命低于 35% 时进入 6 秒龙血：吸血 +8%、反甲 +100%、攻击间隔 -10%；60 秒冷却。PvP 效果减半，切磋不触发。' },
    ],
  },
  firststar: {
    id: 'firststar', name: '初星', tier: 1, levelRange: [1, 4], dropChance: 0.4, quality: 'common',
    description: '第一次握住星火的学徒法衣，强调脱战后的重新开怪。',
    color: 0xd9d2b8,
    glow: { intensity: 0, layers: 0, color: 0xd9d2b8, particles: 0, rings: 0 },
    items: slots('firststar'),
    effects: [
      { pieces: 2, name: '星息', text: '法力回复 +2/秒。' },
      { pieces: 4, name: '星辉药剂', text: '法力药水的恢复量 +20%。' },
      { pieces: 5, name: '初焰', text: '脱战满 5 秒后的下一发攻击法术伤害 +25%，命中后回复 10 法力；施放时消耗，12 秒冷却。' },
    ],
  },
  frostwhisper: {
    id: 'frostwhisper', name: '霜语', tier: 2, levelRange: [5, 9], dropChance: 0.3, quality: 'fine',
    description: '把寒霜的低语缝进布纹，用减速把敌人留在射程里。',
    color: 0x75c7e8,
    glow: { intensity: 0.08, layers: 1, color: 0x9fe7ff, particles: 0, rings: 1 },
    items: slots('frostwhisper'),
    effects: [
      { pieces: 2, name: '霜织', text: '护甲 +10%。' },
      { pieces: 4, name: '寒霜回响', text: '寒霜弹的减速持续时间 +1 秒，命中后回复 8 法力。' },
      { pieces: 5, name: '霜环', text: '寒霜弹命中时，对目标 3 米内最多 3 个其他敌人施加 1.5 秒寒霜减速，8 秒冷却；PvP 为 1 秒。' },
    ],
  },
  firefly: {
    id: 'firefly', name: '流萤', tier: 3, levelRange: [10, 14], dropChance: 0.16, quality: 'fine',
    description: '法术暴击时，指尖会再亮一次像萤火一样的回响。',
    color: 0x6fd6c4,
    glow: { intensity: 0.14, layers: 2, color: 0x9af7d6, particles: 4, rings: 1 },
    items: slots('firefly'),
    effects: [
      { pieces: 2, name: '萤火', text: '法术暴击率 +5%。' },
      { pieces: 4, name: '流萤之芒', text: '法术暴击伤害 +15%。' },
      { pieces: 5, name: '流萤回响', text: '攻击法术暴击时 30% 概率追加一次 40% 伤害的同名回响，1.5 秒冷却；每次施法最多一次，回响不暴击、不触发吸血、反甲和词条。PvP 为 25%、2 秒冷却。' },
    ],
  },
  riftweaver: {
    id: 'riftweaver', name: '裂界', tier: 4, levelRange: [15, 19], dropChance: 0.06, quality: 'rare',
    description: '奥术爆破撕开短暂裂隙时留下的织物，把范围内的敌人一起吞进去。',
    color: 0x9b78d6,
    glow: { intensity: 0.2, layers: 3, color: 0xc084ff, particles: 8, rings: 1 },
    items: slots('riftweaver'),
    effects: [
      { pieces: 2, name: '裂界', text: '奥术爆破伤害 +10%。' },
      { pieces: 4, name: '扩界', text: '奥术爆破半径 +0.5 米，目标上限 +1。' },
      { pieces: 5, name: '裂界回响', text: '奥术爆破命中至少 2 个敌人时，对每个命中目标追加其承受主伤害 25% 的伤害；每次爆破最多一次，追加伤害不暴击、不触发吸血、反甲和词条。PvP 为 20%。' },
    ],
  },
  moonveil: {
    id: 'moonveil', name: '月幕', tier: 5, levelRange: [20, 24], dropChance: 0.02, quality: 'rare',
    description: '月色一样的护幕，用法力代替生命承受一次命运。',
    color: 0x9fb8e8,
    glow: { intensity: 0.28, layers: 4, color: 0xcfe1ff, particles: 12, rings: 2 },
    items: slots('moonveil'),
    effects: [
      { pieces: 2, name: '月幕', text: '护甲 +12%。' },
      { pieces: 4, name: '月之护盾', text: '奥术护盾的吸收量 +8% 最大生命，持续时间 +1 秒。' },
      { pieces: 5, name: '月幕回生', text: '受到致命伤害时，若法力 ≥30，消耗 30 法力，免疫本次伤害并恢复到 20% 最大生命；90 秒冷却。只对 PvE 生效，切磋和 PvP 不触发。' },
    ],
  },
  sundrake: {
    id: 'sundrake', name: '曜龙', tier: 6, levelRange: [25, 30], dropChance: 0.015, quality: 'rare',
    description: '以曜龙鳞光浸染的终局法衣，生命越低，法术越亮。',
    color: 0xd25b3f,
    glow: { intensity: 0.38, layers: 5, color: 0xffb45e, particles: 18, rings: 2 },
    items: slots('sundrake'),
    effects: [
      { pieces: 2, name: '曜龙鳞光', text: '法术伤害 +6%。' },
      { pieces: 4, name: '低焰', text: '生命低于 50% 时，法术伤害 +8%。' },
      { pieces: 5, name: '曜龙觉醒', text: '受到伤害后仍存活且生命低于 35% 时，进入 6 秒曜龙：法术伤害 +20%、法力消耗 -50%、法术暴击率 +10%；60 秒冷却。PvP 效果减半，切磋不触发。' },
    ],
  },
  scavenger: {
    id: 'scavenger', name: '拾荒者', tier: 0, levelRange: [25, 25], dropChance: 0, quality: 'fine',
    description: '收集战场遗留物资的布皮混搭防具。', color: 0x8c9b74,
    glow: { intensity: 0, layers: 0, color: 0x8c9b74, particles: 0, rings: 0 },
    items: slots('scavenger'),
    effects: [
      { pieces: 3, name: '捡漏', text: '拾取半径 +2 米（1.2 → 3.2 米）；仍需视线可达。' },
      { pieces: 5, name: '破烂换饷', text: '每拾取 6 次普通掉落，获得 1 枚战技徽记和 5 金币。' },
    ],
  },
};

const ITEM_TO_SET = new Map<ItemId, SetId>();
for (const id of SET_IDS) {
  for (const slot of SET_PIECE_SLOTS) ITEM_TO_SET.set(EQUIPMENT_SETS[id].items[slot], id);
}

export type SetCounts = Readonly<Record<SetId, number>>;

export function emptySetCounts(): Record<SetId, number> {
  const counts = {} as Record<SetId, number>;
  for (const id of SET_IDS) counts[id] = 0;
  return counts;
}

export function setForItem(item: ItemId | undefined): SetId | undefined {
  return item ? ITEM_TO_SET.get(item) : undefined;
}

/** 只统计五个防具位，混搭时每套分别计数。 */
export function setCounts(gear: Equipment): Record<SetId, number> {
  const counts = emptySetCounts();
  for (const slot of SET_PIECE_SLOTS) {
    const id = setForItem(gear[slot]);
    if (id) counts[id]++;
  }
  return counts;
}

export function activeSetBonuses(gear: Equipment): { set: SetId; pieces: SetPieceCount }[] {
  const counts = setCounts(gear), active: { set: SetId; pieces: SetPieceCount }[] = [];
  for (const id of SET_IDS) {
    for (const effect of EQUIPMENT_SETS[id].effects) if (counts[id] >= effect.pieces) active.push({ set: id, pieces: effect.pieces });
  }
  return active;
}

export const setOf = setForItem;
export function setPieces(gear: Equipment, id: SetId): number { return setCounts(gear)[id]; }
export function setInfoFor(item: ItemId, gear: Equipment) {
  const id = setForItem(item);
  if (!id) return null;
  const def = EQUIPMENT_SETS[id], pieces = setPieces(gear, id);
  return { id, name: def.name, pieces, total: 5,
    bonuses: def.effects.map(effect => ({ pieces: effect.pieces, name: effect.name,
      description: effect.text, active: pieces >= effect.pieces })) };
}

export function pickupRadiusFor(gear: Equipment): number {
  return PICKUP_RADIUS + (setPieces(gear, 'scavenger') >= 3 ? SCAVENGER_PICKUP_BONUS : 0);
}

export function creditScavengerPickup(gear: Equipment, count: number): { count: number; reward: boolean } {
  if (setPieces(gear, 'scavenger') < 5) return { count, reward: false };
  const next = (count || 0) + 1;
  return next >= SCAVENGER_PICKUPS_PER_REWARD ? { count: 0, reward: true } : { count: next, reward: false };
}

/** 只返回能直接并入 combatStats 的被动；触发式效果由服务器维护。 */
export interface MageSetBonuses {
  /** 攻击法术的加算增伤，例如 0.06 表示 +6%。 */
  spellPower: number;
  /** 只作用于法术的额外暴击率。 */
  spellCritRate: number;
  /** 只作用于法术的额外暴击伤害倍率。 */
  spellCritDamage: number;
  /** 每秒额外法力回复。 */
  manaRegen: number;
  /** 法力药水恢复量倍率加成，例如 0.2 表示 +20%。 */
  manaPotionBonus: number;
  /** 只作用于奥术爆破的加算增伤。 */
  burstPower: number;
}

export function emptyMageSetBonuses(): MageSetBonuses {
  return { spellPower: 0, spellCritRate: 0, spellCritDamage: 0, manaRegen: 0, manaPotionBonus: 0, burstPower: 0 };
}

export function setStatBonuses(gear: Equipment): {
  armorMultiplier: number; regen: number; critRate: number; lifesteal: number; thornsMultiplier: number;
  mage: MageSetBonuses;
} {
  const counts = setCounts(gear);
  let armorMultiplier = 1, regen = 0, critRate = 0, lifesteal = 0, thornsMultiplier = 1;
  const mage = emptyMageSetBonuses();
  if (counts.squire >= 2) regen += 2;
  if (counts.squire >= 4) armorMultiplier *= 1.05;
  if (counts.silverguard >= 2) armorMultiplier *= 1.08;
  if (counts.silverguard >= 4) regen += 2;
  if (counts.bulwark >= 2) armorMultiplier *= 1.1;
  if (counts.templar >= 2) armorMultiplier *= 1.12;
  if (counts.dawn >= 2) armorMultiplier *= 1.15;
  if (counts.dawn >= 4) regen += 4;
  if (counts.dragonvow >= 4) armorMultiplier *= 1.16;
  if (counts.woodland >= 2) regen += 1;
  if (counts.scout >= 2) armorMultiplier *= 1.06;
  if (counts.gale >= 2) critRate += .04;
  if (counts.shadow >= 2) critRate += .05;
  if (counts.falcon >= 2) armorMultiplier *= 1.1;
  if (counts.dragonfang >= 2) lifesteal += .03;
  if (counts.pioneer >= 2) regen += 1.5;
  if (counts.garrison >= 2) armorMultiplier *= 1.08;
  if (counts.windstalker >= 2) critRate += 0.04;
  if (counts.dragonspawn >= 2) lifesteal += 0.03;
  if (counts.dragonspawn >= 4) thornsMultiplier *= 1.5;
  if (counts.firststar >= 2) mage.manaRegen += 2;
  if (counts.firststar >= 4) mage.manaPotionBonus += 0.2;
  if (counts.frostwhisper >= 2) armorMultiplier *= 1.1;
  if (counts.firefly >= 2) mage.spellCritRate += 0.05;
  if (counts.firefly >= 4) mage.spellCritDamage += 0.15;
  if (counts.riftweaver >= 2) mage.burstPower += 0.1;
  if (counts.moonveil >= 2) armorMultiplier *= 1.12;
  if (counts.sundrake >= 2) mage.spellPower += 0.06;
  return { armorMultiplier, regen, critRate, lifesteal, thornsMultiplier, mage };
}

export interface SetTooltipLine {
  readonly set: SetId;
  readonly name: string;
  readonly pieces: number;
  readonly total: 5;
  readonly text: string;
  readonly active: boolean;
  readonly kind: 'header' | 'effect';
}

/** 提示框按套装分组；同一套的 2/4/5 件效果逐条给出，未达到的也能看到。 */
export function setTooltipLines(gear: Equipment): SetTooltipLine[] {
  const counts = setCounts(gear), lines: SetTooltipLine[] = [];
  for (const id of SET_IDS) {
    const count = counts[id];
    if (count <= 0) continue;
    const def = EQUIPMENT_SETS[id];
    lines.push({ set: id, name: def.name, pieces: count, total: 5, text: `${def.name} ${count}/5`, active: count >= 5, kind: 'header' });
    for (const effect of def.effects) {
      lines.push({ set: id, name: effect.name, pieces: effect.pieces, total: 5, text: effect.text,
        active: count >= effect.pieces, kind: 'effect' });
    }
  }
  return lines;
}
