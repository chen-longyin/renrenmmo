import type { Faction } from '@mmo/shared';

interface FactionCopy {
  name: string;
  village: string;
  oath: string;
}

/** Only plain display data. The host owns layout, event handlers and faction keys. */
export interface ThemeSpec {
  revision: 1;
  palette: 'estuary';
  health: 'segments' | 'native';
  title: string;
  chapter: string;
  story: string;
  note: string;
  factions?: Record<Faction, FactionCopy>;
}

function record(value: unknown, fields: string[]): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => !fields.includes(key))) throw new Error('Invalid MMO_THEME fields');
}

function copy(value: unknown, limit: number): asserts value is string {
  if (typeof value !== 'string' || !value || value !== value.trim() || value.length > limit
      || !/^[\p{L}\p{N} ·，。！？、—-]+$/u.test(value)) throw new Error('Invalid MMO_THEME copy');
}

function factionCopy(team: unknown): FactionCopy {
  record(team, ['name', 'village', 'oath']);
  copy(team.name, 5);
  copy(team.village, 5);
  copy(team.oath, 22);
  return { name: team.name, village: team.village, oath: team.oath };
}

export function configuredTheme(raw: string | undefined, bound: boolean): ThemeSpec | null {
  if (raw === undefined) return null;
  if (!bound || raw.length > 2048) throw new Error('MMO_THEME requires a registered world and a short descriptor');
  const data: unknown = JSON.parse(raw);
  record(data, ['revision', 'palette', 'health', 'title', 'chapter', 'story', 'note', 'factions']);
  if (data.revision !== 1 || data.palette !== 'estuary' || (data.health !== 'segments' && data.health !== 'native')) throw new Error('Invalid MMO_THEME preset');
  copy(data.title, 8);
  copy(data.chapter, 16);
  copy(data.story, 28);
  copy(data.note, 32);
  const theme: ThemeSpec = {
    revision: data.revision, palette: data.palette, health: data.health,
    title: data.title, chapter: data.chapter, story: data.story, note: data.note,
  };
  if (data.factions !== undefined) {
    record(data.factions, ['stonewatch', 'tidebound']);
    const stonewatch = factionCopy(data.factions.stonewatch);
    const tidebound = factionCopy(data.factions.tidebound);
    if (stonewatch.name === tidebound.name) throw new Error('Ambiguous MMO_THEME factions');
    theme.factions = { stonewatch, tidebound };
  }
  return theme;
}
