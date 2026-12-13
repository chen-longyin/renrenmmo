import { bridgeById, bridgeCenter } from './worldLayout';
import type { BridgeId } from './worldLayout';
import type { ItemId } from './items';
import type { GameMap } from './map';
import type { MonsterKind, RegularMonsterKind } from './monsters';
import { MONSTERS, REGULAR_MONSTER_KINDS, XP_SCALE } from './monsters';
import type { Point } from './pathfinding';
import { MAX_LEVEL, xpForNextLevel } from './progression';
import type { Faction } from './villages';
import { villagePosition } from './villages';
import { storyClue } from './story';
import type { StoryClueId } from './story';
import { PATROL_SITE_IDS, SUPPLY_ITEMS, readWeeklyState, weeklySnapshot } from './weekly';
import type { PatrolSiteId, WeeklySnapshot, WeeklyState } from './weekly';

export const QUEST_INTERACTION_RANGE = 3;
export const CLIENT_QUEST_INTERACTION_RANGE = 2.5;
/** 导航停在交互点旁，给网络延迟与模型占地留出余量。 */
export const CLIENT_QUEST_STAND_DISTANCE = 1.4;
export const CONTRACT_SLOTS = 5;
export const MAX_ACTIVE_CONTRACTS = 3;
export const MAX_CONTRACT_REVISION = 1_000_000;
export const MAX_CONTRACT_OFFER_ID = MAX_CONTRACT_REVISION * CONTRACT_SLOTS + CONTRACT_SLOTS;

export interface StoryChapter {
  readonly target: MonsterKind;
  readonly count: number;
  readonly xp: number;
}

export const STORY_CHAPTERS: readonly StoryChapter[] = [
  { target: 'wolf', count: 8, xp: 700 },
  { target: 'slime', count: 10, xp: 950 },
  { target: 'mushroom', count: 12, xp: 300 },
  { target: 'bull', count: 14, xp: 1_100 },
  { target: 'ghost', count: 16, xp: 1_300 },
  { target: 'skullGhost', count: 18, xp: 1_500 },
  { target: 'demon', count: 20, xp: 1_900 },
  { target: 'ancientDragon', count: 1, xp: 2_200 },
] as const;

const LEGACY_STORY_XP = [600, 900, 1_400, 2_200, 3_000, 3_800, 4_800, 3_200];

export function storyXp(state: Pick<QuestState, 'storyChapter' | 'legacyStory'>): number {
  const chapter = state.storyChapter;
  return (state.legacyStory === chapter ? LEGACY_STORY_XP[chapter] : STORY_CHAPTERS[chapter]?.xp) ?? 0;
}

export type ContractKind = 'hunt' | 'patrol' | 'supply';
export type ContractDifficulty = 'easy' | 'normal' | 'hard';

const CONTRACT_XP = {
  hunt: { easy: .015, normal: .020, hard: .025 },
  patrol: { easy: .006, normal: .010, hard: .014 },
  supply: { easy: .002, normal: .005, hard: .008 },
};

export function contractXp(kind: ContractKind, difficulty: ContractDifficulty, level: number): number {
  return Math.max(1, Math.round(xpForNextLevel(level) * CONTRACT_XP[kind][difficulty]));
}

export const CONTRACT_DIFFICULTIES = {
  easy: { required: 12, patrol: 2, supply: 2, legacyXp: 0.12, gold: 30, sigils: 2 },
  normal: { required: 18, patrol: 3, supply: 3, legacyXp: 0.18, gold: 60, sigils: 3 },
  hard: { required: 24, patrol: 4, supply: 4, legacyXp: 0.25, gold: 100, sigils: 5 },
} as const;

const SLOT_KINDS: readonly ContractKind[] = ['hunt', 'hunt', 'patrol', 'patrol', 'supply'];

export interface ContractOffer {
  id: number;
  slot: number;
  kind: ContractKind;
  difficulty: ContractDifficulty;
  required: number;
  xp: number;
  gold: number;
  sigils: number;
  target?: RegularMonsterKind;
  /** 高阶讨伐需要达到此等级，旧委托缺省时保留原有计数。 */
  minLevel?: number;
  sites?: PatrolSiteId[];
  item?: ItemId;
}

