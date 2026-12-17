import { DISCARD_ERRORS, DROP_LIFETIME_MS, ITEMS, enhanceName } from '@mmo/shared';
import type { Bag, DiscardRequest, DiscardReceipt, DiscardErrorReason } from '@mmo/shared';
import { DiscardFlow } from './discardFlow';
import { itemIcon } from './ui';

function sessionId(): string {
  // getRandomValues 也可用于普通 HTTP 预览，避免新增对安全上下文的要求。
  const hex = [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** 独立于背包重绘，避免金币或生命变化打断数量输入与焦点。 */
export class DiscardDialog {
  private readonly flow = new DiscardFlow(sessionId());
  private readonly dialog = document.createElement('dialog');
  private readonly title = document.createElement('h3');
  private readonly item = document.createElement('div');
  private readonly quantity = document.createElement('input');
  private readonly confirm = document.createElement('button');
  private readonly less = document.createElement('button');
  private readonly more = document.createElement('button');
  private readonly all = document.createElement('button');
  private bag: Bag = { gold: 0, slots: [] };

  constructor(private readonly send: (request: DiscardRequest) => boolean,
    private readonly feedback: (message: string) => void) {
    this.dialog.className = 'discard-dialog';
    this.dialog.setAttribute('aria-labelledby', 'discard-title');
    this.dialog.setAttribute('aria-describedby', 'discard-warning');
    this.title.id = 'discard-title';
    this.title.textContent = '丢弃物品';
    this.item.className = 'discard-item';
    const warning = document.createElement('p');
    warning.id = 'discard-warning';
    warning.textContent = `丢弃后所有阵营的玩家均可拾取，${DROP_LIFETIME_MS / 1000} 秒后消失。请站定并脱战后操作。`;
    const row = document.createElement('div');
    row.className = 'discard-quantity';
    const label = document.createElement('label');
    label.htmlFor = 'discard-count';
    label.textContent = '数量';
    this.quantity.id = 'discard-count';
    this.quantity.type = 'number';
    this.quantity.inputMode = 'numeric';
    this.quantity.min = '1';
    this.quantity.step = '1';
    this.quantity.oninput = () => this.updateControls();
    this.less.textContent = '−'; this.less.ariaLabel = '减少丢弃数量';
    this.more.textContent = '+'; this.more.ariaLabel = '增加丢弃数量';
    this.all.textContent = '全部';
    const setCount = (n: number): void => { this.quantity.value = String(n); this.updateControls(); };
    this.less.onclick = () => setCount(Math.max(1, (this.quantity.valueAsNumber || 1) - 1));
    this.more.onclick = () => setCount(Math.min(this.flow.selection?.expectedCount ?? 1, (this.quantity.valueAsNumber || 0) + 1));
    this.all.onclick = () => setCount(this.flow.selection?.expectedCount ?? 1);
    row.append(label, this.less, this.quantity, this.more, this.all);
    const actions = document.createElement('div');
    actions.className = 'discard-actions';
    const cancel = document.createElement('button');
    cancel.textContent = '取消';
    cancel.autofocus = true;
    cancel.onclick = () => this.close();
    this.confirm.className = 'discard-confirm';
    this.confirm.textContent = '确认丢弃';
    this.confirm.onclick = () => {
      const request = this.flow.submit(this.bag, this.quantity.valueAsNumber);
      if (!request) return;
      this.close();
      this.feedback('正在确认丢弃，请勿重复操作…');
      if (!this.send(request)) {
        this.flow.finish(request.requestId);
        this.feedback('连接已断开，尚未发送丢弃请求。');
      }
    };
    actions.append(cancel, this.confirm);
    this.dialog.append(this.title, this.item, warning, row, actions);
    for (const b of this.dialog.querySelectorAll('button')) { b.type = 'button'; b.classList.add('armory-action'); }
    this.dialog.addEventListener('cancel', ev => { ev.preventDefault(); this.close(); });
    // 原生 dialog 管理焦点和 Esc，按键不再传给地图快捷键或聊天。
    this.dialog.addEventListener('keydown', ev => ev.stopPropagation());
    window.visualViewport?.addEventListener('resize', this.layout);
    window.visualViewport?.addEventListener('scroll', this.layout);
    window.addEventListener('resize', this.layout);
    document.body.append(this.dialog);
  }

  get pending(): boolean { return this.flow.pending !== null; }

  show(index: number): void {
    if (!this.flow.select(this.bag, index)) return;
    const { item, expectedCount, expectedEnhance, expectedGem } = this.flow.selection!;
    const name = enhanceName(ITEMS[item].name, expectedEnhance ?? 0);
    const socket = expectedGem ? ` · ${ITEMS[expectedGem].name}将随武器丢弃` : ITEMS[item].weapon ? ' · 空孔' : '';
    this.item.replaceChildren(itemIcon(item), document.createTextNode(`${name} × ${expectedCount}${socket}`));
    this.item.dataset.quality = ITEMS[item].quality;
    this.quantity.max = String(expectedCount);
    this.quantity.value = '1';
    this.quantity.disabled = expectedCount === 1;
    this.updateControls();
    this.dialog.showModal();
    this.layout();
  }

  inventory(bag: Bag, receipt?: DiscardReceipt): void {
    this.bag = bag;
    if (!this.flow.update(bag)) {
      this.close();
      this.feedback(DISCARD_ERRORS.changed);
    }
    if (this.flow.confirm(receipt)) this.feedback(`已丢弃 ${ITEMS[receipt!.item].name} × ${receipt!.count}。`);
  }

  error(requestId: string, reason: DiscardErrorReason): void {
    if (this.flow.finish(requestId)) this.feedback(DISCARD_ERRORS[reason]);
  }

  close(): void {
    this.flow.selection = null;
    if (this.dialog.open) this.dialog.close();
  }

  reset(): void { this.close(); this.flow.reset(); }

  private readonly layout = (): void => {
    if (!this.dialog.open) return;
    const viewport = window.visualViewport;
    this.dialog.style.setProperty('--discard-view-height', `${viewport?.height ?? innerHeight}px`);
    this.dialog.style.setProperty('--discard-view-top', `${viewport?.offsetTop ?? 0}px`);
  };

  private updateControls(): void {
    const n = this.quantity.valueAsNumber, max = this.flow.selection?.expectedCount ?? 0;
    this.confirm.disabled = !Number.isSafeInteger(n) || n < 1 || n > max;
    this.less.disabled = !Number.isFinite(n) || n <= 1;
    this.more.disabled = !Number.isFinite(n) || n >= max;
    this.all.disabled = max <= 1 || n === max;
  }
}
