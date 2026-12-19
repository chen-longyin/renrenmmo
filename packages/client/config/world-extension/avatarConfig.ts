/** 构建时注册，只选择已发布的兼容模型族，不允许指定路径、动作或握姿。 */
export interface AvatarSpec {
  revision: 1;
  rig: 'human-v2';
  clothing: 'peasant' | 'ranger';
  detail: 'base' | 'shoulders';
  starter: 'default' | 'traveller';
}

export function configuredAvatar(raw: string | undefined, bound: boolean): AvatarSpec | null {
  if (raw === undefined) return null;
  if (!bound || raw.length > 512) throw new Error('MMO_AVATAR requires a registered world and a short descriptor');
  const v = JSON.parse(raw);
  if (!v || v.revision !== 1 || v.rig !== 'human-v2' || Object.keys(v).length !== 5 ||
      !['peasant', 'ranger'].includes(v.clothing) || !['base', 'shoulders'].includes(v.detail) ||
      (v.detail === 'shoulders' && v.clothing !== 'ranger') ||
      !['default', 'traveller'].includes(v.starter)) throw new Error('Invalid MMO_AVATAR');
  return v;
}
