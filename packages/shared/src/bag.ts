import { weaponGem, BAG_SIZE, EQUIP_SLOTS, ITEM_IDS, ITEMS, equipmentAffixesWithItem, equipmentWithItem, isItemId, readAffixes, sanitizeEnhance, sanitizeInventory } from './items';
import type { GemId, WeaponSocket, AffixMap, EnhanceMap, Equipment, EquipSlot, Inventory, ItemId } from './items';
import { sameAffixes, type Affix } from './affixes';

export interface BagStack extends WeaponSocket {
  item: ItemId;
  count: number;
  /** 装备的随机词条；只有装备会有，带词条的装备每格一件、不与同名装备合并。 */
  affixes?: readonly Affix[];
  /** 铁匠强化等级 1–10；0 省略。强化件必须单独占一格。 */
  enhance?: number;
}
export type BagSlots = (BagStack | null)[];
export interface Bag {
  gold: number;
  slots: BagSlots;
  /** 这个容器的格子数；省略时按行囊的 BAG_SIZE 处理。仓库用它表示 60–120 格。 */
  capacity?: number;
}

/** 行囊固定 40 格；仓库在创建时写入 capacity。 */
export function bagCapacity(bag: Bag): number {
  return bag.capacity ?? BAG_SIZE;
}
export function bagTotals({ gold, slots }: Bag): Inventory {
  const total: Inventory = gold ? { gold } : {};
  for (const stack of slots) if (stack) total[stack.item] = (total[stack.item] ?? 0) + stack.count;
  return total;
}
export function bagRoom(bag: Bag, item: ItemId, enhance = 0): number {
  if (item === 'gold') return ITEMS.gold.maxCount - bag.gold;
  if (enhance > 0) return bagCapacity(bag) - bag.slots.slice(0, bagCapacity(bag)).filter(Boolean).length;
  const size = ITEMS[item].stackSize;
  let room = bagCapacity(bag) * size;
  for (const stack of bag.slots) if (stack) room -= stack.item === item ? stack.count : size;
  return room;
}
/** 先补已有堆栈，再占空格。带词条或强化等级的装备只占一个空格，不与任何堆栈合并。 */
export function putInBag(bag: Bag, item: ItemId, count: number, affixes?: readonly Affix[], enhance = 0, gem?: GemId): number {
  if (ITEMS[item].runeDrop || (gem && !weaponGem(item, gem))) return 0;
  const level = sanitizeEnhance(enhance);
  if (!Number.isSafeInteger(count) || count < 1) return 0;
  if (item === 'gold') {
    const added = Math.min(count, bagRoom(bag, item));
    bag.gold += added;
    return added;
  }
  if (gem || affixes?.length || level > 0) {
    if (count !== 1 || !ITEMS[item].slot) return 0;
    for (let i = 0; i < bagCapacity(bag); i++) {
      if (bag.slots[i]) continue;
      bag.slots[i] = { item, count: 1, ...(gem && { gem }), ...(affixes?.length ? { affixes: [...affixes] } : {}), ...(level ? { enhance: level } : {}) };
      return 1;
    }
    return 0;
  }
  const size = ITEMS[item].stackSize;
  let left = count;
  for (const stack of bag.slots) {
    if (!left) break;
    if (stack?.item !== item || stack.affixes?.length || stack.enhance) continue;
    const moved = Math.min(left, size - stack.count);
    stack.count += moved;
    left -= moved;
  }
  for (let i = 0; i < bagCapacity(bag) && left; i++) {
    if (bag.slots[i]) continue;
    const moved = Math.min(left, size);
    bag.slots[i] = { item, count: moved };
    left -= moved;
  }
  return count - left;
}
export function takeFromBag(bag: Bag, item: ItemId, count: number, index?: number): boolean {
  if (!Number.isSafeInteger(count) || count < 1) return false;
  if (item === 'gold') {
    if (bag.gold < count) return false;
    bag.gold -= count;
    return true;
  }
  if (index !== undefined) {
    const stack = bag.slots[index];
    if (!stack || stack.item !== item || stack.count < count) return false;
    stack.count -= count;
    if (!stack.count) bag.slots[index] = null;
    return true;
  }
  if ((bagTotals(bag)[item] ?? 0) < count) return false;
  for (let i = bag.slots.length - 1; i >= 0 && count; i--) {
    const stack = bag.slots[i];
    if (stack?.item !== item) continue;
    const moved = Math.min(stack.count, count);
    stack.count -= moved;
    count -= moved;
    if (!stack.count) bag.slots[i] = null;
  }
  return true;
}
export function readBag(items: unknown, slots?: unknown, capacity = BAG_SIZE): Bag {
  const counts = sanitizeInventory(items);
  const size = Number.isSafeInteger(capacity) ? Math.max(1, Math.min(capacity, 1000)) : BAG_SIZE;
  const bag: Bag = { gold: counts.gold ?? 0, slots: [], ...(size === BAG_SIZE ? {} : { capacity: size }) };
  if (Array.isArray(slots)) {
    bag.slots = slots.slice(0, size).map((s: unknown) => {
      const stack = s as Partial<BagStack> | null;
      if (
        !stack ||
        !isItemId(stack.item) ||
        stack.item === 'gold' || ITEMS[stack.item].runeDrop ||
        !Number.isSafeInteger(stack.count) ||
        stack.count! < 1
      )
        return null;
      const gem = weaponGem(stack.item, stack.gem);
      const affixes = readAffixes(stack.affixes, stack.item);
      const enhance = ITEMS[stack.item].slot ? sanitizeEnhance(stack.enhance) : 0;
      return {
        item: stack.item, ...(gem && { gem }),
        count: Math.min(stack.count!, ITEMS[stack.item].stackSize),
        ...(affixes.length ? { affixes } : {}),
        ...(enhance ? { enhance } : {}),
      };
    });
  } else {
    for (const id of ITEM_IDS) if (id !== 'gold' && counts[id]) putInBag(bag, id, counts[id]!);
  }
  return bag;
}
/** 只有物品、强化和已镶嵌的符文全部相同才无需换装。试穿、菜单与服务端共用。 */
export function matchesEquipped(gear: Equipment, affixes: AffixMap, enhance: EnhanceMap,
  candidate: Pick<BagStack, 'item' | 'affixes' | 'enhance' | 'gem'>, socket: WeaponSocket = {}): boolean {
  const slot = ITEMS[candidate.item].slot;
  return !!slot && gear[slot] === candidate.item && (slot !== 'mainHand' || candidate.gem === socket.gem) &&
    sanitizeEnhance(enhance[slot]) === sanitizeEnhance(candidate.enhance) &&
    sameAffixes(affixes[slot], candidate.affixes);
}

