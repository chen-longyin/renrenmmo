import { maxMana } from './classes';
import type { CharacterClass } from './classes';
import { isGem, type GemId } from './items';
import { MAX_LEVEL, playerMaxHp } from './progression';

export const ATTRIBUTE_KEYS = ['strength', 'dexterity', 'intelligence'] as const;
export type AttributeKey = typeof ATTRIBUTE_KEYS[number];
export type AttributePoints = Record<AttributeKey, number>;
export interface AttributeAllocation extends AttributePoints {
  revision: number;
}
export const BASE_ATTRIBUTES: Record<CharacterClass, Readonly<AttributePoints>> = {
  adventurer: { strength: 15, dexterity: 7, intelligence: 7 },
  knight: { strength: 11, dexterity: 11, intelligence: 7 },
  mage: { strength: 7, dexterity: 7, intelligence: 15 },
  archer: { strength: 7, dexterity: 15, intelligence: 7 },
};
export const MAX_DEXTERITY = 27;
export const ACCURACY_PER_DEXTERITY = 6;
export const EMPTY_ALLOCATION: Readonly<AttributeAllocation> = {
  strength: 0, dexterity: 0, intelligence: 0, revision: 0,
};

export interface AddAttributes {
  t: 'addAttributes';
  requestId: number;
  revision: number;
  /** 核对预览时的主手宝石，省略表示空孔。 */
  expectedGem?: GemId;
  /** 仅核对预览，不能作为结算依据。省略等同于三项加成都为零。 */
  expectedEquipment?: AttributePoints;
  increase: AttributePoints;
}

export function attributeCount(points: AttributePoints): number {
  return points.strength + points.dexterity + points.intelligence;
}

export function sumAttributes(a: AttributePoints, b: AttributePoints): AttributePoints {
  return { strength: a.strength + b.strength, dexterity: a.dexterity + b.dexterity,
    intelligence: a.intelligence + b.intelligence };
}

export function attributeAccuracy(classId: CharacterClass, points: AttributePoints): number {
  return (BASE_ATTRIBUTES[classId].dexterity + points.dexterity) * ACCURACY_PER_DEXTERITY;
}

export function equipmentDexterity(classId: CharacterClass, points: AttributePoints, bonus: number): number {
  return Math.max(0, Math.min(bonus, MAX_DEXTERITY - BASE_ATTRIBUTES[classId].dexterity - points.dexterity));
}

/** 初始力量和智慧已经计入各职业原有的等级成长曲线。 */
export function attributeStats(classId: CharacterClass, level: number, points: AttributePoints, equipment?: AttributePoints) {
  if (equipment) equipment = { ...equipment, dexterity: equipmentDexterity(classId, points, equipment.dexterity) };
  const active = equipment ? sumAttributes(points, equipment) : points;
  const total = sumAttributes(BASE_ATTRIBUTES[classId], active);
  return {
    ...(equipment && { equipment }), total, remaining: level - 1 - attributeCount(points),
    maxHp: playerMaxHp(level, classId, active), maxMana: maxMana(classId, level, active),
    accuracy: attributeAccuracy(classId, active),
  };
}
export type AttributeState = ReturnType<typeof attributeStats> & {
  t: 'attributeState'; classId: CharacterClass; level: number; allocation: AttributeAllocation; requestId?: number;
  weaponGem?: GemId;
};

function validPoints(value: unknown): value is AttributePoints {
  if (!value || typeof value !== 'object') return false;
  const points = value as AttributePoints;
  return ATTRIBUTE_KEYS.every(key => Number.isSafeInteger(points[key]) && points[key] >= 0 && points[key] < MAX_LEVEL);
}

export function readAddAttributes(m: Record<string, unknown>): AddAttributes | null {
  if (Object.keys(m).length !== 4 + Number(m.expectedGem !== undefined) + Number(m.expectedEquipment !== undefined) ||
    (m.expectedGem !== undefined && !isGem(m.expectedGem)) ||
    (m.expectedEquipment !== undefined && (!validPoints(m.expectedEquipment) || Object.keys(m.expectedEquipment).length !== 3)) ||
    !Number.isSafeInteger(m.requestId) || (m.requestId as number) < 1 ||
    !Number.isSafeInteger(m.revision) || (m.revision as number) < 0 || (m.revision as number) >= MAX_LEVEL ||
    !validPoints(m.increase) || Object.keys(m.increase).length !== 3 ||
    attributeCount(m.increase) < 1 || attributeCount(m.increase) >= MAX_LEVEL) return null;
  return { t: 'addAttributes', requestId: m.requestId as number, revision: m.revision as number,
    ...(m.expectedGem && { expectedGem: m.expectedGem }),
    ...(m.expectedEquipment && { expectedEquipment: m.expectedEquipment }), increase: m.increase };
}

/** 客户端预览与服务端校验复用同一规则。存档异常不能清零重发。 */
export function allocationProblem(role: CharacterClass, level: number, points: AttributePoints): string | undefined {
  if (!validPoints(points) || attributeCount(points) > level - 1) return '可分配属性点不足。';
  if (role !== 'mage' && points.intelligence) return '当前职业不使用法力，无法增加智慧。';
  if (BASE_ATTRIBUTES[role].dexterity + points.dexterity > MAX_DEXTERITY) return '已达到当前版本敏捷上限。';
}

export function attributeIncreaseProblem(role: CharacterClass, level: number, current: AttributeAllocation,
  increase: AttributePoints): string | undefined {
  if (!validPoints(increase) || !attributeCount(increase)) return '请选择需要增加的属性。';
  return allocationProblem(role, level, sumAttributes(current, increase));
}

/** 返回百分数，半个百分点对应 6 命中值。仅用于对怪物的普通攻击。 */
export function monsterHitPercent(accuracy: number, level: number, kind: 'regular' | 'elite' | 'dragon'): number {
  const required = 7 + Math.floor((level - 1) / 2) + (kind === 'dragon' ? 6 : kind === 'elite' ? 4 : 0);
  return Math.max(90, 100 - Math.max(0, required - accuracy / ACCURACY_PER_DEXTERITY) * .5);
}
