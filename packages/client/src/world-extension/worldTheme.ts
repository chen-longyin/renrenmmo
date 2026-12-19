import { FACTION_NAMES as names, VILLAGE_NAMES as villages, type Faction } from '@mmo/shared';
import type { ThemeSpec } from '../../config/world-extension/themeConfig';

// A connection and its presentation have the same document lifetime.
declare const __MMO_THEME__: ThemeSpec | null;
export const theme = typeof __MMO_THEME__ === 'undefined' ? null : __MMO_THEME__;

export function worldLabels(spec: ThemeSpec | null) {
  const f = spec?.factions;
  return {
    FACTION_NAMES: f ? { stonewatch: f.stonewatch.name, tidebound: f.tidebound.name } : names,
    VILLAGE_NAMES: f ? { stonewatch: f.stonewatch.village, tidebound: f.tidebound.village } : villages,
  } satisfies Record<string, Readonly<Record<Faction, string>>>;
}

export const { FACTION_NAMES, VILLAGE_NAMES } = worldLabels(theme);

export function applyWorldTheme(root: HTMLElement, spec: ThemeSpec): void {
  root.dataset.worldTheme = spec.palette;
  const fields = {
    '.auth-brand h1': spec.title,
    '.auth-chapter': spec.chapter,
    '.auth-story': spec.story,
    '.auth-world-note': spec.note,
  };
  for (const [selector, value] of Object.entries(fields)) {
    const node = root.querySelector(selector);
    if (node) node.textContent = value;
  }
}

/** No independent HP cache or event surface. Keep the host's fill, text and accessible meter. */
export function healthVariant(spec: ThemeSpec | null, kind: 'player' | 'target') {
  return kind === 'player' && spec?.health === 'segments' ? 'segments' : undefined;
}
