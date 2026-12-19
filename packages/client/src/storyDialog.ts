import { FACTION_NAMES } from './world-extension/worldTheme';
import { ANCIENT_DRAGON, MONSTERS, STORY_CHAPTERS, STORY_CONTENT, STORY_ERRORS, STORY_TITLE, storyClue, storyReady } from '@mmo/shared';
import type { Faction, QuestSnapshot, StoryErrorReason, StoryRequest, StorySite } from '@mmo/shared';
import type { Hud } from './hud';
import { factionCrest, uiIcon } from './ui';
import { GameSelect } from './gameSelect';

export type StoryDialogMode = 'mentor' | 'clue' | 'review' | 'debrief';

/** 当前章只展示已发现线索，后续章节的真相只在完成后的回顾中出现。 */
export function storyReview(state: QuestSnapshot, faction: Faction, chapter: number): readonly string[] {
  if (!Number.isInteger(chapter) || chapter < 0 || chapter > state.storyChapter || !STORY_CONTENT[chapter]) return [];
  const content = STORY_CONTENT[chapter], completed = chapter < state.storyChapter;
  return [content.summary, ...content.briefing[faction],
    ...(content.clue && (completed || state.storyClues.includes(content.clue.id)) ? [content.clue.discovery] : []),
    ...(completed ? content.debrief[faction] : []),
  ];
}

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag); element.className = className; return element;
}

export class StoryDialog {
  readonly element = node('dialog', 'game-panel story-dialog');
  private readonly title = node('h2', 'story-dialog-title');
  private readonly eyebrow = node('span', 'story-eyebrow');
  private readonly content = node('div', 'story-dialog-content');
  private readonly paragraphs = node('div', 'story-dialog-prose');
  private readonly objectives = node('ul', 'story-objectives');
  private readonly status = node('p', 'story-dialog-status');
  private readonly action = node('button', 'story-primary');
  private readonly closeButton = node('button', 'panel-close');
  private readonly selector = new GameSelect('选择回顾章节', 'story-review-select');
  readonly deliverButton = node('button', 'story-secondary');
  readonly militaryButton = node('button', 'story-secondary');
  readonly meritButton = node('button', 'story-secondary');
  private readonly back = node('button', 'story-secondary');
  private state: QuestSnapshot | null = null;
  private mode: StoryDialogMode | null = null;
  private chapter = 0;
  private site: StorySite | undefined;
  private pending: StoryRequest | null = null;
  private opener: HTMLElement | null = null;
  private errorText = '';

  constructor(private readonly hud: Hud, private readonly faction: Faction,
    private readonly send: (message: StoryRequest) => void,
    private readonly confirmed: (request: StoryRequest) => void) {
    const header = node('header', 'story-dialog-header'), identity = node('div', 'story-dialog-identity');
    const crest = factionCrest(faction); crest.classList.add('story-crest');
    this.title.id = 'story-dialog-title'; this.element.setAttribute('aria-labelledby', this.title.id);
    identity.append(this.eyebrow, this.title); header.append(crest, identity, this.closeButton);
    this.closeButton.type = 'button'; this.closeButton.setAttribute('aria-label', '关闭剧情');
    this.closeButton.append(uiIcon('close')); this.closeButton.onclick = () => this.close();
    this.selector.onChange = value => { this.chapter = Number(value); this.render(); this.content.scrollTop = 0; };
    this.content.append(this.selector.element, this.paragraphs, this.objectives);
    this.status.setAttribute('role', 'status'); this.status.setAttribute('aria-live', 'polite');
    const footer = node('footer', 'story-dialog-footer');
    this.back.type = this.action.type = 'button'; this.back.textContent = '关闭'; this.back.onclick = () => this.close();
    this.militaryButton.type = 'button'; this.militaryButton.textContent = '军衔与军需'; this.militaryButton.hidden = true;
    this.meritButton.type = 'button'; this.meritButton.textContent = '战团功勋'; this.meritButton.hidden = true;
    this.deliverButton.type = 'button'; this.deliverButton.textContent = '交付物资'; this.deliverButton.hidden = true;
    footer.append(this.status, this.deliverButton, this.meritButton, this.militaryButton, this.back, this.action);
    this.element.append(header, this.content, footer);
    this.element.addEventListener('cancel', ev => { ev.preventDefault(); this.close(); });
    this.element.addEventListener('close', () => {
      // close 事件稍后才派发；主动关闭后不能把新打开的铁匠等面板解锁。
      if (!this.element.open && this.mode !== null) {
        this.mode = null; this.pending = null; this.hud.setExternalPanel(false);
      }
    });
    this.element.addEventListener('keydown', ev => ev.stopPropagation());
    document.body.append(this.element);
  }

