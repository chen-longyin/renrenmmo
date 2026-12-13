import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { Game } from '../src/game';
import { RenderQuality } from '../src/renderQuality';

function play(quality: RenderQuality, start: number, duration: number, step: number): number {
  let changes = 0;
  for (let at = start; at < start + duration; at += step) if (quality.update(at, true)) changes++;
  return changes;
}

describe('RenderQuality', () => {
  it('重复应用设置不重设画布，触屏自动与精细互切只调整表面与足印预算', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    vi.stubGlobal('window', { devicePixelRatio: 2 });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const quality = new RenderQuality(), setPixelRatio = vi.fn(), setSurfaceDetail = vi.fn(), setReducedDetail = vi.fn();
    const game: Game = Object.assign(Object.create(Game.prototype), {
      quality, renderer: { setPixelRatio }, remotes: new Map(),
      world: { setReducedDetail, setSurfaceDetail },
    });
    game.setQuality('auto');
    expect(setSurfaceDetail).not.toHaveBeenCalled();
    game.setQuality('high');
    game.setQuality('high');
    game.setQuality('auto');
    expect(setSurfaceDetail.mock.calls).toEqual([[true], [false]]);
    expect(setPixelRatio).not.toHaveBeenCalled();
    expect(setReducedDetail).not.toHaveBeenCalled();
    game.setQuality('low');
    game.setQuality('low');
    expect(setPixelRatio).toHaveBeenCalledOnce();
    expect(setReducedDetail).toHaveBeenCalledWith(true);
    game.setQuality('auto');
    expect(setPixelRatio).toHaveBeenCalledTimes(2);
    expect(setReducedDetail).toHaveBeenLastCalledWith(false);
    expect(setSurfaceDetail).toHaveBeenLastCalledWith(false);
  });

  it('触摸设备自动档节省贴图显存，手动精细可开启，自动慢帧降档会关闭', () => {
    const quality = new RenderQuality();
    expect(quality.detailedSurfaces(true)).toBe(false);
    expect(quality.detailedSurfaces(false)).toBe(true);
    quality.setMode('high');
    expect(quality.detailedSurfaces(true)).toBe(true);
    quality.setMode('low');
    expect(quality.detailedSurfaces(false)).toBe(false);
    quality.setMode('auto');
    play(quality, 0, 12000, 65);
    expect(quality.detailedSurfaces(false)).toBe(false);
  });

  it('稳定帧率下保持全画质', () => {
    expect(play(new RenderQuality(), 0, 12000, 16)).toBe(0);
  });

  it('慢帧持续多个窗口才降档一次', () => {
    const quality = new RenderQuality();
    expect(play(quality, 0, 3600, 65)).toBe(0);
    expect(play(quality, 3600, 9000, 65)).toBe(1);
    expect(play(quality, 12600, 8000, 16)).toBe(0);
  });

  it('后台暂停会清掉此前正在累计的慢帧', () => {
    const quality = new RenderQuality();
    expect(play(quality, 0, 4900, 70)).toBe(0);
    expect(quality.update(4900, false)).toBe(false);
    expect(play(quality, 12900, 3200, 70)).toBe(0);
    expect(play(quality, 16100, 4900, 70)).toBe(1);
  });

  it('可从自动降档恢复精细，固定档位不会被慢帧覆盖', () => {
    const quality = new RenderQuality();
    expect(play(quality, 0, 12000, 65)).toBe(1);
    expect(quality.lowDetail).toBe(true);
    expect(quality.setMode('high')).toBe(true);
    expect(play(quality, 12000, 12000, 65)).toBe(0);
    expect(quality.lowDetail).toBe(false);
    expect(quality.setMode('low')).toBe(true);
    expect(quality.lowDetail).toBe(true);
    expect(quality.setMode('auto')).toBe(true);
    expect(quality.lowDetail).toBe(false);
    expect(play(quality, 24000, 3000, 65)).toBe(0);
    expect(play(quality, 27000, 9000, 65)).toBe(1);
    expect(quality.setMode('auto')).toBe(false);
    expect(quality.lowDetail).toBe(true);
  });
});
