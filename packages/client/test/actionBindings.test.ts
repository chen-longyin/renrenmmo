import { describe, it, expect } from 'vitest';
import { defaultBindings, readBinding, readBindings, swapBindings } from '../src/actionBindings';
import { LocalPlayer } from '../src/localPlayer';
import { emptyMap } from '@mmo/shared';

describe('快捷栏绑定与短距离战技预测', () => {
  it('旧默认快捷栏获得跳跃，玩家自定义的空格保持原样', () => {
    const oldDefaults: unknown[] = ['chargedStrike','guard','battleFury','potion','dodge','armorBreak','firstAid','repel']
      .map(id=>({kind:id==='potion'?'item':'skill',id}));
    oldDefaults.push(null,null);
    oldDefaults[6] = { kind: 'skill', id: 'firstAid' };
    oldDefaults[8] = null;
    expect(readBindings(oldDefaults)[8]).toEqual({ kind: 'skill', id: 'jump' });
    expect(readBindings(oldDefaults)[6]).toBeNull();
    oldDefaults[6] = null;
    expect(readBindings(oldDefaults)[8]).toBeNull();
    oldDefaults[6] = { kind: 'skill', id: 'firstAid' };
    oldDefaults[0] = { kind: 'item', id: 'bandage' };
    expect(readBindings(oldDefaults)[8]).toBeNull();
  });
  it('前三格为职业技能，第4格为恢复药水，仅允许技能和恢复用品', () => {
    const defaults = defaultBindings();
    expect(defaults).toHaveLength(10);
    expect(defaults.slice(0, 4).map(b => b?.id)).toEqual(['chargedStrike', 'repel', 'guard', 'potion']);
    expect(defaults[4]).toEqual({ kind: 'skill', id: 'dodge' });
    expect(defaults[6]).toEqual({ kind: 'skill', id: 'battleFury' });
    expect(defaults[8]).toEqual({ kind: 'skill', id: 'jump' });
    for (const id of ['potion', 'greater_potion', 'bandage', 'carrot']) expect(readBinding({ kind: 'item', id })).not.toBeNull();
    for (const id of ['gold', 'sword', 'royal_vase', 'unknown']) expect(readBinding({ kind: 'item', id })).toBeNull();
    expect(readBinding({ kind: 'skill', id: 'unknown' })).toBeNull();
    expect(readBinding({ kind: 'skill', id: 'firstAid' })).toBeNull();
  });
  it('损坏存储可恢复，清空与换位不会改变绑定数量', () => {
    expect(readBindings({})).toEqual(defaultBindings());
    const slots = defaultBindings(); swapBindings(slots, 3, 9);
    expect(slots[9]).toEqual({ kind: 'item', id: 'potion' }); expect(slots[3]).toEqual({kind:'item', id:'bandage'});
    expect(readBindings(JSON.parse(JSON.stringify(slots)))).toEqual(slots);
    const copy = JSON.stringify(slots); swapBindings(slots, -1, 5); expect(JSON.stringify(slots)).toBe(copy);
  });
  it('位移使用服务器确认的路线，忽略旧快照并在终点恢复普通预测', () => {
    const p = new LocalPlayer(emptyMap()); p.place(50, 50);
    p.setCombatMotion({ skill: 'dodge', from: { x: 50, z: 50 }, to: { x: 53, z: 50 }, start: 0, until: 450 });
    expect(p.requestMove(60, 50)).toBe(false);
    p.update(.225, 225); expect(p.x).toBeCloseTo(51.5);
    p.onServerState(50, 50, true, 0); p.update(.225, 450); expect(p.x).toBe(53);
    p.onServerState(50, 50, true, 0); expect(p.corrections).toBe(0);
    expect(p.requestMove(54, 50)).toBe(true);
    p.update(.1, 550); expect(p.x).toBeGreaterThan(53);
  });
});
