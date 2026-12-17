import {
  buyProblem, canEquipClass, CHARACTER_CLASSES, CLASS_NAMES, enhanceName, ITEM_IDS, ITEMS,
  maxBuy, MERCHANT_NAME, sellProblem, SHOP_GOODS,
} from '@mmo/shared';
import type { BagSlots, BagStack, CharacterClass, Inventory, ItemId, TradeProblem } from '@mmo/shared';
import type { ItemTooltip } from './itemTooltip';
import { itemIcon, itemNote, uiIcon, uiText } from './ui';

/** 按住 Shift 点击、或者打开了“一次 5 个”时，一次买卖这么多个（不够就有多少算多少）。 */
const BULK_COUNT = 5;

const PROBLEM_TEXT: Record<TradeProblem, string> = {
  invalid: '不能买',
  gold: '金币不够',
  full: '带满了',
  missing: '没有了',
};

/** 交易允许提前购买，进阶装备在商品行直接提示穿戴条件。 */
export function shopEquipHint(id: ItemId): string {
  const level = ITEMS[id].requiredLevel;
  if (!level || level <= 1) return '';
  const classes = CHARACTER_CLASSES.filter(c => canEquipClass(c, id)).map(c => CLASS_NAMES[c]);
  return `${classes.join('、')} ${level} 级可装备`;
}

/** 商店里的一行。按钮只建一次，之后只改上面的字，这样连着点的时候不会因为重建而漏掉点击。 */
interface Row {
  button: HTMLButtonElement;
  count: HTMLElement;
  action: HTMLElement;
  note?: HTMLElement;
}

/**
 * 商店面板：电脑端买卖并排，触摸与窄屏上下排列，标题操作区不随商品滚动。
 * 点一下买卖一个；按住 Shift 点，或者先点亮标题旁边的“一次 5 个”（手机上没有 Shift），是五个。
 * 面板只负责显示和把点击告诉外面；买卖成不成由服务器决定，结果通过下一次 setInventory 反映出来。
 * 按钮能不能点用的是和服务器相同的规则（buyProblem、sellProblem），所以一般不会发出注定失败的请求。
 */
export class ShopPanel {
  readonly element = document.createElement('div');
  onBuy: ((item: ItemId, count: number) => void) | null = null;
  onSell: ((item: ItemId, count: number, index?: number, expectedEnhance?: number) => void) | null = null;
  /** 玩家点了关闭。 */
  onClose: (() => void) | null = null;
  private readonly buyRows = new Map<ItemId, Row>();
  private readonly sellRows = new Map<ItemId, Row>();
  private readonly nothingToSell = uiText('bag-empty', '背包里没有可出售的物品');
  private readonly bulkButton = document.createElement('button');
  private readonly sellList = document.createElement('div');
  private readonly equipmentRows: HTMLButtonElement[] = [];
  private readonly saleDialog = document.createElement('dialog');
  private readonly saleText = document.createElement('p');
  private pendingSale: { item: ItemId; index: number; enhance: number } | null = null;
  private items: Inventory = {};
  private slots?: BagSlots;
  /** “一次 5 个”是不是亮着。 */
  private bulk = false;

