import { CLASS_INFO, MAGE_SPELLS } from './classes';
import type { CharacterClass } from './classes';
import type { AttributePoints } from './attributes';
import { PLAYER_MAX_HP } from './constants';
import type { Point } from './pathfinding';
import { TAUNT_MS } from './threat';

export const MAX_LEVEL = 30;
export const MAX_TOTAL_XP = 95_700;
export const CHARGED_STRIKE_DAMAGE_MULTIPLIER = 1.6;
export const GUARD_DAMAGE_MULTIPLIER = 0.65;
export const BATTLE_FURY_DAMAGE_MULTIPLIER = 1.25;
export const BATTLE_FURY_INTERVAL_MULTIPLIER = 0.8;

export function xpForNextLevel(level: number): number {
  const current = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  return current >= MAX_LEVEL ? 0 : 500 + 200 * (current - 1);
}

export function totalXpForLevel(level: number): number {
  const target = Math.max(1, Math.min(MAX_LEVEL, Math.floor(level)));
  let total = 0;
  for (let current = 1; current < target; current++) total += xpForNextLevel(current);
  return total;
}

export function sanitizeXp(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value)
    ? Math.max(0, Math.min(MAX_TOTAL_XP, value))
    : 0;
}

export function levelForXp(value: number): number {
  const xp = sanitizeXp(value);
  for (let level = MAX_LEVEL; level > 1; level--) {
    if (xp >= totalXpForLevel(level)) return level;
  }
  return 1;
}

export function levelMultiplier(level: number): number {
  return 1 + 0.018 * (Math.max(1, Math.min(MAX_LEVEL, Math.floor(level))) - 1);
}

export function playerMaxHp(level: number, classId: CharacterClass = 'adventurer', points?: AttributePoints): number {
  return Math.round(PLAYER_MAX_HP * levelMultiplier(level) * CLASS_INFO[classId].hp) + 2 * (points?.strength ?? 0);
}

export function levelDamage(damage: number, level: number): number {
  return Math.max(1, Math.round(damage * levelMultiplier(level)));
}

export const CLASS_SKILLS = {
  adventurer: ['chargedStrike', 'repel', 'guard', 'armorBreak', 'battleFury', 'whirlwind'],
  knight: ['shieldBash', 'taunt', 'holyGuard', 'holyShock', 'pledge', 'bastion'],
  mage: ['fireBolt', 'frostBolt', 'arcaneShield', 'manaFlow', 'arcaneBurst', 'starfall'],
  archer: ['powerShot', 'mark', 'backstep', 'multiShot', 'flurry', 'arrowRain'],
} as const satisfies Record<CharacterClass, readonly string[]>;
export const SKILL_IDS = [...CLASS_SKILLS.adventurer, ...CLASS_SKILLS.knight,
  ...MAGE_SPELLS, ...CLASS_SKILLS.archer, 'dodge', 'jump'] as const;
export type SkillId = (typeof SKILL_IDS)[number];

export interface SkillDefinition {
  readonly name: string;
  readonly level: number;
  readonly cost: number;
  readonly manaCost?: number;
  readonly focusCost?: number;
  readonly castMs?: number;
  readonly cooldownMs: number;
  readonly durationMs: number;
}

