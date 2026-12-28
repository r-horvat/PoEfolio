import { Injectable, computed, inject, signal } from '@angular/core';
import {
  Api,
  AppError,
  Build,
  Item,
  LineageGem,
  Price,
  Rates,
  Search,
  PriceBasis,
  Settings,
  Usage,
  toAppError,
} from './api';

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
  | { status: 'none' | 'queued' | 'pricing' }
  | { status: 'done'; price: Price }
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

const DEFAULT_SETTINGS: Settings = {
  league: null,
  lastCode: null,
  splitPercent: 60,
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

  readonly build = signal<Build | null>(null);
  readonly entries = signal<Entry[]>([]);
  readonly gems = signal<GemEntry[]>([]);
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
  readonly priceBasis = signal(DEFAULT_SETTINGS.priceBasis);

  readonly selected = computed(() => {
    const index = this.selectedIndex();
    return index === null ? null : (this.entries()[index] ?? null);
  });

  readonly leagueRates = computed(
    () => this.rates()?.leagues.find((l) => l.name === this.league()) ?? null,
  );

  /** Prices of all copies together, in the order of the gems. They come with the rates, so they need no search. */
  readonly gemPrices = computed(() => {
    const prices = this.leagueRates()?.gems ?? {};
    return this.gems().map(({ gem }) => (gem.id in prices ? prices[gem.id] * gem.count : null));
  });

  /** Nothing left to do for `includeAll`. */
  readonly allIncluded = computed(
    () =>
      this.entries().every((e) => e.included || !isWorthPricing(e.item)) &&
      this.gems().every((g) => g.included),
  );

  readonly summary = computed(() => {
    const included = [
      ...this.entries().map((e) => ({
        on: e.included,
        count: 1,
        price: priceOf(e, this.priceBasis()),
      })),
      ...this.gems().map((g, i) => ({
        on: g.included,
        count: g.gem.count,
        price: this.gemPrices()[i],
      })),
    ].filter((e) => e.on);
    const priced = included.filter((e) => e.price !== null);
    const count = (all: { count: number }[]) => all.reduce((sum, e) => sum + e.count, 0);
    return {
      included: count(included),
      priced: count(priced),
      total: priced.reduce((sum, e) => sum + e.price!, 0),
    };
  });

  /** Included items that still need a search. One that found nothing is done, not unpriced. */
  readonly unpriced = computed(() =>
    this.entries().flatMap(({ included, price }, index) =>
      included && (price.status === 'none' || price.status === 'error') ? [index] : [],
    ),
  );

  async init(): Promise<void> {
    void this.api.onTradeWait((seconds) => this.waitingUntil.set(Date.now() + seconds * 1000));
    void this.api.onTradeUsage((usage) => this.usage.set({ at: Date.now(), usage }));
    try {
      this.settings = await this.api.getSettings();
      this.league.set(this.settings.league);
      this.split.set(this.settings.splitPercent);
      this.priceBasis.set(this.settings.priceBasis);
      if (this.settings.lastCode) this.show(await this.api.importBuild(this.settings.lastCode));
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
    this.show(await this.api.importBuild(code));
    this.save({ lastCode: code.trim() });
    // The app may have been open for hours, and gem prices come with the rates.
    void this.loadRates();
  }

  closeBuild(): void {
    this.reset();
    this.build.set(null);
    this.entries.set([]);
    this.gems.set([]);
    this.save({ lastCode: null });
  }

  setLeague(league: string): void {
    if (league === this.league()) return;
    this.reset(this.selectedIndex());
    this.league.set(league);
    this.entries.update((all) => all.map((e) => ({ ...e, price: { status: 'none' } })));
    this.save({ league });
  }

  /** Every price keeps its listings, so this needs no new search. */
  setPriceBasis(basis: PriceBasis): void {
    this.priceBasis.set(basis);
    this.save({ priceBasis: basis });
  }

  setSplit({ value, done }: { value: number; done: boolean }): void {
    this.split.set(value);
    if (done) this.save({ splitPercent: value });
  }

  setIncluded(index: number, included: boolean): void {
    this.update(index, (e) => ({ ...e, included }));
  }

  setGemIncluded(index: number, included: boolean): void {
    this.gems.update((all) => all.map((g, i) => (i === index ? { ...g, included } : g)));
  }

  /** Includes the whole build, except for flasks and charms that are not worth a search. */
  includeAll(): void {
    this.entries.update((all) =>
      all.map((e) => ({ ...e, included: e.included || isWorthPricing(e.item) })),
    );
    this.gems.update((all) => all.map((g) => ({ ...g, included: true })));
  }

  excludeAll(): void {
    this.entries.update((all) => all.map((e) => ({ ...e, included: false })));
    this.gems.update((all) => all.map((g) => ({ ...g, included: false })));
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
      const { status } = this.entries()[index].price;
      if (status === 'queued' || status === 'pricing') continue;
      this.queue.push({ index, refresh });
      this.setPrice(index, { status: 'queued' });
    }
    if (!this.pricing()) await this.work();
  }

  private async work(): Promise<void> {
    this.pricing.set(true);
    for (let next = this.queue.shift(); next; next = this.queue.shift()) {
      const { index, refresh } = next;
      const generation = this.generation;
      const filters = this.entries()[index].filters;
      const current = () =>
        generation === this.generation && this.entries()[index].filters === filters;
      this.setPrice(index, { status: 'pricing' });
      try {
        const price = await this.api.priceItem(this.searchFor(index), refresh);
        if (current()) this.setPrice(index, { status: 'done', price });
      } catch (e) {
        const error = toAppError(e);
        if (current()) {
          this.setPrice(
            index,
            error.kind === 'cancelled' ? { status: 'none' } : { status: 'error', error },
          );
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

  private show(build: Build): void {
    this.reset();
    this.build.set(build);
    this.gems.set(build.lineageGems.map((gem) => ({ gem, included: false })));
    this.entries.set(
      build.items.map((item) => ({
        item,
        included: false,
        filters: initialFilters(item),
        price: { status: 'none' },
      })),
    );
  }

  /** Drops running and queued searches, which belong to the previous build or league. */
  private reset(keepSelected: number | null = null): void {
    this.generation++;
    if (this.pricing()) this.stop();
    this.selectedIndex.set(keepSelected);
    this.notice.set(null);
  }

  private dropQueue(): void {
    for (const { index } of this.queue) this.setPrice(index, { status: 'none' });
    this.queue = [];
  }

  private setPrice(index: number, price: PriceState): void {
    this.update(index, (e) => ({ ...e, price }));
  }

  private update(index: number, change: (entry: Entry) => Entry): void {
    this.entries.update((all) => all.map((e, i) => (i === index ? change(e) : e)));
  }

  private save(change: Partial<Settings>): void {
    this.settings = { ...this.settings, ...change };
    this.api.saveSettings(this.settings).catch((e) => this.notice.set(toAppError(e).message));
  }
}

/** In Divine Orbs. Null as long as there is no price. */
export function priceOf({ price }: Entry, basis: PriceBasis): number | null {
  if (price.status !== 'done') return null;
  return basis === 'median' ? price.price.medianDivine : (price.price.listings[0]?.divine ?? null);
}

/** How many mirrors the item is listed for. Null when the listings behind its price ask for anything else. */
export function mirrorsOf({ price }: Entry, basis: PriceBasis): number | null {
  if (price.status !== 'done') return null;
  const { listings } = price.price;
  const middle = (listings.length - 1) / 2;
  // The median of an even number lies between two listings.
  const [low, high] = basis === 'median' ? [Math.floor(middle), Math.ceil(middle)] : [0, 0];
  const [a, b] = [listings[low], listings[high]];
  const same = a?.currency === 'mirror' && b?.currency === 'mirror' && a.amount === b.amount;
  return same ? a.amount : null;
}

/** Normal and magic flasks and charms cost next to nothing. */
function isWorthPricing({ slot, rarity }: Item): boolean {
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
