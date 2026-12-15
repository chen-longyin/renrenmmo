import { afterEach, describe, expect, it, vi } from 'vitest';
import { AudioTracks, loadAudio } from '../src/audioTracks';
import type { Buses } from '../src/audioTracks';
import { SONGS } from '../src/valleyAudio';

function audioDevice() {
  vi.useFakeTimers();
  const network = new EventTarget();
  vi.stubGlobal('addEventListener', network.addEventListener.bind(network));
  vi.stubGlobal('removeEventListener', network.removeEventListener.bind(network));
  const sources: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
  const requests: { signal: AbortSignal; url: string; finish: (ok?: boolean) => void }[] = [];
  vi.stubGlobal('fetch', (url: URL, { signal }: RequestInit) => new Promise(resolve => requests.push({
    signal: signal!, url: url.pathname,
    finish: (ok = true) => resolve({ ok, status: ok ? 200 : 503, arrayBuffer: async () => new ArrayBuffer(10) }),
  })));
  vi.stubGlobal('OfflineAudioContext', class {
    async decodeAudioData() { return {}; }
  });
  const context = {
    get currentTime() { return (Date.now() - start) / 1000; },
    createGain() {
      return { connect: vi.fn(), disconnect: vi.fn(),
        gain: { setValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(), linearRampToValueAtTime: vi.fn() } };
    },
    createBufferSource() {
      const source = { start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn() };
      sources.push(source);
      return source;
    },
  };
  const start = Date.now();
  const tracks = new AudioTracks(context as unknown as AudioContext, {} as Buses);
  return { tracks, requests, sources, network };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('配乐分段与环境音轨', () => {
  it('重复刷新不会重复请求，切场撤销旧请求，晚到的片段不会播放', async () => {
    const { tracks, requests, sources } = audioDevice();
    tracks.update({ theme: 'title' }, true, true);
    tracks.update({ theme: 'title' }, true, true);
    expect(requests).toHaveLength(1);
    tracks.update({ theme: 'valley', backdrop: 'wind' }, true, true);
    expect(requests[0].signal.aborted).toBe(true);
    for (const file of requests) file.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(sources).toHaveLength(2);
    tracks.stop();
    for (const src of sources) expect(src.stop).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(60000);
    expect(requests).toHaveLength(3);
  });

  it('只提前三秒请求下一段，按设备时钟衔接，单独关闭音乐保留环境', async () => {
    const { tracks, requests, sources } = audioDevice();
    const scene = { theme: 'title', nearby: 'river' } as const;
    tracks.update(scene, true, true);
    for (const file of requests) file.finish();
    await vi.advanceTimersByTimeAsync(6900);
    expect(requests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(200);
    expect(requests[2].url).toContain('title-1');
    requests[2].finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(sources[2].start.mock.calls[0][0] - sources[0].start.mock.calls[0][0]).toBeCloseTo(10);
    tracks.update(scene, false, true);
    await vi.advanceTimersByTimeAsync(15000);
    expect(sources[0].stop).toHaveBeenCalledOnce();
    expect(sources[1].stop).not.toHaveBeenCalled();
    expect(requests).toHaveLength(3);
    tracks.stop();
  });

  it('战鼓抢先加载完成，巨龙配乐仍从下一拍开始，快速切场不留多条渐弱音轨', async () => {
    const { tracks, requests, sources } = audioDevice();
    tracks.update({ theme: 'dragon', rhythm: 'fury' }, true, false);
    requests[1].finish();
    await vi.advanceTimersByTimeAsync(220);
    requests[0].finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(sources[1].start.mock.calls[0][0] - sources[0].start.mock.calls[0][0]).toBeCloseTo(.625);
    tracks.update({ theme: 'valley' }, true, false);
    requests[2].finish();
    await vi.advanceTimersByTimeAsync(500);
    tracks.update({ theme: 'ruins' }, true, false);
    expect(sources[1].stop).toHaveBeenCalledOnce();
    tracks.stop();
    expect(requests.every(file => file.signal.aborted)).toBe(true);
  });

  it.each(['stonewatch', 'tidebound', 'ruins', 'valley'] as const)(
    '%s 留白后新加入的战鼓连续三轮都跟随当轮旋律', async theme => {
      const { tracks, sources } = audioDevice();
      vi.stubGlobal('fetch', async () => new Response(new ArrayBuffer(10)));
      tracks.update({ theme }, true, false);
      await vi.advanceTimersByTimeAsync(4000);
      const period = SONGS[theme] * 10 + 12;
      for (let loop = 0; loop < 3; loop++) {
        if (loop) await vi.advanceTimersByTimeAsync(period * 1000);
        const [downbeat] = sources.at(-1)!.start.mock.calls[0];
        expect(downbeat).toBeCloseTo(loop * period + .015, 6);
        tracks.update({ theme, rhythm: 'pursuit' }, true, false);
        await vi.advanceTimersByTimeAsync(0);
        const [at, offset] = sources.at(-1)!.start.mock.calls[0];
        expect(at - offset).toBeCloseTo(downbeat, 6);
        tracks.update({ theme }, true, false);
      }
      tracks.stop();
    });

  it('战鼓跨过探索曲间歇时，下一轮主曲贴合持续的鼓点，不重启战鼓', async () => {
    const { tracks, sources } = audioDevice();
    vi.stubGlobal('fetch', async () => new Response(new ArrayBuffer(10)));
    tracks.update({ theme: 'stonewatch', rhythm: 'fury' }, true, false);
    await vi.advanceTimersByTimeAsync(113000);
    const [drum, offset] = sources[1].start.mock.calls[0];
    const [next] = sources.at(-1)!.start.mock.calls[0];
    expect(next - drum).toBeGreaterThanOrEqual(112);
    expect(next - drum).toBeLessThan(112 + .625);
    const beats = (next - drum + offset) / .625;
    expect(beats).toBeCloseTo(Math.round(beats), 6);
    expect(sources).toHaveLength(12);
    expect(sources[1].stop).not.toHaveBeenCalled();
    tracks.stop();
  });

  it('图集加载失败后独立退避，无需切换静音，联网通知提前重试且不会重复请求', async () => {
    const { requests, network } = audioDevice();
    const controller = new AbortController();
    const sfx = loadAudio('sfx', controller.signal);
    const events = loadAudio('events', controller.signal);
    requests[0].finish(false);
    requests[1].finish();
    await vi.advanceTimersByTimeAsync(1999);
    await events;
    expect(requests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(requests[2].url).toContain('sfx');
    requests[2].finish(false);
    await vi.advanceTimersByTimeAsync(3999);
    expect(requests).toHaveLength(3);
    network.dispatchEvent(new Event('online'));
    network.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(10);
    expect(requests).toHaveLength(4);
    requests[3].finish();
    await sfx;
    await vi.advanceTimersByTimeAsync(60000);
    expect(requests).toHaveLength(4);
  });

  it('登录配乐自动恢复，静音时取消短音和配乐的待重试请求', async () => {
    const { tracks, requests, network, sources } = audioDevice();
    tracks.update({ theme: 'title' }, true, false);
    requests[0].finish(false);
    await vi.advanceTimersByTimeAsync(2000);
    requests[1].finish();
    await vi.advanceTimersByTimeAsync(7100);
    expect(sources).toHaveLength(1);
    expect(requests[2].url).toContain('title-1');
    requests[2].finish(false);
    const controller = new AbortController();
    const pending = expect(loadAudio('events', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    requests[3].finish(false);
    await vi.advanceTimersByTimeAsync(500);
    tracks.stop();
    controller.abort();
    await pending;
    network.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(60000);
    expect(requests).toHaveLength(4);
  });

  it('断网和传输中断持续重试，间隔上限 30 秒，明确缺失的文件不反复请求', async () => {
    audioDevice();
    const load = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ ok: true, arrayBuffer: async () => { throw new Error('传输中断'); } });
    vi.stubGlobal('fetch', load);
    const signal = new AbortController().signal;
    const pending = loadAudio('events', signal);
    for (const [i, delay] of [2, 4, 8, 16, 30, 30].entries()) {
      await vi.advanceTimersByTimeAsync(delay * 1000 - 1);
      expect(load).toHaveBeenCalledTimes(i + 1);
      if (i === 5) load.mockResolvedValueOnce(new Response(new ArrayBuffer(10)));
      await vi.advanceTimersByTimeAsync(1);
    }
    await pending;
    load.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(loadAudio('sfx', signal)).rejects.toThrow('音频未加载 sfx');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('某个文件不可用时避免每帧重试，其余音轨继续播放', async () => {
    const { tracks, requests, sources } = audioDevice();
    const scene = { theme: 'ruins', backdrop: 'forest' } as const;
    tracks.update(scene, true, true);
    requests[0].finish(false);
    requests[1].finish();
    await vi.advanceTimersByTimeAsync(0);
    tracks.update(scene, true, true);
    expect(requests).toHaveLength(2);
    expect(sources).toHaveLength(1);
    expect(sources[0].stop).not.toHaveBeenCalled();
    tracks.stop();
  });
});
