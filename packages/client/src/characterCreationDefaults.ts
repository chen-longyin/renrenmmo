import { defaultAppearance } from '@mmo/shared';
import type { Appearance, SkinTone } from '@mmo/shared';

export const DEFAULT_CREATION_SKIN_TONE: SkinTone = 'skin-2';

/** 新角色显式保存浅米色；旧角色缺少肤色时仍沿用按名字还原的颜色。 */
export function defaultCreationAppearance(starter?: import('../config/world-extension/avatarConfig').AvatarSpec['starter']): Appearance & { skinTone: SkinTone } {
  if (starter === 'traveller') {
    return { ...defaultAppearance('male', 'regular'), hair: 'ponytail', skinTone: DEFAULT_CREATION_SKIN_TONE };
  }
  return { ...defaultAppearance('male'), skinTone: DEFAULT_CREATION_SKIN_TONE };
}