  get open(): boolean { return this.element.open; }
  get field(): boolean { return this.mode !== null && this.mode !== 'review'; }
  get anchor(): StorySite | undefined { return this.mode === 'clue' ? this.site : undefined; }

  setState(state: QuestSnapshot): void {
    const previous = this.state;
    this.state = state;
    const request = this.pending;
    if (request) {
      const accepted = request.t === 'storyAccept' && state.storyChapter === request.chapter && state.storyAccepted;
      const inspected = request.t === 'storyInspect' && state.storyChapter === request.chapter
        && state.storyClues.includes(storyClue(request.chapter)!.id);
      const claimed = request.t === 'storyClaim' && state.storyChapter === request.chapter + 1;
      if (accepted || inspected || claimed) {
        this.pending = null;
        this.errorText = accepted ? '已接下任务，线索与目标已记入冒险日志。' : inspected ? '调查完成，线索已记入冒险日志。' : '章节已完成，经验已获得。';
        if (claimed) this.mode = 'debrief';
        this.confirmed(request);
      } else if (state.storyChapter !== request.chapter) {
        this.pending = null; this.close();
      }
    }
    if (!this.open) return;
    if (this.mode !== 'review' && this.mode !== 'debrief' && state.storyChapter !== this.chapter) { this.close(); return; }
    if (!previous || request || previous.storyChapter !== state.storyChapter || previous.storyCount !== state.storyCount
      || previous.storyAccepted !== state.storyAccepted || previous.storyClues.join() !== state.storyClues.join()) this.render();
  }

  show(mode: 'mentor' | 'clue' | 'review', site?: StorySite): void {
    if (!this.state || mode !== 'review' && !STORY_CONTENT[this.state.storyChapter]) return;
    this.hud.onBeforePanelOpen?.();
    this.hud.closePanels();
    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.mode = mode; this.site = site; this.pending = null; this.errorText = '';
    this.chapter = Math.min(this.state.storyChapter, STORY_CONTENT.length - 1);
    this.render(); this.content.scrollTop = 0;
    this.hud.setExternalPanel(true);
    this.element.showModal();
    this.closeButton.focus({ preventScroll: true });
  }

  error(chapter: number, reason: StoryErrorReason): void {
    if (!this.pending || this.pending.chapter !== chapter) return;
    this.pending = null; this.errorText = STORY_ERRORS[reason]; this.render();
  }

  close(): void {
    this.selector.close();
    if (!this.open) return;
    this.mode = null; this.pending = null;
    this.element.close(); this.hud.setExternalPanel(false);
    if (this.opener?.isConnected) this.opener.focus({ preventScroll: true });
    this.opener = null;
  }

  private submit(request: StoryRequest): void {
    if (this.pending) return;
    this.pending = request; this.errorText = ''; this.render(); this.send(request);
  }

