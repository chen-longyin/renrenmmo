import { isMageSpell, SKILLS, SKILL_DESCRIPTIONS, SKILL_IDS, skillForClass } from '@mmo/shared';
import type { CharacterClass, SkillId } from '@mmo/shared';
import type { ActionAvailability } from './actionBar';
import { actionIcons } from './actionBar';
import { uiIcon, uiText } from './ui';

export type MouseSlot = 0 | 1;
export type MouseAction = { kind: 'attack' } | { kind: 'skill'; id: SkillId };

export const MOUSE_ACTION_ATTACK: MouseAction = { kind: 'attack' };
export const DEFAULT_MOUSE_ACTIONS: readonly [MouseAction, MouseAction] = [MOUSE_ACTION_ATTACK, MOUSE_ACTION_ATTACK];
const MOUSE_STORAGE_PREFIX = 'renrenmmo:mouseskills:v1:';
const slotNames = ['左键', '右键'] as const;

export function readMouseAction(value: unknown): MouseAction | null {
  if (!value || typeof value !== 'object') return null;
  const action = value as { kind?: unknown; id?: unknown };
  if (action.kind === 'attack' && action.id === undefined) return MOUSE_ACTION_ATTACK;
  if (action.kind === 'skill' && typeof action.id === 'string' && (SKILL_IDS as readonly string[]).includes(action.id)) {
    return { kind: 'skill', id: action.id as SkillId };
  }
  return null;
}

export function readMouseActions(value: unknown, classId: CharacterClass): [MouseAction, MouseAction] {
  if (!Array.isArray(value) || value.length !== 2) return [...DEFAULT_MOUSE_ACTIONS];
  const first = readMouseAction(value[0]);
  const second = readMouseAction(value[1]);
  if (!first || !second) return [...DEFAULT_MOUSE_ACTIONS];
  if (first.kind === 'skill' && !skillForClass(classId, first.id) ||
    second.kind === 'skill' && !skillForClass(classId, second.id)) return [...DEFAULT_MOUSE_ACTIONS];
  return [first, second];
}

const label = (action: MouseAction) => action.kind === 'attack' ? '普通攻击' : SKILLS[action.id].name;
const icon = (action: MouseAction) => uiIcon(actionIcons[action.kind === 'attack' ? 'attack' : action.id]);

/** 模式二的两个鼠标技能槽。绑定和快捷键一样只保存意图，实际释放仍由 Game 处理。 */
export class MouseSkillBar {
  readonly element = document.createElement('div');
  readonly editor = document.createElement('dialog');
  onActivate?: (slot: MouseSlot, action: MouseAction) => void;
  private readonly buttons: { button: HTMLButtonElement; seconds: HTMLElement }[] = [];
  private readonly edit = document.createElement('button');
  private actions: [MouseAction, MouseAction] = [...DEFAULT_MOUSE_ACTIONS];
  private storageKey = '';
  private classId: CharacterClass = 'adventurer';
  private mode: 'mouse' | 'wasd' = 'wasd';
  private level = 1;
  private state: ActionAvailability = { hp: 0, maxHp: 1, level: 1, items: {}, cooldowns: {}, potionReadyAt: 0 };
  private selected: MouseSlot = 0;

