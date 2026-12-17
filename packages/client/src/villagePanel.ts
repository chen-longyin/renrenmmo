import { rankRequirement } from './militaryBadge';
import { meetsRank, canEquipClass, ITEMS, MERIT_OFFERS, WAREHOUSE_BASE_SIZE, WAREHOUSE_CATEGORIES, WAREHOUSE_CATEGORY_NAMES, WAREHOUSE_MAX_SIZE, bagCapacity, enhanceName, honorTitle, warehouseCategory, warehouseSlotPrice, warehouseTransfer, exchangeMerit, warehouseUpgradeProblem } from '@mmo/shared';
import type { Bag, ItemId, VillageMessage, WarehouseCategory, WarehouseRequest } from '@mmo/shared';
import type { Hud } from './hud';
import { itemIcon, uiIcon, uiText } from './ui';

function btn(text: string, use: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = text; b.onclick = use;
  return b;
}

type StorageSide = WarehouseRequest['direction'];
interface StoreView {
  section: HTMLElement;
  title: HTMLElement;
  meta: HTMLElement;
  gold: HTMLButtonElement;
  grid: HTMLDivElement;
}
interface Selected {
  item: ItemId;
  side: StorageSide;
  index?: number;
  expectedEnhance?: number;
}
interface Dragging extends Selected {
  count: number;
}

export class VillagePanel {
  readonly element = document.createElement('dialog');
  private readonly title = document.createElement('h2');
  private readonly tabs = document.createElement('div');
  private readonly sideTabs = document.createElement('div');
  private readonly categories = document.createElement('div');
  private readonly storage = document.createElement('div');
  private readonly stores: Record<StorageSide, StoreView>;
  private readonly list = document.createElement('div');
  private readonly footer = document.createElement('footer');
  private readonly status = document.createElement('p');
  private readonly amount = document.createElement('input');
  private readonly transfer = btn('', () => this.submit());
  private readonly buySlot = btn('', () => this.buyWarehouseSlot());
  private readonly all = btn('全部', () => { this.amount.value = String(this.available()); this.updateTransfer(); });
  private bag: Bag = { gold: 0, slots: [] };
  private bank?: Bag;
  private balance = 0;
  private earned = 0;
  private category: WarehouseCategory = 'all';
  private side: StorageSide = 'deposit';
  private selected?: Selected;
  private dragging?: Dragging;
  private waiting = false;
  private opener: HTMLElement | null = null;
  mode: 'bank' | 'merit' | null = null;
  constructor(private readonly hud: Hud, private readonly send: (m: VillageMessage) => void) {
    this.element.className = 'game-panel story-dialog village-panel';
    this.element.setAttribute('aria-labelledby', 'village-panel-title');
    const header = document.createElement('header');
    header.className = 'panel-header';
    this.title.className = 'panel-title'; this.title.id = 'village-panel-title';
    const close = btn('', () => this.close());
    close.setAttribute('aria-label', '关闭'); close.className = 'panel-close'; close.append(uiIcon('close'));
    header.append(this.title, close);
    this.tabs.className = 'village-tabs'; this.categories.className = 'village-tabs village-categories';
    this.sideTabs.className = 'village-tabs village-side-tabs';
    this.storage.className = 'village-storage';
    this.list.className = 'village-list'; this.footer.className = 'village-transfer';
    this.stores = {
      deposit: this.createStore('deposit'),
      withdraw: this.createStore('withdraw'),
    };
    this.storage.append(this.stores.deposit.section, this.stores.withdraw.section);
    const label = document.createElement('label');
    this.amount.type = 'number'; this.amount.min = '1'; this.amount.step = '1'; this.amount.inputMode = 'numeric';
    this.amount.oninput = () => this.updateTransfer(); label.append('数量 ', this.amount);
    this.footer.append(label, this.all, this.transfer, this.buySlot);
    this.status.className = 'story-dialog-status'; this.status.setAttribute('role', 'status');
    this.element.append(header, this.tabs, this.sideTabs, this.categories, this.storage, this.list, this.footer, this.status);
    this.element.addEventListener('cancel', e => { e.preventDefault(); this.close(); });
    this.element.addEventListener('keydown', e => e.stopPropagation());
    document.body.append(this.element);
  }

