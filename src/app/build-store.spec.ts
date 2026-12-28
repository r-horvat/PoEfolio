import { TestBed } from '@angular/core/testing';
import { Api, AppError, Build, Item, Price, PriceBasis, Search } from './api';
import { BuildStore } from './build-store';

const item = (change: Partial<Item> = {}): Item => ({
  slot: 'Ring 1',
  rarity: 'RARE',
  name: 'Test Hold',
  base: 'Gold Ring',
  category: 'Ring',
  tradeCategory: 'accessory.ring',
  icon: null,
  size: null,
  itemLevel: 80,
  quality: null,
  sockets: 0,
  runes: [],
  corrupted: false,
  twiceCorrupted: false,
  fractured: false,
  desecrated: false,
  defences: [],
  weaponStats: [],
  pseudo: [],
  mirrored: false,
  sanctified: false,
  tooltip: {
    facts: [],
    defences: [],
    weapon: null,
    level: null,
    attributes: [0, 0, 0],
    lines: [],
    flavour: null,
  },
  mods: [
    {
      lines: ['+100 to maximum Life'],
      kind: 'explicit',
      tradeId: 'explicit.life',
      value: 100,
      details: [{ kind: 'explicit', tier: null, roll: null }],
      min: 90,
      max: null,
      inverted: false,
      inDefences: false,
      inWeaponStats: false,
      selected: true,
    },
    {
      lines: ['Unknown'],
      kind: 'explicit',
      tradeId: null,
      value: null,
      details: [{ kind: 'explicit', tier: null, roll: null }],
      min: null,
      max: null,
      inverted: false,
      inDefences: false,
      inWeaponStats: false,
      selected: false,
    },
  ],
  ...change,
});

const price = (medianDivine: number | null): Price => ({
  medianDivine,
  listings: [],
  skipped: [],
  total: 1,
  fetchedAt: 0,
});

type Gems = Record<string, number>;

/** Lets a test decide when and how each search ends. */
class FakeApi {
  searches: { search: Search; resolve: (p: Price) => void; reject: (e: AppError) => void }[] = [];
  build: Build = {
    className: 'Monk',
    ascendancy: null,
    level: 90,
    unequipped: 0,
    lineageGems: [
      { id: 'siege', name: "Vorana's Siege", icon: 'a', count: 2 },
      { id: 'call', name: "Atziri's Call", icon: 'b', count: 1 },
    ] as Build['lineageGems'],
    items: [
      item(),
      item({ slot: 'Ring 2' }),
      item({ slot: 'Belt', rarity: 'UNIQUE', name: 'Mageblood', base: 'Utility Belt' }),
    ],
  };
  saved: unknown[] = [];
  getSettings = async () => ({
    league: 'L',
    lastCode: 'code',
    splitPercent: 45,
    priceBasis: 'median' as PriceBasis,
    ratesMaxAgeMinutes: 60,
    pricesMaxAgeMinutes: 30,
  });
  saveSettings = async (s: unknown) => void this.saved.push(s);
  importBuild = async () => this.build;
  getRates = async () => ({
    fetchedAt: 1,
    warning: null,
    leagues: [
      {
        name: 'L',
        exaltedPerDivine: 300,
        chaosPerDivine: 20,
        divinePerMirror: null,
        gems: { siege: 35.5 } as Gems,
      },
      {
        name: 'HC',
        exaltedPerDivine: 300,
        chaosPerDivine: 20,
        divinePerMirror: null,
        gems: { siege: 50, call: 9 } as Gems,
      },
    ],
  });
  priceItem = (search: Search) =>
    new Promise<Price>((resolve, reject) => this.searches.push({ search, resolve, reject }));
  cancelPricing = async () =>
    this.searches.at(-1)?.reject({ kind: 'cancelled', message: 'Stopped' });
  onTradeWait = async () => () => undefined;
  onTradeUsage = async () => () => undefined;
}

const settle = () => new Promise((r) => setTimeout(r));

