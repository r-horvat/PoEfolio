import { Injectable, computed, effect, inject, signal } from '@angular/core';
import {
  Api,
  AppError,
  Build,
  BuildInfo,
  GemUse,
  Item,
  League,
  LineageGem,
  Rates,
  Search,
  PriceBasis,
  Session,
  Settings,
  Usage,
  toAppError,
} from './api';
import { Contents, ItemPrice, knownPrice, readState, writeState } from './build-state';
import { itemPrice } from './format';

export type Choice = 'any' | 'yes' | 'no';

export interface ModFilter {
  on: boolean;
  min: number | null;
  max: number | null;
}

/** What the user can change about the search for one item. */
export interface Filters {
  /** Search for this base only, instead of the whole item category. */
  exactBase: boolean;
  corrupted: Choice;
  fractured: Choice;
  desecrated: Choice;
  sockets: ModFilter;
  quality: { on: boolean; min: number | null };
  /** Same order as the item's defences. */
  defences: ModFilter[];
  /** Same order as the item's weapon stats. */
  weaponStats: ModFilter[];
  /** Same order as the item's pseudo totals. */
  pseudo: ModFilter[];
  /** Same order as the item's mods. */
  mods: ModFilter[];
}

/** Filters for values of the whole item instead of its mods. */
export type TotalList = 'defences' | 'weaponStats' | 'pseudo';

export type PriceState =
  | { status: 'none' }
  /** With the old price, if the item already had one. It counts until there is a new one. */
  | { status: 'queued' | 'pricing'; price?: ItemPrice | null }
  | { status: 'done'; price: ItemPrice }
  | { status: 'error'; error: AppError };

export interface Entry {
  item: Item;
  /** Counts toward the total. Every item starts excluded. */
  included: boolean;
  filters: Filters;
  price: PriceState;
}

export interface GemEntry {
  gem: LineageGem;
  included: boolean;
}

/** A gem as the open loadout uses it. */
export interface ShownGem extends GemEntry {
  /** Its count is how often this loadout uses it. */
  gem: LinkedGem;
  /** Position in the gems of the build. */
  index: number;
  /** Of all copies in this loadout together. */
  price: number | null;
}

export type LinkedGem = LineageGem & Pick<GemUse, 'supports'>;

/** What the included part of a list costs. */
export interface Cost {
  included: number;
  priced: number;
  total: number;
}

const DEFAULT_SETTINGS: Settings = {
  league: null,
  lastCode: null,
  splitPercent: 60,
  panelSplitPercent: 60,
  priceBasis: 'minimum',
  ratesMaxAgeMinutes: 60,
  pricesMaxAgeMinutes: 30,
};

/** After these, further requests would fail too, so the queue stops. */
const STOPS_QUEUE: AppError['kind'][] = ['rateLimited', 'blocked'];

@Injectable({ providedIn: 'root' })
export class BuildStore {
  private readonly api = inject(Api);
  private settings = DEFAULT_SETTINGS;
  private queue: { index: number; refresh: boolean }[] = [];
  /** Changes with every import and league, so answers to older searches can be dropped. */
  private generation = 0;

  /** The code of the open build. */
  private code = '';
  /** The contents when the build was imported or last saved. */
  private readonly savedState = signal('');
  /** Session writes, one after another so that the newest one wins. */
  private writing = Promise.resolve();