  private createStore(side: StorageSide): StoreView {
    const section = document.createElement('section');
    section.className = 'village-store';
    section.setAttribute('data-side', side);
    const header = document.createElement('header');
    header.className = 'village-store-head';
    const copy = document.createElement('div');
    copy.className = 'village-store-copy';
    const title = uiText('village-store-title', side === 'deposit' ? '行囊' : '仓库');
    const meta = uiText('village-store-meta', '');
    copy.append(title, meta);
    const gold = btn('', () => this.selectGold(side));
    gold.className = 'village-gold';
    gold.setAttribute('aria-label', side === 'deposit' ? '行囊金币，点击选择' : '仓库金币，点击选择');
    gold.append(itemIcon('gold'), uiText('village-gold-count', '0'));
    this.hud.itemTooltip?.bind(gold, () => {
      const bag = this.bagFor(side);
      return bag ? { item: 'gold', count: bag.gold } : null;
    });
    header.append(copy, gold);
    const grid = document.createElement('div');
    grid.className = 'pack-grid village-grid';
    grid.ariaLabel = side === 'deposit' ? '行囊格子' : '仓库格子';
    section.append(header, grid);
    section.addEventListener('dragover', ev => {
      if (!this.dragging || this.dragging.side === side || this.waiting) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
      section.classList.add('drag-target');
    });
    section.addEventListener('dragleave', ev => {
      if (!section.contains(ev.relatedTarget as Node | null)) section.classList.remove('drag-target');
    });
    section.addEventListener('drop', ev => {
      ev.preventDefault();
      section.classList.remove('drag-target');
      const drag = this.dragging;
      this.dragging = undefined;
      this.clearDragMarks();
      if (!drag || drag.side === side || this.waiting) return;
      this.transferDragged(drag);
    });
    gold.addEventListener('dragstart', ev => {
      const bag = this.bagFor(side);
      if (this.waiting || !bag?.gold) { ev.preventDefault(); return; }
      this.beginDrag(ev, gold, { item: 'gold', side, count: bag.gold });
    });
    gold.addEventListener('dragend', () => this.endDrag());
    return { section, title, meta, gold, grid };
  }

