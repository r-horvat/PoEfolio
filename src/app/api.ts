import { Injectable } from '@angular/core';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

export type Rarity = 'NORMAL' | 'MAGIC' | 'RARE' | 'UNIQUE';

export type ModKind =
  | 'explicit'
  | 'fractured'
  | 'desecrated'
  | 'crafted'
  | 'implicit'
  | 'skill'
  | 'corruption'
  | 'anointment'
  | 'rune';

/** One line of a mod. Lines that are searched as one can come from different mods. */
export interface LineDetails {
  kind: ModKind;
  /** 1 is the best. Only prefixes and suffixes have tiers, and not those of jewels. */
  tier: number | null;
  /** What the numbers can roll, e.g. "20-30". */
  roll: string | null;
}

export interface ItemMod {
  lines: string[];
  /** Same order as the lines. */
  details: LineDetails[];
  kind: ModKind;
  /** Null when the trade site cannot search for this mod. */
  tradeId: string | null;
  value: number | null;
  min: number | null;
  max: number | null;
  inverted: boolean;
  /** Already part of the item's defences. */
  inDefences: boolean;
  /** Already part of the item's weapon stats. */
  inWeaponStats: boolean;
  selected: boolean;
}

export type Defence = 'armour' | 'evasion' | 'energyShield' | 'runicWard';

export interface ItemDefence {
  kind: Defence;
  value: number;
  min: number;
}

export type WeaponStatKind =
  'totalDps' | 'physicalDps' | 'elementalDps' | 'attacksPerSecond' | 'critChance';

export interface WeaponStat {
  kind: WeaponStatKind;
  value: number;
  min: number;
  selected: boolean;
}

export interface PseudoTotal {
  tradeId: string;
  text: string;
  value: number;
  min: number;
  /** Positions of the item's mods that it adds up. */
  mods: number[];
}

/** One line of the mouseover, equal mods are added up. */
export interface TooltipLine {
  text: string;
  kind: ModKind;
  affix: 'prefix' | 'suffix' | null;
  tier: number | null;
  /** How good every variable number is, from 0 to 1. */
  rolls: number[];
  /** What the mod comes from, as far as known. */
  icon: string | null;
}

/** The item as it is. The other values are made for searching, e.g. with full quality. */
export interface Tooltip {
  facts: [string, string][];
  defences: [Defence, number][];
  weapon: {
    /** Lowest and highest hit. */
    damage: Record<'physical' | 'fire' | 'cold' | 'lightning' | 'chaos', [number, number]>;
    crit: number;
    speed: number;
    physicalDps: number;
    elementalDps: number;
    chaosDps: number;
  } | null;
  level: number | null;
  /** Strength, dexterity and intelligence needed. */
  attributes: [number, number, number];
  lines: TooltipLine[];
  flavour: string | null;
}

/** A rune, soul core or similar in a socket. */
export interface Socketable {
  name: string;
  icon: string | null;
  /** Unknown for those that are newer than the bundled data. */
  details: SocketableDetails | null;
}

export interface SocketableDetails {
  /** Such as "Rune" or "Soul Core". */
  kind: string;
  stackSize: number | null;
  level: number | null;
  /** How many can be used at once, e.g. "1" or "1 Ancient Augment". */
  limit: string | null;
  text: string;
  /** What it does, by the kind of item it is in, e.g. "Helmets". */
  effects: [string, string[]][];
}

export interface Item {
  /** Tells it apart from the other items of the same code. */
  key: string;
  rarity: Rarity;
  name: string;
  base: string | null;
  category: string | null;
  tradeCategory: string | null;
  icon: string | null;
  /** Inventory cells, width and height. */
  size: [number, number] | null;
  itemLevel: number | null;
  quality: number | null;
  /** Sockets for runes and the like. */
  sockets: number;
  /** What is in them is an item of its own, in a slot such as "Gloves Jewel Socket 1". */
  jewelSockets: number;
  /** One entry per socket, null for empty ones. */
  runes: (Socketable | null)[];
  corrupted: boolean;
  twiceCorrupted: boolean;
  fractured: boolean;
  desecrated: boolean;
  /** Set for magic and rare armour only. */
  defences: ItemDefence[];
  /** Set for weapons that can attack. */
  weaponStats: WeaponStat[];
  /** Set for magic and rare items only. */
  pseudo: PseudoTotal[];
  mirrored: boolean;
  sanctified: boolean;
  mods: ItemMod[];
  tooltip: Tooltip;
}

/** A gem that support gems can be linked to. */
export interface Skill {
  name: string;
  icon: string | null;
}

/** A support gem that is rare enough to matter for the cost of a build. */
export interface LineageGem {
  id: string;
  name: string;
  icon: string;
  tags: string[];
  /** Gems of the same category cannot support the same skill. */
  category: string | null;
  level: number;
  text: string;
  lines: string[];
  flavour: string | null;
  /** How many copies have to be bought: the most that any loadout needs. */
  count: number;
}

/** A lineage gem in one loadout. */
export interface GemUse {
  /** Position in the build's lineage gems. */
  gem: number;
  /** How often the loadout uses it. */
  count: number;
  /** The skill it is linked to. */
  supports: Skill | null;
}

/** One of the setups of a build that can be switched between. They share their items and gems. */
export interface Loadout {
  name: string;
  /** Slot names with positions in the build's items. */
  slots: [string, number][];
  gems: GemUse[];
}

