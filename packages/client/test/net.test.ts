import { afterEach, expect, it, vi } from 'vitest';
import { CLOSE_MAP_MISMATCH, encodeSnapshot, GAME_PROTOCOL_VERSION, MAP_LAYOUT_VERSION } from '@mmo/shared';
import { Net } from '../src/net';

afterEach(() => vi.unstubAllGlobals());

it('协议升级拒绝旧欢迎包，不需要改变地图布局版本', () => {
  expect(GAME_PROTOCOL_VERSION).toBe(45);
  class Socket {
    static OPEN = 1;
    static current: Socket;
    readyState = 1;
    onmessage!: (event: { data: string }) => void;
    close = vi.fn();
    send() {}
    constructor() { Socket.current = this; }
  }
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('location', { protocol: 'http:', host: 'localhost' });
  const net = new Net(), accepted = vi.fn(); net.onMessage = accepted; net.connect('测试');
  const welcome = { t: 'welcome', selfId: 1, seed: 1, serverTime: 1, mapVersion: MAP_LAYOUT_VERSION };
  Socket.current.onmessage({ data: JSON.stringify(welcome) });
  expect(Socket.current.close).toHaveBeenCalledWith(CLOSE_MAP_MISMATCH, expect.any(String));
  expect(accepted).not.toHaveBeenCalled();
  Socket.current.onmessage({ data: JSON.stringify({ ...welcome, protocolVersion: GAME_PROTOCOL_VERSION - 1 }) });
  expect(Socket.current.close).toHaveBeenCalledTimes(2);
  expect(Socket.current.close).toHaveBeenCalledWith(CLOSE_MAP_MISMATCH, expect.any(String));
  expect(accepted).not.toHaveBeenCalled();
  Socket.current.onmessage({ data: JSON.stringify({ ...welcome, protocolVersion: GAME_PROTOCOL_VERSION }) });
  expect(accepted).toHaveBeenCalledTimes(1);
});

it('缺少首个基线时只请求一次关键帧，关键帧之后独立恢复增量', () => {
  class Socket {
    static OPEN = 1;
    static current: Socket;
    readyState = 1;
    sent: string[] = [];
    onmessage!: (event: { data: ArrayBuffer }) => void;
    constructor() { Socket.current = this; }
    send(data: string) { this.sent.push(JSON.parse(data).t); }
    frame(seq: number, base: number) {
      this.onmessage({ data: encodeSnapshot({ seq, base, time: seq * 100, entities: [[1, seq, 1, 0, 100]] }).buffer });
    }
  }
  vi.stubGlobal('WebSocket', Socket);
  vi.stubGlobal('location', { protocol: 'http:', host: 'localhost' });
  const net = new Net(), times: number[] = [];
  net.onMessage = m => { if (m.t === 'snap') times.push(m.time); };
  net.connect('测试');
  const socket = Socket.current;
  socket.frame(2, 1); socket.frame(3, 2);
  expect(socket.sent).toEqual(['syncReady']);
  expect(times).toEqual([]);
  socket.frame(4, 0); socket.frame(5, 4);
  socket.frame(8, 7); socket.frame(9, 8); socket.frame(10, 0);
  expect(times).toEqual([400, 500, 1000]);
  expect(socket.sent).toEqual(['syncReady', 'syncReady']);
});
