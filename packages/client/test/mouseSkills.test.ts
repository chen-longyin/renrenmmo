import { readFileSync } from 'node:fs';
import { SKILLS, SKILL_IDS, skillForClass } from '@mmo/shared';
import type { CharacterClass, SkillId } from '@mmo/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionBar, actionIcons } from '../src/actionBar';
import { MouseSkillBar, readMouseAction, readMouseActions } from '../src/mouseSkills';

describe('鼠标技能槽绑定', () => {
  it('普通攻击和所有技能各有独立图标，不复用空手或副手空槽', () => {
    const sprite = readFileSync(new URL('../public/ui/icons.svg', import.meta.url), 'utf8');
    const icons = [actionIcons.attack, ...SKILL_IDS.map(id => actionIcons[id])];
    expect(sprite).toContain('<symbol id="lock"');
    expect(new Set(icons).size).toBe(icons.length);
    expect(icons).not.toContain('fist');
    expect(icons).not.toContain('offHand');
    for (const name of icons) {
      expect(sprite).toContain(`<symbol id="${name}"`);
    }
  });

  it('默认两个槽都是普通攻击，也能读回合法技能', () => {
    expect(readMouseActions(null, 'adventurer', 1)).toEqual([{ kind: 'attack' }, { kind: 'attack' }]);
    expect(readMouseAction({ kind: 'attack' })).toEqual({ kind: 'attack' });
    expect(readMouseAction({ kind: 'skill', id: 'fireBolt' })).toEqual({ kind: 'skill', id: 'fireBolt' });
  });

  it('拒绝未知技能、错误长度和跨职业技能', () => {
    expect(readMouseAction({ kind: 'skill', id: 'unknown' })).toBeNull();
    expect(readMouseAction({ kind: 'attack', id: 'chargedStrike' })).toBeNull();
    expect(readMouseActions([{ kind: 'attack' }], 'adventurer', 15)).toEqual([{ kind: 'attack' }, { kind: 'attack' }]);
    expect(readMouseActions([{ kind: 'skill', id: 'fireBolt' }, { kind: 'attack' }], 'adventurer', 15))
      .toEqual([{ kind: 'attack' }, { kind: 'attack' }]);
    expect(readMouseActions([{ kind: 'skill', id: 'chargedStrike' }, { kind: 'skill', id: 'fireBolt' }], 'mage', 15))
      .toEqual([{ kind: 'attack' }, { kind: 'attack' }]);
  });

  it('右键未解锁时整组回退，刚好达到解锁等级时保留原绑定', () => {
    const actions = [{ kind: 'skill', id: 'jump' }, { kind: 'skill', id: 'frostBolt' }] as const;
    expect(readMouseActions(actions, 'mage', 4)).toEqual([{ kind: 'attack' }, { kind: 'attack' }]);
    expect(readMouseActions(actions, 'mage', 5)).toEqual(actions);
  });
});

// 只替代 DOM 和浏览器存储，打开窗口、升级、点击和保存都走真实的鼠标技能栏。
class Control {
  children: Control[] = [];
  className = '';
  classList = { add() {}, toggle() {} };
  style = { setProperty() {} };
  dataset = {};
  attributes: Record<string, string> = {};
  textContent = '';
  disabled = false;
  open = false;
  scrollTop = 0;
  onclick?: () => void;
  onpointerenter?: () => void;
  onpointerleave?: () => void;
  addEventListener() {}
  getAttribute(key: string) { return this.attributes[key] ?? null; }
  setAttribute(key: string, value: string) { this.attributes[key] = value; }
  append(...children: Control[]) { this.children.push(...children); }
  replaceChildren(...children: Control[]) { this.children = children; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  all(name: string): Control[] {
    return this.children.flatMap(c => c.className.split(' ').includes(name) ? [c] : c.all(name));
  }
  get text(): string { return this.textContent + this.children.map(c => c.text).join(''); }
}

const key = 'renrenmmo:mouseskills:v1:测试a';
function editor(classId: CharacterClass = 'adventurer', level = 1, saved = new Map<string, string>()) {
  vi.stubGlobal('document', { createElement: () => new Control(), createElementNS: () => new Control() });
  vi.stubGlobal('localStorage', { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) });
  const bar = new MouseSkillBar();
  bar.setCharacter('测试Ａ', classId, level);
  const update = (level: number) => bar.update({
    level, classId, hp: 100, maxHp: 100, mana: 0, items: {}, potionReadyAt: 0,
    cooldowns: { chargedStrike: 9000, fireBolt: 9000 }, spellReadyAt: 9000,
  }, 100);
  update(level);
  const panel = bar.editor as unknown as Control;
  const dock = bar.element as unknown as Control;
  const open = () => dock.all('mouse-edit')[0].onclick!();
  open();
  const choice = (id: SkillId | 'attack') => panel.all('action-editor-choice').find(c =>
    c.all('action-editor-choice-name')[0].text === (id === 'attack' ? '普通攻击' : SKILLS[id].name));
  return { bar, panel, dock, saved, update, open, choice, slot: (i: number) => panel.all('action-editor-slot')[i] };
}

