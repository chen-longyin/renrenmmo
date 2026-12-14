import { valleyLayout } from './worldLayout';
import { LEGACY_MAP_SIZE, MAP_SIZE, VALLEY_V12_SIZE, SAFE_ZONE_RADIUS } from './constants';
import type { Point } from './pathfinding';

export const FACTIONS = ['stonewatch', 'tidebound'] as const;
export type Faction = typeof FACTIONS[number];

export const FACTION_NAMES: Record<Faction, string> = { stonewatch: '石溪守望', tidebound: '晨潮同盟' };
export const VILLAGE_NAMES: Record<Faction, string> = { stonewatch: '石溪村', tidebound: '晨渡村' };

export function isFaction(value: unknown): value is Faction {
  return typeof value === 'string' && Object.hasOwn(FACTION_NAMES, value);
}

export interface Village extends Point {
  faction: Faction;
  name: string;
}

export function villagePosition(size: number, faction: Faction): Village {
  const center = Math.floor(size / 2);
  if (size === MAP_SIZE || size === VALLEY_V12_SIZE) {
    return { faction, name: VILLAGE_NAMES[faction], x: valleyLayout(size).homes[faction], z: center };
  }
  return { faction, name: VILLAGE_NAMES[faction],
    x: faction === 'tidebound' && size >= LEGACY_MAP_SIZE ? LEGACY_MAP_SIZE - 17 : center, z: center };
}

export function villagePositions(size: number): Village[] {
  const factions = size >= LEGACY_MAP_SIZE ? FACTIONS : [FACTIONS[0]];
  return factions.map((faction) => villagePosition(size, faction));
}

/** 用格子中心判断，和怪物寻路标为不可走的格子完全一致。 */
export function villageAt(villages: readonly Village[], x: number, z: number): Village | undefined {
  const cellX = Math.floor(x) + 0.5;
  const cellZ = Math.floor(z) + 0.5;
  return villages.find((village) => Math.hypot(cellX - village.x, cellZ - village.z) < SAFE_ZONE_RADIUS);
}

export interface VillageCombatant extends Point { faction?: Faction }

/** 几何村界仍供怪物寻路使用；玩家的 PvP 庇护只属于本阵营村庄。 */
export function protectedVillage(villages: readonly Village[], player: VillageCombatant): Village | undefined {
  const village = villageAt(villages, player.x, player.z);
  return player.faction && village?.faction === player.faction ? village : undefined;
}

export type VillagePvpProblem = 'protectedTarget' | 'protectedBorder';

/** 只判断村庄保护；敌对关系、单挑授权、射程和视线由调用方继续校验。 */
export function villagePvpProblem(
  villages: readonly Village[], attacker: VillageCombatant, target: VillageCombatant,
): VillagePvpProblem | null {
  if (protectedVillage(villages, target)) return 'protectedTarget';
  const home = protectedVillage(villages, attacker);
  if (home && villageAt(villages, target.x, target.z)?.faction !== home.faction) return 'protectedBorder';
  return null;
}
