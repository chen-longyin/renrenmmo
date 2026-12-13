import { bridgeById, bridgeCenter } from './worldLayout';
import { MONSTER_AGGRO_RADIUS } from './constants';
import type { GameMap } from './map';
import type { Point } from './pathfinding';
import { villagePosition } from './villages';
import type { Faction } from './villages';

export const EXPEDITION_RANGE = 3;
export const CLIENT_EXPEDITION_RANGE = 2.5;
export const ROUTE_COST = 3;
export const FIRE_SITES = ['outer', 'inner', 'north', 'south'] as const;
export type FireSite = typeof FIRE_SITES[number];
export type Route = 'north' | 'south';

export interface ExpeditionProgress {
  banked: number;
  routes: number;
  /** null 表示未出发。已取火的地点在这一趟内各占一位。 */
  taken: number | null;
}

export type ExpeditionAction =
  | { action: 'start' | 'turnIn' }
  | { action: 'collect'; site: FireSite }
  | { action: 'unlock'; route: Route };

export interface ExpeditionPoint extends Point {
  id: FireSite;
  name: string;
}

const FIRE_FLAGS: Record<FireSite, number> = { outer: 1, inner: 2, north: 4, south: 8 };
const FIRE_VALUES: Record<FireSite, number> = { outer: 1, inner: 2, north: 2, south: 2 };
const ROUTE_FLAGS = FIRE_FLAGS;
const MAX_BANKED_FIRE = 2_000_000_000;
export const EMPTY_EXPEDITION: Readonly<ExpeditionProgress> = { banked: 0, routes: 0, taken: null };

export function readExpedition(value: unknown): ExpeditionProgress {
  const p = value as Partial<ExpeditionProgress> | null;
  const routes = Number.isSafeInteger(p?.routes) ? (p?.routes as number) & 12 : 0;
  const allowedSites = routes | FIRE_FLAGS.outer | FIRE_FLAGS.inner;
  return {
    banked: Number.isSafeInteger(p?.banked) ? Math.max(0, Math.min(p?.banked as number, MAX_BANKED_FIRE)) : 0,
    routes,
    taken: Number.isSafeInteger(p?.taken) ? (p?.taken as number) & allowedSites : null,
  };
}

export function carriedFire(progress: ExpeditionProgress): number {
  const taken = progress.taken ?? 0;
  return FIRE_SITES.reduce((count, site) => count + ((taken & FIRE_FLAGS[site]) ? FIRE_VALUES[site] : 0), 0);
}

export function fireAggroRadius(fire: number): number {
  return MONSTER_AGGRO_RADIUS + 2 * Math.min(fire, 3);
}

export function routeUnlocked(progress: ExpeditionProgress, route: Route): boolean {
  return (progress.routes & ROUTE_FLAGS[route]) !== 0;
}

export function canCollect(progress: ExpeditionProgress, site: FireSite): boolean {
  const { taken } = progress;
  if (taken === null || (taken & FIRE_FLAGS[site]) !== 0) return false;
  if (site === 'inner') return (taken & FIRE_FLAGS.outer) !== 0;
  if (site === 'north' || site === 'south') return routeUnlocked(progress, site);
  return true;
}

export function advanceExpedition(progress: ExpeditionProgress, action: ExpeditionAction): ExpeditionProgress | null {
  switch (action.action) {
    case 'start':
      return progress.taken === null ? { ...progress, taken: 0 } : null;
    case 'turnIn':
      if (progress.taken === null) return null;
      return { ...progress, taken: null, banked: Math.min(MAX_BANKED_FIRE, progress.banked + carriedFire(progress)) };
    case 'collect':
      return canCollect(progress, action.site)
        ? { ...progress, taken: (progress.taken as number) | FIRE_FLAGS[action.site] }
        : null;
    case 'unlock':
      if (progress.taken !== null || routeUnlocked(progress, action.route) || progress.banked < ROUTE_COST) return null;
      return { ...progress, banked: progress.banked - ROUTE_COST, routes: progress.routes | ROUTE_FLAGS[action.route] };
  }
}

export function guideLampPosition(size: number, faction: Faction): Point {
  const home = villagePosition(size, faction);
  return { x: home.x, z: home.z + 4.5 };
}

export function expeditionSites(map: GameMap, faction: Faction): ExpeditionPoint[] {
  const ruins = map.landmarks.find((landmark) => landmark.kind === 'ruins');
  const outpost = map.landmarks.find((landmark) => landmark.kind === 'outpost');
  if (!ruins || !outpost || map.bridges.length < 3) return [];
  const east = faction === 'stonewatch';
  const north = bridgeById(map, 'north1'), south = bridgeById(map, 'south1');
  if (!north || !south) return [];
  const fire = (b: typeof north) => ({
    x: map.expansion ? bridgeCenter(b).x + (east ? 22 : -22) + .5 : Math.round(map.size * (east ? .785 : .607)) + .5,
    z: bridgeCenter(b).z,
  });
  return [
    { id: 'outer', name: east ? '遗迹西门' : '哨站外沿', x: east ? ruins.x - 7.5 : map.expansion ? outpost.x + 11.5 : Math.floor(map.size * 0.64) + .5, z: ruins.z + 0.5 },
    { id: 'inner', name: east ? '遗迹内庭' : '旧哨站', x: east ? ruins.x + 7.5 : outpost.x + 0.5, z: east ? ruins.z - 5.5 : outpost.z + 0.5 },
    { id: 'north', name: '北一桥火台', ...fire(north) },
    { id: 'south', name: '南一桥火台', ...fire(south) },
  ];
}