describe('鼠标技能设置窗口', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('普通快捷格和鼠标技能格等待服务器换弹确认，印记和后跃不受限制', () => {
    const s = editor('archer', 30);
    s.choice('powerShot')!.onclick!();
    s.panel.close();
    const bar = new ActionBar();
    bar.setCharacter('测试A', 'archer');
    const buttons = (bar.element as unknown as Control).all('action-slot');
    const mouse = s.dock.all('mouse-slot')[0];
    const fire = vi.fn();
    s.bar.onActivate = fire;
    bar.onActivate = fire;
    const update = (firearm?: { rounds: number; reloadUntil: number | null }) => {
      const state = { level: 30, hp: 100, maxHp: 100, mana: 100, items: {}, cooldowns: {}, potionReadyAt: 0, firearm };
      bar.setPistol(!!firearm);
      s.bar.setPistol(!!firearm);
      bar.update(state, 8000);
      s.bar.update(state, 8000);
    };
    for (const state of [{ rounds: 0, reloadUntil: null }, { rounds: 4, reloadUntil: 7000 }]) {
      update(state);
      for (const i of [0, 5, 6, 7]) expect(buttons[i].attributes['aria-disabled']).toBe('true');
      for (const i of [1, 2]) expect(buttons[i].attributes['aria-disabled']).toBe('false');
      expect(mouse.attributes['aria-disabled']).toBe('true');
      expect(mouse.attributes['aria-label']).toContain(state.reloadUntil ? '正在换弹' : '弹匣已空');
      bar.activate(0);
      mouse.onclick!();
      expect(fire).not.toHaveBeenCalled();
    }
    update({ rounds: 8, reloadUntil: null });
    bar.activate(0);
    mouse.onclick!();
    expect(fire).toHaveBeenCalledTimes(2);
    update({ rounds: 0, reloadUntil: null });
    update();
    expect(mouse.attributes['aria-disabled']).toBe('false');
    expect(buttons[7].attributes['aria-disabled']).toBe('false');
    expect(buttons[7].text).toContain('箭雨');
  });

  it('切换手枪仅变更箭雨说明与名称，编辑窗口和本地绑定不变', () => {
    const s = editor('archer', 30);
    s.choice('arrowRain')!.onclick!();
    const saved = s.saved.get(key);
    s.bar.setPistol(true);
    expect(s.panel.open).toBe(true);
    expect(s.slot(0).text).toContain('弹雨');
    expect(s.dock.all('mouse-slot')[0].text).toContain('弹雨');
    expect(s.panel.all('mouse-detail-text')[0].text).toContain('消耗 1 发弹药');
    expect(s.bar.actionAt(0)).toEqual({ kind: 'skill', id: 'arrowRain' });
    s.bar.setPistol(false);
    expect(s.slot(0).text).toContain('箭雨');
    expect(s.panel.all('mouse-detail-text')[0].text).not.toContain('弹药');
    expect(s.saved.get(key)).toBe(saved);
  });

  it('高等级重登保留有效绑定，同名低等级角色重进时清理两键并写回，改右键不会带回锁定技能', () => {
    const first = editor('adventurer', 15);
    first.choice('battleFury')!.onclick!();
    first.slot(1).onclick!();
    first.choice('jump')!.onclick!();
    const high = editor('adventurer', 15, first.saved);
    expect(high.slot(0).text).toContain('战意爆发');
    expect(high.slot(1).text).toContain('跳跃');
    const low = editor('adventurer', 1, first.saved);
    expect([low.bar.actionAt(0), low.bar.actionAt(1)]).toEqual([{ kind: 'attack' }, { kind: 'attack' }]);
    expect(JSON.parse(low.saved.get(key)!)).toEqual([{ kind: 'attack' }, { kind: 'attack' }]);
    expect(low.choice('battleFury')!.text).not.toContain('左键');
    expect(low.choice('attack')!.text).toMatch(/左键.*右键/);
    low.slot(1).onclick!();
    low.choice('dodge')!.onclick!();
    expect(JSON.parse(low.saved.get(key)!)).toEqual([{ kind: 'attack' }, { kind: 'skill', id: 'dodge' }]);
  });

  it('角色离场后收到新角色的等级，不改写上一角色的绑定', () => {
    const s = editor('mage', 15);
    s.choice('arcaneBurst')!.onclick!();
    const old = s.saved.get(key);
    s.bar.clearCharacter();
    s.update(1);
    s.bar.setCharacter('新角色', 'mage', 1);
    expect(s.bar.actionAt(0)).toEqual({ kind: 'attack' });
    expect(s.saved.get(key)).toBe(old);
    expect(s.saved.size).toBe(1);
    s.bar.setCharacter('测试a', 'mage', 15);
    expect(s.bar.actionAt(0)).toEqual({ kind: 'skill', id: 'arcaneBurst' });
  });

  it('已打开的窗口收到更低等级时同步修正动作栏、已选键和绑定标记', () => {
    const s = editor('mage', 5);
    s.slot(1).onclick!();
    s.choice('frostBolt')!.onclick!();
    s.update(4);
    expect(s.slot(1).attributes['aria-pressed']).toBe('true');
    expect(s.slot(1).text).toContain('普通攻击');
    expect(s.choice('frostBolt')!.text).not.toContain('右键');
    expect(s.choice('attack')!.text).toMatch(/左键.*右键/);
    expect(s.dock.all('mouse-slot')[1].text).toContain('普通攻击');
    expect(JSON.parse(s.saved.get(key)!)).toEqual([{ kind: 'attack' }, { kind: 'attack' }]);
  });

  it.each(['adventurer', 'mage'] as const)('%s 只列出本职业和通用技能，打开窗口升级时逐个解锁', classId => {
    const s = editor(classId);
    for (const level of [1, 3, 5, 8, 10, 12, 15]) {
      s.update(level);
      expect(s.choice('attack')?.disabled).toBe(false);
      for (const id of SKILL_IDS) {
        const button = s.choice(id);
        if (!skillForClass(classId, id)) { expect(button).toBeUndefined(); continue; }
        const locked = level < SKILLS[id].level;
        expect(button?.disabled, id).toBe(locked);
        if (locked) expect(button?.text).toContain(`${SKILLS[id].level} 级解锁`);
      }
    }
  });

  it('未解锁不能改写绑定，升级原位刷新，缺徽记或技能冷却中仍可给右键绑定', () => {
    const s = editor();
    s.slot(1).onclick!();
    s.panel.scrollTop = 62;
    const button = s.choice('whirlwind')!;
    button.onclick!();
    expect(s.saved.size).toBe(0);
    expect(s.bar.actionAt(1)).toEqual({ kind: 'attack' });
    s.update(30);
    expect(s.choice('whirlwind')).toBe(button);
    expect(s.panel.scrollTop).toBe(62);
    expect(s.slot(1).attributes['aria-pressed']).toBe('true');
    expect(button.text).not.toContain('解锁');
    button.onclick!();
    expect(s.bar.actionAt(1)).toEqual({ kind: 'skill', id: 'whirlwind' });
    expect(s.choice('whirlwind')!.text).toContain('右键');
    expect(s.dock.all('mouse-slot')[1].text).toContain('旋风斩');
    expect(JSON.parse(s.saved.get(key)!)).toEqual([s.bar.actionAt(0), s.bar.actionAt(1)]);
  });

  it('悬停可预览未解锁的技能，升级时保留说明，移开后恢复当前绑定', () => {
    const s = editor('mage');
    const frost = s.choice('frostBolt')!;
    const detail = s.panel.all('action-binding-description')[0];
    frost.onpointerenter!();
    expect(detail.text).toContain('寒霜弹');
    expect(detail.text).toContain('10 秒冷却');
    expect(detail.text.match(/20 法力/g)).toHaveLength(1);
    const preview = detail.text;
    s.update(5);
    expect(detail.text).toBe(preview);
    expect(frost.disabled).toBe(false);
    frost.onpointerleave!();
    expect(detail.text).toContain('普通攻击');
    expect(s.saved.size).toBe(0);
  });

  it('法力不足和公共冷却不拦截绑定，双键可同绑、换位、恢复和切换模式', () => {
    const s = editor('mage');
    s.choice('fireBolt')!.onclick!();
    s.slot(1).onclick!();
    s.choice('fireBolt')!.onclick!();
    expect(s.choice('fireBolt')!.text).toMatch(/左键.*右键/);
    s.choice('jump')!.onclick!();
    s.slot(0).onclick!();
    s.choice('jump')!.onclick!();
    s.slot(1).onclick!();
    s.choice('fireBolt')!.onclick!();
    expect(s.choice('fireBolt')!.text).not.toContain('左键');
    s.bar.setControlMode('mouse');
    s.open();
    expect(s.panel.open).toBe(false);
    s.bar.setCharacter('另一个角色', 'mage', 1);
    expect(s.bar.actionAt(0)).toEqual({ kind: 'attack' });
    s.bar.setCharacter('测试a', 'mage', 1);
    s.bar.setControlMode('wasd');
    s.open();
    expect(s.slot(0).text).toContain('跳跃');
    expect(s.slot(1).text).toContain('灼焰弹');
  });
});
