import { expect, it } from 'vitest';
import { shopEquipHint } from '../src/shop';

it('商店直接提示荒牙月斧的穿戴条件，入门武器和补给保持原样', () => {
  expect(shopEquipHint('axe_3')).toBe('战士 10 级可装备');
  expect(shopEquipHint('axe_1')).toBe('');
  expect(shopEquipHint('potion')).toBe('');
});
