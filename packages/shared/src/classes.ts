import type { AttributePoints } from './attributes';

/** 职业与法力的权威参数，客户端只复用计算和展示。 */
export const CHARACTER_CLASSES = ['adventurer', 'knight', 'mage', 'archer'] as const;
export type CharacterClass = typeof CHARACTER_CLASSES[number];
/** adventurer 是旧存档与协议的稳定 ID，对玩家显示为战士。 */
export const CLASS_NAMES: Record<CharacterClass, string> = { adventurer: '战士', knight: '骑士', mage: '法师', archer: '游侠' };
export function isCharacterClass(value: unknown): value is CharacterClass {
  return typeof value === 'string' && CHARACTER_CLASSES.some(id => id === value);
}
export const MAGE_SPELLS = ['fireBolt', 'frostBolt', 'arcaneShield', 'arcaneBurst', 'manaFlow', 'starfall'] as const;
export type MageSpell = typeof MAGE_SPELLS[number];
export function isMageSpell(value: unknown): value is MageSpell {
  return typeof value === 'string' && (MAGE_SPELLS as readonly string[]).includes(value);
}
export const MAGE = {
  globalCooldownMs: 800, cancelRecoveryMs: 500, range: 10,
  fireDamage: 1.6, frostDamage: 1.1, burstDamage: 1.8, pvpDamage: .8,
  burstRadius: 3, burstTargets: 5, shieldFraction: .3,
  frostMonster: .2, frostPlayer: .15, frostMonsterMs: 3000, frostPlayerMs: 2000,
  combatRegen: 2, idleRegen: 8, manaDropChance: .08,
} as const;
export function maxMana(classId: CharacterClass, level: number, points?: AttributePoints): number {
  return classId === 'mage' ? 100 + 3 * (Math.max(1, Math.min(30, Math.floor(level))) - 1) + 2 * (points?.intelligence ?? 0) : 0;
}
export function readMana(value: unknown, classId: CharacterClass, level: number, points?: AttributePoints): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(maxMana(classId, level, points), value)) : 0;
}
export function frostSpeedFactor(player: boolean, until: number | undefined, now: number): number {
  return (until ?? 0) > now ? 1 - (player ? MAGE.frostPlayer : MAGE.frostMonster) : 1;
}
export interface MageCast {
  id: number;
  skill: 'arcaneBurst' | 'starfall';
  start: number;
  until: number;
  center: { x: number; z: number };
  /** 读条开始时的法力消耗与初星状态；客户端忽略，服务器完成时沿用。 */
  cost?: number;
  firstStar?: boolean;
}

export const CLASS_INFO = {
  adventurer: { hp: 1, attack: 1, armor: 1, speed: 1, threat: 1, symbol: '⚔', role: '近战爆发 · 锁甲', style: '双手剑、斧和锤。破甲后以重击和旋风斩制敌。', difficulty: '中等' },
  knight: { hp: 1.3, attack: .8, armor: 1.2, speed: .95, threat: 1.6, symbol: '♜', role: '团队守护 · 板甲', style: '单手剑、锤与盾牌。吸引怪物，保护受伤的队友。', difficulty: '中等' },
  mage: { hp: .85, attack: 1, armor: .85, speed: 1, threat: 1, symbol: '✦', role: '元素爆发 · 布甲', style: '法杖与元素魔法。站定获得星穹共鸣，组合冰火法术。', difficulty: '较高' },
  archer: { hp: .85, attack: 1, armor: .85, speed: 1.08, threat: .85, symbol: '➶', role: '机动远攻 · 皮甲', style: '弓、手枪和魔铳。标记猎物，移动射击，用后跃拉开距离。', difficulty: '较高' },
} as const;

export const PASSIVES = {
  adventurer: [
    { name: '乘胜追击', level: 20, text: '攻击破甲目标后移速提高 15%，持续 3 秒，冷却 8 秒。' },
    { name: '嗜血', level: 25, text: '生命低于 40% 时吸血提高 5%，仍受吸血上限限制。' },
  ],
  knight: [
    { name: '坚毅光环', level: 20, text: '自身和 8 米内的队友护甲提高 8%，同名光环不叠加。' },
    { name: '不屈意志', level: 25, text: '受到怪物致命攻击时保留 1 点生命并减伤 50% 两秒，冷却 90 秒，切磋期间无效。' },
  ],
  mage: [
    { name: '冰火交融', level: 20, text: '寒霜弹命中后 4 秒内，自己的灼焰弹对该目标增伤 20%。' },
    { name: '元素精通', level: 25, text: '法术暴击率提高 5%，法术暴击恢复 5 法力，每次施法最多一次。' },
  ],
  archer: [
    { name: '鹰眼', level: 20, text: '弓、手枪和魔铳的射程增加 1 米，暴击率提高 5%。' },
    { name: '游击本能', level: 25, text: '移动时弓伤害提高至 100%，手枪和魔铳提高至 90%。' },
  ],
} as const;
export const MAX_FOCUS = 100;
export function readFocus(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(MAX_FOCUS, Math.round(value))) : MAX_FOCUS;
}
export function professionSpeed(id: CharacterClass, pursuing: boolean, spinning: boolean): number {
  return CLASS_INFO[id].speed * (pursuing ? 1.15 : 1) * (spinning ? .7 : 1);
}
