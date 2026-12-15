import { professionSpeed, MAX_FOCUS, SKILLS, attackProfile, isRangerWeapon, isPistol, MOVING_PISTOL_DAMAGE_MULTIPLIER, SPARK_PVP_MULTIPLIER, isTwoHandedMelee, ITEMS, levelDamage } from '@mmo/shared';
import type { Point, SkillErrorReason, SkillId, SetCounts } from '@mmo/shared';
import type { Character, Player } from './entity';

export type Technique = 'shieldBash' | 'holyShock' | 'whirlwind' | 'powerShot' | 'flurry' | 'arrowRain' | 'multiShot';
export interface Sequence {
  skill: Technique;
  center: Point;
  target: number;
  next: number;
  remaining: number;
  budget: number;
  /** 接受技能时锁定，后续各段共享这次加成。 */
  sparkBonus: number;
  weapon: Player['equipment']['mainHand'];
}
export interface Protection {
  from: number;
  until: number;
  amount: number;
}
export interface ProfessionState {
  shields?: Partial<Record<'pledge' | 'bastion', Protection>>;
  guard?: number;
  pursuit?: number;
  pursuitReady?: number;
  spin?: number;
  flow?: { next: number; remaining: number };
  marked?: { target: number; until: number };
  frostHit?: { target: number; until: number };
  survival?: number;
  survivalReady?: number;
  globalUntil?: number;
  sequence?: Sequence;
}

export const TECHNIQUES = {
  shieldBash: { power: 1.2, radius: 2, targets: 1, count: 1, interval: 0 },
  holyShock: { power: 1.3, radius: 4, targets: 5, count: 1, interval: 0 },
  whirlwind: { power: .75, radius: 3, targets: 5, count: 3, interval: 500 },
  powerShot: { power: 1.5, radius: 0, targets: 1, count: 1, interval: 0 },
  multiShot: { power: 1.1, radius: 0, targets: 3, count: 1, interval: 0 },
  flurry: { power: .75, radius: 0, targets: 1, count: 3, interval: 400 },
  arrowRain: { power: .55, radius: 4, targets: 6, count: 4, interval: 750 },
} as const;

export function checkGear(p: Player, skill: SkillId): SkillErrorReason | undefined {
  const gear = p.publishedEquipment;
  if ((skill === 'shieldBash' || skill === 'holyGuard') && !gear.offHand) return 'weapon';
  if (p.classId === 'archer' && skill !== 'backstep' && !isRangerWeapon(gear)) return 'weapon';
  if (skill === 'whirlwind' && !(gear.mainHand && isTwoHandedMelee(ITEMS[gear.mainHand]))) return 'weapon';
  if ((SKILLS[skill].focusCost ?? 0) > p.focus) return 'focus';
}

export function setFocus(p: Player, focus: number): void {
  const value = Math.max(0, Math.min(MAX_FOCUS, focus));
  if (p.focus === value) return;
  p.focus = value;
  p.conn.send({ t: 'focusState', focus: value });
}

export function rangerMultiplier(p: Player, target: Character, now: number, sets: SetCounts): number {
  const mark = p.profession.marked;
  const marked = mark && mark.target === target.id && mark.until > now;
  const base = isPistol(p.publishedEquipment) ? MOVING_PISTOL_DAMAGE_MULTIPLIER : .9;
  const moving = p.moving ? (base + (p.level >= 25 ? .1 : 0)) * (sets.scout >= 4 ? 1.05 : 1) : 1;
  return moving * (marked ? sets.falcon >= 5 ? 1.2 : 1.15 : 1);
}

export function techniqueDamage(p: Player, target: Character, skill: Technique, now: number, sets: SetCounts, sparkBonus: number): number {
  const def = TECHNIQUES[skill];
  let multiplier: number = def.power;
  if (p.classId === 'archer') multiplier *= rangerMultiplier(p, target, now, sets);
  if (sparkBonus) multiplier *= 1 + sparkBonus * (target.kind === 'player' ? SPARK_PVP_MULTIPLIER : 1);
  if (skill === 'shieldBash' && sets.dragonvow >= 5) multiplier *= 1.25;
  if (skill === 'holyShock' && sets.templar >= 5) multiplier *= 1.2;
  if (skill === 'powerShot' && sets.woodland >= 5) multiplier *= 1.1;
  if (skill === 'flurry' && sets.shadow >= 5) multiplier *= 1.15;
  if (target.kind === 'player' && def.targets > 1) multiplier *= .75;
  return Math.max(1, Math.round(levelDamage(p.stats.damage, p.level) * multiplier));
}

export function attackDistance(p: Player) {
  return attackProfile(p.publishedEquipment, p.level).range;
}

export function playerSpeed(p: Player, now: number) {
  return professionSpeed(p.classId, (p.profession.pursuit ?? 0) > now, (p.profession.spin ?? 0) > now);
}
