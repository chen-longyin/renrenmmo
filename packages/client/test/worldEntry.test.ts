import { afterEach, expect, it, vi } from 'vitest';
import { CLOSE_MAP_MISMATCH, GAME_PROTOCOL_VERSION, MAP_LAYOUT_VERSION } from '@mmo/shared';
import { Net } from '../src/net';
import { prepareMap } from '../src/prepareMap';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('客户端拒收发给其他世界的 welcome', () => {
  class Socket {
    static OPEN = 1;
    static active: Socket;
    readyState = 1;
    close = vi.fn();
    onmessage!: (e: { data: string }) => void;
    constructor() { Socket.active = this; }
  }
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('location', { protocol: 'http:', host: 'localhost' });
  const net = new Net();
  net.onMessage = vi.fn();
  net.connect('test');
  Socket.active.onmessage({ data: JSON.stringify({ t: 'welcome', selfId: 1, seed: 1, serverTime: 20,
    protocolVersion: GAME_PROTOCOL_VERSION, mapVersion: MAP_LAYOUT_VERSION, world: 'another' }) });
  expect(Socket.active.close).toHaveBeenCalledWith(CLOSE_MAP_MISMATCH, expect.any(String));
  expect(net.onMessage).not.toHaveBeenCalled();
});

it('取消未完成的地图工作会关闭 worker，下次进场能重试同一个种子', async () => {
  const ended = vi.fn();
  class Worker {
    postMessage() {}
    terminate = ended;
  }
  vi.stubGlobal('Worker', Worker);
  vi.stubGlobal('OffscreenCanvas', class {});
  for (let i = 0; i < 2; i++) {
    const abort = new AbortController();
    const waiting = prepareMap(42, abort.signal);
    abort.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
  }
  expect(ended).toHaveBeenCalledTimes(2);
});
