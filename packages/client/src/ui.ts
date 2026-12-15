import { CLASS_NAMES, ITEMS, ITEM_IDS, isTwoHanded, attackDamage, attackProfile, canEquipClass, enhanceBonuses, PLAYER_ATTACK_DAMAGE } from '@mmo/shared';
import type { CharacterClass, Faction, ItemId } from '@mmo/shared';
import { equipmentArt } from './equipmentModels';
import { weaponEnchantment } from './enchantments';
import stonewatch from './assets/stonewatch.svg';
import tidebound from './assets/tidebound.svg';

type UiIcon = ItemId | import('@mmo/shared').SkillId
  | 'fire-bolt' | 'frost-spell' | 'arcane-shield' | 'arcane-burst'
  | 'charged-strike' | 'guard' | 'battle-fury' | 'dodge' | 'armor-break' | 'repel' | 'target' | 'jump'
  | 'head' | 'chest' | 'hands' | 'mainHand' | 'offHand' | 'legs' | 'feet'
  | 'crest' | 'bag' | 'sound' | 'mute' | 'fist' | 'shop' | 'close' | 'skull' | 'settings' | 'chat' | 'lock' | 'rotate-left' | 'rotate-right';

export const FACTION_CRESTS: Record<Faction, string> = { stonewatch, tidebound };

export function factionCrest(faction: Faction): HTMLImageElement {
  const image = document.createElement('img');
  image.className = 'faction-crest';
  image.src = FACTION_CRESTS[faction];
  image.alt = '';
  return image;
}

/** 创建一枚来自本地 SVG 精灵图的图标。 */
export function uiIcon(name: UiIcon, extraClass = ''): SVGSVGElement {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.classList.add('ui-icon', `ui-icon-${name}`);
  if (extraClass) icon.classList.add(extraClass);
  icon.setAttribute('viewBox', name === 'crest' ? '0 0 64 64' : name === 'close' ? '0 0 24 24' : '0 0 32 32');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('focusable', 'false');

  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `${import.meta.env.BASE_URL}ui/icons.svg#${name}`);
  icon.append(use);
  return icon;
}

// 图集按 tools/models/build-items.mjs 中的顺序排布，基础三件仍用手工 SVG 图标。
const QUATERNIUS_ATLAS_ITEMS: readonly ItemId[] = [
  'greater_potion', 'carrot', 'iron_key', 'old_book', 'scroll', 'bottle', 'pouch', 'rope',
  'whetstone', 'candle', 'wooden_bucket', 'mug', 'cutlery', 'adventurer_bag', 'coin_relic', 'gold_key',
  'chalice', 'spellbook', 'small_bottles', 'chain', 'torch', 'metal_bucket', 'iron_pot', 'bronze_vase',
  'sealed_scroll', 'royal_vase', 'battle_sigil',
];
const QUATERNIUS_WEAPON_ITEMS: readonly ItemId[] = [
  'blade_1', 'blade_2', 'blade_3', 'blade_4', 'blade_5',
  'axe_1', 'axe_2', 'axe_3', 'axe_4', 'axe_5',
  'hammer_1', 'hammer_2', 'hammer_3', 'hammer_4', 'hammer_5',
  'shield_1', 'shield_2', 'shield_3',
  'blade_6', 'axe_6', 'hammer_6', 'blade_7', 'axe_7', 'hammer_7', 'shield_4', 'shield_5',
];
const QUATERNIUS_OUTFIT_ITEMS = ITEM_IDS.filter((id) => ITEMS[id].material && ITEMS[id].material !== 'mail' && !ITEMS[id].craftLevel && ITEMS[id].quality !== 'legendary');
const ADVANCED_OUTFIT_ICON: Partial<Record<ItemId, ItemId>> = {
  cloth_hands_3: 'cloth_hands_2', leather_feet_3: 'leather_feet_2', plate_head_3: 'plate_head_2',
  cloth_chest_4: 'cloth_chest_2', leather_chest_4: 'leather_chest_2', plate_chest_4: 'plate_chest_2',
  scavenger_head: 'cloth_head_2', scavenger_chest: 'leather_chest_2', scavenger_hands: 'cloth_hands_2',
  scavenger_legs: 'leather_legs_2', scavenger_feet: 'cloth_feet_2',
};
const ADVANCED_ITEM_ICONS: readonly ItemId[] = [
  'rations', 'concentrated_potion', 'treasure_scroll', 'fire_resist_potion',
  'refined_iron', 'guard_bone', 'rift_crystal', 'dragon_ember',
];

/** 套装件复用对应材质与部位的二阶防具图标，避免背包里出现空白图标。 */
function setIconKey(item: ItemId): ItemId {
  const def = ITEMS[item];
  const tier = def.tier >= 2 ? 2 : 1;
  return `${def.material}_${def.slot}_${tier}` as ItemId;
}

