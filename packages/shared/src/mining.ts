import { AFFIX_KINDS } from './affixes';
import { equipmentDexterity } from './attributes';
import type { AttributePoints } from './attributes';
import { cloneSlots, putInBag, takeFromBag } from './bag';
import type { Bag } from './bag';
import type { CharacterClass } from './classes';
import { BAG_SIZE, EQUIP_SLOTS, ITEMS, isGem, isItemId, weaponGem } from './items';
import type { Equipment, GemId, ItemId, RuneDrop } from './items';

export const MINING_MS = 4000;
export const PICKAXE_COST = 6;
export const ORE_PER_INGOT = 3;
export const MINES = {
  normal: { item: 'iron_ore', shared: false, steel: false, ore: 3, chance: .05, cooldown: 900_000 },
  rich: { item: 'iron_ore', shared: true, steel: true, ore: 9, chance: .20, cooldown: 1200_000 },
  refined: { item: 'refined_iron', shared: true, steel: true, ore: 1, chance: 0, cooldown: 2400_000 },
  core: { item: 'refined_iron', shared: true, steel: true, ore: 2, chance: 0, cooldown: 1200_000 },
} as const;
export type MineKind = keyof typeof MINES;
export type Pickaxe = 'bronze' | 'steel';
/** 服务器单调时钟。进入视野时接上同一轮挥镐，不重放已过去的击打。 */
export interface WorkPose {
  objectId: string;
  startedAt: number;
  x: number;
  z: number;
  tool: Pickaxe | 'axe';
}
/** 手腕到镐尖的有效行程。在操作点附近停下，给最后一次位置校正留出余量。 */
export const WORK_STANCE_RANGE = .1;
export const CLIENT_WORK_STANCE_RANGE = .08;
/** 借用宝箱轮次表，但世界键独立，个人按永久角色编号隔离。 */
export function mineWorldKey(seed: number, characterId = 0) { return 'mine:1:' + seed + ':' + characterId; }

export function miningReward(bag: Bag, kind: MineKind, extra: boolean): Bag | null {
  const next = { ...bag, slots: cloneSlots(bag.slots) };
  const { item, ore, chance } = MINES[kind];
  if (putInBag(next, item, ore) !== ore || (extra && chance > 0 && !putInBag(next, 'raw_gem', 1))) return null;
  return next;
}

export function gemCost(gem: GemId) { return 3 ** (ITEMS[gem].tier - 1); }
export function gemAttributes(role: CharacterClass, points: AttributePoints, gem?: GemId): AttributePoints {
  const bonus = { strength: 0, dexterity: 0, intelligence: 0 };
  if (!gem) return bonus;
  const n = ITEMS[gem].tier;
  if (gem.startsWith('gem_red')) bonus.strength = n;
  if (gem.startsWith('gem_green')) bonus.dexterity = equipmentDexterity(role, points, n);
  if (gem.startsWith('gem_blue') && role === 'mage') bonus.intelligence = n;
  return bonus;
}

/** 只汇总实际占用的格位；永久点优先，装备与主手宝石共享剩余敏捷额度。 */
export function equipmentAttributes(role: CharacterClass, points: AttributePoints, gear: Equipment, gem?: GemId): AttributePoints {
  const bonus = gemAttributes(role, points, weaponGem(gear.mainHand, gem));
  for (const slot of EQUIP_SLOTS) {
    const id = gear[slot];
    const attrs = id && ITEMS[id].attributes;
    if (!attrs) continue;
    bonus.strength += attrs.strength;
    bonus.dexterity += attrs.dexterity;
    bonus.intelligence += attrs.intelligence;
  }
  bonus.dexterity = equipmentDexterity(role, points, bonus.dexterity);
  return bonus;
}

export type SmithAction =
  | { action: 'smelt'; count: number }
  | { action: 'upgrade' }
  | { action: 'cut'; gem: GemId }
  | { action: 'socket' | 'remove'; index: number; item: ItemId; gem: GemId; enhance: number };
export type SmithRequest = { t: 'smith'; id: string; requestId: number } & SmithAction;

