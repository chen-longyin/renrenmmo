import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { ThemeSpec } from '../config/world-extension/themeConfig';
import type { GameMenu } from '../src/gameMenu';
import { clientStyles } from './fontFixture';

declare const HudUI: typeof import('../src/hud');

export async function setupHud(chromiumPath: string, theme?: ThemeSpec) {
  const { build } = await import('vite');
  const output = await build({
    root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, publicDir: false, logLevel: 'error',
    define: theme ? { __MMO_THEME__: JSON.stringify(theme) } : {},
    build: { write: false, lib: { entry: 'src/hud.ts', formats: ['iife'], name: 'HudUI' } },
  });
  const bundle = Array.isArray(output) ? output[0] : output;
  if (!('output' in bundle)) throw Error('未生成角色状态栏');
  const code = bundle.output[0].code;
  const { chromium } = createRequire(new URL('../../../tools/models/package.json', import.meta.url))('playwright-core');
  const browser = await chromium.launch({ executablePath: chromiumPath, args: ['--no-sandbox'] });
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const css = clientStyles();
  async function open(width: number, height: number, mobile: boolean) {
    const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile });
    await page.setContent(html.split('<div id="overlay">')[0]);
    await page.addStyleTag({ content: css });
    if (theme) {
      await page.addStyleTag({ content: readFileSync(new URL('../src/world-extension/worldTheme.css', import.meta.url), 'utf8') });
      await page.evaluate((preset: string) => { document.documentElement.dataset.worldTheme = preset; }, theme.palette);
    }
    await page.addScriptTag({ content: code });
    const handle = await page.evaluateHandle(() => {
      const root = document.querySelector<HTMLElement>('#hud')!;
      const menu: Pick<GameMenu, 'element' | 'setSettings'> = { element: document.querySelector('#game-menu')!, setSettings() {} };
      const hud = new HudUI.Hud(root, document.querySelector('#banner')!, menu as GameMenu);
      hud.show();
      return hud;
    });
    return { page, handle };
  }
  return { browser, open };
}
