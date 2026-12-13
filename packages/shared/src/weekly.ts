import type { ItemId } from './items';
import { MONSTERS, REGULAR_MONSTER_KINDS } from './monsters';
import type { RegularMonsterKind } from './monsters';
import type { Point } from './pathfinding';
import { MAX_LEVEL, xpForNextLevel } from './progression';
import type { Faction } from './villages';
import { villagePosition } from './villages';

/**
 * 每周悬赏：每周一 0 点（UTC+8）生成 6 条固定任务，全部可接、一趟打完、一趟交完。
 * 交付直接发奖，没有积分与里程碑。旧档里的 daily / bounty 字段读档时忽略。
 */

export const PATROL_SITE_IDS = ['forest', 'meadow', 'ruins', 'outpost', 'northBridge', 'middleBridge', 'southBridge'] as const;
export type PatrolSiteId = (typeof PATROL_SITE_IDS)[number];
export const SITE_NAMES: Record<PatrolSiteId, string> = {
  forest: '松影林', meadow: '南风草甸', ruins: '东岸遗迹', outpost: '西岸旧哨站',
  northBridge: '北一桥', middleBridge: '中桥', southBridge: '南一桥',
};
/** 征集与补给委托共用的普通杂物；都不在商店出售，只能靠掉落和宝箱。 */
export const SUPPLY_ITEMS: readonly ItemId[] = ['carrot', 'old_book', 'scroll', 'bottle', 'pouch', 'rope', 'whetstone'];

export const WEEKLY_SLOTS = 6;
export const MAX_WEEKLY_REVISION = 1_000_000;
export const MAX_WEEKLY_OFFER_ID = MAX_WEEKLY_REVISION * WEEKLY_SLOTS + WEEKLY_SLOTS;
/** 服务端判定的交互距离；客户端用更小的值打开面板，给网络延迟留余量。 */
export const WEEKLY_INTERACTION_RANGE = 3;
export const CLIENT_WEEKLY_RANGE = 2.5;
export const BOUNTY_OFFICER_NAME = '悬赏官';

export const WEEKLY_UNLOCK_LEVEL = 5;
export const WEEKLY_UNLOCK_STORY = 1;
export const WEEKLY_ELITE_LEVEL = 15;
export const WEEKLY_EXPEDITION_LEVEL = 15;
export const WEEKLY_DRAGON_LEVEL = 20;
export const WEEKLY_DRAGON_STORY = 7;
/** Ⅲ 档开始给龙心余烬的等级；猎首固定给 1 份。 */
export const WEEKLY_EMBER_LEVEL = 25;
export const WEEKLY_KIND_LIMIT = 2;
export const WEEKLY_FREE_REFRESHES = 2;
export const WEEKLY_REFRESH_COSTS = [60, 120, 240] as const;
export const WEEKLY_CLEAR_MERIT = 20;
export const WEEKLY_CLEAR_EMBER = 1;

export const WEEKLY_KINDS = [
  'hunt', 'patrol', 'chest', 'skill', 'collect', 'supply', 'contract', 'elite', 'expedition', 'dragon',
] as const;
export type WeeklyKind = (typeof WEEKLY_KINDS)[number];
export type WeeklyTier = 1 | 2 | 3;

export type WeeklyErrorReason =
  | 'unavailable' | 'outOfRange' | 'moving' | 'level' | 'story' | 'limit'
  | 'notReady' | 'bagFull' | 'refreshLimit' | 'gold';

export const WEEKLY_ERRORS: Record<WeeklyErrorReason, string> = {
  unavailable: '当前无法进行这项悬赏操作，请查看最新悬赏面板。',
  outOfRange: '请走到本村悬赏官附近，并确认中间没有障碍。',
  moving: '请站定后再操作。',
  level: '等级不足，这条悬赏还接不了。',
  story: '需要先推进主线，才能接这条悬赏。',
  limit: '这条悬赏已经接过了。',
  notReady: '目标还没有完成。',
  bagFull: '背包放不下奖励，请先腾出空间。',
  refreshLimit: '本周的刷新次数已经用完。',
  gold: '金币不够，刷新失败。',
};