  readonly build = signal<Build | null>(null);
  /** The saved build that the open one belongs to. */
  readonly buildId = signal<number | null>(null);
  /** The builds the user saved. */
  readonly builds = signal<BuildInfo[]>([]);
  /** When the last price of the build was fetched, in Unix seconds. */
  private readonly lastFetch = signal<number | null>(null);
  readonly entries = signal<Entry[]>([]);
  readonly gems = signal<GemEntry[]>([]);
  /** Position of the open loadout. Items and gems are shared by all of them. */
  readonly loadout = signal(0);
  readonly selectedIndex = signal<number | null>(null);
  readonly league = signal<string | null>(null);
  readonly rates = signal<Rates | null>(null);
  readonly pricing = signal(false);
  /** When the next request slot frees up, in milliseconds since the epoch. */
  readonly waitingUntil = signal<number | null>(null);
  /** How much of the trade site's request limits was used at that time. Unknown until its first answer. */
  readonly usage = signal<{ at: number; usage: Usage } | null>(null);
  readonly notice = signal<string | null>(null);
  readonly ready = signal(false);
  /** Width of the equipment side in percent, while an item is open. */
  readonly split = signal(DEFAULT_SETTINGS.splitPercent);
  /** Height of the search filters in the item panel in percent. The results get the rest. */
  readonly panelSplit = signal(DEFAULT_SETTINGS.panelSplitPercent);
  readonly priceBasis = signal(DEFAULT_SETTINGS.priceBasis);

  readonly selected = computed(() => {
    const index = this.selectedIndex();
    return index === null ? null : (this.entries()[index] ?? null);
  });

  private readonly contents = computed((): Contents => ({
    entries: this.entries(),
    gems: this.gems(),
    league: this.league(),
    fetchedAt: this.lastFetch(),
    loadout: this.loadout(),
  }));
  private readonly state = computed(() => writeState(this.contents()));

  readonly unsaved = computed(
    () => this.build() !== null && changesOf(this.contents()) !== this.savedState(),
  );

  /** The slots of the open loadout, with positions in `entries`. */
  readonly slots = computed(() => this.build()?.loadouts[this.loadout()].slots ?? []);

  /** Null as long as the build has no prices. */
  readonly fetchedAt = computed(() =>
    this.entries().some((e) => knownPrice(e.price)) ? this.lastFetch() : null,
  );

  readonly leagueRates = computed(
    () => this.rates()?.leagues.find((l) => l.name === this.league()) ?? null,
  );

  /** The gems of the open loadout. */
  readonly shownGems = computed(() =>
    (this.build()?.loadouts[this.loadout()].gems ?? []).map((use): ShownGem => {
      const { gem, included } = this.gems()[use.gem];
      const shown = { ...gem, count: use.count, supports: use.supports };
      return { index: use.gem, included, gem: shown, price: this.gemPrice(shown) };
    }),
  );

  /** Nothing left to do for `includeAll`. */
  readonly allIncluded = computed(
    () =>
      this.slots().every(
        ([slot, i]) => this.entries()[i].included || !isWorthPricing(slot, this.entries()[i].item),
      ) && this.shownGems().every((g) => g.included),
  );

  /** What all loadouts cost together. An item or gem that several of them share is bought once. */
  readonly summary = computed(() => this.costOf(this.entries(), this.gems()));

  /** What the open loadout costs. */
  readonly loadoutSummary = computed(() =>
    this.costOf(
      this.slots().map(([, index]) => this.entries()[index]),
      this.shownGems(),
    ),
  );

  /** All items, those of the open loadout first. */
  private readonly searchOrder = computed(() => [
    ...new Set([...this.slots().map(([, index]) => index), ...this.entries().keys()]),
  ]);

  /** Included items that still need a search. One that found nothing is done, not unpriced. */
  readonly unpriced = computed(() =>
    this.searchOrder().filter((index) => {
      const { included, price } = this.entries()[index];
      return included && (price.status === 'none' || price.status === 'error');
    }),
  );

  /** Included items that were searched before. */
  readonly priced = computed(() =>
    this.searchOrder().filter((index) => {
      const { included, price } = this.entries()[index];
      return included && price.status === 'done';
    }),
  );

  constructor() {
    // Every change is kept at once, so closing the app never loses any.
    effect(() => {
      if (this.build()) {
        void this.keepSession({ buildId: this.buildId(), code: this.code, state: this.state() });
      }
    });
  }

