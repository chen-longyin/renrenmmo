import { describe, expect, it } from 'vitest';
import { BufferGeometry, Float32BufferAttribute, Group, MeshStandardMaterial, SkinnedMesh } from 'three';
import { CHARACTER_CLASSES, ITEM_IDS, ITEMS, canEquipClass } from '@mmo/shared';
import { equipmentArt } from '../src/equipmentModels';
import { equipmentIcon } from '../src/equipmentIcons';
import { itemLook } from '../src/drops';
import { skinSeams } from '../src/skinSeams';
import { applyMotionMount, handScale, motionStyle } from '../src/weaponMotions';

describe('图鉴与游戏使用同一份装配数据', () => {
  it('装备有职业归属、图标和实际握点，保留共用装备与独立物品编号', () => {
    const items = ITEM_IDS.filter(id => ITEMS[id].slot);
    expect(items).toHaveLength(398);
    expect(CHARACTER_CLASSES.map(role => items.filter(id => canEquipClass(role,id)).length)).toEqual([107,107,92,107]);
    for (const id of items) {
      const icon = equipmentIcon(id);
      if (id !== 'sword') expect(icon?.file,id).toMatch(/\.webp$/);
      if (icon?.index !== undefined) expect(icon.index).toBeLessThan(30);
      const { held } = itemLook(id);
      if (!ITEMS[id].weapon) continue;
      expect(held,id).toEqual(itemLook(equipmentArt(id)).held);
      expect(held?.scale,id).toBeGreaterThan(0);
      expect(Number.isFinite(held?.grip),id).toBe(true);
    }
    expect(equipmentIcon('knight_blade_1')).toEqual(equipmentIcon('blade_1'));
    expect(equipmentIcon('mage_pistol_4')).toEqual(equipmentIcon('pistol_4'));
    expect(handScale('knight_blade_1',.86)).toBeCloseTo(.88*.85);
    expect(handScale('blade_1',1)).toBe(1);
    const staff = new Group();
    applyMotionMount(staff,motionStyle({mainHand:'mage_staff_1'})!,'staff',.9);
    expect(staff.scale.x).toBeCloseTo(.84*.9);
    expect(staff.position.y).toBeCloseTo(-.18*staff.scale.x);
  });

  it('只在未遮住的分区旁延伸一圈皮肤，连续切换、卸装和释放不改动源网格', () => {
    const root = new Group(), position = new Float32BufferAttribute(new Float32Array(36),3);
    function layer(name:string, index:number[]) {
      const geometry = new BufferGeometry().setAttribute('position',position).setIndex(index);
      const mesh = new SkinnedMesh(geometry,new MeshStandardMaterial({name}));
      root.add(mesh);
      return mesh;
    }
    const skin = layer('Skin',[9,10,11]), original = skin.geometry;
    layer('Shirt',[0,1,2,2,3,4,5,6,7]);
    layer('UpperSleeves',[0,1,8]);
    const seams = skinSeams(root)!;
    seams.update(new Set(['Shirt']));
    expect([...skin.geometry.index!.array]).toEqual([9,10,11,0,1,2]);
    expect(skin.geometry.attributes.position).toBe(position);
    expect([...original.index!.array]).toEqual([9,10,11]);
    seams.update(new Set(['Shirt','UpperSleeves']));
    expect(skin.geometry).toBe(original);
    seams.update(new Set(['UpperSleeves']));
    expect([...skin.geometry.index!.array]).toEqual([9,10,11,0,1,8]);
    seams.update(new Set());
    expect(skin.geometry).toBe(original);
    seams.update(new Set(['Shirt']));
    seams.dispose();
    expect(skin.geometry).toBe(original);
  });
});
