import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GAME_VERSION } from '@mmo/shared';
import { expect, it } from 'vitest';

it('README 展示的游戏版本与共享常量一致', () => {
  const readme = readFileSync(fileURLToPath(new URL('../../../README.md', import.meta.url)), 'utf8');
  const documented = readme.match(/当前游戏版本为 \*\*v([^*]+)\*\*/)?.[1];
  expect(documented).toBe(GAME_VERSION);
});

it('版本说明的首个版本与游戏版本一致，并有面向玩家的更新内容', () => {
  const notes = readFileSync(new URL('../../../docs/RELEASE_NOTES.md', import.meta.url), 'utf8');
  const latest = notes.split(/^## /m)[1] ?? '';
  expect(latest.match(/^v(\d+\.\d+\.\d+)\b/)?.[1]).toBe(GAME_VERSION);
  expect(latest).toMatch(/^- \S/m);
});