  async init(): Promise<void> {
    void this.api.onTradeWait((seconds) => this.waitingUntil.set(Date.now() + seconds * 1000));
    void this.api.onTradeUsage((usage) => this.usage.set({ at: Date.now(), usage }));
    try {
      this.settings = await this.api.getSettings();
      this.league.set(this.settings.league);
      this.split.set(this.settings.splitPercent);
      this.panelSplit.set(this.settings.panelSplitPercent);
      this.priceBasis.set(this.settings.priceBasis);
      this.builds.set(await this.api.listBuilds());
      await this.restoreSession();
    } catch (e) {
      this.notice.set(toAppError(e).message);
    }
    this.ready.set(true);
    await this.loadRates();
  }

  async loadRates(): Promise<void> {
    try {
      const rates = await this.api.getRates();
      this.rates.set(rates);
      // The first league is the busiest one.
      if (!this.league() && rates.leagues.length) this.setLeague(rates.leagues[0].name);
    } catch (e) {
      this.notice.set(toAppError(e).message);
    }
  }

  /** Throws an AppError when the code is not usable; the current build then stays. */
  async import(code: string): Promise<void> {
    this.show(await this.api.importBuild(code), code.trim());
    // The app may have been open for hours, and gem prices come with the rates.
    void this.loadRates();
  }

  /** Opens a saved build. Throws an AppError when that is not possible. */
  async openBuild(id: number): Promise<void> {
    const saved = await this.api.getBuild(id);
    if (!saved) return;
    this.show(await this.api.importBuild(saved.code), saved.code, { ...saved, id });
    void this.loadRates();
  }

  /** Replaces the saved build with the open one. False if that failed. */
  async saveBuild(): Promise<boolean> {
    const id = this.buildId();
    if (id === null) return false;
    const changes = changesOf(this.contents());
    try {
      await this.api.updateBuild(id, this.state());
    } catch (e) {
      this.notice.set(toAppError(e).message);
      return false;
    }
    this.savedState.set(changes);
    return true;
  }

  /** Throws an AppError when the name is in use. */
  async renameBuild(id: number, name: string): Promise<void> {
    await this.api.renameBuild(id, name);
    this.builds.set(await this.api.listBuilds());
  }

  async deleteBuild(id: number): Promise<void> {
    try {
      await this.api.deleteBuild(id);
      this.builds.set(await this.api.listBuilds());
    } catch (e) {
      this.notice.set(toAppError(e).message);
    }
  }

  /** Saves the open build as a new one. Throws an AppError when the name is in use. */
  async saveBuildAs(name: string): Promise<void> {
    const build = this.build();
    if (!build) return;
    const { level, ascendancy, className } = build;
    const changes = changesOf(this.contents());
    const info = { name, level, class: ascendancy ?? className };
    const id = await this.api.addBuild({ ...info, code: this.code, state: this.state() });
    this.buildId.set(id);
    this.savedState.set(changes);
    this.builds.set(await this.api.listBuilds());
  }

  closeBuild(): void {
    this.reset();
    this.build.set(null);
    this.entries.set([]);
    this.gems.set([]);
    this.loadout.set(0);
    this.buildId.set(null);
    this.lastFetch.set(null);
    // A saved build may have brought its own league.
    this.league.set(this.settings.league);
    void this.keepSession(null);
  }

  setLeague(league: string): void {
    if (league === this.league()) return;
    this.reset(this.selectedIndex());
    this.league.set(league);
    this.lastFetch.set(null);
    this.entries.update((all) => all.map((e) => ({ ...e, price: { status: 'none' } })));
    this.saveSettings({ league });
  }

  /** Every price keeps its listings, so this needs no new search. */
  setPriceBasis(basis: PriceBasis): void {
    this.priceBasis.set(basis);
    this.saveSettings({ priceBasis: basis });
  }

  setSplit({ value, done }: { value: number; done: boolean }): void {
    this.split.set(value);
    if (done) this.saveSettings({ splitPercent: value });
  }

  setPanelSplit({ value, done }: { value: number; done: boolean }): void {
    this.panelSplit.set(value);
    if (done) this.saveSettings({ panelSplitPercent: value });
  }

  setIncluded(index: number, included: boolean): void {
    this.update(index, (e) => ({ ...e, included }));
  }

