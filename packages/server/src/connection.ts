import { WebSocket } from 'ws';
import { encode } from '@mmo/shared';
import type { CHAT_VERSION, ServerMsg } from '@mmo/shared';
import type { Connection } from './entity';

const SNAPSHOT_DROP_BYTES = 1 << 20;
const DISCONNECT_BYTES = 8 << 20;
// 同一条广播发给很多玩家时只序列化一次。
const encoded = new WeakMap<ServerMsg, { text: string; size: number }>();
const pendingFlushes = new Set<() => void>();
let flushScheduled = false;

/** 千人团战不能用一整轮微任务连续写 socket，否则计时器无法推进模拟。 */
function scheduleFlush(flush: () => void): void {
  pendingFlushes.add(flush);
  if (flushScheduled) return;
  flushScheduled = true;
  setImmediate(flushControls);
}

function flushControls(): void {
  const deadline = performance.now() + 4;
  let count = 0;
  for (const flush of pendingFlushes) {
    pendingFlushes.delete(flush);
    flush();
    if (++count >= 128 || performance.now() >= deadline) break;
  }
  if (pendingFlushes.size) setImmediate(flushControls);
  else flushScheduled = false;
}

export interface WireStats { bytes: number; skippedSnapshots: number; slowDisconnects: number }

export function createConnection(
  ws: Pick<WebSocket, 'readyState' | 'bufferedAmount' | 'terminate' | 'send'>,
  chatVersion?: typeof CHAT_VERSION,
  stats?: WireStats,
  batchControls = false,
  world?: string,
  snapshot?: 4,
): Connection {
  const pending: string[] = [];
  let queued = 0;
  function flush(): void {
    // 快照会主动提前提交该连接的控制消息，删除已排队回调，避免重复占用发送额度。
    pendingFlushes.delete(flush);
    if (!pending.length) return;
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(pending.length === 1 ? pending[0] : '[' + pending.join(',') + ']');
      if (stats) stats.bytes += queued + (pending.length === 1 ? 0 : pending.length + 1);
    }
    pending.length = 0;
    queued = 0;
  }
  function canSend(): boolean {
    if (ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount + queued <= DISCONNECT_BYTES) return true;
    // 连可靠回执也无法排队时立即断开，让对端结束本次会话。
    if (stats) stats.slowDisconnects++;
    ws.terminate();
    return false;
  }

  return {
    chatVersion,
    canSend,
    sendSnapshot(bytes) {
      if (!canSend()) return false;
      flush();
      if (ws.bufferedAmount > SNAPSHOT_DROP_BYTES) {
        if (stats) stats.skippedSnapshots++;
        return false;
      }
      ws.send(bytes);
      if (stats) stats.bytes += bytes.byteLength;
      return true;
    },
    send(msg) {
      if (!canSend()) return;
      if (world && msg.t === 'welcome') msg = { ...msg, world, ...(snapshot && { snapshot }) };
      // 积压时只丢快照和瞬时战斗表现。聊天回执、实体进出视野和装备等消息需要可靠投递。
      if ((msg.t === 'snap' || msg.t === 'threatState' || msg.t === 'hit' || msg.t === 'heal' || msg.t === 'attackMiss') &&
        ws.bufferedAmount + queued > SNAPSHOT_DROP_BYTES) return;
      let data = encoded.get(msg);
      if (data === undefined) {
        const text = encode(msg);
        data = { text, size: Buffer.byteLength(text) };
        encoded.set(msg, data);
      }
      if (batchControls) {
        pending.push(data.text);
        queued += data.size;
        if (queued >= 64 * 1024) flush();
        else scheduleFlush(flush);
      } else {
        ws.send(data.text);
        if (stats) stats.bytes += data.size;
      }
    },
  };
}
