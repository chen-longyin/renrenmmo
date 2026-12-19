import type { CharacterClass } from '../classes';
import { canEquipClass, ITEMS, type ItemId } from '../items';
import type { SkillId } from '../progression';

export type SkillPolicy = 'blade-v1';

/** Optional restriction on a native skill. Never grants a class, level or cooldown exemption. */
export function needsBlade(policy: SkillPolicy | undefined, skill: SkillId): boolean {
  return policy === 'blade-v1' && skill === 'chargedStrike';
}

export function suppliesStrike(item?: ItemId | null): boolean {
  return !!item && ITEMS[item].weapon?.kind === 'blade' && canEquipClass('adventurer', item);
}

/** The host passes confirmed gear only. The preview may query this without mutating a character. */
export function missingSkillSource(policy: SkillPolicy | undefined, skill: SkillId, weapon?: ItemId | null): boolean {
  return needsBlade(policy, skill) && !suppliesStrike(weapon);
}

export function trainingKit(policy: SkillPolicy | undefined, role: CharacterClass): readonly ItemId[] {
  return policy === 'blade-v1' && role === 'adventurer' ? ['blade_1', 'axe_1'] : [];
}