/** 先在副本里归还冲突装备，容量不足时原背包和装备都不变。词条与强化等级随装备位和格子一起搬运。 */
export function prepareEquipFromBag(
  bag: Bag,
  gear: Equipment,
  affixes: AffixMap,
  item: ItemId,
  index = bag.slots.findIndex((s) => s?.item === item),
  enhance: EnhanceMap = {}, socket: WeaponSocket = {},
): { socket: WeaponSocket; bag: Bag; equipment: Equipment; affixes: AffixMap; enhance: EnhanceMap } | null {
  const slot = ITEMS[item].slot;
  const stack = bag.slots[index];
  if (!slot || stack?.item !== item || stack.count !== 1 || matchesEquipped(gear, affixes, enhance, stack, socket)) return null;
  const next: Bag = { gold: bag.gold, slots: cloneSlots(bag.slots) };
  const equipment = equipmentWithItem(gear, item);
  const nextAffixes = equipmentAffixesWithItem(gear, affixes, item, stack.affixes ?? []);
  const nextEnhance: EnhanceMap = { ...enhance };
  for (const key of EQUIP_SLOTS) if (!equipment[key]) delete nextEnhance[key];
  const itemEnhance = sanitizeEnhance(stack.enhance);
  if (itemEnhance) nextEnhance[slot] = itemEnhance;
  else delete nextEnhance[slot];
  const old = gear[slot];
  const oldAffixes = affixes[slot];
  const oldEnhance = sanitizeEnhance(enhance[slot]);
  const nextSocket = slot === 'mainHand' ? { gem: stack.gem } : equipment.mainHand ? { ...socket } : {};
  next.slots[index] = old
    ? { item: old, count: 1, ...(slot === 'mainHand' && socket.gem ? socket : {}), ...(oldAffixes?.length ? { affixes: [...oldAffixes] } : {}), ...(oldEnhance ? { enhance: oldEnhance } : {}) }
    : null;
  for (const other of EQUIP_SLOTS) {
    if (other === slot || !gear[other] || equipment[other]) continue;
    // 被互斥替下的装备连同词条与强化等级回到背包。
    if (putInBag(next, gear[other]!, 1, affixes[other], enhance[other] ?? 0, other === 'mainHand' ? socket.gem : undefined) !== 1) return null;
  }
  return { socket: nextSocket, bag: next, equipment, affixes: nextAffixes, enhance: nextEnhance };
}
export function equipFromBag(bag: Bag, gear: Equipment, affixes: AffixMap, item: ItemId,
  index = bag.slots.findIndex(s => s?.item === item), enhance: EnhanceMap = {}, socket: WeaponSocket = {}): boolean {
  const result = prepareEquipFromBag(bag, gear, affixes, item, index, enhance, socket);
  if (!result) return false;
  socket.gem = result.socket.gem;
  bag.slots = result.bag.slots;
  for (const slot of EQUIP_SLOTS) delete gear[slot];
  Object.assign(gear, result.equipment);
  for (const slot of EQUIP_SLOTS) delete affixes[slot];
  Object.assign(affixes, result.affixes);
  for (const slot of EQUIP_SLOTS) delete enhance[slot];
  Object.assign(enhance, result.enhance);
  return true;
}
export function unequipToBag(bag: Bag, gear: Equipment, affixes: AffixMap, slot: EquipSlot,
  expected = gear[slot], enhance: EnhanceMap = {}, socket: WeaponSocket = {}): boolean {
  const id = gear[slot];
  if (!id || id !== expected || putInBag(bag, id, 1, affixes[slot], enhance[slot] ?? 0, slot === 'mainHand' ? socket.gem : undefined) !== 1) return false;
  if (slot === 'mainHand') delete socket.gem;
  delete gear[slot];
  delete affixes[slot];
  delete enhance[slot];
  return true;
}
/** 整格取出并保留词条与强化等级（仓库、丢弃共用）。 */
export function takeStackFromBag(bag: Bag, index: number): BagStack | null {
  const stack = bag.slots[index];
  if (!stack) return null;
  bag.slots[index] = null;
  return { ...stack, ...(stack.affixes ? { affixes: [...stack.affixes] } : {}) };
}
const qualityOrder = { legendary: 0, rare: 1, fine: 2, common: 3 };
function slotOrder(item: ItemId): number {
  const slot = ITEMS[item].slot;
  return slot ? EQUIP_SLOTS.indexOf(slot) : EQUIP_SLOTS.length;
}
function affixKey(stack: BagStack): string {
  return `${stack.gem ?? ''}|${stack.enhance ?? 0}|${(stack.affixes ?? []).map((affix) => `${affix.kind}${affix.tier}`).join(',')}`;
}
/** 按部位、品质、阶位整理；带词条或强化的装备每件保留独立一格，不再按物品合并。 */
export function sortBag(bag: Bag): void {
  const merged = new Map<ItemId, number>();
  const stacks: BagStack[] = [];
  for (const stack of bag.slots) {
    if (!stack) continue;
    if (stack.gem || stack.affixes?.length || stack.enhance) stacks.push({ ...stack, ...(stack.affixes ? { affixes: [...stack.affixes] } : {}) });
    else merged.set(stack.item, (merged.get(stack.item) ?? 0) + stack.count);
  }
  for (const [item, count] of merged) stacks.push({ item, count });
  stacks.sort(
    (a, b) =>
      slotOrder(a.item) - slotOrder(b.item) ||
      qualityOrder[ITEMS[a.item].quality] - qualityOrder[ITEMS[b.item].quality] ||
      ITEMS[b.item].tier - ITEMS[a.item].tier ||
      a.item.localeCompare(b.item) ||
      (b.enhance ?? 0) - (a.enhance ?? 0) ||
      affixKey(a).localeCompare(affixKey(b)),
  );
  bag.slots = [];
  for (const stack of stacks) putInBag(bag, stack.item, stack.count, stack.affixes, stack.enhance ?? 0, stack.gem);
}
/** 交换两个真实格子。只移动整堆，不合并或拆分；空的源格不算有效操作。 */
export function swapBagSlots(bag: Bag, from: number, to: number): boolean {
  if (!Number.isInteger(from) || from < 0 || from >= BAG_SIZE ||
      !Number.isInteger(to) || to < 0 || to >= BAG_SIZE || from === to) return false;
  const source = bag.slots[from];
  if (!source) return false;
  const target = bag.slots[to] ?? null;
  while (bag.slots.length <= Math.max(from, to)) bag.slots.push(null);
  bag.slots[from] = target;
  bag.slots[to] = source;
  return true;
}
export function cloneSlots(slots: BagSlots): BagSlots {
  return slots.map((stack) => stack && { ...stack, ...(stack.affixes ? { affixes: [...stack.affixes] } : {}) });
}