  constructor() {
    this.element.className = 'mouse-skills';
    this.element.setAttribute('aria-label', '鼠标技能');
    for (const slot of [0, 1] as const) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'hud-button action-slot mouse-slot';
      button.dataset.mouseSlot = String(slot);
      button.onclick = () => this.activate(slot);
      button.oncontextmenu = event => { event.preventDefault(); this.openEditor(slot); };
      const seconds = uiText('hud-skill-seconds', '');
      this.buttons.push({ button, seconds });
      this.element.append(button);
    }
    this.edit.type = 'button';
    this.edit.className = 'hud-button mouse-edit';
    this.edit.append(uiIcon('settings'), uiText('hud-action-label', '鼠标键'));
    this.edit.title = '设置鼠标左右键技能';
    this.edit.onclick = () => this.openEditor(this.selected);
    this.element.append(this.edit);
    this.editor.className = 'action-editor game-panel mouse-editor';
    this.editor.setAttribute('aria-label', '设置鼠标技能');
    this.editor.addEventListener('close', () => { this.selected = 0; });
    this.editor.addEventListener('click', event => { if (event.target === this.editor) this.editor.close(); });
    this.render();
  }

  setCharacter(name: string, classId: CharacterClass = 'adventurer'): void {
    const key = MOUSE_STORAGE_PREFIX + name.normalize('NFKC').toLowerCase();
    if (this.storageKey === key && this.classId === classId) return;
    this.storageKey = key;
    this.classId = classId;
    try {
      this.actions = readMouseActions(JSON.parse(localStorage.getItem(key) ?? 'null'), classId);
    } catch {
      this.actions = [...DEFAULT_MOUSE_ACTIONS];
    }
    this.render();
  }

  setControlMode(mode: 'mouse' | 'wasd'): void {
    this.mode = mode;
    this.element.hidden = mode !== 'wasd';
    if (mode === 'mouse') this.editor.close();
  }

  get controlMode(): 'mouse' | 'wasd' { return this.mode; }

  actionAt(slot: MouseSlot): MouseAction { return this.actions[slot]; }

  update(state: ActionAvailability, now: number): void {
    this.state = state;
    this.level = state.level;
    this.buttons.forEach(({ button, seconds }, index) => {
      const action = this.actions[index as MouseSlot];
      const reason = this.unavailable(action, now);
      const until = action.kind === 'skill'
        ? Math.max(state.cooldowns[action.id] ?? 0, isMageSpell(action.id) ? state.spellReadyAt ?? 0 : 0)
        : 0;
      const left = Math.max(0, until - now);
      const duration = action.kind === 'skill' ? SKILLS[action.id].cooldownMs : 0;
      button.classList.toggle('unavailable', !!reason);
      button.classList.toggle('cooling', left > 0);
      button.style.setProperty('--cooldown', duration ? `${Math.min(100, left / duration * 100)}%` : '0%');
      const countdown = left ? String(Math.ceil(left / 1000)) : '';
      if (seconds.textContent !== countdown) seconds.textContent = countdown;
      const title = `${slotNames[index]} · ${label(action)}${reason ? ` ${reason}` : ''}`;
      if (button.title !== title) { button.title = title; button.setAttribute('aria-label', title); }
      button.setAttribute('aria-disabled', String(!!reason));
    });
  }

  private unavailable(action: MouseAction, now: number): string {
    const state = this.state;
    if (state.hp <= 0) return '倒地时不能使用';
    if (action.kind === 'skill') {
      const skill = SKILLS[action.id];
      if (!skillForClass(this.classId, action.id)) return '当前职业不可使用';
      if (isMageSpell(action.id)) {
        if (state.casting) return '正在施法';
        if ((state.spellReadyAt ?? 0) > now) return '法术公共冷却中';
        if ((state.mana ?? 0) < (skill.manaCost ?? 0)) return '法力不足';
      }
      if (state.level < skill.level) return `${skill.level} 级解锁`;
      if ((state.cooldowns[action.id] ?? 0) > now) return '冷却中';
      if ((state.items.battle_sigil ?? 0) < skill.cost) return '战技徽记不足';
    }
    return '';
  }

  private activate(slot: MouseSlot): void {
    if (this.editor.open || this.mode !== 'wasd') return;
    const action = this.actions[slot];
    if (!this.unavailable(action, performance.now())) this.onActivate?.(slot, action);
  }

  private render(): void {
    this.buttons.forEach(({ button, seconds }, index) => {
      const action = this.actions[index as MouseSlot];
      button.replaceChildren(icon(action), uiText('hud-key', slotNames[index]), seconds,
        uiText('hud-action-label', label(action)));
      button.setAttribute('aria-keyshortcuts', index === 0 ? 'MouseLeft' : 'MouseRight');
    });
    this.update(this.state, performance.now());
  }

  private save(): void {
    if (!this.storageKey) return;
    try { localStorage.setItem(this.storageKey, JSON.stringify(this.actions)); }
    catch { /* 隐私模式仍保留本次会话的设置。 */ }
  }

  private openEditor(slot: MouseSlot = 0): void {
    if (this.mode !== 'wasd') return;
    this.selected = slot;
    this.renderEditor();
    if (!this.editor.open) this.editor.showModal();
  }

  private renderEditor(): void {
    const body = document.createElement('div'); body.className = 'action-editor-body';
    const close = document.createElement('button'); close.type = 'button'; close.textContent = '完成';
    close.onclick = () => this.editor.close();
    const header = document.createElement('div'); header.className = 'action-editor-header';
    header.append(uiText('panel-title', '设置鼠标技能'), close);

    const slots = document.createElement('div'); slots.className = 'action-editor-slots';
    this.buttons.forEach((_, index) => {
      const choice = document.createElement('button'); choice.type = 'button'; choice.className = 'action-editor-slot';
      const action = this.actions[index as MouseSlot];
      choice.append(icon(action), uiText('action-editor-slot-label', `${slotNames[index]} · ${label(action)}`));
      choice.setAttribute('aria-pressed', String(index === this.selected));
      choice.onclick = () => { this.selected = index as MouseSlot; this.renderEditor(); };
      slots.append(choice);
    });

    const choices = document.createElement('div'); choices.className = 'action-editor-choices';
    const options: MouseAction[] = [
      MOUSE_ACTION_ATTACK,
      ...SKILL_IDS.filter(id => skillForClass(this.classId, id) && this.level >= SKILLS[id].level)
        .map(id => ({ kind: 'skill' as const, id })),
    ];
    for (const action of options) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'action-editor-choice';
      const text = uiText('action-editor-choice-text', '');
      text.append(uiText('action-editor-choice-name', label(action)));
      if (action.kind === 'skill') text.append(uiText('action-choice-level', `${SKILLS[action.id].level} 级 · ${SKILLS[action.id].cooldownMs / 1000} 秒冷却`));
      else text.append(uiText('action-choice-level', '不消耗法力或战技徽记'));
      button.append(icon(action), text);
      button.onclick = () => {
        this.actions[this.selected] = action;
        this.save(); this.render(); this.renderEditor();
      };
      choices.append(button);
    }

    const current = this.actions[this.selected];
    const description = current.kind === 'attack'
      ? '普通攻击：按当前武器冷却出手；手枪射击消耗弹匣，其他武器不消耗法力或战技徽记。'
      : `${SKILLS[current.id].name}：${SKILL_DESCRIPTIONS[current.id]} ${SKILLS[current.id].manaCost ? `消耗 ${SKILLS[current.id].manaCost} 法力。` : ''}${SKILLS[current.id].cost ? `消耗 ${SKILLS[current.id].cost} 战技徽记。` : ''}`;
    body.append(header,
      uiText('action-editor-help', '鼠标左键和右键各自保存一个动作，默认都是普通攻击。点中商人、掉落物或场景交互点时优先交互。'),
      slots, uiText('action-binding-description', `当前：${slotNames[this.selected]}。${description}`), choices);
    this.editor.replaceChildren(body);
  }
}