  setGemIncluded(index: number, included: boolean): void {
    this.gems.update((all) => all.map((g, i) => (i === index ? { ...g, included } : g)));
  }

  /** An open item stays open if the other loadout has it too. */
  setLoadout(loadout: number): void {
    this.loadout.set(loadout);
    if (!this.slots().some(([, index]) => index === this.selectedIndex())) {
      this.selectedIndex.set(null);
    }
  }

  /** Includes the whole loadout, except for flasks and charms that are not worth a search. */
  includeAll(): void {
    this.setAllIncluded(true, ([slot, i]) => isWorthPricing(slot, this.entries()[i].item));
  }

  /** Excludes the whole loadout. Other loadouts keep what this one does not use. */
  excludeAll(): void {
    this.setAllIncluded(false, () => true);
  }

  private setAllIncluded(included: boolean, affects: (slot: [string, number]) => boolean): void {
    const items = new Set(
      this.slots()
        .filter(affects)
        .map(([, index]) => index),
    );
    const gems = new Set(this.shownGems().map((g) => g.index));
    this.entries.update((all) => all.map((e, i) => (items.has(i) ? { ...e, included } : e)));
    this.gems.update((all) => all.map((g, i) => (gems.has(i) ? { ...g, included } : g)));
  }

  /** Shows the item's panel and includes the item. Only its checkbox excludes it again. */
  open(index: number): void {
    this.selectedIndex.set(index);
    this.setIncluded(index, true);
  }

  /**
   * A price only belongs to the filters it was searched with, so changing them removes it. A search that is
   * queued or running starts over at the end of the queue.
   */
  setFilters(index: number, change: Partial<Filters>): void {
    const { status } = this.entries()[index].price;
    const searching = status === 'queued' || status === 'pricing';
    this.queue = this.queue.filter((q) => q.index !== index);
    this.update(index, (e) => ({
      ...e,
      filters: { ...e.filters, ...change },
      price: { status: searching ? 'queued' : 'none' },
    }));
    if (searching) this.queue.push({ index, refresh: false });
    // It may still be waiting for the request limit, and its answer would be of no use.
    if (status === 'pricing') void this.api.cancelPricing();
  }

  /** Searches for the item without any demands, except for its base. The entered numbers stay. */
  clearFilters(index: number): void {
    this.setFilters(index, withoutDemands(this.entries()[index].filters));
  }

  setMod(index: number, mod: number, change: Partial<ModFilter>): void {
    const mods = this.entries()[index].filters.mods;
    this.setFilters(index, { mods: mods.map((m, i) => (i === mod ? { ...m, ...change } : m)) });
  }

  setTotal(index: number, list: TotalList, total: number, change: Partial<ModFilter>): void {
    const totals = this.entries()[index].filters[list];
    this.setFilters(index, {
      [list]: totals.map((t, i) => (i === total ? { ...t, ...change } : t)),
    });
  }

  priceOne(index: number, refresh = false): Promise<void> {
    return this.enqueue([index], refresh);
  }

  /** Prices the included items that have no price yet. */
  priceIncluded(): Promise<void> {
    return this.enqueue(this.unpriced(), false);
  }

  /** Searches the included items again that already have a price. */
  recheck(): Promise<void> {
    return this.enqueue(this.priced(), true);
  }

  stop(): void {
    this.dropQueue();
    void this.api.cancelPricing();
  }

  async openInBrowser(index: number): Promise<void> {
    try {
      await this.api.openInBrowser(this.searchFor(index));
    } catch (e) {
      this.notice.set(toAppError(e).message);
    }
  }

  private async enqueue(indexes: number[], refresh: boolean): Promise<void> {
    if (!this.league()) {
      this.notice.set(
        'Choose a league first. The list appears once the currency rates are loaded.',
      );
      return;
    }
    this.notice.set(null);
    for (const index of indexes) {
      const { price } = this.entries()[index];
      if (price.status === 'queued' || price.status === 'pricing') continue;
      this.queue.push({ index, refresh });
      this.setPrice(index, { status: 'queued', price: knownPrice(price) });
    }
    if (!this.pricing()) await this.work();
  }