  open(mode: 'bank' | 'merit'): void {
    if (this.element.open) return;
    this.hud.itemTooltip?.hide();
    this.mode = mode; this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.category = 'all'; this.side = 'deposit'; this.selected = undefined; this.dragging = undefined; this.bank = undefined;
    this.amount.value = '';
    this.waiting = mode === 'bank'; this.status.textContent = this.waiting ? '正在读取仓库…' : '';
    this.hud.closeShop(); this.hud.closeBag();
    this.element.showModal(); this.attachTooltip(); this.hud.setExternalPanel(true);
    this.render();
    if (mode === 'bank') this.send({ t: 'openWarehouse' });
  }
  close(): void {
    if (!this.mode) return;
    this.hud.itemTooltip?.hide();
    this.detachTooltip();
    this.element.close(); this.mode = null; this.bank = undefined; this.selected = undefined; this.dragging = undefined;
    this.hud.setExternalPanel(false);
    if (this.opener?.isConnected) this.opener.focus({ preventScroll: true });
  }
  private attachTooltip(): void {
    const tooltip = this.hud.itemTooltip?.element;
    if (tooltip) this.element.append(tooltip);
  }
  private detachTooltip(): void {
    const tooltip = this.hud.itemTooltip?.element;
    if (tooltip?.parentElement === this.element) document.body.append(tooltip);
  }
  private bagFor(side: StorageSide): Bag | undefined {
    return side === 'deposit' ? this.bag : this.bank;
  }
  private available(): number {
    const from = this.selected && this.bagFor(this.selected.side);
    if (!this.selected || !from) return 0;
    const { index, item } = this.selected;
    if (item === 'gold') return from.gold;
    const stack = from.slots[index!];
    return stack?.item === item ? stack.count : 0;
  }
  private request(): WarehouseRequest | undefined {
    if (!this.selected || !this.bank || !this.available()) return;
    const { item, index, side } = this.selected;
    const request: WarehouseRequest = {
      t: 'warehouse', direction: side, item, count: this.amount.valueAsNumber,
      ...(index === undefined ? {} : { index }),
      ...(item === 'gold' ? {} : { expectedEnhance: this.selected.expectedEnhance }),
    };
    if (warehouseTransfer(this.bag, this.bank, request)) return request;
  }
  private updateTransfer(): void {
    this.amount.max = String(this.available());
    this.amount.disabled = this.waiting || !this.selected;
    this.transfer.textContent = (this.selected?.side ?? this.side) === 'withdraw' ? '取到行囊' : '存入仓库';
    this.transfer.disabled = this.waiting || !this.request();
    this.all.disabled = this.waiting || !this.available();
    if (this.mode === 'bank' && this.bank) {
      const capacity = this.capacity();
      this.buySlot.textContent = capacity >= WAREHOUSE_MAX_SIZE ? `仓库已满 ${WAREHOUSE_MAX_SIZE} 格` :
        `购买格子 ${warehouseSlotPrice(capacity)} 金`;
      this.buySlot.disabled = this.waiting || warehouseUpgradeProblem(this.bag.gold, capacity) !== null;
    } else {
      this.buySlot.textContent = '购买格子';
      this.buySlot.disabled = true;
    }
  }
  private submit(): void {
    const request = this.request();
    if (this.waiting || !request) return;
    this.waiting = true; this.updateTransfer(); this.send(request);
  }
  private capacity(): number {
    return this.bank?.capacity ?? WAREHOUSE_BASE_SIZE;
  }
  private storageHint(): string {
    return this.side === 'withdraw' ? '选择仓库物品后取回行囊。' : '选择行囊物品后存入仓库。';
  }
  private buyWarehouseSlot(): void {
    if (this.waiting || this.mode !== 'bank' || !this.bank) return;
    if (warehouseUpgradeProblem(this.bag.gold, this.capacity())) return;
    this.waiting = true; this.updateTransfer(); this.send({ t: 'buyWarehouseSlot' });
  }
  private selectGold(side: StorageSide): void {
    if (this.waiting) return;
    const bag = this.bagFor(side);
    if (!bag?.gold) return;
    this.selected = { item: 'gold', side };
    this.amount.value = '1';
    this.status.textContent = `已选择${side === 'deposit' ? '行囊' : '仓库'}金币 ${bag.gold.toLocaleString('zh-CN')}。`;
    this.render();
  }
  private selectItem(side: StorageSide, item: ItemId, index: number): void {
    if (this.waiting) return;
    const stack = this.bagFor(side)?.slots[index];
    if (!stack || stack.item !== item) return;
    this.selected = { item, side, index, expectedEnhance: stack.enhance ?? 0 };
    this.amount.value = '1';
    this.status.textContent = `已选择 ${enhanceName(ITEMS[item].name, stack.enhance ?? 0)} ×${stack.count}。`;
    this.render();
  }
  private clearSelection(): void {
    this.selected = undefined;
    this.amount.value = '';
  }
  private clampSelection(): void {
    if (!this.selected) return;
    const from = this.bagFor(this.selected.side);
    if (!from) { this.clearSelection(); return; }
    if (this.selected.item === 'gold') {
      if (from.gold <= 0) { this.clearSelection(); return; }
      if (this.amount.valueAsNumber > from.gold) this.amount.value = String(from.gold);
      return;
    }
    const stack = this.selected.index === undefined ? undefined : from.slots[this.selected.index];
    if (!stack || stack.item !== this.selected.item || (stack.enhance ?? 0) !== this.selected.expectedEnhance ||
      (this.category !== 'all' && warehouseCategory(this.selected.item) !== this.category)) {
      this.clearSelection();
      return;
    }
    if (this.amount.valueAsNumber > stack.count) this.amount.value = String(stack.count);
  }
  inventory(bag: Bag): void {
    this.bag = bag;
    if (this.mode) { this.clampSelection(); this.render(); }
  }
  warehouse(bag: Bag): void {
    if (this.mode !== 'bank') return;
    const first = !this.bank;
    this.bank = bag; this.waiting = false; this.clampSelection();
    this.status.textContent = first ? this.storageHint() : '存取已确认。';
    this.render();
  }
  merit(balance: number, earned: number): void {
    this.balance = balance; this.earned = earned;
    if (this.mode === 'merit') { this.waiting = false; this.render(); }
  }
  hint(text: string): void { if (this.mode) { this.waiting = false; this.status.textContent = text; this.render(); } }