export const SKILLS: Readonly<Record<SkillId, SkillDefinition>> = {
  fireBolt: { name: '灼焰弹', level: 1, cost: 0, manaCost: 15, cooldownMs: 6000, durationMs: 0 },
  frostBolt: { name: '寒霜弹', level: 5, cost: 0, manaCost: 20, cooldownMs: 10000, durationMs: 0 },
  arcaneShield: { name: '奥术护盾', level: 8, cost: 0, manaCost: 25, cooldownMs: 24000, durationMs: 5000 },
  arcaneBurst: { name: '奥术爆破', level: 15, cost: 0, manaCost: 35, castMs: 1200, cooldownMs: 18000, durationMs: 0 },
  chargedStrike: { name: '蓄力重击', level: 1, cost: 0, cooldownMs: 8_000, durationMs: 5_000 },
  guard: { name: '坚守', level: 8, cost: 0, cooldownMs: 24_000, durationMs: 5_000 },
  battleFury: { name: '战意爆发', level: 15, cost: 0, cooldownMs: 30_000, durationMs: 6_000 },
  dodge: { name: '闪避翻滚', level: 1, cost: 0, cooldownMs: 1_000, durationMs: 450 },
  jump: { name: '跳跃', level: 1, cost: 0, cooldownMs: 1_000, durationMs: 800 },
  armorBreak: { name: '破甲打击', level: 10, cost: 0, cooldownMs: 12_000, durationMs: 5_000 },
  repel: { name: '震退', level: 5, cost: 0, cooldownMs: 18_000, durationMs: 300 },
  whirlwind: { name: '旋风斩', level: 30, cost: 1, cooldownMs: 35000, durationMs: 1500 },
  shieldBash: { name: '盾击', level: 1, cost: 0, cooldownMs: 5000, durationMs: 1000 },
  holyGuard: { name: '圣盾防御', level: 8, cost: 0, cooldownMs: 24000, durationMs: 5000 },
  holyShock: { name: '圣光冲击', level: 10, cost: 0, cooldownMs: 12000, durationMs: 0 },
  pledge: { name: '守护誓言', level: 15, cost: 0, cooldownMs: 18000, durationMs: 5000 },
  bastion: { name: '神圣壁垒', level: 30, cost: 1, cooldownMs: 60000, durationMs: 8000 },
  manaFlow: { name: '魔力回流', level: 10, cost: 0, manaCost: 0, cooldownMs: 35000, durationMs: 5000 },
  starfall: { name: '星辰陨落', level: 30, cost: 0, manaCost: 50, castMs: 1800, cooldownMs: 45000, durationMs: 0 },
  powerShot: { name: '强力射击', level: 1, cost: 0, focusCost: 15, cooldownMs: 5000, durationMs: 0 },
  mark: { name: '猎人印记', level: 5, cost: 0, cooldownMs: 18000, durationMs: 8000 },
  backstep: { name: '后跃', level: 8, cost: 0, cooldownMs: 12000, durationMs: 400 },
  multiShot: { name: '多重射击', level: 10, cost: 0, focusCost: 25, cooldownMs: 10000, durationMs: 0 },
  flurry: { name: '疾风连射', level: 15, cost: 0, focusCost: 30, cooldownMs: 25000, durationMs: 1200 },
  arrowRain: { name: '箭雨', level: 30, cost: 0, focusCost: 45, cooldownMs: 45000, durationMs: 3000 },
  taunt: { name: '群体嘲讽', level: 5, cost: 0, cooldownMs: 15000, durationMs: TAUNT_MS },
};

export const JUMP_HEIGHT = 2.2;
export const JUMP_DISTANCE = 6;
export const RUNNING_JUMP_DISTANCE = JUMP_DISTANCE;
export const JUMP_AIRBORNE_FROM_MS = 100;
export const JUMP_AIRBORNE_UNTIL_MS = 650;
/** 本人等待网络确认时在预览落点额外停留的时间，避免短暂回拉。 */
export const JUMP_REPLY_GRACE_MS = 400;

/** 客户端预览与服务端落点共用逐段阻挡检查，跳跃不能穿过墙或河岸。 */
export function straightMotionDestination(
  from: Point, direction: Point, distance: number,
  lineOfSight: (fromX: number, fromZ: number, toX: number, toZ: number) => boolean,
  blocked?: (point: Point) => boolean,
): Point {
  const length = Math.hypot(direction.x, direction.z);
  let point = { x: from.x, z: from.z };
  if (length < .001) return point;
  const steps = Math.ceil(distance / .15);
  for (let i = 1; i <= steps; i++) {
    const step = Math.min(i * .15, distance);
    const next = { x: from.x + direction.x / length * step, z: from.z + direction.z / length * step };
    if (!lineOfSight(from.x, from.z, next.x, next.z) || blocked?.(next)) break;
    point = next;
  }
  return point;
}