  private async work(): Promise<void> {
    this.pricing.set(true);
    for (let next = this.queue.shift(); next; next = this.queue.shift()) {
      const { index, refresh } = next;
      const generation = this.generation;
      const { filters, price: before } = this.entries()[index];
      const old = knownPrice(before);
      const current = () =>
        generation === this.generation && this.entries()[index].filters === filters;
      this.setPrice(index, { status: 'pricing', price: old });
      try {
        const { fetchedAt, ...price } = await this.api.priceItem(this.searchFor(index), refresh);
        if (current()) {
          this.setPrice(index, { status: 'done', price });
          // A price from the cache may be older than the one before it.
          this.lastFetch.update((last) => Math.max(last ?? 0, fetchedAt));
        }
      } catch (e) {
        const error = toAppError(e);
        if (current()) {
          if (old || error.kind === 'cancelled') this.setPrice(index, settled(old));
          else this.setPrice(index, { status: 'error', error });
          // The tile goes back to the old price, so nothing else would tell.
          if (old && error.kind !== 'cancelled') {
            const { name } = this.entries()[index].item;
            this.notice.set(`${name} keeps its old price. ${describe(error)}`);
          }
        }
        if (generation === this.generation && STOPS_QUEUE.includes(error.kind)) {
          this.dropQueue();
          this.notice.set(describe(error));
        }
      }
      this.waitingUntil.set(null);
    }
    this.pricing.set(false);
    // Pricing refreshes old rates, so the shown ones may be outdated.
    await this.loadRates();
  }

  private searchFor(index: number): Search {
    const { item, filters } = this.entries()[index];
    const unique = item.rarity === 'UNIQUE';
    const active = <Kind>(totals: { kind: Kind }[], ranges: ModFilter[]) =>
      totals.flatMap(({ kind }, i) => {
        const { on, min, max } = ranges[i];
        return on ? [{ kind, min, max }] : [];
      });
    const asBoolean = (c: Choice) => (c === 'any' ? null : c === 'yes');
    return {
      league: this.league() ?? '',
      name: unique ? item.name : null,
      base: filters.exactBase ? item.base : null,
      category: filters.exactBase ? null : item.tradeCategory,
      rarity: unique ? null : item.rarity,
      corrupted: asBoolean(filters.corrupted),
      fractured: asBoolean(filters.fractured),
      desecrated: asBoolean(filters.desecrated),
      socketsMin: filters.sockets.on ? filters.sockets.min : null,
      socketsMax: filters.sockets.on ? filters.sockets.max : null,
      qualityMin: filters.quality.on ? filters.quality.min : null,
      defences: active(item.defences, filters.defences),
      weaponStats: active(item.weaponStats, filters.weaponStats),
      mods: [
        ...item.mods.flatMap((mod, i) => {
          const { on, min, max } = filters.mods[i];
          return on && mod.tradeId
            ? [{ tradeId: mod.tradeId, min, max, inverted: mod.inverted }]
            : [];
        }),
        ...item.pseudo.flatMap(({ tradeId }, i) => {
          const { on, min, max } = filters.pseudo[i];
          return on ? [{ tradeId, min, max, inverted: false }] : [];
        }),
      ],
    };
  }

  private async restoreSession(): Promise<void> {
    const { lastCode } = this.settings;
    const session = await this.api.getSession();
    const code = session?.code ?? lastCode;
    if (code) {
      const build = await this.api.importBuild(code);
      const id = session?.buildId ?? null;
      const saved = id === null ? null : await this.api.getBuild(id);
      this.show(build, code, id !== null && saved ? { ...saved, id } : null, session?.state);
    }
    if (lastCode) this.saveSettings({ lastCode: null });
  }

