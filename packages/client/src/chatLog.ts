import type { ChatEntry } from '@mmo/shared';

/** 只增删发生变化的消息行，保留滚动中的阅读位置和可点击的角色名。 */
export class ChatLog {
  private readonly rows = new Map<number, HTMLLIElement>();
  following = true;

  constructor(private readonly list: HTMLOListElement) {}

  reset(): void {
    this.following = true;
    this.rows.clear();
    this.list.replaceChildren();
  }

  scrolled(): void {
    if (this.list.clientHeight) {
      this.following = this.list.scrollHeight - this.list.clientHeight - this.list.scrollTop <= 2;
    }
  }

  goToLatest(): void {
    this.following = true;
    this.list.scrollTop = this.list.scrollHeight;
  }

  reveal(id: number): void {
    const row = this.rows.get(id);
    if (row) {
      this.list.scrollTop = row.offsetTop;
      this.scrolled();
    }
  }

  isVisible(id: number): boolean {
    const row = this.rows.get(id);
    const height = this.list.clientHeight;
    if (!row || !row.offsetHeight || !height) return false;
    const top = this.list.scrollTop;
    const visible = Math.min(row.offsetTop + row.offsetHeight, top + height) - Math.max(row.offsetTop, top);
    // 聊天记录被队伍栏压到不足一行时，边缘露出的几个像素不能算读到消息。
    if (visible <= 0) return false;
    const view = this.list.ownerDocument?.defaultView;
    const style = view?.getComputedStyle(this.list);
    const lineHeight = parseFloat(style?.lineHeight ?? '') || 16;
    const readable = Math.min(row.offsetHeight, Math.max(lineHeight, height / 2)) - 1;
    if (visible < readable) return false;
    if (!style || !view) return true;
    if (style.visibility !== 'visible') return false;
    const listRect = this.list.getBoundingClientRect(), rowRect = row.getBoundingClientRect();
    if (!listRect.height || !rowRect.height) return false;
    const viewport = view.visualViewport;
    const left = viewport?.offsetLeft ?? 0, topEdge = viewport?.offsetTop ?? 0;
    const right = left + (viewport?.width ?? view.innerWidth);
    const bottom = topEdge + (viewport?.height ?? view.innerHeight);
    if (Math.min(rowRect.right, listRect.right, right) <= Math.max(rowRect.left, listRect.left, left)) return false;
    const shown = Math.min(rowRect.bottom, listRect.bottom, bottom) - Math.max(rowRect.top, listRect.top, topEdge);
    return shown >= readable * (rowRect.height / row.offsetHeight);
  }

  /** 按实际换行高度容纳最近的消息，旧记录仍可向上滚动查看。 */
  recentHeight(count: number): number {
    const rows = [...this.rows.values()];
    if (!rows.length || count <= 0) return 0;
    // 跨行测量，避免 HUD 缩放产生的小数行高逐条取整后累积误差。
    const first = rows[Math.max(0, rows.length - count)], last = rows[rows.length - 1];
    return last.offsetTop + last.offsetHeight - first.offsetTop;
  }

  /** 切换字号或删除旧消息时，保留第一条可见消息和在该条中的相对位置。 */
  preservePosition(update: () => void, retained?: ReadonlySet<number>): void {
    const restore = this.capturePosition(retained);
    update();
    restore();
  }

  /** 字体下载时布局可能跨帧变化。回看期间滚动、换频道或移除锚点后不恢复过期位置。 */
  capturePosition(retained?: ReadonlySet<number>): () => void {
    let anchor: HTMLLIElement | undefined, anchorId = 0;
    let fraction = 0;
    if (!this.following) {
      const top = this.list.scrollTop;
      for (const [id, row] of this.rows) {
        if ((!retained || retained.has(id)) && row.offsetTop + row.offsetHeight > top && row.offsetHeight) {
          anchor = row;
          anchorId = id;
          fraction = (top - row.offsetTop) / row.offsetHeight;
          break;
        }
      }
    }
    return () => {
      if (this.following) this.goToLatest();
      else if (anchor && this.rows.get(anchorId) === anchor) {
        this.list.scrollTop = anchor.offsetTop + fraction * anchor.offsetHeight;
      }
    };
  }

  render(messages: readonly ChatEntry[], makeRow: (message: ChatEntry) => HTMLLIElement): void {
    const retained = new Set(messages.map(m => m.id));
    this.preservePosition(() => {
      for (const [id, row] of this.rows) {
        if (!retained.has(id)) { row.remove(); this.rows.delete(id); }
      }
      for (const message of messages) {
        if (this.rows.has(message.id)) continue;
        const row = makeRow(message);
        this.rows.set(message.id, row);
        this.list.append(row);
      }
    }, retained);
  }
}
