import { readFileSync } from 'node:fs';
import { SKILL_IDS } from '@mmo/shared';
import { describe, expect, it } from 'vitest';
import { actionIcons } from '../src/actionBar';
import { readMouseAction, readMouseActions } from '../src/mouseSkills';

describe('鼠标技能槽绑定', () => {
  it('普通攻击和所有技能各有独立图标，不复用空手或副手空槽', () => {
    const sprite = readFileSync(new URL('../public/ui/icons.svg', import.meta.url), 'utf8');
    const icons = [actionIcons.attack, ...SKILL_IDS.map(id => actionIcons[id])];
    expect(new Set(icons).size).toBe(icons.length);
    expect(icons).not.toContain('fist');
    expect(icons).not.toContain('offHand');
    for (const name of icons) {
      expect(sprite).toContain(`<symbol id="${name}"`);
    }
  });

  it('默认两个槽都是普通攻击，也能读回合法技能', () => {
    expect(readMouseActions(null, 'adventurer')).toEqual([{ kind: 'attack' }, { kind: 'attack' }]);
    expect(readMouseAction({ kind: 'attack' })).toEqual({ kind: 'attack' });
    expect(readMouseAction({ kind: 'skill', id: 'fireBolt' })).toEqual({ kind: 'skill', id: 'fireBolt' });
  });

  it('拒绝未知技能、错误长度和跨职业技能', () => {
    expect(readMouseAction({ kind: 'skill', id: 'unknown' })).toBeNull();
    expect(readMouseAction({ kind: 'attack', id: 'chargedStrike' })).toBeNull();
    expect(readMouseActions([{ kind: 'attack' }], 'adventurer')).toEqual([{ kind: 'attack' }, { kind: 'attack' }]);
    expect(readMouseActions([{ kind: 'skill', id: 'fireBolt' }, { kind: 'attack' }], 'adventurer'))
      .toEqual([{ kind: 'attack' }, { kind: 'attack' }]);
    expect(readMouseActions([{ kind: 'skill', id: 'chargedStrike' }, { kind: 'skill', id: 'fireBolt' }], 'mage'))
      .toEqual([{ kind: 'attack' }, { kind: 'attack' }]);
  });

  it('同一职业的绑定可以原样保存和恢复', () => {
    const actions = [{ kind: 'skill', id: 'frostBolt' }, { kind: 'attack' }] as const;
    expect(readMouseActions(actions, 'mage')).toEqual(actions);
  });
});
