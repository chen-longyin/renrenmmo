import { ITEMS } from '@mmo/shared';
import type { CharacterClass, ItemId } from '@mmo/shared';

type Stage = { classId: CharacterClass; level: number };
type Source = 'monster' | 'elite' | 'dragon' | 'story' | 'contract' | 'weekly' | 'military' | 'militaryCraft' | 'chest' |
  'shop' | 'merit' | 'scavenger' | 'relic' | 'enhance' | 'rune' | 'warehouse' | 'refresh';

/** 进程累计的产出与消耗，按职业和等级段汇总。维度有界，不记录玩家标识或物品实例。 */
export class GrowthStats {
  readonly totals: Record<string, Record<string, number>> = {};

  private count(p: Stage, field: string, amount: number): void {
    if (!amount) return;
    const band = p.level < 10 ? '1-9' : p.level < 20 ? '10-19' : p.level < 30 ? '20-29' : '30';
    const counters = this.totals[p.classId + ':' + band] ??= {};
    counters[field] = (counters[field] ?? 0) + amount;
  }

  sample(p: Stage, active: boolean): void {
    this.count(p, 'onlineSeconds', 1);
    if (active) this.count(p, 'activeSeconds', 1);
  }

  xp(p: Stage, source: Source, milli: number): void {
    this.count(p, 'xpMilli.' + source, milli);
  }

  gold(p: Stage, source: Source, value: number): void {
    this.count(p, (value > 0 ? 'goldIn.' : 'goldOut.') + source, Math.abs(value));
  }

  produced(p: Stage, source: Source, item: ItemId, count = 1): void {
    if (item === 'gold') return this.gold(p, source, count);
    const def = ITEMS[item];
    this.count(p, 'items.' + source, count);
    if (def.slot) this.count(p, 'gear.' + source + '.' + def.tier, count);
  }

  duplicateSkipped(p: Stage): void { this.count(p, 'duplicatesSkipped', 1); }
}