export interface Build {
  className: string;
  ascendancy: string | null;
  level: number;
  /** Everything that has to be bought, once for all loadouts together. */
  items: Item[];
  /** At least one. */
  loadouts: Loadout[];
  /** The one that was open in Path of Building. */
  activeLoadout: number;
  unequipped: number;
  lineageGems: LineageGem[];
}

/** One of the trade site's request limits. */
export interface LimitUsage {
  max: number;
  periodSecs: number;
  /** For every counted request, the milliseconds until it no longer counts. */
  expiresIn: number[];
}

export interface Usage {
  searches: LimitUsage[];
  fetches: LimitUsage[];
}

export interface UpdateProgress {
  version: string;
  /** Unknown when the server does not say how large the download is. */
  percent: number | null;
}

export interface Search {
  league: string;
  name: string | null;
  base: string | null;
  category: string | null;
  rarity: string | null;
  corrupted: boolean | null;
  fractured: boolean | null;
  desecrated: boolean | null;
  socketsMin: number | null;
  socketsMax: number | null;
  qualityMin: number | null;
  defences: { kind: Defence; min: number | null; max: number | null }[];
  weaponStats: { kind: WeaponStatKind; min: number | null; max: number | null }[];
  mods: { tradeId: string; min: number | null; max: number | null; inverted: boolean }[];
}

export interface Price {
  /** Null means there is no price, never zero. */
  medianDivine: number | null;
  /** Cheapest first. `posted` is an ISO date. */
  listings: { amount: number; currency: string; divine: number; posted: string | null }[];
  skipped: { amount: number | null; currency: string | null }[];
  total: number;
  fetchedAt: number;
}

export interface League {
  name: string;
  exaltedPerDivine: number | null;
  chaosPerDivine: number | null;
  /** Often unknown outside the main league, because few are sold there. */
  divinePerMirror: number | null;
  /** Prices of the lineage gems traded in the last hour in Divine Orbs, by gem ID. */
  gems: Record<string, number>;
}

export interface Rates {
  fetchedAt: number | null;
  leagues: League[];
  warning: string | null;
}

/** Which of the listings found for an item gives its price. */
export type PriceBasis = 'minimum' | 'median';

/** The open build with all changes, also those the user has not saved. */
export interface Session {
  /** The saved build it belongs to, if any. */
  buildId: number | null;
  code: string;
  state: string;
}

/** A saved build in the list. */
export interface BuildInfo {
  id: number;
  name: string;
  level: number;
  class: string;
}

export interface NewBuild extends Omit<BuildInfo, 'id'> {
  code: string;
  state: string;
}

export interface Settings {
  league: string | null;
  /** The open build of version 1.0. Newer ones keep it in the session. */
  lastCode: string | null;
  /** Width of the equipment side in percent. */
  splitPercent: number;
  /** Height of the search filters in the item panel in percent. */
  panelSplitPercent: number;
  priceBasis: PriceBasis;
  ratesMaxAgeMinutes: number;
  pricesMaxAgeMinutes: number;
}

export interface AppError {
  kind: 'input' | 'rateLimited' | 'blocked' | 'rejected' | 'network' | 'cancelled' | 'storage';
  message: string;
  retryAfterSecs?: number;
}

/** Commands reject with an AppError; anything else is a bug and still needs a readable message. */
export function toAppError(e: unknown): AppError {
  if (typeof e === 'object' && e !== null && 'kind' in e && 'message' in e) return e as AppError;
  return { kind: 'network', message: String(e) };
}

/** The Rust side of the app. */
@Injectable({ providedIn: 'root' })
export class Api {
  /** Restarts the app if there is a newer version. */
  installUpdate = () => invoke<void>('install_update');
  onUpdateProgress = (handler: (progress: UpdateProgress) => void) =>
    listen<UpdateProgress>('update-progress', (event) => handler(event.payload));
  getSettings = () => invoke<Settings>('get_settings');
  saveSettings = (settings: Settings) => invoke<void>('save_settings', { settings });
  importBuild = (code: string) => invoke<Build>('import_build', { code });
  getRates = () => invoke<Rates>('get_rates');
  priceItem = (search: Search, refresh: boolean) =>
    invoke<Price>('price_item', { search, refresh });
  cancelPricing = () => invoke<void>('cancel_pricing');
  openInBrowser = (search: Search) => invoke<void>('open_in_browser', { search });
  onTradeWait = (handler: (seconds: number) => void) =>
    listen<number>('trade-wait', (event) => handler(event.payload));
  onTradeUsage = (handler: (usage: Usage) => void) =>
    listen<Usage>('trade-usage', (event) => handler(event.payload));
  getSession = () => invoke<Session | null>('get_session');
  saveSession = (session: Session | null) => invoke<void>('save_session', { session });
  listBuilds = () => invoke<BuildInfo[]>('list_builds');
  getBuild = (id: number) => invoke<{ code: string; state: string } | null>('get_build', { id });
  /** Answers with the ID. Rejects a name that is in use. */
  addBuild = (build: NewBuild) => invoke<number>('add_build', { build });
  updateBuild = (id: number, state: string) => invoke<void>('update_build', { id, state });
  /** Rejects a name that is in use. */
  renameBuild = (id: number, name: string) => invoke<void>('rename_build', { id, name });
  deleteBuild = (id: number) => invoke<void>('delete_build', { id });
  regionFormat = () => invoke<string | null>('region_format');
  iconUrl = (icon: string) => convertFileSrc(icon, 'icon');
}