export interface WeeklyReward {
  xp: number;
  gold: number;
  sigils: number;
  merit: number;
  ember: number;
}

export interface WeeklyOffer extends WeeklyReward {
  id: number;
  slot: number;
  kind: WeeklyKind;
  tier: WeeklyTier;
  required: number;
  target?: RegularMonsterKind;
  minLevel?: number;
  sites?: PatrolSiteId[];
  item?: ItemId;
}

export interface WeeklyProgress {
  offerId: number;
  slot: number;
  /** 接取时冻结的整份任务，跨周、升级和刷新都不会改变它。 */
  offer: WeeklyOffer;
  count: number;
  visited?: PatrolSiteId[];
  carried?: true;
}

export interface WeeklyState {
  week: string;
  revisions: number[];
  levels: number[];
  /** 本周已接的任务；每个槽位最多一条。 */
  accepted: WeeklyProgress[];
  /** 上周已达成但没来得及交付的任务，按 Ⅰ 档发奖，不占本周名额。 */
  carried: WeeklyProgress[];
  abandoned: number[];
  delivered: number[];
  refreshes: number;
  clearClaimed: boolean;
}

export interface WeeklySnapshot extends WeeklyState {
  /** 六个槽位当前显示的任务：已接的返回冻结副本，已放弃或已交付的返回 null。 */
  offers: (WeeklyOffer | null)[];
}

/** 三档数量：每条按 6 分钟内可完成标定，猎首与 Ⅲ 档委托是标注过的例外。 */
const REQUIRED: Record<WeeklyKind, readonly [number, number, number]> = {
  hunt: [12, 20, 30],
  patrol: [3, 4, 5],
  chest: [2, 4, 6],
  skill: [8, 14, 20],
  collect: [10, 16, 22],
  supply: [2, 3, 4],
  contract: [1, 1, 2],
  elite: [0, 2, 3],
  expedition: [0, 1, 2],
  dragon: [0, 0, 1],
};

const KIND_TIERS: Record<WeeklyKind, readonly WeeklyTier[]> = {
  hunt: [1, 2, 3], patrol: [1, 2, 3], chest: [1, 2, 3], skill: [1, 2, 3], collect: [1, 2, 3],
  supply: [1, 2, 3], contract: [1, 2, 3], elite: [2, 3], expedition: [2, 3], dragon: [3],
};

const KIND_MIN_LEVEL: Partial<Record<WeeklyKind, number>> = {
  elite: WEEKLY_ELITE_LEVEL, expedition: WEEKLY_EXPEDITION_LEVEL, dragon: WEEKLY_DRAGON_LEVEL,
};

/** 同类型在板面上最多出现几条；猎首和远征各自只有一条。 */
const KIND_LIMIT: Partial<Record<WeeklyKind, number>> = { dragon: 1, expedition: 1 };

const TIER_REWARDS: Record<WeeklyTier, { xp: number; gold: number; perLevel: number; sigils: number; merit: number }> = {
  1: { xp: 0.05, gold: 80, perLevel: 5, sigils: 3, merit: 8 },
  2: { xp: 0.08, gold: 130, perLevel: 7, sigils: 5, merit: 12 },
  3: { xp: 0.12, gold: 180, perLevel: 9, sigils: 8, merit: 18 },
};
const DRAGON_REWARD = { xp: 0.15, gold: 220, perLevel: 11, sigils: 10, merit: 24 };

function mix(seed: number): number {
  let n = seed | 0;
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return (n ^ (n >>> 16)) >>> 0;
}

