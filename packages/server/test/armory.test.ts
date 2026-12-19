import { describe, expect, it } from 'vitest';
import {
  BAG_SIZE,
  DROP_PICKUP_DELAY_MS,
  MONSTER_ATTACK_DAMAGE,
  POTION_COOLDOWN_MS,
  REGEN_DELAY_MS,
  TREASURE_LOOT,
  armoredDamage,
  bagTotals,
  combatStats,
  defaultAppearance,
  emptyMap,
  expeditionSites,
  generateMap,
  merchantPosition,
} from '@mmo/shared';
import type { Equipment, Faction, Inventory, ItemId, ServerMsg } from '@mmo/shared';
import { World } from '../src/world';
import type { WorldPersistence } from '../src/world';

function join(
  world: World,
  faction: Faction,
  gear: Equipment = {},
  items: Inventory = {},
  hp = 100,
  x = 80.5,
  z = 80.5,
) {
  const messages: ServerMsg[] = [];
  const id = world.join(faction, { send: (msg) => messages.push(msg) }, 0, { x, z }, hp, items, null, {
    characterId: faction === 'stonewatch' ? 1 : 2,
    faction,
    appearance: defaultAppearance('male'),
    equipment: gear,
  });
  return { id, messages };
}
const armor: Equipment = {
  head: 'plate_head_2',
  chest: 'plate_chest_2',
  hands: 'plate_hands_2',
  legs: 'plate_legs_2',
  feet: 'plate_feet_2',
  offHand: 'shield_3',
  mainHand: 'hammer_5',
};

