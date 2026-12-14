import { describe, expect, it } from 'vitest';
import { generateMap, houseDoorCells, houseFurniture, houseRoom, Pathfinder } from '../src';
import type { HouseObstacle, Point } from '../src';

function outside(house: HouseObstacle, cell: Point): Point {
  switch (house.door) {
    case 'north': return { x: cell.x + .5, z: cell.z - .5 };
    case 'south': return { x: cell.x + .5, z: cell.z + 1.5 };
    case 'west': return { x: cell.x - .5, z: cell.z + .5 };
    case 'east': return { x: cell.x + 1.5, z: cell.z + .5 };
  }
}

describe('可进入的村庄房屋', () => {
  it.each([1, 99, 12345, 20261127])('种子 %i 的十二栋均有可达门洞与室内过道', seed => {
    const map = generateMap(seed), pathfinder = new Pathfinder(map);
    const houses = map.obstacles.filter((obstacle): obstacle is HouseObstacle => obstacle.kind === 'house');
    expect(houses).toHaveLength(12);
    expect(new Set(houses.map(house => house.houseId)).size).toBe(12);
    expect(houses.find(house => house.houseId === 'stonewatch_northwest')).toMatchObject({ x: 235, z: 346 });
    for (const house of houses) {
      const room = houseRoom(house), doors = houseDoorCells(house);
      const entry = outside(house, doors[0]);
      const landmark = map.landmarks.filter(site => site.kind === 'village' || site.kind === 'outpost')
        .sort((a, b) => Math.hypot(a.x - entry.x, a.z - entry.z) - Math.hypot(b.x - entry.x, b.z - entry.z))[0];
      expect(doors).toHaveLength(2);
      expect(map.blocked[Math.floor(entry.z) * map.size + Math.floor(entry.x)], house.houseId).toBe(0);
      for (const cell of doors) expect(map.blocked[cell.z * map.size + cell.x], house.houseId).toBe(0);
      expect(pathfinder.findPath(landmark.x, landmark.z, entry.x, entry.z), house.houseId).not.toBeNull();
      for (let z = house.z; z < house.z + house.d; z++) for (let x = house.x; x < house.x + house.w; x++) {
        const border = x === house.x || x === house.x + house.w - 1 || z === house.z || z === house.z + house.d - 1;
        if (border && !doors.some(cell => cell.x === x && cell.z === z))
          expect(map.blocked[z * map.size + x], `${house.houseId} 墙壁`).toBe(1);
      }
      const walkable: Point[] = [];
      for (let z = room.z; z < room.z + room.d; z++) for (let x = room.x; x < room.x + room.w; x++) {
        if (!map.blocked[z * map.size + x]) walkable.push({ x: x + .5, z: z + .5 });
      }
      expect(walkable.length, house.houseId).toBeGreaterThanOrEqual(4);
      for (const point of walkable)
        expect(pathfinder.findPath(entry.x, entry.z, point.x, point.z), house.houseId).not.toBeNull();
      for (const item of houseFurniture(house)) for (let z = item.z; z < item.z + item.d; z++)
        for (let x = item.x; x < item.x + item.w; x++)
          expect(map.blocked[z * map.size + x], `${house.houseId} ${item.kind}`).toBe(1);
    }
  });

  it('墙壁挡住攻击视线，敞开的门允许直线通行', () => {
    const map = generateMap(20261127), pathfinder = new Pathfinder(map);
    const house = map.obstacles.find(o => o.kind === 'house' && o.houseId === 'stonewatch_northwest')!;
    const x = house.x + 2.5, z = house.z;
    expect(pathfinder.lineOfSight(x, z + 2.5, x, z + 4.5)).toBe(true);
    expect(pathfinder.lineOfSight(x, z + 1.5, x, z - .5)).toBe(false);
  });
});