export function readSmith(m: Record<string, unknown>): SmithRequest | null {
  if (m.t !== 'smith' || typeof m.id !== 'string' || !/^forge_[a-z_]{1,34}$/.test(m.id) ||
      !Number.isSafeInteger(m.requestId) || Number(m.requestId) < 1) return null;
  const length = Object.keys(m).length;
  const base = { t: m.t, id: m.id, requestId: Number(m.requestId) } as const;
  if (m.action === 'upgrade' && length === 4) return { ...base, action: m.action };
  if (m.action === 'smelt' && length === 5 && Number.isSafeInteger(m.count) &&
      Number(m.count) >= 1 && Number(m.count) <= ITEMS.iron_ore.maxCount / ORE_PER_INGOT)
    return { ...base, action: m.action, count: Number(m.count) };
  if (!isGem(m.gem)) return null;
  if (m.action === 'cut' && length === 5) return { ...base, action: m.action, gem: m.gem };
  if ((m.action === 'socket' || m.action === 'remove') && length === 8 && isItemId(m.item) &&
      weaponGem(m.item, m.gem) && Number.isInteger(m.index) && Number(m.index) >= 0 && Number(m.index) < BAG_SIZE &&
      Number.isInteger(m.enhance) && Number(m.enhance) >= 0 && Number(m.enhance) <= 10)
    return { ...base, action: m.action, item: m.item, index: Number(m.index), gem: m.gem, enhance: Number(m.enhance) };
  return null;
}

/** 操作先在副本上核对原格和容量，全部成功再提交。 */
export function prepareSmith(bag: Bag, pickaxe: Pickaxe, req: SmithAction): string | {bag: Bag; pickaxe: Pickaxe; text: string} {
  const next = { ...bag, slots: cloneSlots(bag.slots) };
  const full = '行囊空间不足，请先整理。';
  let text: string;
  switch (req.action) {
    case 'smelt':
      if (!takeFromBag(next, 'iron_ore', req.count * ORE_PER_INGOT)) return '铁矿石不足。';
      if (putInBag(next, 'forge_ingot', req.count) !== req.count) return full;
      text = '冶炼获得锻铁锭 ×' + req.count;
      break;
    case 'upgrade':
      if (pickaxe === 'steel') return '已拥有钢制矿镐。';
      if (!takeFromBag(next, 'forge_ingot', PICKAXE_COST)) return '锻铁锭不足。';
      pickaxe = 'steel';
      text = '已获得钢制矿镐，可以采集富铁矿脉和精铁矿脉。';
      break;
    case 'cut':
      if (!takeFromBag(next, 'raw_gem', gemCost(req.gem))) return '宝石原石不足。';
      if (!putInBag(next, req.gem, 1)) return full;
      text = '切割获得' + ITEMS[req.gem].name;
      break;
    default: {
      const stack = next.slots[req.index];
      if (!stack || stack.item !== req.item || stack.count !== 1 || (stack.enhance ?? 0) !== req.enhance ||
          !weaponGem(stack.item, req.gem)) return '武器已变化或宝石不适用。';
      if (req.action === 'socket') {
        if (stack.gem) return '请先拆下当前宝石。';
        if (!takeFromBag(next, req.gem, 1)) return '没有这颗宝石。';
        stack.gem = req.gem;
        text = '已镶嵌' + ITEMS[req.gem].name;
      } else {
        if (stack.gem !== req.gem) return '原格宝石已变化。';
        if (!putInBag(next, req.gem, 1)) return full;
        delete stack.gem;
        text = '已拆下' + ITEMS[req.gem].name;
      }
    }
  }
  return { bag: next, pickaxe, text };
}

export function rollWildRune(elite: boolean, random: () => number): RuneDrop | undefined {
  if (random() >= (elite ? .025 : .01)) return;
  const kind = AFFIX_KINDS[Math.floor(random() * AFFIX_KINDS.length)]!;
  return `rune_${kind}_${elite && random() < .30 ? 2 : 1}`;
}
