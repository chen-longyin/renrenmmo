import { cloneSlots, takeFromBag } from './bag';
import type { Bag } from './bag';
import { BAG_SIZE, isItemId, ITEMS, sanitizeEnhance, weaponGem } from './items';
import type { GemId, ItemId } from './items';
import { PVP_DISCONNECT_MS, REGEN_DELAY_MS } from './constants';

export interface DiscardSelection {
  index: number;
  item: ItemId;
  expectedCount: number;
  /** 当前格装备的强化等级；旧请求缺省表示 +0。 */
  expectedEnhance?: number;
  /** 缺省表示空孔，不能匹配后来放入的镶嵌武器。 */
  expectedGem?: GemId;
}
export interface DiscardRequest extends DiscardSelection {
  requestId: string;
  count: number;
}
export type DiscardReceipt = Pick<DiscardRequest, 'requestId' | 'item' | 'count'>;
export type DiscardErrorReason = 'dead' | 'moving' | 'combat' | 'busy' | 'changed' | 'noSpace' | 'cooldown';
export const DISCARD_ERRORS: Readonly<Record<DiscardErrorReason, string>> = {
  dead: '倒地时不能丢弃物品。', moving: '请站定后再丢弃物品。',
  combat: `请脱离战斗后再丢弃：普通战斗需等待 ${REGEN_DELAY_MS / 1000} 秒，PvP 战斗需等待 ${PVP_DISCONNECT_MS / 1000} 秒。`,
  busy: '上一笔背包操作仍在确认，请稍后再试。', changed: '原格物品或数量已变化，请重新选择。',
  noSpace: '附近没有合适的落点，请换个开阔的位置。', cooldown: '丢弃过于频繁，请稍后再试。',
};

/** 会话前缀防止重连后的旧回执匹配新请求，序号让服务端只需保存一个去重水位。 */
export function readDiscardRequestId(value: unknown): { session: string; sequence: number } | null {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}:[1-9][0-9]{0,15}$/.test(value)) return null;
  const [session, raw] = value.split(':');
  const sequence = Number(raw);
  return Number.isSafeInteger(sequence) ? { session: session!, sequence } : null;
}

export function validDiscardSelection(value: DiscardSelection & { count: number }): boolean {
  return Number.isInteger(value.index) && value.index >= 0 && value.index < BAG_SIZE &&
    isItemId(value.item) && value.item !== 'gold' && Number.isSafeInteger(value.expectedCount) &&
    value.expectedCount > 0 && value.expectedCount <= ITEMS[value.item].stackSize &&
    (value.expectedEnhance === undefined || Number.isSafeInteger(value.expectedEnhance) &&
      value.expectedEnhance >= 0 && value.expectedEnhance <= 10) &&
    (value.expectedGem === undefined || !!weaponGem(value.item, value.expectedGem)) &&
    Number.isSafeInteger(value.count) && value.count > 0 && value.count <= value.expectedCount;
}

/** 只扣确认时的那一格；同名物品的其他堆叠不能替代已经变化的原格。 */
export function prepareDiscard(bag: Bag, request: DiscardSelection & { count: number }): Bag | null {
  if (!validDiscardSelection(request) || ITEMS[request.item].discardable === false) return null;
  const stack = bag.slots[request.index];
  if (stack?.item !== request.item || stack.count !== request.expectedCount || stack.gem !== request.expectedGem ||
    sanitizeEnhance(stack.enhance) !== (request.expectedEnhance ?? 0)) return null;
  const next = { gold: bag.gold, slots: cloneSlots(bag.slots) };
  return takeFromBag(next, request.item, request.count, request.index) ? next : null;
}
