import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import type { MilitaryRequest, MilitaryStatus } from '@mmo/shared';
import type { MilitaryPanel } from '../src/militaryPanel';

const chromiumPath = process.env.MMO_AUTH_TEST_CHROMIUM;
declare const MilitaryUI: typeof import('../src/militaryPanel');
interface Fixture { panel: MilitaryPanel; requests: MilitaryRequest[]; status: MilitaryStatus }

it.skipIf(!chromiumPath)('电脑和手机军需按领取时军衔展示，等待回执时不重复提交，跨周查榜可重试', async () => {
  const { build } = await import('vite');
  const output = await build({
    root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, publicDir: false, logLevel: 'error',
    build: { write: false, lib: { entry: 'src/militaryPanel.ts', formats: ['iife'], name: 'MilitaryUI' } },
  });
  const bundle = Array.isArray(output) ? output[0] : output;
  if (!('output' in bundle)) throw Error('未生成军衔组件');
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const browser = await chromium.launch({ executablePath: chromiumPath,
    args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    for (const [width, height] of [[390, 844], [844, 390], [1280, 800]]) {
      const mobile = width < 1000, activate = mobile ? 'tap' : 'click';
      const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
      await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1">');
      const now = Date.now();
      await page.clock.install({ time: now });
      await page.clock.pauseAt(now + 60_000);
      await page.addStyleTag({ content: css });
      await page.addScriptTag({ content: bundle.output[0].code });
      const fixture = await page.evaluateHandle((): Fixture => {
        const requests: MilitaryRequest[] = [];
        const hud = { onBeforePanelOpen: null, closePanels() {}, hideItemTooltip() {}, setExternalPanel() {} };
        const panel = new MilitaryUI.MilitaryPanel(hud, msg => { requests.push(msg); return true; }, () => {});
        panel.show('career');
        const status: MilitaryStatus = { rank: 7, total: 875, combat: 200, week: '2026-12-14',
          current: { total: 30, transport: 0, combat: 30, opponents: 3, claimed: false },
          history: { total: 0, transport: 0, combat: 0 } };
        return { panel, requests, status };
      });
      const content = page.locator('.military-content');
      expect(await content.innerText()).toContain('15 级');
      await fixture.evaluate(({ panel, status }: Fixture) => { panel.update(status); panel.setNear(true); });
      expect(await content.innerText()).toContain('上尉');
      await page.locator('.military-ranks summary')[activate]();
      expect(await page.locator('.military-ranks .military-line').count()).toBe(15);
      await page.locator('[data-page=supply]')[activate]();
      const claim = page.locator('.military-claim');
      const counts = content.locator('.military-item b');
      expect(await counts.allTextContents()).toEqual(['× 2', '× 2', '× 3']);
      await claim[activate]();
      await fixture.evaluate(({ panel, status }: Fixture) => panel.update(status));
      expect(await claim.isDisabled()).toBe(true);
      expect(await fixture.evaluate(({ requests }: Fixture) => requests)).toEqual([{ t: 'claimMilitary', week: '2026-12-14' }]);
      await fixture.evaluate(({ panel, status }: Fixture) => {
        status.current.claimed = true;
        status.current.claimedRank = status.rank;
        panel.update(status, '本周军需补给已放入行囊。');
        Object.assign(status, { rank: 8, total: 885, combat: 210 });
        panel.update(status);
      });
      expect(await claim.textContent()).toBe('本周已领取');
      expect(await content.innerText()).toContain('上尉 · 领取时军衔');
      expect(await counts.allTextContents()).toEqual(['× 2', '× 2', '× 3']);
      expect(await content.evaluate((el: HTMLElement) =>
        el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
      await fixture.evaluate(({ panel, status }: Fixture) => {
        delete status.current.claimedRank;
        panel.update(status);
      });
      expect(await claim.textContent()).toBe('本周已领取');
      expect(await counts.count()).toBe(0);
      await page.locator('[data-page=board]')[activate]();
      const queries = () => fixture.evaluate(({ requests }: Fixture) => requests.filter(r => r.t === 'militaryBoard').length);
      expect(await queries()).toBe(1);
      await fixture.evaluate(({ panel, status }: Fixture) => {
        const board = { rows: [], place: null }, boards = { total: board, transport: board, combat: board };
        const old = { week: status.week, faction: 'stonewatch' as const, boards };
        panel.ranking(old);
        panel.update({ ...status, week: '2026-12-21',
          current: { total: 0, transport: 0, combat: 0, opponents: 0, claimed: false } });
        panel.ranking(old);
      });
      expect(await queries()).toBe(2);
      expect(await content.innerText()).toContain('正在读取周榜');
      await page.clock.fastForward(1500);
      expect(await queries()).toBe(3);
      await page.clock.fastForward(3000);
      expect(await queries()).toBe(3);
      expect(await content.innerText()).toContain('请点击刷新');
      await page.getByText('刷新', { exact: true })[activate]();
      expect(await content.innerText()).toContain('正在读取周榜');
      await fixture.evaluate(({ panel }: Fixture) => {
        const board = { rows: [], place: null };
        panel.ranking({ week: '2026-12-21', faction: 'stonewatch', boards: { total: board, transport: board, combat: board } });
      });
      await page.clock.fastForward(3000);
      expect(await queries()).toBe(4);
      expect(await content.innerText()).toContain('本周暂无记录');
      await page.locator('[data-page=supply]')[activate]();
      expect(await counts.allTextContents()).toEqual(['× 2', '× 2', '× 4']);
      expect(await claim.textContent()).toBe('还需 30 军功');
      expect(await page.locator('.military-message').textContent()).toBe('');
      await page.close();
    }
  } finally { await browser.close(); }
}, 20000);
