import { MONSTER_CONTRIBUTION_WINDOW_MS, TANK_CREDIT_CAP } from '@mmo/shared';
import type { CharacterClass } from '@mmo/shared';
import type { Participant } from './military';

interface RecordEntry {
  departed?: Participant;
  /** 精锐按伤害第一名的职业选池，不依赖击杀时是否在线。 */
  classId?: CharacterClass;
  damage: number;
  lastHit: number;
  tanked: number;
  lastTaken: number;
  story: boolean;
}

export interface Contribution {
  departed?: Participant;
  characterId: number;
  classId?: CharacterClass;
  damage: number;
  score: number;
  recentHit: boolean;
  story: boolean;
}

/** 当前一场的真实参与记录。按永久角色编号保存，死亡或断线不随战斗仇恨删除。 */
export class BattleContributions {
  private readonly byCharacter = new Map<number, RecordEntry>();

  private entry(id: number): RecordEntry {
    let value = this.byCharacter.get(id);
    if (!value) {
      value = { damage: 0, lastHit: -Infinity, tanked: 0, lastTaken: -Infinity, story: false };
      this.byCharacter.set(id, value);
    }
    return value;
  }

  hit(id: number, amount: number, now: number, info: { classId: CharacterClass } | { story: boolean }): void {
    if (amount <= 0) return;
    const e = this.entry(id);
    e.damage += amount;
    e.lastHit = now;
    if ('classId' in info) e.classId = info.classId;
    else e.story = info.story;
  }

  /** 成功嘲讽只标记参战。必须实际接到普攻才会有分数和有效时间。 */
  taunt(id: number): void { this.entry(id); }

  take(id: number, raw: number, now: number): void {
    const e = this.byCharacter.get(id);
    if (!e || raw <= 0) return;
    e.tanked += raw;
    e.lastTaken = now;
  }

  leave(id: number, story: boolean, player?: Participant): void {
    const e = this.byCharacter.get(id);
    if (!e) return;
    e.story = story;
    // 只保留达标结算所需的字段，不持有已经离场的实体和连接。
    if (player) e.departed = { characterId: id, name: player.name, level: player.level, faction: player.faction };
  }

  /** 分母为整场总分。超时的人退出候选，不能靠等别人过期把末击的占比变成 100%。 */
  freeze(maxHp: number, now: number) {
    const active = new Map<number, Contribution>();
    let total = 0;
    const since = now - MONSTER_CONTRIBUTION_WINDOW_MS;
    for (const [characterId, e] of this.byCharacter) {
      const score = e.damage + Math.min(e.tanked, maxHp * TANK_CREDIT_CAP);
      total += score;
      if (score > 0 && Math.max(e.lastHit, e.lastTaken) >= since) {
        active.set(characterId, { characterId, classId: e.classId, damage: e.damage, score, departed: e.departed,
          recentHit: e.lastHit >= since, story: e.story });
      }
    }
    return { active, total };
  }

  clear(): void { this.byCharacter.clear(); }
}