  private render(): void {
    const state = this.state, content = STORY_CONTENT[this.chapter], chapter = STORY_CHAPTERS[this.chapter];
    if (!state || !content || !chapter) return;
    this.title.textContent = `第 ${this.chapter + 1} 章 · ${content.title}`;
    this.eyebrow.textContent = `${STORY_TITLE} · ${FACTION_NAMES[this.faction]} · ${this.mode === 'review' ? '剧情回顾' : this.mode === 'clue' ? '现场调查' : '战团导师'}`;
    this.selector.hidden = this.mode !== 'review';
    if (this.mode === 'review') {
      this.selector.setOptions(STORY_CONTENT.slice(0, Math.min(state.storyChapter + 1, STORY_CONTENT.length)).map((entry, index) =>
        ({ value: String(index), label: `第 ${index + 1} 章 · ${entry.title}${index === state.storyChapter ? '（进行中）' : ''}` })));
      this.selector.value = String(this.chapter);
    }
    const clue = content.clue;
    const discovered = !!clue && state.storyChapter === this.chapter && state.storyClues.includes(clue.id);
    const lines = this.mode === 'review' ? storyReview(state, this.faction, this.chapter)
      : this.mode === 'debrief' ? content.debrief[this.faction]
      : this.mode === 'clue' && clue ? [discovered ? clue.discovery : clue.hint]
      : content.briefing[this.faction];
    this.paragraphs.replaceChildren(...lines.map(text => { const p = node('p', ''); p.textContent = text; return p; }));
    this.objectives.hidden = this.mode === 'review' || this.mode === 'debrief';
    const target = chapter.target === 'ancientDragon' ? ANCIENT_DRAGON.name : MONSTERS[chapter.target].name;
    const entries: Array<[boolean, string]> = [
      ...(clue ? [[state.storyAccepted, '向本村导师接令'] as [boolean, string]] : []),
      [state.storyCount >= chapter.count, `击败 ${target} ${state.storyCount}/${chapter.count}`],
      ...(clue ? [[discovered, `调查${clue.name}`] as [boolean, string]] : []),
    ];
    this.objectives.replaceChildren(...entries.map(([done, text]) => {
      const li = node('li', done ? 'done' : ''); li.textContent = `${done ? '✓' : '○'} ${text}`; return li;
    }));
    this.action.hidden = false; this.action.disabled = !!this.pending;
    if (this.mode === 'review') this.action.hidden = true;
    else if (this.mode === 'debrief') {
      const next = STORY_CONTENT[state.storyChapter];
      this.action.textContent = next ? `下一章 · ${next.title}` : '继续冒险';
      this.action.onclick = () => {
        if (!next) { this.close(); return; }
        this.mode = 'mentor'; this.chapter = state.storyChapter; this.errorText = ''; this.render(); this.content.scrollTop = 0;
      };
    } else if (this.mode === 'clue' && !discovered && this.site) {
      this.action.textContent = '确认调查';
      this.action.disabled ||= !state.storyAccepted;
      this.action.onclick = () => this.submit({ t: 'storyInspect', chapter: this.chapter, id: this.site!.id });
    } else if (this.mode === 'mentor' && clue && !state.storyAccepted) {
      this.action.textContent = '接下任务'; this.action.onclick = () => this.submit({ t: 'storyAccept', chapter: this.chapter });
    } else if (this.mode === 'mentor' && storyReady(state)) {
      this.action.textContent = `交付任务 · ${state.storyXp} 经验`;
      this.action.onclick = () => this.submit({ t: 'storyClaim', chapter: this.chapter });
    } else {
      this.action.textContent = '继续冒险'; this.action.onclick = () => this.close();
    }
    if (this.chapter === 0 && this.mode === 'mentor' && this.hud.characterClass === 'mage') {
      const guide = node('p', 'mage-tutorial');
      guide.textContent = state.mageInitiationClaimed
        ? '法杖入门：在背包中装备初星法杖，离开安全区选中敌人，使用快捷栏的灼焰弹。站定 1.5 秒可获得星穹共鸣。法力药水可向商人购买。'
        : '法杖入门：接令后领取初星法杖，请预留一个背包空格。装备法杖后，可用灼焰弹调查林边异动。';
      this.paragraphs.append(guide);
    }
    this.status.textContent = this.pending ? '正在等待确认…' : this.errorText ||
      (this.mode === 'review' ? '已完成的旅程与发现，都记录在这里。' : '阅读可随时关闭，留意周围的动静。');
  }

  dispose(): void { this.close(); this.selector.dispose(); this.element.remove(); }
}