  /** Without a state of its own, the build opens as it was saved. */
  private show(
    build: Build,
    code: string,
    saved: { id: number; state: string } | null = null,
    state = saved?.state ?? null,
  ): void {
    this.reset();
    const read = (from: string | null) => readState(build, from, initialFilters);
    const { entries, gems, league, fetchedAt, loadout } = read(state);
    this.code = code;
    this.loadout.set(loadout);
    this.build.set(build);
    this.buildId.set(saved?.id ?? null);
    this.entries.set(entries);
    this.gems.set(gems);
    this.lastFetch.set(fetchedAt);
    if (league) this.league.set(league);
    // Read and written again, so that it compares equal even if an update changed the format.
    this.savedState.set(changesOf(read(saved?.state ?? null)));
  }

  /** Of all copies together. Gem prices come with the rates, so they need no search. */
  private gemPrice({ id, count }: LineageGem): number | null {
    const prices = this.leagueRates()?.gems ?? {};
    return id in prices ? prices[id] * count : null;
  }

  private costOf(entries: Entry[], gems: GemEntry[]): Cost {
    const included = [
      ...entries.map((e) => ({ on: e.included, count: 1, price: priceOf(e, this.priceBasis()) })),
      ...gems.map(({ gem, included }) => ({
        on: included,
        count: gem.count,
        price: this.gemPrice(gem),
      })),
    ].filter((e) => e.on);
    const priced = included.filter((e) => e.price !== null);
    const count = (all: { count: number }[]) => all.reduce((sum, e) => sum + e.count, 0);
    return {
      included: count(included),
      priced: count(priced),
      total: priced.reduce((sum, e) => sum + e.price!, 0),
    };
  }

  private keepSession(session: Session | null): Promise<void> {
    this.writing = this.writing
      .then(() => this.api.saveSession(session))
      .catch((e) => this.notice.set(toAppError(e).message));
    return this.writing;
  }

  /** Drops running and queued searches, which belong to the previous build or league. */
  private reset(keepSelected: number | null = null): void {
    this.generation++;
    if (this.pricing()) this.stop();
    this.selectedIndex.set(keepSelected);
    this.notice.set(null);
  }

  private dropQueue(): void {
    for (const { index } of this.queue) {
      this.setPrice(index, settled(knownPrice(this.entries()[index].price)));
    }
    this.queue = [];
  }

  private setPrice(index: number, price: PriceState): void {
    this.update(index, (e) => ({ ...e, price }));
  }

  private update(index: number, change: (entry: Entry) => Entry): void {
    this.entries.update((all) => all.map((e, i) => (i === index ? change(e) : e)));
  }

  private saveSettings(change: Partial<Settings>): void {
    this.settings = { ...this.settings, ...change };
    this.api.saveSettings(this.settings).catch((e) => this.notice.set(toAppError(e).message));
  }
}

/** What the user would lose without saving. Which loadout is open is not worth a question. */
function changesOf(contents: Contents): string {
  return writeState({ ...contents, loadout: 0 });
}

/** The state of an item that is no longer searched. */
function settled(price: ItemPrice | null): PriceState {
  return price ? { status: 'done', price } : { status: 'none' };
}

/** In Divine Orbs. Null as long as there is no price. */
export function priceOf(entry: Entry, basis: PriceBasis): number | null {
  const price = knownPrice(entry.price);
  if (!price) return null;
  return basis === 'median' ? price.medianDivine : (price.listings[0]?.divine ?? null);
}

/** The price as short as it fits on a tile. Null when there is none. */
export function priceText(entry: Entry, basis: PriceBasis, rates: League | null): string | null {
  const mirrors = mirrorsOf(entry, basis);
  if (mirrors) return `${mirrors} mirror`;
  const price = priceOf(entry, basis);
  return price === null ? null : itemPrice(price, rates);
}

/** How many mirrors the item is listed for. Null when the listings behind its price ask for anything else. */
export function mirrorsOf(entry: Entry, basis: PriceBasis): number | null {
  const listings = knownPrice(entry.price)?.listings ?? [];
  const middle = (listings.length - 1) / 2;
  // The median of an even number lies between two listings.
  const [low, high] = basis === 'median' ? [Math.floor(middle), Math.ceil(middle)] : [0, 0];
  const [a, b] = [listings[low], listings[high]];
  const same = a?.currency === 'mirror' && b?.currency === 'mirror' && a.amount === b.amount;
  return same ? a.amount : null;
}

