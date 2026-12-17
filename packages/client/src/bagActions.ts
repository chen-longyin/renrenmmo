import { rankRequirement } from './militaryBadge';
import { meetsRank, canEquip, canEquipClass, bagRoom, bagTotals, ITEMS, matchesEquipped, prepareEquipFromBag, sellProblem } from '@mmo/shared';
import type { CharacterClass, AffixMap, Bag, EnhanceMap, Equipment, EquipSlot, ItemId } from '@mmo/shared';

export type BagActionId = 'detail' | 'equip' | 'use' | 'sell' | 'move' | 'unequip' | 'discard' | 'shortcut';
export interface BagAction {
  id: BagActionId;
  label: string;
  enabled: boolean;
  reason?: string;
}

function action(id: BagActionId, label: string, enabled = true, reason?: string): BagAction {
  return { id, label, enabled, ...(!enabled && reason ? { reason } : {}) };
}

export function itemContextActions(options: {
  classId?: CharacterClass;
  level?: number;
  rank?: number;
  bag: Bag;
  gear: Equipment;
  item: ItemId;
  index?: number;
  enhances?: EnhanceMap;
  gem?: import('@mmo/shared').GemId;
  alive: boolean;
  canUse: boolean;
  canUseReason?: string;
  trading: boolean;
  moveMode?: boolean;
  affixes?: AffixMap;
}): BagAction[] {
  const { bag, gear, item, alive, canUse, canUseReason, trading, moveMode = false, affixes = {} } = options;
  const def = ITEMS[item];
  const actions: BagAction[] = [];
  if (def.slot) {
    const classId = options.classId ?? 'adventurer';
    const allowed = canEquip(classId, options.level ?? 1, item, options.rank);
    const index = options.index ?? bag.slots.findIndex(stack => stack?.item === item);
    const candidate = bag.slots[index];
    const enhances = options.enhances ?? {};
    const same = candidate?.item === item && matchesEquipped(gear, affixes, enhances, candidate, { gem: options.gem });
    const room = !!prepareEquipFromBag(bag, gear, affixes, item, index, enhances, { gem: options.gem });
    actions.push(action('equip', '穿戴', alive && allowed && !same && room,
      !canEquipClass(classId, item) ? '当前职业不可穿戴' :
      !meetsRank(item, options.rank) ? rankRequirement(item, options.rank) : !allowed ? `需要 ${def.requiredLevel} 级` :
      !alive ? '倒地时不能换装' : same ? '已装备同款' : '背包空间不足，无法收回互斥装备'));
  } else if (def.usable) {
    actions.push(action('use', '使用', alive && canUse, !alive ? '倒地时不能使用' : canUseReason ?? '当前无法使用'));
  }
  if (def.usable) actions.push(action('shortcut', '放入快捷栏'));
  if (trading && def.sellPrice !== undefined) {
    const problem = sellProblem(bagTotals(bag), item, 1);
    const reason = !alive ? '倒地时不能出售' : problem === 'full' ? '金币已满' : problem ? '当前不能出售' : undefined;
    actions.push(action('sell', '出售 1 件', alive && problem === null, reason));
  }
  actions.push(action('detail', '查看详情'));
  actions.push(action('move', '调整位置', alive, '倒地时不能整理'));
  if (item !== 'gold' && def.discardable !== false) actions.push(action('discard', '丢弃…', alive && !moveMode,
    !alive ? '倒地时不能丢弃' : '请先完成位置调整'));
  return actions;
}

export function equipmentContextActions(options: {
  bag: Bag;
  gear: Equipment;
  slot: EquipSlot;
  alive: boolean;
}): BagAction[] {
  const item = options.gear[options.slot];
  if (!item) return [];
  const room = bagRoom(options.bag, item) > 0;
  return [
    action('unequip', '卸下', options.alive && room, !options.alive ? '倒地时不能换装' : '背包已满'),
    action('detail', '查看详情'),
  ];
}