export interface ContractProgress {
  legacyReward?: true;
  offerId: number;
  slot: number;
  count: number;
  visited?: PatrolSiteId[];
}

export interface QuestState {
  rewardVersion: 1;
  xpRemainder: number;
  legacyStory?: number;
  mageInitiationClaimed?: boolean;
  storyChapter: number;
  storyCount: number;
  storyVersion: 1;
  storyAccepted: boolean;
  storyClues: StoryClueId[];
  contractRevisions: [number, number, number, number, number];
  contractLevels: [number, number, number, number, number];
  /** 0 沿用原始委托，1 使用备用目标；随存档保留，避免另一栏刷新时改变已接任务。 */
  contractVariants: [number, number, number, number, number];
  active: ContractProgress[];
  weekly: WeeklyState;
}

export interface QuestSnapshot extends Omit<QuestState, 'weekly' | 'rewardVersion' | 'xpRemainder' | 'legacyStory'> {
  storyXp: number;
  weekly: WeeklySnapshot;
  offers: ContractOffer[];
}

function safeInt(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isSafeInteger(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function tuple(value: unknown, min: number, max: number, fallback: number): [number, number, number, number, number] {
  const source = Array.isArray(value) ? value : [];
  return Array.from({ length: CONTRACT_SLOTS }, (_, i) => safeInt(source[i], min, max, fallback)) as [number, number, number, number, number];
}

export function readQuestState(value: unknown, level: number, now = Date.now()): QuestState {
  const input = value && typeof value === 'object' ? value as Partial<QuestState> : {};
  // 版本标记随角色的任务 JSON 保存，反复清洗同一存档不能再次更换任务编号。
  const upgrade = input.rewardVersion === undefined;
  const storyChapter = safeInt(input.storyChapter, 0, STORY_CHAPTERS.length, 0);
  const story = STORY_CHAPTERS[storyChapter];
  const storyCount = story ? safeInt(input.storyCount, 0, story.count, 0) : 0;
  const clue = storyClue(storyChapter);
  // 旧版待领奖的角色不能被新调查条件拦住。已经完成的章节由章节号解锁回顾。
  const legacy = input.storyVersion === undefined;
  const legacyReady = legacy && !!story && storyCount >= story.count;
  const storyAccepted = !!clue && (legacy ? storyCount > 0 : input.storyAccepted === true);
  const storyClues = clue && storyAccepted && (legacyReady || Array.isArray(input.storyClues) && input.storyClues.includes(clue.id))
    ? [clue.id] : [];
  const contractRevisions = tuple(input.contractRevisions, 0, MAX_CONTRACT_REVISION, 0);
  const contractLevels = tuple(input.contractLevels, 1, MAX_LEVEL, level);
  const contractVariants = tuple(input.contractVariants, 0, 1, 0);
  const active: ContractProgress[] = [];
  if (Array.isArray(input.active)) {
    for (const raw of input.active) {
      if (!raw || typeof raw !== 'object' || active.length >= MAX_ACTIVE_CONTRACTS) continue;
      const p = raw as Partial<ContractProgress>;
      const slot = safeInt(p.slot, 0, CONTRACT_SLOTS - 1, -1);
      if (slot < 0) continue;
      const expected = contractRevisions[slot] * CONTRACT_SLOTS + slot + 1;
      if (p.offerId !== expected || active.some((entry) => entry.slot === slot)) continue;
      const visited = Array.isArray(p.visited)
        ? PATROL_SITE_IDS.filter((id) => p.visited?.includes(id)).slice(0, PATROL_SITE_IDS.length)
        : undefined;
      active.push({ offerId: expected, slot, ...(upgrade || p.legacyReward === true ? { legacyReward: true } : {}),
        count: safeInt(p.count, 0, 1_000_000, 0), ...(visited ? { visited } : {}) });
    }
  }
  if (upgrade && Array.isArray(input.contractRevisions)) {
    for (let slot = 0; slot < CONTRACT_SLOTS; slot++) {
      if (active.some(entry => entry.slot === slot)) continue;
      contractRevisions[slot] = Math.min(MAX_CONTRACT_REVISION, contractRevisions[slot] + 1);
      contractVariants[slot] = 0;
    }
  }
  // 第三章起自动接令，已经进入该章即保留旧奖。空白新档尚未接令。
  const keepStory = story && (upgrade ? storyAccepted || storyCount > 0 || !clue : input.legacyStory === storyChapter);
  return { rewardVersion: 1, ...(keepStory ? { legacyStory: storyChapter } : {}),
    xpRemainder: level >= MAX_LEVEL ? 0 : safeInt(input.xpRemainder, 0, XP_SCALE - 1, 0),
    ...(input.mageInitiationClaimed === true ? { mageInitiationClaimed: true } : {}),
    storyChapter, storyCount, storyVersion: 1, storyAccepted, storyClues,
    contractRevisions, contractLevels, contractVariants, active,
    weekly: readWeeklyState(input.weekly, level, now, upgrade) };
}

export function storyReady(state: Pick<QuestState, 'storyChapter' | 'storyCount' | 'storyAccepted' | 'storyClues'>): boolean {
  const chapter = STORY_CHAPTERS[state.storyChapter], clue = storyClue(state.storyChapter);
  return !!chapter && state.storyCount >= chapter.count && (!clue || state.storyAccepted && state.storyClues.includes(clue.id));
}

function mix(seed: number): number {
  let n = seed | 0;
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return (n ^ (n >>> 16)) >>> 0;
}

function nearestMonster(level: number, roll: number): RegularMonsterKind {
  const ranked = [...REGULAR_MONSTER_KINDS].sort((a, b) => {
    const da = Math.abs((MONSTERS[a].minLevel + MONSTERS[a].maxLevel) / 2 - level);
    const db = Math.abs((MONSTERS[b].minLevel + MONSTERS[b].maxLevel) / 2 - level);
    return da - db;
  });
  return ranked[roll % Math.min(2, ranked.length)]!;
}

export function contractOffer(characterId: number, slot: number, revision: number, offerLevel: number, variant = 0): ContractOffer {
  const seed = mix(characterId ^ Math.imul(slot + 1, 0x9e3779b1) ^ Math.imul(revision + 1, 0x85ebca6b));
  const difficulties: readonly ContractDifficulty[] = ['easy', 'normal', 'hard'];
  const difficulty = difficulties[seed % difficulties.length]!;
  const values = CONTRACT_DIFFICULTIES[difficulty];
  const kind = SLOT_KINDS[slot] ?? 'hunt';
  const base: ContractOffer = {
    id: revision * CONTRACT_SLOTS + slot + 1,
    slot,
    kind,
    difficulty,
    required: kind === 'hunt' ? values.required : kind === 'patrol' ? values.patrol : values.supply,
    xp: contractXp(kind, difficulty, offerLevel),
    gold: values.gold,
    sigils: values.sigils,
  };
  if (kind === 'hunt' && offerLevel >= 21) {
    const choices: readonly RegularMonsterKind[] = offerLevel < 26
      ? ['ghost', 'skullGhost'] : ['skullGhost', 'demon'];
    return { ...base, target: choices[((seed >>> 8) + variant) % choices.length]!, minLevel: offerLevel < 26 ? 21 : 26 };
  }
  if (kind === 'hunt') return { ...base, target: nearestMonster(offerLevel, (seed >>> 8) + variant) };
  if (kind === 'supply') return { ...base, item: SUPPLY_ITEMS[(seed >>> 8) % SUPPLY_ITEMS.length] };
  const sites = [...PATROL_SITE_IDS].sort((a, b) => mix(seed ^ a.length ^ a.charCodeAt(0)) - mix(seed ^ b.length ^ b.charCodeAt(0)));
  return { ...base, sites: [...sites.slice(variant), ...sites.slice(0, variant)].slice(0, values.patrol) };
}

/** 同目标的讨伐不因难度或奖励不同变成另一份任务；巡查顺序不影响完成条件。 */
export function contractObjective(offer: ContractOffer): string {
  if (offer.kind === 'hunt') return `hunt:${offer.target}:${offer.minLevel ?? 0}`;
  if (offer.kind === 'supply') return `supply:${offer.item}`;
  return `patrol:${[...offer.sites!].sort().join(',')}`;
}

/** 仅在进入世界或委托栏变化时调用；快照和击杀计数必须读取已固定的目标。 */
export function refreshContractBoard(state: QuestState, characterId: number, refreshed: readonly number[] = []): boolean {
  const active = new Set(state.active.map(p => p.slot));
  const fresh = new Set(refreshed.filter(slot => !active.has(slot)));
  let changed = false;
  for (const slot of fresh) {
    changed ||= state.contractVariants[slot] !== 0;
    state.contractVariants[slot] = 0;
  }
  const offers = state.contractRevisions.map((revision, slot) =>
    contractOffer(characterId, slot, revision, state.contractLevels[slot], state.contractVariants[slot]));
  // 旧档中已接受的重复任务全部保留；稳定栏位优先，新刷新的栏位负责避让。
  const used = new Set(state.active.map(p => contractObjective(offers[p.slot])));
  const slots = offers.map(o => o.slot).filter(slot => !active.has(slot))
    .sort((a, b) => Number(fresh.has(a)) - Number(fresh.has(b)));
  for (const slot of slots) {
    let offer = offers[slot];
    if (used.has(contractObjective(offer))) {
      // 已经发布过的栏位换内容时也换编号，拒绝旧页面迟到的领取请求。
      if (!fresh.has(slot)) state.contractRevisions[slot] = Math.min(MAX_CONTRACT_REVISION, state.contractRevisions[slot] + 1);
      state.contractVariants[slot] = 0;
      offer = contractOffer(characterId, slot, state.contractRevisions[slot], state.contractLevels[slot]);
      if (used.has(contractObjective(offer))) {
        // 同类只有两个栏位：备用讨伐目标或轮换后的巡查地点组合必定与原方案不同。
        state.contractVariants[slot] = 1;
        offer = contractOffer(characterId, slot, state.contractRevisions[slot], state.contractLevels[slot], 1);
      }
      changed = true;
    }
    used.add(contractObjective(offer));
  }
  return changed;
}

export function questSnapshot(state: QuestState, characterId: number, level?: number): QuestSnapshot {
  const { rewardVersion: _version, xpRemainder: _remainder, legacyStory: _legacy, ...visible } = state;
  return {
    ...visible,
    storyXp: storyXp(state),
    storyClues: [...state.storyClues],
    contractRevisions: [...state.contractRevisions],
    contractLevels: [...state.contractLevels],
    contractVariants: [...state.contractVariants],
    active: state.active.map((p) => ({ ...p, ...(p.visited ? { visited: [...p.visited] } : {}) })),
    weekly: weeklySnapshot(state.weekly, characterId, level),
    offers: state.contractRevisions.map((revision, slot) => {
      const lv = state.contractLevels[slot];
      const offer = contractOffer(characterId, slot, revision, lv, state.contractVariants[slot]);
      if (state.active.some(entry => entry.slot === slot && entry.legacyReward))
        offer.xp = Math.round(xpForNextLevel(lv) * CONTRACT_DIFFICULTIES[offer.difficulty].legacyXp);
      return offer;
    }),
  };
}

export function mentorPosition(size: number, faction: Faction): Point {
  const home = villagePosition(size, faction);
  return { x: home.x + (faction === 'stonewatch' ? -5.5 : 5.5), z: home.z - 4.5 };
}

export function contractBoardPosition(size: number, faction: Faction): Point {
  const home = villagePosition(size, faction);
  return { x: home.x, z: home.z + 5.5 };
}

export function patrolSites(map: GameMap): Record<PatrolSiteId, Point> {
  const landmark = (kind: 'forest' | 'meadow' | 'ruins' | 'outpost') => map.landmarks.find((site) => site.kind === kind);
  const fallback = { x: map.size / 2, z: map.size / 2 };
  const bridge = (id: BridgeId) => {
    const b = bridgeById(map, id);
    return b ? bridgeCenter(b) : fallback;
  };
  return {
    forest: landmark('forest') ?? fallback,
    meadow: landmark('meadow') ?? fallback,
    ruins: landmark('ruins') ?? fallback,
    outpost: landmark('outpost') ?? fallback,
    northBridge: bridge('north1'),
    middleBridge: bridge('middle'),
    southBridge: bridge('south1'),
  };
}
