import { it, expect } from 'vitest';
import { missingSkillSource, suppliesStrike } from '@mmo/shared';
import { unavailableSkill, type ActionAvailability } from '../src/actionBar';

it('试穿展示候选来源，只有服务器确认的主手才能解锁动作栏', () => {
  const info: ActionAvailability = { level: 1, hp: 100, maxHp: 100, items: {}, potionReadyAt: 0, cooldowns: {} };
  const check = () => unavailableSkill('chargedStrike', 'adventurer', info, 10);
  expect(check()).toBe('');
  info.policy = 'blade-v1';
  expect(suppliesStrike('blade_1')).toBe(true);
  expect(check()).not.toBe('');
  info.mainHand = 'blade_1';
  expect(check()).toBe('');
  expect(unavailableSkill('chargedStrike', 'knight', info, 10)).not.toBe('');
  info.cooldowns.chargedStrike = 100;
  expect(check()).toBe('冷却中');
  info.mainHand = 'axe_1';
  expect(check()).toBe('需要装备剑');
  expect(missingSkillSource(info.policy, 'jump', null)).toBe(false);
  expect(missingSkillSource(info.policy, 'dodge', null)).toBe(false);
});