function withoutDemands(filters: Filters): Filters {
  const off = <T extends { on: boolean }>(filter: T): T => ({ ...filter, on: false });
  return {
    exactBase: filters.exactBase,
    corrupted: 'any',
    fractured: 'any',
    desecrated: 'any',
    sockets: off(filters.sockets),
    quality: off(filters.quality),
    defences: filters.defences.map(off),
    weaponStats: filters.weaponStats.map(off),
    pseudo: filters.pseudo.map(off),
    mods: filters.mods.map(off),
  };
}

/** Nothing left to do for `clearFilters`. */
export function hasNoDemands(filters: Filters): boolean {
  const { sockets, quality, defences, weaponStats, pseudo, mods } = filters;
  const choices = [filters.corrupted, filters.fractured, filters.desecrated];
  const ticks = [sockets, quality, ...defences, ...weaponStats, ...pseudo, ...mods];
  return choices.every((c) => c === 'any') && ticks.every((t) => !t.on);
}

/** Normal and magic flasks and charms cost next to nothing. */
function isWorthPricing(slot: string, { rarity }: Item): boolean {
  return rarity === 'UNIQUE' || !/^(Flask|Charm) /.test(slot);
}

/** Sockets from which on an item is worth more than usual, by trade category. */
const VALUABLE_SOCKETS: Record<string, number> = {
  'armour.helmet': 2,
  'armour.gloves': 2,
  'armour.boots': 2,
  'armour.towershield': 2,
  'armour.targe': 2,
  'armour.crestshield': 2,
  'armour.buckler': 2,
  'armour.focus': 2,
  'weapon.dagger': 2,
  'weapon.flail': 2,
  'weapon.oneaxe': 2,
  'weapon.onemace': 2,
  'weapon.onesword': 2,
  'weapon.sceptre': 2,
  'weapon.spear': 2,
  'weapon.wand': 2,
  'armour.chest': 3,
  'weapon.bow': 3,
  'weapon.crossbow': 3,
  'weapon.staff': 3,
  'weapon.talisman': 3,
  'weapon.trap': 3,
  'weapon.twoaxe': 3,
  'weapon.twomace': 3,
  'weapon.twosword': 3,
  'weapon.warstaff': 3,
};

/** Any item can be brought to this quality, more is rare. */
const USUAL_QUALITY = 20;

/** Rings and amulets have catalysts instead, and jewels have no quality of their own. */
export function canHaveQuality({ tradeCategory }: Item): boolean {
  return /^(armour|weapon|flask)\.|^accessory\.belt$/.test(tradeCategory ?? '');
}

function hasExtraSocket({ tradeCategory, sockets }: Item): boolean {
  return sockets >= (VALUABLE_SOCKETS[tradeCategory ?? ''] ?? Infinity);
}

function initialFilters(item: Item): Filters {
  return {
    // Rares are bought for their mods, so any base of the category will do.
    exactBase: item.rarity !== 'RARE' || !item.tradeCategory,
    corrupted: 'any',
    fractured: 'any',
    desecrated: 'any',
    sockets: { on: hasExtraSocket(item), min: item.sockets, max: null },
    quality: {
      on: canHaveQuality(item) && (item.quality ?? 0) > USUAL_QUALITY,
      min: item.quality || null,
    },
    defences: item.defences.map((d) => ({ on: true, min: d.min, max: null })),
    weaponStats: item.weaponStats.map((s) => ({ on: s.selected, min: s.min, max: null })),
    pseudo: item.pseudo.map((p) => ({ on: true, min: p.min, max: null })),
    mods: item.mods.map((m) => ({ on: m.selected, min: m.min, max: m.max })),
  };
}

export function describe(error: AppError): string {
  if (!error.retryAfterSecs) return error.message;
  const minutes = Math.ceil(error.retryAfterSecs / 60);
  return `${error.message}. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}