describe('BuildStore', () => {
  let api: FakeApi;
  let store: BuildStore;
  const statuses = () => store.entries().map((e) => e.price.status);

  beforeEach(async () => {
    api = new FakeApi();
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }] });
    store = TestBed.inject(BuildStore);
    await store.init();
  });

  it('restores the last build with every item excluded', () => {
    expect(store.build()?.level).toBe(90);
    expect(store.entries().some((e) => e.included)).toBe(false);
    expect(store.summary()).toEqual({ included: 0, priced: 0, total: 0 });
  });

  it('includes an item with a click, and never excludes it with another one', () => {
    const included = () => store.entries().map((e) => e.included);
    store.open(0);
    expect(included()).toEqual([true, false, false]);
    store.open(1);
    expect(included()).toEqual([true, true, false]);
    store.open(0);
    expect(included()).toEqual([true, true, false]);
    expect(store.selectedIndex()).toBe(0);
    store.setIncluded(0, false);
    expect(included()).toEqual([false, true, false]);
  });

  it('selects the whole build except for flasks and charms that are not unique', async () => {
    api.build = {
      ...api.build,
      items: [
        item({ slot: 'Weapon 1 Swap' }),
        item({ slot: 'Jewel 5', rarity: 'MAGIC' }),
        item({ slot: 'Flask 1', rarity: 'MAGIC' }),
        item({ slot: 'Flask 2', rarity: 'UNIQUE' }),
        item({ slot: 'Charm 1', rarity: 'MAGIC' }),
        item({ slot: 'Charm 2', rarity: 'NORMAL' }),
        item({ slot: 'Charm 3', rarity: 'UNIQUE' }),
        item({ slot: "Prospero's Coin 1", rarity: 'MAGIC' }),
      ],
    };
    await store.import('other');
    // Ticked by hand, so it stays.
    store.setIncluded(4, true);
    expect(store.allIncluded()).toBe(false);
    store.includeAll();
    expect(store.entries().map((e) => e.included)).toEqual([
      true,
      true,
      false,
      true,
      true,
      false,
      true,
      true,
    ]);
    expect(store.gems().every((g) => g.included)).toBe(true);
    expect(store.allIncluded()).toBe(true);
    expect(api.searches).toEqual([]);
    store.setIncluded(0, false);
    expect(store.allIncluded()).toBe(false);

    // Also the charm ticked by hand.
    store.excludeAll();
    expect(store.summary().included).toBe(0);
  });

  it('knows gem prices right away, and counts every copy', () => {
    expect(store.gems().some((g) => g.included)).toBe(false);
    expect(store.gemPrices()).toEqual([71, null]);
    expect(api.searches).toEqual([]);

    store.setGemIncluded(0, true);
    store.setGemIncluded(1, true);
    // The other gem was not traded in the last hour.
    expect(store.summary()).toEqual({ included: 3, priced: 2, total: 71 });
    expect(store.unpriced()).toEqual([]);

    store.setLeague('HC');
    expect(store.summary()).toEqual({ included: 3, priced: 3, total: 109 });
  });

  it('looks for newer rates when another build is loaded', async () => {
    const getRates = vi.spyOn(api, 'getRates');
    await store.import('other');
    expect(getRates).toHaveBeenCalledOnce();
  });

  it('restores the separator and saves it once it is let go', () => {
    expect(store.split()).toBe(45);
    store.setSplit({ value: 50, done: false });
    expect([store.split(), api.saved.length]).toEqual([50, 0]);
    store.setSplit({ value: 52, done: true });
    expect(api.saved).toMatchObject([{ splitPercent: 52, lastCode: 'code' }]);
  });

  it('switches between median and minimum prices without a new search', async () => {
    void store.priceOne(0);
    const listing = (divine: number) => ({
      amount: divine,
      currency: 'divine',
      divine,
      posted: null,
    });
    api.searches[0].resolve({ ...price(5), listings: [listing(2), listing(5), listing(9)] });
    await vi.waitFor(() => expect(store.pricing()).toBe(false));
    store.setIncluded(0, true);
    expect(store.summary().total).toBe(5);

    store.setPriceBasis('minimum');
    expect(store.summary().total).toBe(2);
    expect(api.searches.length).toBe(1);
    expect(api.saved).toMatchObject([{ priceBasis: 'minimum', lastCode: 'code' }]);
  });

  it('restores the kind of price', async () => {
    const saved = await api.getSettings();
    vi.spyOn(api, 'getSettings').mockResolvedValue({ ...saved, priceBasis: 'minimum' });
    await store.init();
    expect(store.priceBasis()).toBe('minimum');
  });

  it('searches rares by category and uniques by name', async () => {
    void store.priceOne(0);
    expect(api.searches[0].search).toMatchObject({
      league: 'L',
      name: null,
      base: null,
      category: 'accessory.ring',
      rarity: 'RARE',
      corrupted: null,
      socketsMin: null,
      qualityMin: null,
      mods: [{ tradeId: 'explicit.life', min: 90, max: null, inverted: false }],
    });
    api.searches[0].resolve(price(1));
    await settle();
    void store.priceOne(2);
    expect(api.searches[1].search).toMatchObject({
      name: 'Mageblood',
      base: 'Utility Belt',
      category: null,
      rarity: null,
    });
  });

  it.each([
    ['armour.helmet', 27, 27],
    ['weapon.twomace', 21, 21],
    ['armour.helmet', 20, null],
    ['armour.helmet', null, null],
    ['accessory.ring', 40, null],
    ['accessory.amulet', 40, null],
  ])('%s with %s%% quality starts with a minimum of %s', async (tradeCategory, quality, min) => {
    api.build = { ...api.build, items: [item({ tradeCategory, quality })] };
    await store.import('code');
    void store.priceOne(0);
    expect(api.searches[0].search.qualityMin).toBe(min);
  });

  it('searches by the defences that are switched on', async () => {
    const defences = [
      { kind: 'armour' as const, value: 200, min: 180 },
      { kind: 'energyShield' as const, value: 100, min: 90 },
    ];
    api.build = { ...api.build, items: [item({ defences })] };
    await store.import('code');
    store.setTotal(0, 'defences', 0, { on: false });
    store.setTotal(0, 'defences', 1, { max: 150 });
    void store.priceOne(0);
    expect(api.searches[0].search.defences).toEqual([{ kind: 'energyShield', min: 90, max: 150 }]);
  });

  it('searches by the weapon stats that are switched on', async () => {
    const weaponStats = [
      { kind: 'totalDps' as const, value: 543, min: 489, selected: true },
      { kind: 'critChance' as const, value: 15, min: 13.5, selected: false },
    ];
    api.build = { ...api.build, items: [item({ weaponStats })] };
    await store.import('code');
    void store.priceOne(0);
    expect(api.searches[0].search.weaponStats).toEqual([{ kind: 'totalDps', min: 489, max: null }]);
  });

  it('searches by pseudo totals next to the mods', async () => {
    const pseudo = [
      {
        tradeId: 'pseudo.elemental',
        text: '+42% total Elemental Resistance',
        value: 42,
        min: 38,
        mods: [],
      },
      {
        tradeId: 'pseudo.chaos',
        text: '+10% total to Chaos Resistance',
        value: 10,
        min: 9,
        mods: [],
      },
    ];
    api.build = { ...api.build, items: [item({ pseudo })] };
    await store.import('code');
    void store.priceOne(0);
    const mod = { tradeId: 'explicit.life', min: 90, max: null, inverted: false };
    const total = { max: null, inverted: false };
    expect(api.searches[0].search.mods).toEqual([
      mod,
      { ...total, tradeId: 'pseudo.elemental', min: 38 },
      { ...total, tradeId: 'pseudo.chaos', min: 9 },
    ]);

    store.setTotal(0, 'pseudo', 0, { on: false });
    api.searches[0].resolve(price(1));
    await settle();
    void store.priceOne(0);
    expect(api.searches[1].search.mods).toEqual([
      mod,
      { ...total, tradeId: 'pseudo.chaos', min: 9 },
    ]);
  });

  it('searches for fractured and desecrated items when asked to', () => {
    store.setFilters(0, { fractured: 'yes', desecrated: 'no' });
    void store.priceOne(0);
    expect(api.searches[0].search).toMatchObject({ fractured: true, desecrated: false });
  });

  it.each([
    ['armour.gloves', 1, false],
    ['armour.gloves', 2, true],
    ['weapon.dagger', 2, true],
    ['armour.chest', 2, false],
    ['armour.chest', 3, true],
    ['weapon.bow', 2, false],
    ['weapon.bow', 3, true],
    ['armour.focus', 1, false],
    ['armour.focus', 2, true],
    ['armour.buckler', 2, true],
    ['armour.quiver', 2, false],
  ])('%s with %i sockets searches by sockets: %s', async (tradeCategory, sockets, on) => {
    api.build = { ...api.build, items: [item({ tradeCategory, sockets })] };
    await store.import('code');
    expect(store.entries()[0].filters.sockets).toEqual({ on, min: sockets, max: null });
  });

  it('prices only included items, one at a time, and adds them up', async () => {
    store.setIncluded(0, true);
    store.setIncluded(1, true);
    const done = store.priceIncluded();
    expect(statuses()).toEqual(['pricing', 'queued', 'none']);
    api.searches[0].resolve(price(2));
    await settle();
    expect(api.searches.length).toBe(2);
    api.searches[1].resolve(price(null));
    await done;
    // No price is reported as missing, not as zero.
    expect(store.summary()).toEqual({ included: 2, priced: 1, total: 2 });
    expect(store.pricing()).toBe(false);
  });

  it('drops a price when its filters change', async () => {
    const done = store.priceOne(0);
    api.searches[0].resolve(price(2));
    await done;
    store.setMod(0, 0, { min: 50 });
    expect(statuses()[0]).toBe('none');
  });

  it('searches again with the new filters when they change during a search', async () => {
    [0, 1].forEach((i) => store.setIncluded(i, true));
    const done = store.priceIncluded();
    const cancel = vi.spyOn(api, 'cancelPricing');
    store.setMod(0, 0, { min: 60 });
    expect(cancel).toHaveBeenCalledOnce();
    expect(statuses()).toEqual(['queued', 'queued', 'none']);
    await settle();
    // The other item is not held up.
    expect(statuses()).toEqual(['queued', 'pricing', 'none']);
    api.searches[1].resolve(price(1));
    await settle();
    expect(api.searches[2].search.mods[0].min).toBe(60);
    api.searches[2].resolve(price(3));
    await done;
    expect(store.summary()).toEqual({ included: 2, priced: 2, total: 4 });
    expect(store.notice()).toBeNull();
  });

  it('keeps a queued item queued when its filters change', async () => {
    [0, 1, 2].forEach((i) => store.setIncluded(i, true));
    const done = store.priceIncluded();
    store.setMod(1, 0, { min: 70 });
    store.setMod(1, 0, { min: 75 });
    expect(statuses()).toEqual(['pricing', 'queued', 'queued']);
    for (let i = 0; i < 3; i++) {
      api.searches[i].resolve(price(1));
      await settle();
    }
    await done;
    // Once, at the end, and only with the last value.
    expect(api.searches.length).toBe(3);
    expect(api.searches[2].search.mods[0].min).toBe(75);
    expect(statuses()).toEqual(['done', 'done', 'done']);
  });

  it('stops the queue when the site refuses more requests', async () => {
    [0, 1, 2].forEach((i) => store.setIncluded(i, true));
    const done = store.priceIncluded();
    api.searches[0].reject({ kind: 'rateLimited', message: 'Limit', retryAfterSecs: 90 });
    await done;
    expect(api.searches.length).toBe(1);
    expect(statuses()).toEqual(['error', 'none', 'none']);
    expect(store.notice()).toBe('Limit. Try again in 2 minutes');
  });

  it('continues after an error that concerns one item only', async () => {
    [0, 1].forEach((i) => store.setIncluded(i, true));
    const done = store.priceIncluded();
    api.searches[0].reject({ kind: 'rejected', message: 'Too complex' });
    await settle();
    api.searches[1].resolve(price(1));
    await done;
    expect(statuses()).toEqual(['error', 'done', 'none']);
  });

  it('stops on request', async () => {
    [0, 1].forEach((i) => store.setIncluded(i, true));
    const done = store.priceIncluded();
    store.stop();
    await done;
    expect(statuses()).toEqual(['none', 'none', 'none']);
    expect(store.notice()).toBeNull();
  });

  it('ignores answers for a build or league that is gone', async () => {
    const done = store.priceOne(0);
    store.setLeague('Standard');
    api.searches[0].resolve(price(5));
    await done;
    expect(statuses()).toEqual(['none', 'none', 'none']);
    expect(api.saved.at(-1)).toMatchObject({ league: 'Standard' });
  });
});
