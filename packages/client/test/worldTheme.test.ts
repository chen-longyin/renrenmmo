import { describe, expect, it } from 'vitest';
import { FACTION_NAMES, VILLAGE_NAMES } from '@mmo/shared';
import { configuredTheme } from '../config/world-extension/themeConfig';
import { applyWorldTheme, healthVariant, worldLabels } from '../src/world-extension/worldTheme';
import type { Hud } from '../src/hud';
import example from '../../../docs/shore.theme.json';
import { setupHud } from './hudFixture';

const source = JSON.stringify(example);
const theme = configuredTheme(source, true)!;

describe('世界显示字段', () => {
  it('默认值不要求世界，缺省阵营沿用原名且不修改共享表', () => {
    expect(configuredTheme(undefined, false)).toBeNull();
    expect(worldLabels(null).FACTION_NAMES).toBe(FACTION_NAMES);
    expect(worldLabels({ ...theme, factions: undefined }).VILLAGE_NAMES).toBe(VILLAGE_NAMES);
    expect(worldLabels(theme).FACTION_NAMES.stonewatch).toBe(example.factions.stonewatch.name);
    expect(FACTION_NAMES.stonewatch).not.toBe(example.factions.stonewatch.name);
    expect(worldLabels(theme).VILLAGE_NAMES.tidebound).toBe(example.factions.tidebound.village);
  });

  it('拒绝未绑定、未授权字段、脚本、混淆阵营及超长文本', () => {
    expect(() => configuredTheme(source, false)).toThrow();
    for (const patch of [
      { revision: 2 }, { health: ['segments'] }, { palette: 'url(x)' }, { onClick: 'attack' },
      { title: '<script>' }, { story: 'x'.repeat(29) }, { title: ' ' }, { note: 'abc\u202e' },
      { factions: {} }, { factions: { ...example.factions, stranger: {} } },
      { factions: { ...example.factions, stonewatch: example.factions.tidebound } },
    ]) expect(() => configuredTheme(JSON.stringify({ ...theme, ...patch }), true)).toThrow();
  });

  it('只写固定的文案位置，保留表单与原生目标生命条', () => {
    const title = { textContent: '' };
    const root = { dataset: {}, querySelector: (selector: string) => selector === '.auth-brand h1' ? title : null };
    applyWorldTheme(root as unknown as HTMLElement, theme);
    expect(title.textContent).toBe(theme.title);
    expect(root.dataset).toEqual({ worldTheme: 'estuary' });
    expect(healthVariant(null, 'player')).toBeUndefined();
    expect(healthVariant(theme, 'target')).toBeUndefined();
    expect(healthVariant({ ...theme, health: 'native' }, 'player')).toBeUndefined();
    expect(healthVariant(theme, 'player')).toBe('segments');
  });
});

const chromium = process.env.MMO_AUTH_TEST_CHROMIUM;

it.skipIf(!chromium)('生命条边界、目标隔离及背包拖放沿用宿主回调', async () => {
  const fixture = await setupHud(chromium!, theme);
  try {
    const { page, handle } = await fixture.open(1366, 768, false);
    const readings = await handle.evaluate((hud: Hud) => {
      hud.enterPlayer({ name: '测试', classId: 'mage', level: 30 }, 'male');
      hud.setHp(100, 100);
      hud.setInventory({ gold: 0, slots: [{ item: 'potion', count: 2 }] }, {});
      const meter = document.querySelector<HTMLElement>('.unit-player [role="meter"]')!;
      hud.onSwap = (from, to) => { document.body.dataset.swap = [from, to].join(','); };
      hud.toggleBag();
      return [[0, 0], [0, 100], [1, 100], [25, 100], [26, 100], [100, 100], [300, 200]].map(([hp, max]) => {
        hud.setHp(hp, max);
        return [meter.dataset.health, meter.getAttribute('aria-valuenow'), meter.getAttribute('aria-valuemax'),
          meter.querySelector<HTMLElement>('.unit-health-fill')!.style.width, !!meter.closest('.critical'),
          getComputedStyle(meter, '::before').pointerEvents];
      });
    });
    expect(readings).toEqual([[0, 0, 0], [0, 100, 0], [1, 100, 1], [25, 100, 25],
      [26, 100, 26], [100, 100, 100], [200, 200, 100]]
      .map(([hp, max, percent]) => ['segments', String(hp), String(max), percent + '%', percent <= 25, 'none']));
    expect(await page.locator('.unit-target [data-health]').count()).toBe(0);
    const source = page.locator('.pack-cell[data-index="0"]');
    expect(await source.getAttribute('draggable')).toBe('true');
    await source.dragTo(page.locator('.pack-cell[data-index="2"]'), { timeout: 4500 });
    expect(await page.locator('body').getAttribute('data-swap')).toBe('0,2');
  } finally {
    await fixture.browser.close();
  }
}, 30000);
