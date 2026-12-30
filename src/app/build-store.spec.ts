import { TestBed } from '@angular/core/testing';
import {
  Api,
  AppError,
  Build,
  BuildInfo,
  Item,
  NewBuild,
  Price,
  PriceBasis,
  Search,
  Session,
} from './api';
import { BuildStore } from './build-store';

const item = (change: Partial<Item> = {}): Item => ({
  key: '1/1',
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
  jewelSockets: 0,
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

/** Items by their slots, in one loadout. */
const wearing = (slots: Record<string, Item>): Pick<Build, 'items' | 'loadouts'> => ({
  items: Object.values(slots).map((it, i) => ({ ...it, key: `${i + 1}/1` })),
  loadouts: [{ name: 'Default', slots: Object.keys(slots).map((slot, i) => [slot, i]), gems: [] }],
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
    activeLoadout: 0,
    lineageGems: [
      { id: 'siege', name: "Vorana's Siege", icon: 'a', count: 2 },
      { id: 'call', name: "Atziri's Call", icon: 'b', count: 1 },
    ] as Build['lineageGems'],
    items: [
      item(),
      item({ key: '1/2' }),
      item({ key: '2/1', rarity: 'UNIQUE', name: 'Mageblood', base: 'Utility Belt' }),
    ],
    loadouts: [
      {
        name: 'Default',
        slots: [
          ['Ring 1', 0],
          ['Ring 2', 1],
          ['Belt', 2],
        ],
        gems: [
          { gem: 0, count: 2, supports: null },
          { gem: 1, count: 1, supports: null },
        ],
      },
    ],
  };
  saved: unknown[] = [];
  lastCode: string | null = null;
  session: Session | null = { buildId: null, code: 'code', state: NOTHING_SAVED };
  stored: (NewBuild & { id: number })[] = [];
  getSession = async () => this.session;
  saveSession = async (session: Session | null) => void (this.session = session);
  listBuilds = async (): Promise<BuildInfo[]> => this.stored;
  getBuild = async (id: number) => this.stored.find((b) => b.id === id) ?? null;
  addBuild = async (build: NewBuild) => {
    if (this.stored.some((b) => b.name === build.name)) throw { kind: 'input', message: 'In use' };
    return this.stored.push({ ...build, id: this.stored.length + 1 });
  };
  renameBuild = async (id: number, name: string) => {
    this.stored = this.stored.map((b) => (b.id === id ? { ...b, name } : b));
  };
  deleteBuild = async (id: number) => {
    this.stored = this.stored.filter((b) => b.id !== id);
  };
  updateBuild = async (id: number, state: string) => {
    this.stored = this.stored.map((b) => (b.id === id ? { ...b, state } : b));
  };
  getSettings = async () => ({
    league: 'L',
    lastCode: this.lastCode,
    splitPercent: 45,
    panelSplitPercent: 70,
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

const NOTHING_SAVED = JSON.stringify({ league: null, fetchedAt: null, gems: [], items: [] });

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

  /** Starts the app again with what the last one left behind. */
  async function restart(): Promise<BuildStore> {
    await settle();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }] });
    const next = TestBed.inject(BuildStore);
    await next.init();
    return next;
  }

  async function priceFirst(divine: number, fetchedAt: number): Promise<void> {
    const done = store.priceOne(0);
    api.searches.at(-1)!.resolve({ ...price(divine), fetchedAt });
    await done;
  }

  it('continues after a restart where the user left off', async () => {
    store.setLeague('HC');
    store.open(0);
    store.setMod(0, 0, { min: 50 });
    store.setFilters(1, { corrupted: 'no' });
    store.setGemIncluded(0, true);
    await priceFirst(4, 1000);
    const before = store.entries();

    const next = await restart();
    expect(next.entries()).toEqual(before);
    expect(next.gems().map((g) => g.included)).toEqual([true, false]);
    expect([next.league(), next.fetchedAt(), next.unsaved()]).toEqual(['HC', 1000, true]);
    expect(next.summary()).toEqual({ included: 3, priced: 3, total: 104 });
    expect(next.unpriced()).toEqual([]);
    expect(api.searches.length).toBe(1);
  });

  it('starts without a build after the last one was closed', async () => {
    store.setIncluded(0, true);
    store.closeBuild();
    const next = await restart();
    expect([next.build(), next.ready(), next.notice()]).toEqual([null, true, null]);
  });

  it('takes over the build of version 1.0', async () => {
    await settle();
    api.session = null;
    api.lastCode = 'old';
    const next = await restart();
    expect(next.build()?.level).toBe(90);
    expect(api.saved.at(-1)).toMatchObject({ lastCode: null });
    await settle();
    expect(api.session).toMatchObject({ code: 'old', buildId: null });
  });

  it('drops filters and price when an update reads the item differently', async () => {
    store.open(0);
    store.open(1);
    store.setFilters(1, { corrupted: 'no' });
    await priceFirst(4, 1000);
    api.build = {
      ...api.build,
      items: api.build.items.map((it, i) => (i === 0 ? { ...it, base: 'Iron Ring' } : it)),
    };
    const [first, second] = (await restart()).entries();
    expect([first.included, first.price.status]).toEqual([true, 'none']);
    expect(second.filters.corrupted).toBe('no');
  });

  it('knows when there is something to save', async () => {
    expect([store.unsaved(), store.buildId()]).toEqual([false, null]);
    store.setIncluded(0, true);
    expect(store.unsaved()).toBe(true);
    store.setIncluded(0, false);
    expect(store.unsaved()).toBe(false);

    store.setIncluded(0, true);
    await store.saveBuildAs('Storm');
    expect([store.unsaved(), store.buildId()]).toEqual([false, 1]);
    expect(store.builds()).toMatchObject([{ name: 'Storm', level: 90 }]);
    await expect(store.saveBuildAs('Storm')).rejects.toMatchObject({ message: 'In use' });

    await priceFirst(4, 1000);
    expect(store.unsaved()).toBe(true);
    // Still unsaved after a restart, and still the same build.
    const next = await restart();
    expect([next.unsaved(), next.buildId()]).toEqual([true, 1]);
    expect(await next.saveBuild()).toBe(true);
    expect([next.unsaved(), api.stored.length]).toEqual([false, 1]);
  });

  it('opens a saved build with its prices and league, and goes back to the usual league', async () => {
    store.setIncluded(0, true);
    await priceFirst(4, 1000);
    await store.saveBuildAs('Storm');
    store.setLeague('HC');
    expect(store.fetchedAt()).toBeNull();
    store.closeBuild();

    await store.openBuild(1);
    expect(store.summary()).toEqual({ included: 1, priced: 1, total: 4 });
    expect([store.league(), store.fetchedAt(), store.unsaved()]).toEqual(['L', 1000, false]);
    store.closeBuild();
    expect(store.league()).toBe('HC');
  });

  describe('with loadouts', () => {
    /** The ring is in both, but in another slot. The belt is only in the first one, the last ring in the second. */
    beforeEach(async () => {
      api.build = {
        ...api.build,
        items: [item(), item({ key: '2/1', name: 'Belt' }), item({ key: '3/1', name: 'Late' })],
        activeLoadout: 1,
        loadouts: [
          {
            name: 'Early',
            slots: [
              ['Ring 1', 0],
              ['Belt', 1],
            ],
            gems: [{ gem: 0, count: 1, supports: null }],
          },
          {
            name: 'Late',
            slots: [
              ['Ring 2', 0],
              ['Ring 1', 2],
            ],
            gems: [
              { gem: 0, count: 2, supports: { name: 'Comet', icon: null } },
              { gem: 1, count: 1, supports: null },
            ],
          },
        ],
      };
      await store.import('code');
    });

    const included = () => store.entries().map((e) => e.included);

    it('counts what they share once', async () => {
      expect(store.loadout()).toBe(1);
      store.setGemIncluded(0, true);
      store.open(0);
      await priceFirst(4, 1000);
      store.setLoadout(0);
      store.open(1);
      expect(store.summary()).toEqual({ included: 4, priced: 3, total: 75 });
      // Needs only one of the two gems.
      expect(store.loadoutSummary()).toEqual({ included: 3, priced: 2, total: 39.5 });
      store.setLoadout(1);
      expect(store.loadoutSummary()).toEqual({ included: 3, priced: 3, total: 75 });
      expect(store.shownGems()[0].gem).toMatchObject({ count: 2, supports: { name: 'Comet' } });
    });

    it('selects and deselects only the open one', () => {
      store.setLoadout(0);
      store.includeAll();
      expect([included(), store.allIncluded()]).toEqual([[true, true, false], true]);
      expect(store.gems().map((g) => g.included)).toEqual([true, false]);
      store.setLoadout(1);
      expect(store.allIncluded()).toBe(false);
      store.excludeAll();
      expect(included()).toEqual([false, true, false]);
      expect(store.loadoutSummary().included).toBe(0);
    });

    it('searches the open one first, then the others', async () => {
      store.setLoadout(0);
      store.includeAll();
      store.setLoadout(1);
      store.includeAll();
      expect(store.unpriced()).toEqual([0, 2, 1]);
      const done = store.priceIncluded();
      // Switching does not disturb the search.
      store.setLoadout(0);
      for (let i = 0; i < 3; i++) {
        api.searches[i].resolve(price(1));
        await settle();
      }
      await done;
      expect(statuses()).toEqual(['done', 'done', 'done']);
      expect(store.priced()).toEqual([0, 1, 2]);
    });

    it('keeps the panel open only for an item that the other one has too', () => {
      store.open(0);
      store.setLoadout(0);
      expect(store.selectedIndex()).toBe(0);
      store.open(1);
      store.setLoadout(1);
      expect(store.selectedIndex()).toBeNull();
    });

    it('reopens the last one, without a question to save it', async () => {
      await store.saveBuildAs('Storm');
      store.setLoadout(0);
      expect(store.unsaved()).toBe(false);
      const next = await restart();
      expect([next.loadout(), next.unsaved()]).toEqual([0, false]);
      await next.openBuild(1);
      expect(next.loadout()).toBe(1);
      await next.import('other');
      expect(next.loadout()).toBe(1);
    });

    it('opens what version 1.0.1 saved for the active one', async () => {
      store.open(2);
      const done = store.priceOne(2);
      api.searches[0].resolve({ ...price(4), fetchedAt: 1000 });
      await done;
      await settle();
      const { loadout, ...state } = JSON.parse(api.session!.state);
      const [ring, , late] = state.items;
      delete ring.key;
      delete late.key;
      // The belt was not known then, and the slot of the late ring has another item in the other loadout.
      state.items = [
        { ...ring, slot: 'Ring 2' },
        { ...late, slot: 'Ring 1' },
      ];
      api.session = { ...api.session!, state: JSON.stringify(state) };
      const next = await restart();
      expect([loadout, next.loadout()]).toEqual([1, 1]);
      expect(next.entries().map((e) => e.included)).toEqual([false, false, true]);
      expect(next.summary()).toEqual({ included: 1, priced: 1, total: 4 });
    });
  });

  it('renames and deletes saved builds', async () => {
    await store.saveBuildAs('Storm');
    await store.saveBuildAs('Bow');
    await store.renameBuild(1, 'Thunder');
    expect(store.builds().map((b) => b.name)).toEqual(['Thunder', 'Bow']);
    await store.deleteBuild(1);
    expect(store.builds().map((b) => b.name)).toEqual(['Bow']);
  });

  it('rechecks only included items that already have a price', async () => {
    [0, 1].forEach((i) => store.setIncluded(i, true));
    await priceFirst(4, 1000);
    const priceItem = vi.spyOn(api, 'priceItem');
    const done = store.recheck();
    expect(statuses()).toEqual(['pricing', 'none', 'none']);
    // Not from the cache.
    expect(priceItem).toHaveBeenCalledExactlyOnceWith(expect.anything(), true);
    // The old price counts, and stays saved, until the new one is there.
    expect([store.summary().total, store.fetchedAt()]).toEqual([4, 1000]);
    await settle();
    expect(JSON.parse(api.session!.state).items[0].price.medianDivine).toBe(4);

    api.searches[1].resolve({ ...price(6), fetchedAt: 2000 });
    await done;
    expect([store.summary().total, store.fetchedAt()]).toEqual([6, 2000]);
    expect(api.searches.length).toBe(2);
  });

  it('keeps the old prices when a recheck is stopped or fails', async () => {
    [0, 1].forEach((i) => store.setIncluded(i, true));
    let done = store.priceIncluded();
    api.searches[0].resolve(price(4));
    await settle();
    api.searches[1].resolve(price(5));
    await done;

    done = store.recheck();
    store.stop();
    await done;
    expect(statuses()).toEqual(['done', 'done', 'none']);
    expect([store.summary().total, store.notice()]).toEqual([9, null]);

    done = store.recheck();
    api.searches[3].reject({ kind: 'network', message: 'Offline' });
    await settle();
    api.searches[4].resolve(price(7));
    await done;
    expect(store.summary().total).toBe(11);
    expect(store.notice()).toBe('Test Hold keeps its old price. Offline');

    // A price belongs to its filters, so it goes when they change during the recheck.
    done = store.recheck();
    store.setMod(0, 0, { min: 60 });
    expect(store.summary().total).toBe(7);
    store.stop();
    await done;
    expect(statuses()[0]).toBe('none');
  });

  it('keeps the date of the newest price', async () => {
    expect(store.fetchedAt()).toBeNull();
    await priceFirst(4, 1000);
    // From the cache.
    await priceFirst(4, 900);
    expect(store.fetchedAt()).toBe(1000);
    await priceFirst(4, 1100);
    expect(store.fetchedAt()).toBe(1100);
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
      ...wearing({
        'Weapon 1 Swap': item(),
        'Jewel 5': item({ rarity: 'MAGIC' }),
        'Flask 1': item({ rarity: 'MAGIC' }),
        'Flask 2': item({ rarity: 'UNIQUE' }),
        'Charm 1': item({ rarity: 'MAGIC' }),
        'Charm 2': item({ rarity: 'NORMAL' }),
        'Charm 3': item({ rarity: 'UNIQUE' }),
        "Prospero's Coin 1": item({ rarity: 'MAGIC' }),
      }),
    };
    api.build.loadouts[0].gems = [
      { gem: 0, count: 2, supports: null },
      { gem: 1, count: 1, supports: null },
    ];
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
    expect(store.shownGems().map((g) => g.price)).toEqual([71, null]);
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

  it('restores the separators and saves them once they are let go', () => {
    expect([store.split(), store.panelSplit()]).toEqual([45, 70]);
    store.setSplit({ value: 50, done: false });
    expect([store.split(), api.saved.length]).toEqual([50, 0]);
    store.setSplit({ value: 52, done: true });
    expect(api.saved).toMatchObject([{ splitPercent: 52, league: 'L' }]);
    store.setPanelSplit({ value: 30, done: false });
    store.setPanelSplit({ value: 35, done: true });
    expect(api.saved[1]).toMatchObject({ splitPercent: 52, panelSplitPercent: 35 });
    expect([store.panelSplit(), api.saved.length]).toEqual([35, 2]);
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
    expect(api.saved).toMatchObject([{ priceBasis: 'minimum', league: 'L' }]);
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
    api.build = { ...api.build, ...wearing({ 'Ring 1': item({ tradeCategory, quality }) }) };
    await store.import('code');
    void store.priceOne(0);
    expect(api.searches[0].search.qualityMin).toBe(min);
  });

  it('searches by the defences that are switched on', async () => {
    const defences = [
      { kind: 'armour' as const, value: 200, min: 180 },
      { kind: 'energyShield' as const, value: 100, min: 90 },
    ];
    api.build = { ...api.build, ...wearing({ 'Ring 1': item({ defences }) }) };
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
    api.build = { ...api.build, ...wearing({ 'Ring 1': item({ weaponStats }) }) };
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
    api.build = { ...api.build, ...wearing({ 'Ring 1': item({ pseudo }) }) };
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
    api.build = { ...api.build, ...wearing({ 'Ring 1': item({ tradeCategory, sockets }) }) };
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