  private beginDrag(ev: DragEvent, source: HTMLElement, pick: Dragging): void {
    this.dragging = pick;
    source.classList.add('drag-source');
    if (ev.dataTransfer) {
      ev.dataTransfer.effectAllowed = 'move';
      ev.dataTransfer.setData('text/plain', pick.item);
    }
  }
  private endDrag(): void {
    this.dragging = undefined;
    this.clearDragMarks();
  }
  private clearDragMarks(): void {
    for (const element of this.storage.querySelectorAll('.drag-source,.drag-target')) {
      element.classList.remove('drag-source', 'drag-target');
    }
  }
  private addDragSource(cell: HTMLButtonElement, side: StorageSide, item: ItemId, index: number, count: number, expectedEnhance: number): void {
    cell.draggable = !this.waiting;
    if (this.waiting) return;
    cell.addEventListener('dragstart', ev => this.beginDrag(ev, cell, { item, side, index, count, expectedEnhance }));
    cell.addEventListener('dragend', () => this.endDrag());
  }
  private transferDragged(drag: Dragging): void {
    this.selected = { item: drag.item, side: drag.side,
      ...(drag.index === undefined ? {} : { index: drag.index, expectedEnhance: drag.expectedEnhance }) };
    this.amount.value = String(drag.count);
    const request = this.request();
    if (!request) {
      this.status.textContent = '目标容器空间不足，或物品已经变化。';
      this.render();
      return;
    }
    this.waiting = true;
    this.status.textContent = drag.side === 'deposit' ? '正在存入仓库…' : '正在取回行囊…';
    this.render();
    this.send(request);
  }
  private renderStore(side: StorageSide): void {
    const store = this.stores[side];
    const bag = this.bagFor(side);
    const capacity = side === 'deposit' ? bagCapacity(this.bag) : this.capacity();
    const count = bag?.slots.filter(Boolean).length ?? 0;
    store.title.textContent = side === 'deposit' ? '行囊' : '仓库';
    store.meta.textContent = `${count}/${capacity} 格`;
    store.gold.draggable = !!bag && bag.gold > 0 && !this.waiting;
    store.gold.ariaPressed = String(this.selected?.side === side && this.selected.item === 'gold');
    store.gold.replaceChildren(itemIcon('gold'), uiText('village-gold-count', bag ? `${bag.gold.toLocaleString('zh-CN')}` : '—'));
    store.gold.setAttribute('aria-label',
      `${side === 'deposit' ? '行囊' : '仓库'}金币 ${bag ? bag.gold.toLocaleString('zh-CN') : '未读取'}，点击选择`);
    store.gold.disabled = this.waiting || !bag;
    store.grid.replaceChildren();
    if (!bag) {
      store.grid.append(uiText('pack-empty', side === 'withdraw' ? '正在读取仓库…' : ''));
      return;
    }
    const filtered = this.category !== 'all';
    let shown = 0;
    for (let index = 0; index < capacity; index++) {
      const stack = bag.slots[index];
      if (filtered && (!stack || warehouseCategory(stack.item) !== this.category)) continue;
      if (!stack) {
        const empty = document.createElement('button');
        empty.type = 'button'; empty.className = 'pack-cell empty'; empty.tabIndex = -1;
        empty.dataset.index = String(index); empty.dataset.side = side;
        empty.setAttribute('aria-label', `空${side === 'deposit' ? '行囊' : '仓库'}格 ${index + 1}`);
        store.grid.append(empty);
        shown++;
        continue;
      }
      const item = stack.item;
      const name = enhanceName(ITEMS[item].name, stack.enhance ?? 0);
      const cell = document.createElement('button');
      cell.type = 'button'; cell.className = 'pack-cell';
      cell.dataset.quality = ITEMS[item].quality;
      cell.dataset.index = String(index); cell.dataset.side = side;
      cell.setAttribute('aria-label', `${index + 1}，${name} ×${stack.count}`);
      cell.title = `${name} ×${stack.count}`;
      cell.ariaPressed = String(this.selected?.side === side && this.selected.index === index);
      cell.append(itemIcon(item));
      if (stack.enhance) cell.append(uiText('enhance-badge', `+${stack.enhance}`));
      if (stack.count > 1) cell.append(uiText('stack-count', String(stack.count)));
      cell.onclick = () => this.selectItem(side, item, index);
      cell.oncontextmenu = ev => {
        ev.preventDefault();
        this.selectItem(side, item, index);
        this.amount.focus();
        this.amount.select();
      };
      this.hud.itemTooltip?.bind(cell, () => ({
        item, count: stack.count, gem: stack.gem, ...(stack.affixes?.length ? { affixes: stack.affixes } : {}),
        ...(stack.enhance ? { enhance: stack.enhance } : {}),
      }));
      this.addDragSource(cell, side, item, index, stack.count, stack.enhance ?? 0);
      store.grid.append(cell);
      shown++;
    }
    if (!shown) store.grid.append(uiText('pack-empty',
      this.category === 'all' ? '这里还没有物品' : `没有符合条件的${WAREHOUSE_CATEGORY_NAMES[this.category]}`));
  }
  levelChanged(): void {
    if (this.mode === 'merit') this.render();
  }