function safeInt(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function clampLevel(level: number): number {
  return Math.max(1, Math.min(MAX_LEVEL, Math.floor(Number.isFinite(level) ? level : 1)));
}

function beijingDayKey(now: number): string {
  const time = Number.isFinite(now) ? now : Date.now();
  const date = new Date(time + 8 * 60 * 60 * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function dayNumber(day: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return 0;
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86_400_000);
}

/** 周一作为一周起点；返回值是这一周周一在北京时间的日期。 */
export function weekKey(now = Date.now()): string {
  const dayNo = dayNumber(beijingDayKey(now));
  const weekday = new Date(dayNo * 86_400_000).getUTCDay();
  const monday = dayNo - ((weekday + 6) % 7);
  const date = new Date(monday * 86_400_000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function weekSeed(week: string): number {
  let hash = 0x811c9dc5;
  for (const char of week) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  return hash >>> 0;
}

/** 30 级没有下一级，仍用 29→30 的经验作为满级奖励的基数。 */
function xpBase(level: number): number {
  return xpForNextLevel(Math.min(MAX_LEVEL - 1, clampLevel(level))) || 1;
}

export function weeklyTier(slot: number, level: number): WeeklyTier {
  const tier: WeeklyTier = slot < 2 ? 1 : slot < 4 ? 2 : 3;
  return tier === 3 && clampLevel(level) < WEEKLY_ELITE_LEVEL ? 2 : tier;
}

export function weeklyReward(kind: WeeklyKind, tier: WeeklyTier, level: number): WeeklyReward {
  const lv = clampLevel(level);
  const dragon = kind === 'dragon' && tier === 3;
  const spec = dragon ? DRAGON_REWARD : TIER_REWARDS[tier];
  const rate = lv < 10 && tier <= 2 ? (tier === 1 ? .03 : .05) : spec.xp;
  return {
    xp: Math.max(1, Math.round(xpBase(lv) * rate)),
    gold: spec.gold + spec.perLevel * lv,
    sigils: spec.sigils,
    merit: spec.merit,
    ember: dragon ? 1 : tier === 3 && lv >= WEEKLY_EMBER_LEVEL ? 1 : 0,
  };
}

function eligibleKinds(tier: WeeklyTier, level: number): readonly WeeklyKind[] {
  return WEEKLY_KINDS.filter((kind) => {
    if (!KIND_TIERS[kind].includes(tier)) return false;
    const minLevel = KIND_MIN_LEVEL[kind];
    return minLevel === undefined || level >= minLevel;
  });
}

function kindLimit(kind: WeeklyKind): number {
  return KIND_LIMIT[kind] ?? WEEKLY_KIND_LIMIT;
}

function huntTarget(level: number, roll: number): RegularMonsterKind {
  const ranked = [...REGULAR_MONSTER_KINDS].sort((a, b) => {
    const da = Math.abs((MONSTERS[a].minLevel + MONSTERS[a].maxLevel) / 2 - level);
    const db = Math.abs((MONSTERS[b].minLevel + MONSTERS[b].maxLevel) / 2 - level);
    return da - db;
  });
  return ranked[roll % Math.min(2, ranked.length)]!;
}

function patrolSites(seed: number, count: number): PatrolSiteId[] {
  return PATROL_SITE_IDS.map((id, index) => ({ id, key: mix(seed ^ Math.imul(index + 1, 0x9e3779b1)) }))
    .sort((a, b) => a.key - b.key).slice(0, count).map((entry) => entry.id);
}

/** 单个槽位的内容只取决于角色、周、槽位、版本和等级；改内容必须先递增版本。 */
export function weeklyOffer(characterId: number, week: string, slot: number, revision: number, level: number): WeeklyOffer {
  const lv = clampLevel(level);
  const tier = weeklyTier(slot, lv);
  const base = mix(characterId ^ weekSeed(week) ^ Math.imul(slot + 1, 0x9e3779b1));
  const kinds = eligibleKinds(tier, lv);
  // 类型随版本号逐个轮换：连续递增版本必然遍历整个可选池，约束求解一定收敛。
  const kind = kinds[(base + revision) % kinds.length]!;
  const seed = mix(base ^ Math.imul(revision + 1, 0x85ebca6b));
  const offer: WeeklyOffer = {
    id: revision * WEEKLY_SLOTS + slot + 1,
    slot,
    kind,
    tier,
    required: REQUIRED[kind][tier - 1]!,
    ...weeklyReward(kind, tier, lv),
  };
  if (kind === 'hunt') return { ...offer, target: huntTarget(lv, seed >>> 8) };
  if (kind === 'supply') return { ...offer, item: SUPPLY_ITEMS[(seed >>> 8) % SUPPLY_ITEMS.length]! };
  if (kind === 'patrol') return { ...offer, sites: patrolSites(seed, offer.required) };
  const minLevel = KIND_MIN_LEVEL[kind];
  return minLevel === undefined ? offer : { ...offer, minLevel };
}

function cloneOffer(offer: WeeklyOffer): WeeklyOffer {
  return { ...offer, ...(offer.sites ? { sites: [...offer.sites] } : {}) };
}

function slotOfOfferId(id: number): number {
  return (id - 1) % WEEKLY_SLOTS;
}

function takenSlots(state: WeeklyState): Set<number> {
  return new Set<number>([
    ...state.accepted.map((entry) => entry.slot),
    ...state.abandoned,
    ...state.delivered.map(slotOfOfferId),
  ]);
}

/** 六个槽位当前显示的任务；已接的返回冻结副本，已放弃或已交付的返回 null。 */
export function weeklyOffers(state: WeeklyState, characterId: number): (WeeklyOffer | null)[] {
  const taken = takenSlots(state);
  return Array.from({ length: WEEKLY_SLOTS }, (_, slot) => {
    const accepted = state.accepted.find((entry) => entry.slot === slot);
    if (accepted) return cloneOffer(accepted.offer);
    if (taken.has(slot)) return null;
    return weeklyOffer(characterId, state.week, slot, state.revisions[slot]!, state.levels[slot]!);
  });
}

export function weeklySlotFree(state: WeeklyState, slot: number): boolean {
  return slot >= 0 && slot < WEEKLY_SLOTS && !takenSlots(state).has(slot);
}

/**
 * 让板面满足生成约束：同类型不超过上限、至少三种类型、等级变化只影响未接槽位。
 * 需要改内容时递增该槽位的版本号，旧页面迟到的请求自然失效。
 */
export function refreshWeeklyBoard(state: WeeklyState, characterId: number, level: number): boolean {
  const lv = clampLevel(level);
  const taken = takenSlots(state);
  const counts = new Map<WeeklyKind, number>();
  const kinds = new Set<WeeklyKind>();
  for (const entry of state.accepted) {
    counts.set(entry.offer.kind, (counts.get(entry.offer.kind) ?? 0) + 1);
    kinds.add(entry.offer.kind);
  }
  const acceptedKinds = kinds.size;
  const free: number[] = [];
  for (let slot = 0; slot < WEEKLY_SLOTS; slot++) if (!taken.has(slot)) free.push(slot);
  let changed = false;
  const bump = (slot: number): void => {
    state.revisions[slot] = Math.min(MAX_WEEKLY_REVISION, state.revisions[slot]! + 1);
    changed = true;
  };
  const offerAt = (slot: number) => weeklyOffer(characterId, state.week, slot, state.revisions[slot]!, state.levels[slot]!);
  let lastKind: WeeklyKind | null = null;
  for (const slot of free) {
    if (state.levels[slot] !== lv) { state.levels[slot] = lv; bump(slot); }
    let offer = offerAt(slot);
    for (let attempt = 0; attempt < WEEKLY_KINDS.length && (counts.get(offer.kind) ?? 0) >= kindLimit(offer.kind); attempt++) {
      bump(slot);
      offer = offerAt(slot);
    }
    counts.set(offer.kind, (counts.get(offer.kind) ?? 0) + 1);
    kinds.add(offer.kind);
    lastKind = offer.kind;
  }
  // 至少三种类型：只有在剩余槽位确实够用时，才让最后一个未接槽位换一个还没出现过的类型。
  const last = free.at(-1);
  if (kinds.size < 3 && last !== undefined && acceptedKinds + free.length >= 3 && lastKind) {
    const before = lastKind;
    for (let attempt = 0; attempt < WEEKLY_KINDS.length && kinds.size < 3; attempt++) {
      bump(last);
      const offer = offerAt(last);
      if (offer.kind === before || kinds.has(offer.kind)) continue;
      kinds.add(offer.kind);
    }
  }
  return changed;
}

export function createWeeklyState(level: number, now = Date.now()): WeeklyState {
  const lv = clampLevel(level);
  return {
    week: weekKey(now),
    revisions: Array.from({ length: WEEKLY_SLOTS }, () => 0),
    levels: Array.from({ length: WEEKLY_SLOTS }, () => lv),
    accepted: [], carried: [], abandoned: [], delivered: [], refreshes: 0, clearClaimed: false,
  };
}

function validWeeklyOffer(value: unknown): value is WeeklyOffer {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const offer = value as Partial<WeeklyOffer>;
  if (!Number.isSafeInteger(offer.id) || offer.id! <= 0 || offer.id! > MAX_WEEKLY_OFFER_ID) return false;
  if (!Number.isSafeInteger(offer.slot) || offer.slot! < 0 || offer.slot! >= WEEKLY_SLOTS) return false;
  if (!WEEKLY_KINDS.includes(offer.kind as WeeklyKind)) return false;
  if (offer.tier !== 1 && offer.tier !== 2 && offer.tier !== 3) return false;
  if (!Number.isSafeInteger(offer.required) || offer.required! < 1 || offer.required! > 1_000) return false;
  for (const field of ['xp', 'gold', 'sigils', 'merit', 'ember'] as const)
    if (!Number.isSafeInteger(offer[field]) || (offer[field] as number) < 0) return false;
  if (offer.kind === 'hunt' && !REGULAR_MONSTER_KINDS.includes(offer.target as RegularMonsterKind)) return false;
  if (offer.kind === 'patrol' && (!Array.isArray(offer.sites) || !offer.sites.length ||
    offer.sites.length > PATROL_SITE_IDS.length || !offer.sites.every((site) => PATROL_SITE_IDS.includes(site)))) return false;
  if (offer.kind === 'supply' && !SUPPLY_ITEMS.includes(offer.item as ItemId)) return false;
  return true;
}

function readWeeklyProgress(value: unknown): WeeklyProgress | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const progress = value as Partial<WeeklyProgress>;
  if (!validWeeklyOffer(progress.offer)) return null;
  const offer = progress.offer;
  if (progress.offerId !== offer.id || progress.slot !== offer.slot) return null;
  if (!Number.isSafeInteger(progress.count) || progress.count! < 0) return null;
  const visited = Array.isArray(progress.visited)
    ? PATROL_SITE_IDS.filter((id) => progress.visited!.includes(id)) : undefined;
  if (offer.kind === 'patrol' && !visited) return null;
  return {
    offerId: offer.id, slot: offer.slot, offer: cloneOffer(offer),
    count: Math.min(progress.count!, offer.required),
    ...(visited ? { visited } : {}),
    ...(progress.carried === true ? { carried: true as const } : {}),
  };
}

function parseWeeklyState(input: Partial<WeeklyState>): WeeklyState | null {
  if (typeof input.week !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.week)) return null;
  if (!Array.isArray(input.revisions) || input.revisions.length !== WEEKLY_SLOTS) return null;
  if (!Array.isArray(input.levels) || input.levels.length !== WEEKLY_SLOTS) return null;
  if (!Array.isArray(input.accepted) || !Array.isArray(input.carried) ||
    !Array.isArray(input.abandoned) || !Array.isArray(input.delivered)) return null;
  if (input.accepted.length > WEEKLY_SLOTS || input.carried.length > WEEKLY_SLOTS) return null;
  const revisions = input.revisions.map((value) => safeInt(value, 0, MAX_WEEKLY_REVISION, -1));
  const levels = input.levels.map((value) => safeInt(value, 1, MAX_LEVEL, -1));
  if (revisions.some((value) => value < 0) || levels.some((value) => value < 1)) return null;
  const accepted: WeeklyProgress[] = [];
  const carried: WeeklyProgress[] = [];
  const used = new Set<number>();
  for (const raw of input.accepted) {
    const entry = readWeeklyProgress(raw);
    if (!entry || entry.carried || used.has(entry.slot)) return null;
    // 冻结的编号必须仍对应当前槽位版本，防止旧页面或伪造编号复活已刷新的任务。
    if (entry.offerId !== revisions[entry.slot]! * WEEKLY_SLOTS + entry.slot + 1) return null;
    used.add(entry.slot);
    accepted.push(entry);
  }
  for (const raw of input.carried) {
    const entry = readWeeklyProgress(raw);
    if (!entry || !entry.carried || entry.count < entry.offer.required) return null;
    carried.push(entry);
  }
  const abandoned: number[] = [];
  for (const slot of input.abandoned) {
    if (!Number.isSafeInteger(slot) || slot < 0 || slot >= WEEKLY_SLOTS || used.has(slot) || abandoned.includes(slot)) return null;
    abandoned.push(slot);
  }
  const delivered: number[] = [];
  for (const id of input.delivered) {
    if (!Number.isSafeInteger(id) || id <= 0 || id > MAX_WEEKLY_OFFER_ID || delivered.includes(id)) return null;
    const slot = slotOfOfferId(id);
    if (used.has(slot) || abandoned.includes(slot)) return null;
    delivered.push(id);
  }
  if (accepted.length + abandoned.length + delivered.length > WEEKLY_SLOTS) return null;
  const refreshes = safeInt(input.refreshes, 0, WEEKLY_FREE_REFRESHES + WEEKLY_REFRESH_COSTS.length, -1);
  if (refreshes < 0) return null;
  return {
    week: input.week, revisions, levels, accepted, carried, abandoned, delivered, refreshes,
    clearClaimed: input.clearClaimed === true && delivered.length === WEEKLY_SLOTS,
  };
}

/** 跨周：未达成的作废，已达成未交付的保留一周并降档，再跨一周作废。 */
function rollover(state: WeeklyState, level: number, week: string): WeeklyState {
  const carried = state.accepted.filter((entry) => entry.count >= entry.offer.required)
    .map((entry) => ({ ...entry, carried: true as const }));
  const lv = clampLevel(level);
  return {
    week,
    revisions: state.revisions.map((revision) => Math.min(MAX_WEEKLY_REVISION, revision + 1)),
    levels: Array.from({ length: WEEKLY_SLOTS }, () => lv),
    accepted: [], carried, abandoned: [], delivered: [], refreshes: 0, clearClaimed: false,
  };
}

/** 读存档或协议里的周悬赏；结构非法一律重建，跨周按保留规则滚动。 */
export function readWeeklyState(value: unknown, level: number, now = Date.now(), upgradeRewards = false): WeeklyState {
  const week = weekKey(now);
  const input = value && typeof value === 'object' && !Array.isArray(value) ? value as Partial<WeeklyState> : null;
  const parsed = input ? parseWeeklyState(input) : null;
  if (!parsed) return createWeeklyState(level, now);
  if (parsed.week !== week) return rollover(parsed, level, week);
  if (upgradeRewards) {
    const taken = takenSlots(parsed);
    parsed.revisions = parsed.revisions.map((revision, slot) => taken.has(slot)
      ? revision : Math.min(MAX_WEEKLY_REVISION, revision + 1));
  }
  return parsed;
}

/** 在线跨过周一 0 点时由服务端调用；返回是否换了周。 */
export function refreshWeeklyState(state: WeeklyState, level: number, now = Date.now()): boolean {
  const week = weekKey(now);
  if (state.week === week) return false;
  Object.assign(state, rollover(state, level, week));
  return true;
}

export function weeklyProgressComplete(progress: WeeklyProgress): boolean {
  return progress.count >= progress.offer.required;
}

export function weeklySnapshot(state: WeeklyState, characterId: number, level = state.levels[0]!): WeeklySnapshot {
  const offers = weeklyOffers(state, characterId);
  return {
    week: state.week,
    revisions: [...state.revisions],
    levels: [...state.levels],
    accepted: state.accepted.map((entry) => ({ ...entry, offer: cloneOffer(entry.offer), ...(entry.visited ? { visited: [...entry.visited] } : {}) })),
    carried: state.carried.map((entry) => ({
      ...entry, offer: { ...cloneOffer(entry.offer), ...weeklyReward(entry.offer.kind, 1, level), tier: 1 },
      ...(entry.visited ? { visited: [...entry.visited] } : {}),
    })),
    abandoned: [...state.abandoned],
    delivered: [...state.delivered],
    refreshes: state.refreshes,
    clearClaimed: state.clearClaimed,
    offers,
  };
}

export function bountyOfficerPosition(size: number, faction: Faction): Point {
  const home = villagePosition(size, faction);
  return { x: home.x + (faction === 'stonewatch' ? -6.5 : 6.5), z: home.z + 5.5 };
}
