import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateMap, type GameMap } from '@mmo/shared';
import type { Hud } from '../src/hud';
import { setupHud } from './hudFixture';

const chrome = process.env.MMO_AUTH_TEST_CHROMIUM;

describe.skipIf(!chrome)('世界地图资源手势', () => {
  let fixture: Awaited<ReturnType<typeof setupHud>>;
  beforeAll(async () => { fixture = await setupHud(chrome!); }, 30_000);
  afterAll(async () => { await fixture?.browser.close(); });

  async function open(width: number, height: number, mobile: boolean) {
    const { page, handle } = await fixture.open(width, height, mobile);
    const map = generateMap(20261127);
    // 保留真实地标、资源与布局，跳过与点选无关的全图地形和装饰传输。
    const data: GameMap = {
      ...map, obstacles: [], blocked: new Uint8Array(), terrain: new Uint8Array(),
      expansion: { ...map.expansion!, biomes: new Uint8Array(), elevation: new Uint8Array() },
    };
    const log = await handle.evaluateHandle((hud: Hud, world: GameMap) => {
      const hits: string[] = [];
      hud.worldMap.onMine = o => hits.push(o.id);
      hud.worldMap.setMap(world, document.createElement('canvas'));
      hud.worldMap.setPlayer(249, 362, 0);
      hud.toggleMap();
      return hits;
    }, data);
    const hits = () => log.evaluate((ids: string[]) => ids.splice(0));
    // 从已绘制帧读取实际热区，避免测试另外实现一套避让、缩放和分组。
    const frame = () => handle.evaluate(async (hud: Hud) => {
      await document.fonts.ready;
      // 转屏后第一帧的布局可能已变，ResizeObserver 尚未按新尺寸重绘热区。
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const panel = hud.worldMap, side = panel.canvas.clientWidth;
      const rect = panel.canvas.getBoundingClientRect();
      const points: Record<string, { x: number; y: number; count: number }> = {};
      for (let z = 0; z < side; z += 8) for (let x = 0; x < side; x += 8) {
        const m = panel['hitResource']?.({ x, z });
        if (!m || points[m.nodes[0].id]) continue;
        for (const node of m.nodes) points[node.id] = {
          x: rect.left + m.x * rect.width / side, y: rect.top + m.z * rect.height / side, count: m.nodes.length,
        };
      }
      return points;
    });
    return { page, hits, frame };
  }

  it('拖回起点、合并移动事件、失去捕获或操作地图按钮都不导航，下一次点选仍有效', async () => {
    const { page, hits, frame } = await open(1366, 768, false);
    try {
      const id = 'mine_stonewatch_i';
      const { x, y, count } = (await frame())[id];
      expect(count).toBe(1);
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 50, y);
      await page.mouse.move(x, y);
      await page.mouse.up();
      const canvas = page.locator('.world-map-frame canvas');
      for (const action of ['pointerup', 'lostpointercapture', 'locate']) {
        await page.mouse.down();
        await canvas.evaluate((el: HTMLCanvasElement, type: string) => {
          if (type === 'locate') document.querySelector<HTMLButtonElement>('.world-map-control-locate')!.click();
          else el.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: 0, clientY: 0 }));
        }, action);
        await page.mouse.up();
      }
      expect(await hits()).toEqual([]);
      await page.mouse.click(x, y);
      expect(await hits()).toEqual([id]);
    } finally { await page.close(); }
  }, 20_000);

  it('转屏和双指缩放不导航，窄屏总览能展开林场并逐棵选中', async () => {
    const { page, hits, frame } = await open(390, 844, true);
    try {
      const cdp = await page.context().newCDPSession(page);
      const touch = (type: string, ...points: { x: number; y: number }[]) =>
        cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(({ x, y }, id) => ({ x, y, id })) });
      await touch('touchStart', (await frame()).mine_stonewatch_i);
      await page.setViewportSize({ width: 844, height: 390 });
      const { x, y } = (await frame()).mine_stonewatch_i;
      await touch('touchEnd');
      await touch('touchStart', { x, y }, { x: x + 24, y: y + 24 });
      await touch('touchMove', { x, y }, { x: x + 48, y: y + 48 });
      await touch('touchEnd');
      expect(await hits()).toEqual([]);
      expect(Object.keys(await frame()).length).toBeLessThan(41);
      await page.locator('.world-map-control-out').click({ clickCount: 4 });
      await page.setViewportSize({ width: 400, height: 390 });
      const overview = await frame();
      expect(Object.keys(overview)).toHaveLength(41);
      const group = overview.timber_birch_a;
      expect(group.count).toBe(4);
      await page.touchscreen.tap(group.x, group.y);
      expect(await hits()).toEqual([]);
      const detail = await frame();
      for (const id of ['timber_birch_a', 'timber_birch_b', 'timber_birch_c', 'timber_birch_d', 'hearth_birch']) {
        const node = detail[id];
        expect(node.count).toBe(1);
        await page.touchscreen.tap(node.x, node.y);
        expect(await hits()).toEqual([id]);
      }
    } finally { await page.close(); }
  }, 20_000);
});