export function itemIcon(item: ItemId): HTMLElement {
  const icon = document.createElement('span');
  icon.className = `item-icon ${item}`;
  const source = ITEMS[item].set ? setIconKey(item) : equipmentArt(item);
  if (ITEMS[item].quality === 'legendary') icon.classList.add('legendary-art');
  if (source.startsWith('pistol_')) {
    const art = document.createElement('img');
    art.className = 'quaternius-pistol-art';
    art.src = `${import.meta.env.BASE_URL}ui/${source}.webp`;
    art.alt = '';
    icon.append(art);
    return icon;
  }
  if (source.startsWith('mage_staff_') || source.startsWith('bow_') || source.startsWith('mail_')) {
    const art = document.createElement('img');
    art.className = 'quaternius-pistol-art';
    art.src = `${import.meta.env.BASE_URL}ui/${source}.webp`;
    art.alt = '';
    icon.append(art);
    return icon;
  }
  if (item === 'mana_potion' || item === 'greater_mana_potion') {
    const art = document.createElement('span'); art.className = 'mage-item-art';
    art.style.backgroundPosition = item === 'mana_potion' ? '0 0' : '100% 0'; icon.append(art); return icon;
  }
  const advanced = ADVANCED_ITEM_ICONS.indexOf(item);
  if (advanced >= 0) {
    const art = document.createElement('span');
    art.className = 'advanced-item-art';
    art.style.backgroundPosition = `${advanced * 100 / 7}% 0`;
    icon.append(art);
    return icon;
  }
  const weapon = QUATERNIUS_WEAPON_ITEMS.indexOf(source);
  if (weapon >= 0) {
    const art = document.createElement('span');
    art.className = 'quaternius-weapon-art';
    art.style.backgroundPosition = `${(weapon % 6) * 20}% ${Math.floor(weapon / 6) * 25}%`;
    icon.append(art);
    return icon;
  }
  const outfit = QUATERNIUS_OUTFIT_ITEMS.indexOf(ADVANCED_OUTFIT_ICON[source] ?? source);
  if (outfit >= 0) {
    const art = document.createElement('span');
    art.className = 'quaternius-outfit-art';
    art.style.backgroundPosition = `${(outfit % 6) * 20}% ${Math.floor(outfit / 6) * 25}%`;
    icon.append(art);
    return icon;
  }
  // 绷带复用同一 Quaternius 卷轴模型的图标，不再保留旧程序化图集。
  const visual = item === 'bandage' ? 'scroll' : item;
  const quaternius = QUATERNIUS_ATLAS_ITEMS.indexOf(visual);
  if (quaternius >= 0) {
    const art = document.createElement('span');
    art.className = 'quaternius-item-art';
    art.style.backgroundPosition = `${(quaternius % 8) * 100 / 7}% ${Math.floor(quaternius / 8) * 100 / 3}%`;
    icon.append(art);
    return icon;
  }
  icon.append(uiIcon(item));
  return icon;
}

export function weaponRangeLabel(item: ItemId, level: number, classId?: CharacterClass): string | undefined {
  const base = ITEMS[item].weapon?.range;
  if (!base) return;
  const range = classId === 'archer' && canEquipClass(classId, item)
    ? attackProfile({ mainHand: item }, level).range : base;
  return `${range} 米${range > base ? '（含鹰眼）' : ''}`;
}

export function itemNote(item: ItemId, enhance = 0, level = 1, classId?: CharacterClass): string {
  const bonus = enhanceBonuses(enhance);
  const def = ITEMS[item];
  const focus = def.staffWeapon;
  const enchantment = weaponEnchantment(item);
  return [
    def.classOnly && CLASS_NAMES[def.classOnly],
    isTwoHanded(def) ? '双手 · 不能搭配盾牌' : def.weapon ? '单手' : '',
    def.weapon && `攻击力 +${attackDamage(item, enhance) - PLAYER_ATTACK_DAMAGE}`,
    def.sparkBonus && `星火过载 +${Math.round(def.sparkBonus * 100)}%`,
    focus && `法伤 +${Number(((focus.spellPower + bonus.spellPower) * 100).toFixed(1))}%`,
    enchantment && `附魔 · ${enchantment.name}`,
    def.weapon?.range && `射程 ${weaponRangeLabel(item, level, classId)}`,
    def.weapon?.magazineSize && `弹匣 ${def.weapon.magazineSize} 发`,
    def.weapon?.reloadMs && `换弹 ${def.weapon.reloadMs / 1000} 秒`,
    def.manaRestore && `恢复 ${def.manaRestore} 点法力 · 仅法师`,
    def.heal && `${item === 'bandage' ? '脱战站定后' : ''}恢复 ${def.heal} 点生命`,
    def.armor && `护甲 +${Math.round(def.armor * (1 + bonus.armor))}`,
    def.regen && `脱战回复 +${def.regen}/秒`,
    def.description,
  ].filter(Boolean).join(' · ');
}

export function uiText(className: string, content: string): HTMLElement {
  const element = document.createElement('span');
  element.className = className;
  element.textContent = content;
  return element;
}