  constructor(private readonly tooltip: ItemTooltip) {
    this.element.className = 'shop game-panel';
    this.element.hidden = true;
    this.element.setAttribute('role', 'dialog');
    this.element.setAttribute('aria-labelledby', 'shop-title');

    const header = document.createElement('div');
    header.className = 'panel-header shop-header';
    const heading = document.createElement('h2');
    heading.className = 'panel-title shop-title';
    heading.id = 'shop-title';
    heading.append(uiIcon('shop'), uiText('panel-title-text', MERCHANT_NAME));
    this.bulkButton.type = 'button';
    this.bulkButton.className = 'shop-bulk';
    this.bulkButton.addEventListener('click', () => {
      this.setBulk(!this.bulk);
    });
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'panel-close shop-close';
    close.title = '关上商店（Esc 键）';
    close.setAttribute('aria-label', '关上商店');
    close.append(uiIcon('close'));
    close.addEventListener('click', () => this.onClose?.());
    header.append(heading, this.bulkButton, close);
    this.setBulk(false);

    const buyList = document.createElement('div');
    buyList.className = 'bag-list shop-list';
    for (const id of SHOP_GOODS) {
      const row = this.createRow(id, 'buy', ITEMS[id].buyPrice as number, '买');
      row.button.addEventListener('click', (ev) => {
        const count = ev.shiftKey || this.bulk ? Math.min(BULK_COUNT, maxBuy(this.items, id, this.slots)) : 1;
        if (count >= 1 && buyProblem(this.items, id, count, this.slots) === null) this.onBuy?.(id, count);
      });
      this.buyRows.set(id, row);
      buyList.append(row.button);
    }

    const sellList = this.sellList;
    sellList.className = 'bag-list shop-list';
    for (const id of ITEM_IDS) {
      const price = ITEMS[id].sellPrice;
      if (price === undefined || ITEMS[id].slot) continue;
      const row = this.createRow(id, 'sell', price, '卖');
      row.button.addEventListener('click', (ev) => {
        const count = ev.shiftKey || this.bulk ? Math.min(BULK_COUNT, this.items[id] ?? 0) : 1;
        if (count >= 1 && sellProblem(this.items, id, count) === null) this.requestSale(id, count);
      });
      this.sellRows.set(id, row);
      sellList.append(row.button);
    }
    sellList.append(this.nothingToSell);

    const body = document.createElement('div');
    body.className = 'shop-body';
    body.append(
      section('商人出售', buyList),
      section('商人收购', sellList),
    );
    this.element.append(
      header,
      body,
      uiText('shop-hint', `按住 Shift 点击，最多交易 ${BULK_COUNT} 件`),
    );
    this.saleDialog.className = 'discard-dialog';
    this.saleDialog.setAttribute('aria-label', '确认出售强化装备');
    const cancelSale = document.createElement('button');
    cancelSale.textContent = '取消';
    cancelSale.autofocus = true;
    cancelSale.onclick = () => this.closeSaleDialog();
    const confirmSale = document.createElement('button');
    confirmSale.textContent = '确认出售';
    confirmSale.onclick = () => {
      const sale = this.pendingSale;
      this.closeSaleDialog();
      if (!sale) return;
      const stack = this.slots?.[sale.index];
      if (stack?.item === sale.item && (stack.enhance ?? 0) === sale.enhance && stack.count === 1)
        this.onSell?.(sale.item, 1, sale.index, sale.enhance);
    };
    const actions = document.createElement('div');
    actions.className = 'discard-actions';
    actions.append(cancelSale, confirmSale);
    this.saleDialog.append(this.saleText, actions);
    for (const button of this.saleDialog.querySelectorAll('button')) {
      button.type = 'button';
      button.classList.add('armory-action');
    }
    this.saleDialog.addEventListener('cancel', ev => { ev.preventDefault(); this.closeSaleDialog(); });
    this.saleDialog.addEventListener('keydown', ev => ev.stopPropagation());
    document.body.append(this.saleDialog);
    this.setInventory({});
  }

  get open(): boolean {
    return !this.element.hidden;
  }

  show(): void {
    this.element.hidden = false;
  }

  hide(): void {
    this.tooltip.hide();
    this.element.hidden = true;
    this.closeSaleDialog();
    // 下次打开时回到一次一个，免得忘了它还亮着，一下买多了。
    this.setBulk(false);
  }

  private setBulk(on: boolean): void {
    this.bulk = on;
    this.bulkButton.textContent = `一次 ${on ? BULK_COUNT : 1} 个`;
    this.bulkButton.classList.toggle('on', on);
    this.bulkButton.setAttribute('aria-pressed', String(on));
    this.bulkButton.title = on
      ? `现在点一下买卖 ${BULK_COUNT} 个，再点这里改回 1 个`
      : `点亮之后，点一下买卖 ${BULK_COUNT} 个`;
  }

  /** 升级或切换角色后，原地刷新受鹰眼影响的射程，保留滚动位置。 */
  setPlayer(level: number, classId: CharacterClass): void {
    for (const [id, row] of this.buyRows) {
      if (!row.note || !ITEMS[id].weapon?.range) continue;
      const note = [shopEquipHint(id), itemNote(id, 0, level, classId)].filter(Boolean).join(' · ');
      if (row.note.textContent !== note) row.note.textContent = note;
    }
  }

