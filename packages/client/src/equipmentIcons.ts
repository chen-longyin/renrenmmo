import { ITEMS, ITEM_IDS } from '@mmo/shared';
import type { ItemId } from '@mmo/shared';
import { equipmentArt } from './equipmentModels';

const QUATERNIUS_WEAPON_ITEMS: readonly ItemId[] = [
  'blade_1', 'blade_2', 'blade_3', 'blade_4', 'blade_5',
  'axe_1', 'axe_2', 'axe_3', 'axe_4', 'axe_5',
  'hammer_1', 'hammer_2', 'hammer_3', 'hammer_4', 'hammer_5',
  'shield_1', 'shield_2', 'shield_3',
  'blade_6', 'axe_6', 'hammer_6', 'blade_7', 'axe_7', 'hammer_7', 'shield_4', 'shield_5',
];
const QUATERNIUS_OUTFIT_ITEMS = ITEM_IDS.filter((id) => ITEMS[id].material && ITEMS[id].material !== 'mail' && !ITEMS[id].set && !ITEMS[id].series && !ITEMS[id].craftLevel && ITEMS[id].quality !== 'legendary');
const ADVANCED_OUTFIT_ICON: Partial<Record<ItemId, ItemId>> = {
  cloth_hands_3: 'cloth_hands_2', leather_feet_3: 'leather_feet_2', plate_head_3: 'plate_head_2',
  cloth_chest_4: 'cloth_chest_2', leather_chest_4: 'leather_chest_2', plate_chest_4: 'plate_chest_2',
  scavenger_head: 'cloth_head_2', scavenger_chest: 'leather_chest_2', scavenger_hands: 'cloth_hands_2',
  scavenger_legs: 'leather_legs_2', scavenger_feet: 'cloth_feet_2',
};
/** 套装件复用对应材质与部位的二阶防具图标，避免背包里出现空白图标。 */
function setIconKey(item: ItemId): ItemId {
  const def = ITEMS[item];
  const tier = def.tier >= 2 ? 2 : 1;
  return `${def.material}_${def.slot}_${tier}` as ItemId;
}

export function equipmentIcon(item: ItemId) {
  if (ITEMS[item].mining || ITEMS[item].forestry || ITEMS[item].runeDrop) return { file: item + '.webp' };
  const source = ITEMS[item].set || ITEMS[item].series ? setIconKey(item) : equipmentArt(item);
  if (/^(pistol|mage_staff|bow|mail)_/.test(source)) return { file: source + '.webp' };
  const weapon = QUATERNIUS_WEAPON_ITEMS.indexOf(source);
  if (weapon >= 0) return { file: 'quaternius-weapons.webp', index: weapon };
  const outfit = QUATERNIUS_OUTFIT_ITEMS.indexOf(ADVANCED_OUTFIT_ICON[source] ?? source);
  if (outfit >= 0) return { file: 'quaternius-outfits-v2.webp', index: outfit };
}
