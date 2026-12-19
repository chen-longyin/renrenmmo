import {
  ACCURACY_PER_DEXTERITY, ANCIENT_DRAGON, ATTRIBUTE_KEYS, BASE_ATTRIBUTES, CLASS_NAMES, MAX_DEXTERITY, MAX_LEVEL,
  attributeCount, attributeIncreaseProblem, attributeStats, monsterHitPercent, sumAttributes,
} from '@mmo/shared';
import type { AddAttributes, AttributeKey, AttributePoints, AttributeState } from '@mmo/shared';
import { ATTRIBUTE_LABELS as names, uiText } from './ui';

const empty = (): AttributePoints => ({ strength: 0, dexterity: 0, intelligence: 0 });
const preview = (before: number, after: number, unit = '') =>
  before === after ? `${before}${unit}` : `${before}${unit} → ${after}${unit}`;
const bonus = (before: number, after: number) => before === after ? `+${before}` : `+${before}→+${after}`;

function equipmentChanged(before: AttributeState, after: AttributeState): boolean {
  return before.weaponGem !== after.weaponGem ||
    ATTRIBUTE_KEYS.some(key => (before.equipment?.[key] ?? 0) !== (after.equipment?.[key] ?? 0));
}

function block(className: string, ...children: HTMLElement[]) {
  const node = document.createElement('div');
  node.className = className;
  node.append(...children);
  return node;
}

function button(label: string, action: () => void) {
  const b = document.createElement('button');
  b.className = 'armory-action';
  b.type = 'button';
  b.textContent = label;
  b.onclick = action;
  return b;
}

function attributeRow(key: AttributeKey, change: (delta: number) => void) {
  const value = uiText('attribute-value', '');
  const detail = uiText('attribute-detail', '');
  const benefit = uiText('attribute-benefit', '');
  const less = button('−', () => change(-1)), more = button('+', () => change(1));
  less.ariaLabel = '撤销本次增加的' + names[key];
  more.ariaLabel = '增加' + names[key];
  const row = block('attribute-row', block('attribute-label', uiText('attribute-name', names[key]), value, detail, benefit),
    less, more);
  row.dataset.attribute = key;
  return { row, value, detail, benefit, less, more };
}

/** 草稿只包含未提交的增量。即使关闭背包也必须等待本次回执或断线。 */
export class AttributePanel {
  readonly element = block('attribute-panel');
  private readonly title = uiText('attribute-title', '');
  private readonly free = uiText('attribute-free', '');
  private readonly rows = new Map<AttributeKey, ReturnType<typeof attributeRow>>();
  private readonly stats = block('attribute-stats');
  private readonly notice = uiText('attribute-notice', '');
  private readonly cancel = button('取消本次修改', () => this.clearDraft());
  private readonly review = button('确认加点', () => this.openReview());
  private readonly dialog = document.createElement('dialog');
  private readonly changes = block('attribute-changes');
  private readonly spend = uiText('attribute-spend', '');
  private readonly accept = button('永久分配', () => {});
  private readonly back = button('返回修改', () => this.dismiss());
  private enableTimer?: ReturnType<typeof setTimeout>;
  private state?: AttributeState;
  private draft = empty();
  private pending?: number;
  private sequence = 0;
  private alive = true;
  onSubmit?: (msg: AddAttributes) => boolean;