  private render(): void {
    this.hud.itemTooltip?.hide();
    const focus = document.activeElement instanceof HTMLElement && this.storage.contains(document.activeElement) ?
      { side: (document.activeElement as HTMLElement).dataset.side, index: (document.activeElement as HTMLElement).dataset.index } : null;
    const scrolls = {
      deposit: this.stores.deposit.grid.scrollTop,
      withdraw: this.stores.withdraw.grid.scrollTop,
      storage: this.storage.scrollTop,
    };
    this.list.replaceChildren(); this.tabs.replaceChildren(); this.sideTabs.replaceChildren(); this.categories.replaceChildren();
    const bank = this.mode === 'bank';
    this.storage.hidden = !bank;
    this.storage.setAttribute('data-side', this.side);
    this.list.hidden = bank;
    this.tabs.hidden = bank;
    this.sideTabs.hidden = !bank;
    this.footer.hidden = !bank;
    this.categories.hidden = !bank;
    if (this.mode === 'merit') {
      this.title.textContent = '战团功勋';
      this.tabs.textContent = '可用 ' + this.balance + ' · 累计 ' + this.earned + (honorTitle(this.earned) ? ' · ' + honorTitle(this.earned) : '');
      for (const o of MERIT_OFFERS) {
        const item = o.items[0].item;
        const { characterClass, characterLevel } = this.hud;
        const need = ITEMS[item].requiredLevel;
        if (need && !canEquipClass(characterClass, item)) continue;
        const name = o.items.map(i => ITEMS[i.item].name + (i.count > 1 ? ' ×' + i.count : '')).join('、');
        const b = btn(name + '  ·  ' + o.cost + ' 功勋', () => {
          if (this.waiting) return;
          this.waiting = true; this.render(); this.send({ t: 'meritExchange', offer: o.id });
        });
        b.prepend(itemIcon(item));
        if (need) b.append(uiText(need > characterLevel ? 'merit-level level-warning' : 'merit-level', `${need} 级`));
        if (ITEMS[item].set) b.append(uiText(meetsRank(item, this.hud.militaryRank) ? 'merit-level' : 'merit-level level-warning',
          rankRequirement(item, this.hud.militaryRank)));
        b.disabled = this.waiting || !exchangeMerit(this.bag, this.balance, o.id, characterClass, characterLevel, this.hud.militaryRank);
        this.hud.itemTooltip?.bind(b, () => ({ item }));
        this.list.append(b);
      }
      return;
    }
    this.title.textContent = '个人仓库';
    for (const side of ['deposit', 'withdraw'] as const) {
      const bag = this.bagFor(side);
      const capacity = side === 'deposit' ? bagCapacity(this.bag) : this.capacity();
      const count = bag?.slots.filter(Boolean).length ?? 0;
      const b = btn(`${side === 'deposit' ? '行囊' : '仓库'} ${count}/${capacity}`, () => {
        this.side = side; this.clearSelection();
        this.status.textContent = this.storageHint();
        this.render();
      });
      b.setAttribute('aria-pressed', String(side === this.side));
      this.sideTabs.append(b);
    }
    this.renderStore('deposit');
    this.renderStore('withdraw');
    for (const category of WAREHOUSE_CATEGORIES) {
      const b = btn(WAREHOUSE_CATEGORY_NAMES[category], () => {
        this.category = category; this.clearSelection();
        this.status.textContent = this.storageHint();
        this.render();
      });
      b.setAttribute('aria-pressed', String(category === this.category));
      this.categories.append(b);
    }
    this.updateTransfer();
    this.stores.deposit.grid.scrollTop = scrolls.deposit;
    this.stores.withdraw.grid.scrollTop = scrolls.withdraw;
    this.storage.scrollTop = scrolls.storage;
    if (focus?.side && focus.index !== undefined) {
      this.storage.querySelector<HTMLElement>(`[data-side="${focus.side}"][data-index="${focus.index}"]`)?.focus({ preventScroll: true });
    }
  }
  dispose(): void { this.close(); this.element.remove(); }
}
