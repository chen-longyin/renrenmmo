import { describe, expect, it } from 'vitest';
import { contractBoardPosition, defaultAppearance, emptyMap, EQUIPMENT_DROP_POOLS, ITEMS, questSnapshot, readQuestState, totalXpForLevel } from '@mmo/shared';
import type { GameMap, Inventory, ServerMsg, WorldObject } from '@mmo/shared';
import { World } from '../src/world';

function join(world: World, items: Inventory, hp = 80, characterId = 1) {
  const messages: ServerMsg[] = [];
  const id = world.join(`补给测试${characterId}`, { send: msg => messages.push(msg) }, 0,
    { x: 50.5, z: 52.5 }, hp, items, null,
    { characterId, faction: 'stonewatch', appearance: defaultAppearance('male') });
  return { id, messages };
}

describe('30 级补给与怪物掉落', () => {
  it('行军口粮脱战后按秒恢复，移动不取消，受击后停止', () => {
    const world = new World(emptyMap(), () => .9);
    const p = join(world, { rations: 1 }, 50);
    expect(world.useItem(p.id, 'rations', 5_000)).toBe(false);
    expect(world.useItem(p.id, 'rations', 6_000)).toBe(true);
    expect(world.getPlayer(p.id)!.items.rations).toBeUndefined();
    const before = world.getPlayer(p.id)!.hp;
    world.tick(7_000);
    expect(world.getPlayer(p.id)!.hp).toBeGreaterThanOrEqual(before + 3);
    expect(p.messages.some(m => m.t === 'itemEffect' && m.item === 'rations')).toBe(true);
    const monster = world.spawnMonster(100.5, 100.5, 'wolf', 1);
    world['dealDamage'](world['monsters'].find(m => m.id === monster)!, world['players'].get(p.id)!, 5, 7_100);
    const hurt = world.getPlayer(p.id)!.hp;
    world.tick(8_000);
    expect(world.getPlayer(p.id)!.hp).toBe(hurt);
  });

  it('抗灼药剂只减少有效期内高阶恶魔的伤害', () => {
    const world = new World(emptyMap(), () => .9);
    const p = join(world, { fire_resist_potion: 1 }, 100);
    const id = world.spawnMonster(100.5, 100.5, 'demon', 26, undefined, true);
    const demon = world['monsters'].find(m => m.id === id)!;
    expect(world.useItem(p.id, 'fire_resist_potion', 5_000)).toBe(true);
    world['dealDamage'](demon, world['players'].get(p.id)!, 40, 6_000);
    expect(world.getPlayer(p.id)!.hp).toBe(72);
    world['dealDamage'](demon, world['players'].get(p.id)!, 40, 35_000);
    expect(world.getPlayer(p.id)!.hp).toBe(32);
    expect(p.messages.some(m => m.t === 'itemEffect' && m.item === 'fire_resist_potion')).toBe(true);
  });

  it('寻宝卷轴只标记有钥匙且已刷新的宝箱，没有目标时不消耗', () => {
    const chest: WorldObject = { id: 'iron_test', kind: 'chest', name: '铁锁箱', model: 'Chest_Wood',
      chest: 'iron', x: 50, z: 50, at: { x: 50, z: 52 } };
    const map: GameMap = { ...emptyMap(), sites: { objects: [chest], props: [] } };
    const world = new World(map, () => .9);
    const noKey = join(world, { treasure_scroll: 1 });
    expect(world.useItem(noKey.id, 'treasure_scroll', 5_000)).toBe(false);
    expect(world.getPlayer(noKey.id)!.items.treasure_scroll).toBe(1);
    expect(noKey.messages).toContainEqual({ t: 'useError', item: 'treasure_scroll', reason: 'noTreasure' });
    const keyed = join(world, { treasure_scroll: 1, iron_key: 1 }, 80, 2);
    expect(world.useItem(keyed.id, 'treasure_scroll', 5_000)).toBe(true);
    expect(world.getPlayer(keyed.id)!.items.treasure_scroll).toBeUndefined();
    expect(keyed.messages).toContainEqual({ t: 'treasureHint', x: 50, z: 52, until: 65_000 });
  });

  it('低阶手枪并入 2 阶装备池，4 级软泥只会掉 1、2 阶装备', () => {
    expect(EQUIPMENT_DROP_POOLS[2]).toContain('pistol_2');
    expect(EQUIPMENT_DROP_POOLS[1]).not.toContain('pistol_1');
    const world = new World(emptyMap(), () => 0);
    const id = world.spawnMonster(50.5, 52.5, 'slime', 4);
    world['dropLoot'](world['monsters'].find(m => m.id === id)!, 0);
    const equipment = [...world['drops'].values()].map(drop => drop.item).filter(item => ITEMS[item].slot);
    expect(equipment.length).toBeGreaterThan(0);
    for (const item of equipment)
      expect([...EQUIPMENT_DROP_POOLS[1], ...EQUIPMENT_DROP_POOLS[2], 'sword']).toContain(item);
  });

  it('25 级讨伐奖励满包时整笔保留，腾出格子后才领取龙心余烬', () => {
    const map = emptyMap();
    const world = new World(map, () => .9);
    const quests = readQuestState(undefined, 25);
    const offer = questSnapshot(quests, 7).offers[0]!;
    expect(offer.minLevel).toBe(21);
    quests.active.push({ offerId: offer.id, slot: offer.slot, count: offer.required });
    const slots = Array.from({ length: 40 }, (_, i) => ({ item: i === 0 ? 'battle_sigil' as const : 'mug' as const, count: 1 }));
    const id = world.join('奖励测试', { send() {} }, 0, contractBoardPosition(map.size, 'stonewatch'),
      undefined, {}, null, { characterId: 7, faction: 'stonewatch', appearance: defaultAppearance('male'),
        xp: totalXpForLevel(25), quests, slots });
    expect(world.contract(id, 'turnIn', offer.id)).toBe(false);
    expect(world.getPlayer(id)!.quests.active).toHaveLength(1);
    expect(world.getPlayer(id)!.items.dragon_ember).toBeUndefined();
    expect(world.getPlayer(id)!.xp).toBe(totalXpForLevel(25));
    world['players'].get(id)!.bag.slots[1] = null;
    expect(world.contract(id, 'turnIn', offer.id)).toBe(true);
    expect(world.getPlayer(id)!.items).toMatchObject({ battle_sigil: 1 + offer.sigils, dragon_ember: 1 });
    expect(world.getPlayer(id)!.quests.active).toHaveLength(0);
    expect(world.contract(id, 'turnIn', offer.id)).toBe(false);
  });
});