  /** 背包变化时更新可买卖的物品和数量。 */
  setInventory(items: Inventory, slots?: BagSlots): void {
    this.slots = slots;
    this.items = items;
    if (this.pendingSale) {
      const stack = slots?.[this.pendingSale.index];
      if (stack?.item !== this.pendingSale.item || (stack.enhance ?? 0) !== this.pendingSale.enhance)
        this.closeSaleDialog();
    }
    for (const [id, row] of this.buyRows) {
      const problem = buyProblem(items, id, 1, slots);
      row.button.disabled = problem !== null;
      row.action.textContent = problem ? PROBLEM_TEXT[problem] : '买';
    }
    let sellable = 0;
    for (const [id, row] of this.sellRows) {
      const count = items[id] ?? 0;
      row.button.hidden = count === 0;
      row.count.textContent = `×${count}`;
      // 金币到上限时卖不了；平时不会遇到，遇到了也要说明白。
      const problem = count > 0 ? sellProblem(items, id, 1) : null;
      row.button.disabled = problem !== null;
      row.action.textContent = problem ? PROBLEM_TEXT[problem] : '卖';
      if (count > 0) sellable++;
    }
    for (const button of this.equipmentRows) button.remove();
    this.equipmentRows.length = 0;
    for (const [index, stack] of (slots ?? []).entries()) {
      if (!stack || !ITEMS[stack.item].slot || ITEMS[stack.item].sellPrice === undefined) continue;
      const row = this.createRow(stack.item, 'sell', ITEMS[stack.item].sellPrice!, '卖', stack);
      row.count.textContent = '×1';
      const problem = sellProblem(items, stack.item, 1);
      row.button.disabled = problem !== null;
      row.action.textContent = problem ? PROBLEM_TEXT[problem] : '卖';
      row.button.addEventListener('click', () => this.requestSale(stack.item, 1, index));
      this.sellList.insertBefore(row.button, this.nothingToSell);
      this.equipmentRows.push(row.button);
      sellable++;
    }
    this.nothingToSell.hidden = sellable > 0;
  }

  /** 装备按真实格子出售；强化件先确认，避免同名 +0/+N 混卖。 */
  requestSale(item: ItemId, count: number, index?: number): void {
    if (sellProblem(this.items, item, count) !== null) return;
    if (index === undefined) {
      if (!ITEMS[item].slot) this.onSell?.(item, count);
      return;
    }
    const stack = this.slots?.[index];
    if (stack?.item !== item || stack.count < count) return;
    const enhance = stack.enhance ?? 0;
    if (enhance || stack.gem) {
      if (count !== 1 || this.saleDialog.open) return;
      this.pendingSale = { item, index, enhance };
      this.saleText.textContent = `确认出售 ${enhanceName(ITEMS[item].name, enhance)}？商人只按基础价格收购，强化消耗不会返还。${stack.gem ? '镶嵌的宝石会退回行囊。' : ''}`;
      this.saleDialog.showModal();
      return;
    }
    this.onSell?.(item, count, index, 0);
  }

  private closeSaleDialog(): void {
    this.pendingSale = null;
    if (this.saleDialog.open) this.saleDialog.close();
  }

  private createRow(id: ItemId, kind: 'buy' | 'sell', price: number, action: string, stack?: BagStack): Row {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `bag-row shop-row ${kind} ${id}`;
    const name = enhanceName(ITEMS[id].name, stack?.enhance ?? 0);
    const hint = kind === 'buy' ? shopEquipHint(id) : '';
    button.setAttribute('aria-label', [action + name, `价格 ${price} 金币`, hint].filter(Boolean).join('，'));
    this.tooltip.bind(button, () => ({ item: id, count: stack?.count ?? this.items[id] ?? 0,
      ...(stack?.gem ? { gem: stack.gem } : {}),
      ...(stack?.affixes?.length ? { affixes: stack.affixes } : {}),
      ...(stack?.enhance ? { enhance: stack.enhance } : {}) }));
    const count = uiText('bag-count', '');
    const priceBox = document.createElement('span');
    priceBox.className = 'shop-price';
    priceBox.append(itemIcon('gold'), uiText('shop-price-number', String(price)));
    const actionLabel = uiText('bag-action', action);
    const details = document.createElement('span');
    details.className = 'shop-item';
    details.append(uiText('bag-name', name));
    const note = kind === 'buy' ? uiText('bag-note', [hint, itemNote(id)].filter(Boolean).join(' · ')) : undefined;
    details.append(note ?? count);
    button.append(itemIcon(id), details, priceBox, actionLabel);
    return { button, count, action: actionLabel, note };
  }
}

function section(label: string, content: HTMLElement): HTMLElement {
  const container = document.createElement('section');
  container.className = 'shop-section';
  const title = document.createElement('h3');
  title.className = 'bag-title';
  title.textContent = label;
  container.append(title, content);
  return container;
}