  constructor() {
    const rows = block('attribute-rows');
    for (const key of ATTRIBUTE_KEYS) {
      const row = attributeRow(key, delta => this.change(key, delta));
      this.rows.set(key, row);
      rows.append(row.row);
    }
    this.review.classList.add('attribute-review');
    this.notice.setAttribute('role', 'status');
    this.element.append(block('attribute-heading', this.title, this.free), rows,
      block('attribute-summary', this.stats, uiText('attribute-warning', '确认后永久生效，无法重置或重新分配。'),
        this.notice, block('attribute-actions', this.cancel, this.review)));
    this.dialog.className = 'game-panel attribute-confirm';
    this.dialog.setAttribute('aria-label', '确认属性分配');
    this.dialog.setAttribute('aria-describedby', 'permanent-warning');
    const warning = uiText('attribute-warning', '属性点分配后永久生效，无法撤销或重新分配。');
    warning.id = 'permanent-warning';
    this.back.autofocus = true;
    this.accept.classList.add('attribute-accept');
    // 上一步的「确认加点」靠右。两步提交键分居左右，避免在同一位置连续点击完成永久分配。
    this.dialog.append(uiText('attribute-confirm-title', '确认属性分配'), this.changes, this.spend, warning,
      block('attribute-actions', this.accept, this.back));
    this.dialog.oncancel = e => { e.preventDefault(); this.dismiss(); };
    this.dialog.onkeydown = e => {
      e.stopPropagation();
      if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        if (!e.repeat) (e.key === 'ArrowLeft' ? this.accept : this.back).focus();
      }
    };
    this.element.append(this.dialog);
    this.render();
  }

  update(state: AttributeState): void {
    const accepted = this.pending !== undefined && this.pending === state.requestId;
    if (accepted) this.pending = undefined;
    if (accepted || this.state?.level !== state.level || this.state.allocation.revision !== state.allocation.revision ||
        this.state.classId !== state.classId) {
      this.dismiss();
      this.draft = empty();
      this.notice.textContent = accepted ? '属性已永久增加。' : '';
    } else if (equipmentChanged(this.state, state) && this.dialog.open) {
      this.dismiss();
      this.notice.textContent = '装备属性已变化，请重新核对加点效果。';
    }
    this.state = state;
    this.render();
  }

  error(id: number, text: string): void {
    if (this.pending !== id) return;
    this.pending = undefined;
    this.notice.textContent = text;
    this.render();
  }

  setAlive(alive: boolean): void {
    if (this.alive === alive) return;
    this.alive = alive;
    if (!alive) this.dismiss();
    this.render();
  }

  disconnect(): void {
    this.pending = this.state = undefined;
    this.clearDraft();
  }

  clearDraft(): void {
    this.dismiss();
    this.draft = empty();
    this.notice.textContent = '';
    this.render();
  }

  private change(key: AttributeKey, delta: number): void {
    const state = this.state;
    if (!state || this.pending || !this.alive || this.dialog.open) return;
    const next = { ...this.draft, [key]: this.draft[key] + delta };
    if (next[key] < 0 || (delta > 0 && attributeIncreaseProblem(state.classId, state.level, state.allocation, next))) return;
    this.draft = next;
    this.notice.textContent = '';
    this.render();
  }

  private render(): void {
    const state = this.state;
    const locked = !state || !!this.pending || !this.alive;
    this.review.disabled = this.cancel.disabled = locked || !attributeCount(this.draft);
    if (!state) {
      this.title.textContent = '正在读取属性…';
      this.free.textContent = '';
      this.stats.replaceChildren();
      for (const r of this.rows.values()) {
        r.less.disabled = r.more.disabled = true;
        r.value.textContent = r.detail.textContent = r.benefit.textContent = '';
      }
      return;
    }
    const { classId, level, allocation } = state;
    const next = attributeStats(classId, level, sumAttributes(allocation, this.draft), state.equipment);
    this.title.textContent = `基础属性 · ${CLASS_NAMES[classId]} Lv.${level}`;
    this.free.textContent = `可用 ${next.remaining} 点`;
    if (this.pending) this.notice.textContent = '正在保存，请稍候…';
    for (const [key, r] of this.rows) {
      r.value.textContent = preview(state.total[key], next.total[key]);
      r.value.classList.toggle('changed', this.draft[key] > 0);
      const permanent = bonus(allocation[key], allocation[key] + this.draft[key]);
      const equipped = bonus(state.equipment?.[key] ?? 0, next.equipment?.[key] ?? 0);
      r.detail.textContent = `基础 ${BASE_ATTRIBUTES[classId][key]} · 永久 ${permanent} · 装备 ${equipped}`;
      r.benefit.textContent = key === 'strength' ? '每点 +2 生命上限' :
        key === 'intelligence' ? (classId === 'mage' ? '每点 +2 法力上限' : '当前职业不使用法力') :
        BASE_ATTRIBUTES[classId].dexterity + allocation.dexterity + this.draft.dexterity >= MAX_DEXTERITY ? '已达到当前版本敏捷上限' :
        next.total.dexterity >= MAX_DEXTERITY ? '敏捷已满，继续加点会替代装备加成' : `每点 +${ACCURACY_PER_DEXTERITY} 命中值`;
      r.less.disabled = locked || this.draft[key] === 0;
      r.more.disabled = locked || !!attributeIncreaseProblem(classId, level, allocation,
        { ...this.draft, [key]: this.draft[key] + 1 });
    }
    this.stats.replaceChildren(...this.statLines(state, next));
  }

  private statLines(state: AttributeState, next: ReturnType<typeof attributeStats>) {
    const lines: HTMLElement[] = [];
    const line = (name: string, before: number, after: number, unit = '') =>
      lines.push(block('attribute-stat', uiText('', name), uiText(after > before ? 'changed' : '', preview(before, after, unit))));
    line('生命上限', state.maxHp, next.maxHp);
    if (state.classId === 'mage') line('法力上限', state.maxMana, next.maxMana);
    line('命中值', state.accuracy, next.accuracy);
    const targets = [
      ['普通怪', Math.min(20, state.level), 'regular'],
      ['精锐', Math.max(21, state.level), 'elite'],
      ['巨龙', Math.min(MAX_LEVEL, Math.max(ANCIENT_DRAGON.level, state.level)), 'dragon'],
    ] as const;
    for (const [name, level, kind] of targets) {
      line(`对 ${level} 级${name}普攻命中率`, monsterHitPercent(state.accuracy, level, kind),
        monsterHitPercent(next.accuracy, level, kind), '%');
    }
    return lines;
  }

  private dismiss(): void {
    clearTimeout(this.enableTimer);
    this.accept.onpointerdown = this.accept.onclick = null;
    if (this.dialog.open) this.dialog.close();
  }

  private openReview(): void {
    const state = this.state;
    if (!state || this.review.disabled || this.dialog.open || this.pending) return;
    const increase = { ...this.draft };
    const next = attributeStats(state.classId, state.level, sumAttributes(state.allocation, increase), state.equipment);
    this.changes.replaceChildren(...ATTRIBUTE_KEYS.map(key => block('attribute-stat', uiText('', names[key]),
      uiText(increase[key] ? 'changed' : '', preview(state.total[key], next.total[key])))), ...this.statLines(state, next));
    this.spend.textContent = `本次消耗 ${attributeCount(increase)} 点 · 剩余 ${next.remaining} 点`;
    const replaced = (state.equipment?.dexterity ?? 0) - (next.equipment?.dexterity ?? 0);
    if (replaced > 0) {
      const gain = next.accuracy - state.accuracy;
      this.spend.textContent += `。其中 ${replaced} 点敏捷会替代装备加成，当前命中值${gain ? '增加 ' + gain : '不变'}。`;
    }
    // 防止按住后才启用、快速连点或长按回车跳过确认。返回修改始终可用。
    this.accept.disabled = true;
    let readyOnPress = false;
    this.accept.onpointerdown = () => { readyOnPress = !this.accept.disabled; };
    this.accept.onclick = e => {
      if (!this.dialog.open || this.accept.disabled || (e.detail > 0 && !readyOnPress) || this.pending) return;
      this.dismiss();
      if (state.allocation.revision !== this.state?.allocation.revision || state.level !== this.state.level ||
          equipmentChanged(state, this.state)) return;
      const requestId = ++this.sequence;
      this.pending = requestId;
      this.render();
      if (!this.onSubmit?.({ t: 'addAttributes', revision: state.allocation.revision, requestId, increase,
          ...(state.equipment && { expectedEquipment: state.equipment }),
          ...(state.weaponGem && { expectedGem: state.weaponGem }) }))
        this.error(requestId, '尚未发送，请检查连接后重试。');
    };
    this.dialog.showModal();
    this.back.focus({ preventScroll: true });
    this.enableTimer = setTimeout(() => { this.accept.disabled = false; }, 500);
  }
}