export const SKILL_DESCRIPTIONS: Record<SkillId, string> = {
  fireBolt: '使用法杖造成 160% 法术伤害，消耗 15 法力。',
  frostBolt: '造成 110% 法术伤害并短暂减速，巨龙免疫减速。消耗 20 法力。',
  arcaneShield: '吸收相当于最大生命 30% 的伤害，持续 5 秒。消耗 25 法力。',
  arcaneBurst: '站定读条 1.2 秒，在目标原位置爆破，对 3 米内最多 5 个敌人造成 180% 法术伤害。消耗 35 法力。',
  chargedStrike: '5 秒内的下一击伤害提高 60%。', guard: '5 秒内受到的伤害降低 35%。',
  battleFury: '6 秒内伤害提高 25%，攻击间隔缩短 20%。',
  dodge: '向面朝方向翻滚最多 3 米，前 0.25 秒免疫伤害。',
  jump: `最高跃起 ${JUMP_HEIGHT} 米，沿面朝或跑动方向前进最多 ${JUMP_DISTANCE} 米。腾空时可躲避近战与巨龙震地。`,
  armorBreak: '5 秒内下一次近战命中破甲 6 秒：玩家护甲降低 35%，怪物受到伤害增加 15%。',
  repel: '近距离攻击当前目标，造成 80% 伤害并推开最多 3 米；巨龙免疫位移。',
  taunt: '吸引周围 6 米内最多 5 只普通怪或精锐，持续 3 秒。巨龙和玩家免疫。',
  whirlwind: '1.5 秒内横扫 3 次，每次对 3 米内最多 5 人造成 75% 伤害。期间移速为 70%。',
  shieldBash: '需要盾牌。造成 120% 伤害，普通怪眩晕 1 秒。',
  holyGuard: '需要盾牌。5 秒内减伤 45%。',
  holyShock: '对 4 米内最多 5 名敌人造成 130% 伤害，并产生额外仇恨。',
  pledge: '保护 8 米内生命比例最低的队友 5 秒，护盾为其最大生命的 20%。无队友时保护自己。',
  bastion: '自身与 8 米内队友获得最大生命 25% 的护盾，持续 8 秒。',
  manaFlow: '5 秒内累计恢复最大法力的 25%。',
  starfall: '消耗 50 法力，站定读条 1.8 秒，对落点周围 5 米内最多 6 人造成 250% 伤害。',
  powerShot: '造成 150% 远程伤害。',
  mark: '标记目标 8 秒，自己对其伤害提高 15%。只能标记一个目标。',
  backstep: '向后跃出最多 4 米，解除减速，不提供免伤。',
  multiShot: '攻击射程内最多 3 名敌人，各造成 110% 伤害。',
  flurry: '1.2 秒内对同一目标连续攻击 3 次，每次 75% 伤害。',
  arrowRain: '3 秒内落下 4 波箭雨，每波对落点 4 米内最多 6 人造成 55% 伤害。',
};
export const DODGE_DISTANCE = 3;
export const DODGE_IMMUNITY_MS = 250;
export const ARMOR_BREAK_MS = 6_000;
export const ARMOR_BREAK_MULTIPLIER = 0.65;
export const ARMOR_BREAK_MONSTER_MULTIPLIER = 1.15;
export const REPEL_RANGE = 2.8;
export const REPEL_DISTANCE = 3;
export const REPEL_DAMAGE_MULTIPLIER = 0.8;
export type SkillEffectId = SkillId | 'pursuit' | 'stunned' | 'armorBroken' | 'frostSlow';
export function isRangerShot(skill: SkillId): boolean {
  return skill === 'powerShot' || skill === 'multiShot' || skill === 'flurry' || skill === 'arrowRain';
}

export type SkillErrorReason = 'ammo' | 'reloading' | 'locked' | 'cooldown' | 'missingItem' | 'dead' | 'busy' | 'target' | 'weapon' | 'blocked' | 'range' | 'obstructed' | 'class' | 'focus' | 'mana' | 'manaFull' | 'moving';
export type SkillBusyReason = 'saving' | 'delayed' | 'motion' | 'casting' | 'item' | 'interaction';

export interface CombatMotion {
  skill: 'dodge' | 'repel' | 'jump' | 'backstep';
  from: { x: number; z: number };
  to: { x: number; z: number };
  start: number;
  until: number;
}

/** 两端使用相同的短距离位移曲线，避免服务端技能移动和本地预测相互纠正。 */
export function sampleCombatMotion(motion: CombatMotion, now: number): { x: number; z: number } {
  const t = Math.max(0, Math.min(1, (now - motion.start) / (motion.until - motion.start)));
  return { x: motion.from.x + (motion.to.x - motion.from.x) * t, z: motion.from.z + (motion.to.z - motion.from.z) * t };
}

export function isSkillId(value: unknown): value is SkillId {
  return typeof value === 'string' && SKILL_IDS.some((id) => id === value);
}

export interface ActiveEffect {
  amount?: number;
  id: SkillEffectId;
  until: number;
}

export interface SkillState {
  spellReadyAt?: number;
  cooldowns: Partial<Record<SkillId, number>>;
  effects: ActiveEffect[];
}

export function skillForClass(classId: CharacterClass, skill: SkillId): boolean {
  return skill === 'jump' || skill === 'dodge' || CLASS_SKILLS[classId].some(id => id === skill);
}