describe('装备进入权威世界', () => {
  it('整格换位等待存档确认后下发，待确认期间拒绝连续换位', () => {
    let savedSlots: unknown;
    let finish: ((id: string, settledAt: number) => void) | undefined;
    const persistence: WorldPersistence = {
      save() {},
      transfer(_characterId, state, _change, confirm) {
        savedSlots = state.slots;
        finish = confirm;
      },
    };
    const world = new World(emptyMap(), () => 0.9, persistence, undefined, Math.random, () => 0, () => 1);
    const messages: ServerMsg[] = [];
    const id = world.join('整理者', { send: msg => messages.push(msg) }, 0, { x: 80.5, z: 80.5 }, 100, {}, null, {
      characterId: 9,
      faction: 'stonewatch',
      appearance: defaultAppearance('male'),
      slots: [{ item: 'potion', count: 2 }, null, { item: 'sword', count: 1 }],
    });
    messages.length = 0;
    expect(world.swapInventory(id, 0, 1)).toBe(true);
    expect(world.getPlayer(id)?.slots.slice(0, 3)).toEqual([null, { item: 'potion', count: 2 }, { item: 'sword', count: 1 }]);
    expect(savedSlots).toEqual([null, { item: 'potion', count: 2 }, { item: 'sword', count: 1 }]);
    expect(messages).toEqual([]);
    expect(world.swapInventory(id, 1, 2)).toBe(false);
    finish?.('00000000-0000-0000-0000-000000000001', 0);
    expect(messages).toContainEqual({
      t: 'inv', gold: 0, slots: [null, { item: 'potion', count: 2 }, { item: 'sword', count: 1 }], equipment: {},
    });
    messages.length = 0;
    expect(world.swapInventory(id, 0, 2)).toBe(false);
    expect(messages).toContainEqual({
      t: 'inv', gold: 0, slots: [null, { item: 'potion', count: 2 }, { item: 'sword', count: 1 }], equipment: {},
    });
  });
  it('指定格子出售只减少右键选择的那一堆', () => {
    const map = emptyMap();
    const world = new World(map, () => 0.9, undefined, undefined, Math.random, () => 0, () => 1);
    const at = merchantPosition(map.size, 'stonewatch');
    const id = world.join('商旅', { send() {} }, 0, at, 100, {}, null, {
      characterId: 10,
      faction: 'stonewatch',
      appearance: defaultAppearance('female'),
      slots: [{ item: 'potion', count: 5 }, { item: 'potion', count: 2 }],
    });
    expect(world.sell(id, 'potion', 1, 0)).toBe(true);
    expect(world.getPlayer(id)).toMatchObject({
      items: { gold: 5, potion: 6 },
      slots: [{ item: 'potion', count: 4 }, { item: 'potion', count: 2 }],
    });
    expect(world.sell(id, 'potion', 3, 1)).toBe(false);
    expect(world.getPlayer(id)?.items).toEqual({ gold: 5, potion: 6 });
  });
  it('玩家与怪物攻击共享护甲减伤，下一击使用武器间隔', () => {
    const pvp = new World(emptyMap(), () => 0.9, undefined, undefined, Math.random, () => 0, () => 1);
    const a = join(pvp, 'stonewatch', { mainHand: 'axe_2' }),
      b = join(pvp, 'tidebound', armor);
    pvp.setTarget(a.id, b.id);
    pvp.tick(0);
    const attacker = combatStats({ mainHand: 'axe_2' }),
      target = combatStats(armor);
    const dmg = armoredDamage(attacker.damage, target.armor);
    expect(pvp.getPlayer(b.id)?.hp).toBe(100 - dmg);
    pvp.tick(attacker.interval - 1);
    expect(pvp.getPlayer(b.id)?.hp).toBe(100 - dmg);
    pvp.tick(attacker.interval);
    expect(pvp.getPlayer(b.id)?.hp).toBe(100 - 2 * dmg);

    const pve = new World(emptyMap(), () => 0.9, undefined, undefined, Math.random, () => 0, () => 1);
    const p = join(pve, 'tidebound', armor);
    pve.spawnMonster(80.6, 80.5);
    pve.tick(0);
    expect(pve.getPlayer(p.id)?.hp).toBe(100 - armoredDamage(MONSTER_ATTACK_DAMAGE, target.armor));
  });
  it('七件穿戴物和背包装备保留，获胜者只拾取少量财物，重新进视野时装备一致', () => {
    const world = new World(emptyMap(), () => 0.9, undefined, undefined, Math.random, () => 0, () => 1);
    const a = join(world, 'stonewatch'),
      b = join(world, 'tidebound', armor, { hammer_5: 1, shield_3: 1, gold: 200, potion: 5 }, 1);
    world.setTarget(a.id, b.id);
    world.tick(0);
    expect(world.getPlayer(b.id)).toMatchObject({ equipment: armor,
      items: { hammer_5: 1, shield_3: 1, gold: 180, potion: 4 } });
    expect(b.messages).not.toContainEqual({ t: 'equipment', id: b.id, equipment: {} });
    const drops = b.messages.flatMap((m) => (m.t === 'enter' ? m.entities : [])).filter((e) => e.kind === 'drop');
    expect(drops).toHaveLength(2);
    expect(drops.map(d => d.item)).toEqual(['gold', 'potion']);
    for (let n = 0; n < 9; n++) world.tick(DROP_PICKUP_DELAY_MS + n * 50);
    const won = world.getPlayer(a.id)!;
    expect(won.items).toMatchObject({ gold: 20, potion: 1 });
    const observer = join(world, 'tidebound');
    const entered = observer.messages
      .flatMap((m) => (m.t === 'enter' ? m.entities : []))
      .find((e) => e.id === b.id);
    expect(entered).toMatchObject({ equipment: armor });
    const inv = b.messages.filter((m) => m.t === 'inv').at(-1)!;
    expect(bagTotals(inv)).toEqual({ gold: 180, potion: 4, hammer_5: 1, shield_3: 1 });
  });
  it('普通掉落也允许部分拾取，剩余堆向所有观察者重新展示', () => {
    const world = new World(emptyMap(), () => 0.9, undefined, undefined, Math.random, () => 0, () => 1);
    const p = join(world, 'stonewatch', {}, { sword: BAG_SIZE - 1, potion: 19 });
    const drop = world.spawnDrop('potion', 7, 80.5, 80.5, 0);
    world.tick(DROP_PICKUP_DELAY_MS);
    expect(world.getPlayer(p.id)?.items.potion).toBe(20);
    expect(world.dropCount).toBe(1);
    expect(
      p.messages
        .flatMap((m) => (m.t === 'enter' ? m.entities : []))
        .filter((e) => e.id === drop)
        .at(-1),
    ).toMatchObject({ count: 6 });
  });
  it('补给共用冷却，绷带要求脱战且站定，恢复量受最大生命值限制', () => {
    const world = new World(emptyMap(), () => 0.9, undefined, undefined, Math.random, () => 0, () => 1);
    const p = join(world, 'stonewatch', {}, { bandage: 2, greater_potion: 1, potion: 1 }, 1);
    expect(world.useItem(p.id, 'bandage', POTION_COOLDOWN_MS)).toBe(false);
    world.moveTo(p.id, 82, 80.5);
    expect(world.useItem(p.id, 'bandage', REGEN_DELAY_MS)).toBe(false);
    expect(world.useItem(p.id, 'greater_potion', REGEN_DELAY_MS)).toBe(true);
    expect(world.getPlayer(p.id)?.hp).toBe(66);
    expect(world.useItem(p.id, 'potion', REGEN_DELAY_MS + 1)).toBe(false);
    expect(world.useItem(p.id, 'potion', REGEN_DELAY_MS + POTION_COOLDOWN_MS)).toBe(true);
    expect(world.getPlayer(p.id)?.hp).toBe(100);
    const b = join(world, 'tidebound', {}, { bandage: 1 }, 30);
    expect(world.useItem(b.id, 'bandage', REGEN_DELAY_MS)).toBe(true);
    expect(world.getPlayer(b.id)?.hp).toBe(50);
  });
  it('布甲和板甲均不会让角色在脱战后自动回血', () => {
    const world = new World(emptyMap(), () => 0.9, undefined, undefined, Math.random, () => 0, () => 1);
    const cloth = join(world, 'stonewatch', { chest: 'cloth_chest_2' }, {}, 10);
    const plate = join(world, 'tidebound', { chest: 'plate_chest_2' }, {}, 10);
    for (let now = 0; now <= REGEN_DELAY_MS + 3000; now += 50) world.tick(now);
    expect(world.getPlayer(cloth.id)!.hp).toBe(10);
    expect(world.getPlayer(plate.id)!.hp).toBe(10);
  });
  it('同一掉落随机数在火点可以命中珍品池', () => {
    const map = generateMap(20261127),
      point = expeditionSites(map, 'stonewatch')[0];
    function drops(x: number, z: number): ItemId[] {
      // 第六个读数是杂物池：0.03 高于普通位置的珍品率、低于火点附近的珍品率。
      const rolls = [0.5, 0.5, 0.5, 0.9, 0.9, 0.03, 0.4, 0.5];
      let i = 0;
      const world = new World(map, () => rolls[i++] ?? 0.9);
      const { id, messages } = join(world, 'stonewatch', armor, {}, 100, x, z);
      const mob = world.spawnMonster(x + 0.3, z);
      world.setTarget(id, mob);
      for (let t = 0; t < 5000 && !world.getMonster(mob)?.dead; t += 50) world.tick(t);
      return messages
        .flatMap((m) => (m.t === 'enter' ? m.entities : []))
        .flatMap((e) => (e.kind === 'drop' ? [e.item] : []));
    }
    expect(drops(point.x, point.z).some((id) => TREASURE_LOOT.includes(id))).toBe(true);
    expect(drops(40.5, 40.5).some((id) => TREASURE_LOOT.includes(id))).toBe(false);
  });
});
