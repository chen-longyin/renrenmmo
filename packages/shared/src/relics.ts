import { bagRoom, cloneSlots, putInBag, takeFromBag } from './bag';
import type { Bag } from './bag';
import { ITEM_IDS, ITEMS, canEquip, isItemId, sanitizeEnhance } from './items';
import { SCAVENGER_ITEMS } from './sets';
import type { CharacterClass } from './classes';
import type { ItemId } from './items';
import type { Point } from './pathfinding';
import type { Faction } from './villages';
import { WAREHOUSE_BASE_SIZE, WAREHOUSE_MAX_SIZE } from './constants';

export const RELIC = {
  minLevel: 15, stock: 2, refillMs: 300_000, warningMs: 30_000, guardLevel: 18,
  takeMs: 8000, pickupMs: 3000, deliveryMs: 3000, peaceMs: 15_000, lifetimeMs: 600_000,
  speed: .85, markerMs: 2000, cell: 8, gold: 60, merit: 10,
} as const;

export interface VillageAssets { bank: Bag; merit: number; earned: number }
export function newVillageAssets(): VillageAssets {
  return { bank: { gold: 0, slots: [], capacity: WAREHOUSE_BASE_SIZE }, merit: 0, earned: 0 };
}
export function copyBag(bag: Bag): Bag {
  return { gold: bag.gold, slots: cloneSlots(bag.slots), ...(bag.capacity !== undefined ? { capacity: bag.capacity } : {}) };
}
export function honorTitle(earned: number): string {
  return earned >= 800 ? '裂隙守卫' : earned >= 300 ? '战团先锋' : earned >= 100 ? '遗迹行者' : '';
}
export type WarehouseRequest = { t: 'warehouse'; direction: 'deposit' | 'withdraw'; item: ItemId; count: number;
  index?: number; expectedEnhance?: number };
export function validWarehouse(r: Partial<WarehouseRequest>): boolean {
  return (r.direction === 'deposit' || r.direction === 'withdraw') && isItemId(r.item) &&
    Number.isSafeInteger(r.count) && r.count! >= 1 && r.count! <= (r.item === 'gold' ? ITEMS.gold.maxCount : ITEMS[r.item].stackSize) &&
    (r.item === 'gold' ? r.index === undefined && r.expectedEnhance === undefined :
      Number.isInteger(r.index) && r.index! >= 0 && r.index! < WAREHOUSE_MAX_SIZE &&
      (r.expectedEnhance === undefined ||
        Number.isSafeInteger(r.expectedEnhance) && r.expectedEnhance >= 0 && r.expectedEnhance <= 10));
}
export function warehouseTransfer(bag: Bag, bank: Bag, r: WarehouseRequest): { bag: Bag; bank: Bag } | null {
  if (!validWarehouse(r)) return null;
  const next = { bag: copyBag(bag), bank: copyBag(bank) };
  const [from, to] = r.direction === 'deposit' ? [next.bag, next.bank] : [next.bank, next.bag];
  // 强化等级和词条跟着原格一起搬移；旧页面选中的格子已变化时整笔拒绝。
  const source = r.index === undefined ? null : from.slots[r.index];
  if (r.item !== 'gold' && (source?.item !== r.item || sanitizeEnhance(source?.enhance) !== (r.expectedEnhance ?? 0))) return null;
  const affixes = source?.affixes?.length ? source.affixes : undefined;
  const enhance = sanitizeEnhance(source?.enhance);
  if ((affixes || enhance) && r.count !== 1) return null;
  if (bagRoom(to, r.item, enhance) < r.count || !takeFromBag(from, r.item, r.count, r.index)) return null;
  if (putInBag(to, r.item, r.count, affixes, enhance, source?.gem) !== r.count) return null;
  return next;
}
export interface MeritOffer { id: string; cost: number; items: { item: ItemId; count: number }[] }
export const MERIT_OFFERS: MeritOffer[] = [
  { id: 'supplies', cost: 10, items: [{ item: 'greater_potion', count: 3 }, { item: 'battle_sigil', count: 5 }] },
];
const MERIT_GEAR_PRICES: Readonly<Record<number, number>> = { 5: 15, 10: 25, 15: 35, 20: 50, 25: 60, 30: 75 };
for (const item of ITEM_IDS) {
  const d = ITEMS[item];
  // 职业散件独立掉落，军装由战团导师制作，拾荒者走下方的单独报价。
  if (d.set || d.series || d.quality === 'legendary') continue;
  const cost = d.weapon || d.slot === 'offHand' ? MERIT_GEAR_PRICES[d.requiredLevel ?? 1] :
    d.material && d.tier === 2 ? 30 : undefined;
  if (cost) MERIT_OFFERS.push({ id: item, cost, items: [{ item, count: 1 }] });
}
// 套装件不进自动档位表：拾荒者可逐件用 70 功勋兑换。
for (const item of SCAVENGER_ITEMS) MERIT_OFFERS.push({ id: item, cost: 70, items: [{ item, count: 1 }] });
MERIT_OFFERS.sort((a, b) => a.cost - b.cost);

export function exchangeMerit(bag: Bag, merit: number, id: string, classId: CharacterClass = 'adventurer', level = 1, rank?: number): { bag: Bag; merit: number; offer: MeritOffer } | null {
  const offer = MERIT_OFFERS.find(o => o.id === id);
  if (!offer || merit < offer.cost || offer.items.some(({ item }) => ITEMS[item].slot && !canEquip(classId, level, item, rank))) return null;
  const next = copyBag(bag);
  for (const { item, count } of offer.items) if (putInBag(next, item, count) !== count) return null;
  return { bag: next, merit: merit - offer.cost, offer };
}
export type RelicRequest =
  | { t: 'relic'; action: 'take' | 'deliver' | 'drop' | 'cancel' }
  | { t: 'relic'; action: 'pickup'; cargo: string };
export type RelicChannel = 'take' | 'pickup' | 'deliver';
export interface RelicGround extends Point { id: string; expires: number }
export interface RelicStatus {
  stock: number; guard: boolean; nextRefill: number; ground: RelicGround[];
}
export interface CarrierMarker extends Point { faction: Faction }
export type VillageMessage = WarehouseRequest | RelicRequest | { t: 'openWarehouse' } | { t: 'buyWarehouseSlot' } | { t: 'meritExchange'; offer: string };
