import { prepareDiscard } from '@mmo/shared';
import type { Bag, DiscardSelection, DiscardRequest, DiscardReceipt } from '@mmo/shared';

/** 普通背包更新不能完成丢弃请求；关闭窗口也不能使未确认请求再次发送。 */
export class DiscardFlow {
  selection: DiscardSelection | null = null;
  pending: DiscardRequest | null = null;
  private sequence = 0;

  constructor(private readonly session: string) {}

  select(bag: Bag, index: number): boolean {
    const stack = bag.slots[index];
    if (this.pending || !stack || stack.item === 'gold') return false;
    this.selection = { index, item: stack.item, expectedCount: stack.count,
      ...(stack.gem && { expectedGem: stack.gem }),
      ...(stack.enhance ? { expectedEnhance: stack.enhance } : {}) };
    return true;
  }

  update(bag: Bag): boolean {
    if (!this.selection || prepareDiscard(bag, { ...this.selection, count: 1 })) return true;
    this.selection = null;
    return false;
  }

  submit(bag: Bag, count: number): DiscardRequest | null {
    if (this.pending || !this.selection || !prepareDiscard(bag, { ...this.selection, count })) return null;
    const request = { ...this.selection, count, requestId: `${this.session}:${++this.sequence}` };
    this.pending = request;
    this.selection = null;
    return request;
  }

  finish(requestId: string): boolean {
    if (this.pending?.requestId !== requestId) return false;
    this.pending = null;
    return true;
  }

  confirm(receipt?: DiscardReceipt): boolean {
    return !!receipt && this.pending?.item === receipt.item && this.pending.count === receipt.count && this.finish(receipt.requestId);
  }

  reset(): void {
    this.selection = this.pending = null;
  }
}
