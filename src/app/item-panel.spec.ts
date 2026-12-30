import { TestBed } from '@angular/core/testing';
import { Api, Build, Item, ItemMod, ModKind } from './api';
import { BuildStore } from './build-store';
import { ItemPanel } from './item-panel';

const mod = (kind: ModKind) =>
  ({
    kind,
    lines: [kind],
    details: [{ kind, tier: null, roll: null }],
    tradeId: 'x',
    value: 1,
  }) as ItemMod;

describe('ItemPanel', () => {
  async function show(change: Partial<Item>) {
    const item = {
      key: '1/1',
      rarity: 'RARE',
      name: 'Vengeance Pace',
      base: 'Sekhema Sandals',
      category: 'Boots',
      tradeCategory: 'armour.boots',
      sockets: 1,
      jewelSockets: 0,
      defences: [],
      weaponStats: [],
      pseudo: [],
      mods: [mod('implicit'), mod('desecrated')],
      ...change,
    } as Item;
    TestBed.configureTestingModule({
      providers: [
        {
          provide: Api,
          useValue: {
            importBuild: async () =>
              ({
                items: [item],
                loadouts: [{ name: 'A', slots: [['Boots', 0]], gems: [] }],
                activeLoadout: 0,
                lineageGems: [],
              }) as Partial<Build> as Build,
            saveSettings: async () => undefined,
          },
        },
      ],
    });
    const store = TestBed.inject(BuildStore);
    await store.import('code');
    const fixture = TestBed.createComponent(ItemPanel);
    const update = () => {
      fixture.componentRef.setInput('index', 0);
      fixture.componentRef.setInput('entry', store.entries()[0]);
      fixture.detectChanges();
    };
    update();
    const sections = () =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll('details')].map((d) => ({
        title: d.querySelector('summary')!.textContent!.trim(),
        open: d.open,
      }));
    return { store, element: fixture.nativeElement as HTMLElement, update, sections };
  }

  it('starts with the base section closed and the mods open', async () => {
    const { sections } = await show({});
    expect(sections()).toEqual([
      { title: 'Base', open: false },
      { title: 'Implicit mods', open: true },
      { title: 'Explicit mods', open: true },
    ]);
  });

  it.each([
    ['armour.boots', true, true],
    ['armour.quiver', false, true],
    ['accessory.belt', false, true],
    ['flask.life', false, true],
    ['accessory.ring', false, false],
    ['accessory.amulet', false, false],
  ])('%s offers sockets: %s, quality: %s', async (tradeCategory, sockets, quality) => {
    const { element } = await show({ tradeCategory, sockets: 0 });
    expect(!!element.querySelector('#sockets')).toBe(sockets);
    expect(!!element.querySelector('#quality')).toBe(quality);
  });

  it('starts with a high quality switched on, and names it in the closed section', async () => {
    const { element, store, update, sections } = await show({ quality: 27 });
    expect(sections()[0].title).toBe('Base at least 27% quality');

    const min = element.querySelector<HTMLInputElement>('[aria-label="Minimum quality"]')!;
    min.value = '25';
    min.dispatchEvent(new Event('change'));
    update();
    expect(store.entries()[0].filters.quality).toEqual({ on: true, min: 25 });
    expect(sections()[0].title).toBe('Base at least 25% quality');
  });

  it('has a section for the defences of the item', async () => {
    const { element, store, sections } = await show({
      defences: [{ kind: 'energyShield', value: 311, min: 280 }],
    });
    expect(sections()[1]).toEqual({ title: 'Defense values', open: true });
    expect(element.textContent).toContain('Energy Shield');
    expect(element.textContent).not.toContain('Evasion Rating');

    const min = element.querySelector<HTMLInputElement>('[aria-label="Minimum Energy Shield"]')!;
    expect(min.valueAsNumber).toBe(280);
    min.value = '250';
    min.dispatchEvent(new Event('change'));
    expect(store.entries()[0].filters.defences).toEqual([{ on: true, min: 250, max: null }]);
  });

  it('shows weapon stats before all mods', async () => {
    const { element, store, sections } = await show({
      weaponStats: [
        { kind: 'totalDps', value: 543, min: 489, selected: true },
        { kind: 'attacksPerSecond', value: 1.7, min: 1.53, selected: false },
        { kind: 'critChance', value: 15, min: 13.5, selected: false },
      ],
    });
    expect(sections().map((s) => s.title)).toEqual([
      'Base',
      'Weapon stats',
      'Implicit mods',
      'Explicit mods',
    ]);
    const rows = [...element.querySelectorAll('label[for^="weaponStats"]')];
    expect(rows.map((r) => r.textContent!.trim())).toEqual([
      'Total DPS: 543',
      'Attacks per Second: 1.70',
      'Critical Chance: 15.00%',
    ]);
    const speed = element.querySelector<HTMLInputElement>('#weaponStats1')!;
    expect(speed.checked).toBe(false);
    speed.click();
    expect(store.entries()[0].filters.weaponStats).toEqual([
      { on: true, min: 489, max: null },
      { on: true, min: 1.53, max: null },
      { on: false, min: 13.5, max: null },
    ]);
  });

  it('shows the source, tier and roll under every line', async () => {
    const mods: ItemMod[] = [
      {
        ...mod('desecrated'),
        lines: ['first', 'second'],
        details: [
          { kind: 'desecrated', tier: 1, roll: '20-30' },
          { kind: 'explicit', tier: 12, roll: null },
        ],
      },
      {
        ...mod('corruption'),
        details: [{ kind: 'corruption', tier: null, roll: '15-25' }],
      },
      mod('explicit'),
    ];
    const details = (element: HTMLElement) =>
      [...element.querySelectorAll('.details')].map((d) =>
        [...d.children].map((c) => c.textContent),
      );
    expect(details((await show({ mods })).element)).toEqual([
      ['Corrupted', '15-25'],
      ['Desecrated', 'Tier 1', '20-30'],
      ['Tier 12'],
    ]);

    TestBed.resetTestingModule();
    mods[0].details = [mods[0].details[0], mods[0].details[0]].map((d) => ({ ...d, tier: null }));
    expect(details((await show({ mods, rarity: 'UNIQUE' })).element)).toEqual([
      ['Corrupted', '15-25'],
      ['20-30'],
      ['20-30'],
    ]);
  });

  it('has a pseudo section after the explicit mods', async () => {
    const { element, store, sections } = await show({
      mods: [
        { ...mod('explicit'), details: [{ kind: 'explicit', tier: 2, roll: null }] },
        { ...mod('fractured'), details: [{ kind: 'fractured', tier: 5, roll: null }] },
        mod('implicit'),
        mod('rune'),
      ],
      pseudo: [
        {
          tradeId: 'p',
          text: '+42% total Elemental Resistance',
          value: 42,
          min: 38,
          mods: [0, 1, 2],
        },
      ],
    });
    expect(sections().map((s) => s.title)).toEqual([
      'Base',
      'Implicit mods',
      'Explicit mods',
      'Pseudo',
      'Runes',
    ]);

    const name = '[aria-label="Minimum +42% total Elemental Resistance"]';
    const min = element.querySelector<HTMLInputElement>(name)!;
    expect(min.valueAsNumber).toBe(38);
    const tiers = min.parentElement!.querySelectorAll('.badge');
    expect([...tiers].map((t) => t.textContent)).toEqual(['Tier 2', 'Tier 5']);
    element.querySelector<HTMLInputElement>('#pseudo0')!.click();
    expect(store.entries()[0].filters.pseudo).toEqual([{ on: false, min: 38, max: null }]);
  });

  it('unticks everything with one click, but keeps the base and the numbers', async () => {
    const { element, store, update } = await show({
      sockets: 2,
      quality: 27,
      defences: [{ kind: 'energyShield', value: 311, min: 280 }],
      weaponStats: [{ kind: 'totalDps', value: 543, min: 489, selected: true }],
      pseudo: [{ tradeId: 'p', text: '+42%', value: 42, min: 38, mods: [] }],
      mods: [{ ...mod('explicit'), min: 5, max: null, selected: true }],
    });
    store.setFilters(0, { exactBase: true, corrupted: 'yes' });
    update();
    const clear = [...element.querySelectorAll('button')].find(
      (b) => b.textContent!.trim() === 'Clear',
    )!;
    clear.click();
    update();
    expect(store.entries()[0].filters).toEqual({
      exactBase: true,
      corrupted: 'any',
      fractured: 'any',
      desecrated: 'any',
      sockets: { on: false, min: 2, max: null },
      quality: { on: false, min: 27 },
      defences: [{ on: false, min: 280, max: null }],
      weaponStats: [{ on: false, min: 489, max: null }],
      pseudo: [{ on: false, min: 38, max: null }],
      mods: [{ on: false, min: 5, max: null }],
    });
    // Another click would only throw away the price.
    expect(clear.disabled).toBe(true);
  });

  it('shows the price like the tile does, and how many were found', async () => {
    const { element, store, update } = await show({});
    const priced = (divine: number, currency = 'exalted') => {
      const listings = [{ amount: 1, currency, divine, posted: null }];
      const price = { medianDivine: divine, listings, skipped: [], total: 38 };
      store.entries.update(([entry]) => [{ ...entry, price: { status: 'done', price } }]);
      update();
      return element.querySelector('.price')!.textContent!.replace(/\s+/g, ' ').trim();
    };
    const league = { name: 'L', exaltedPerDivine: 300, chaosPerDivine: 20, divinePerMirror: 2600 };
    store.rates.set({ fetchedAt: 1, leagues: [{ ...league, gems: {} }], warning: null });
    store.league.set('L');
    expect(priced(1 / 300)).toBe('1 ex 38 found');
    expect(priced(4, 'divine')).toBe('4 div 38 found');
    expect(priced(2600, 'mirror')).toBe('1 mirror 38 found');
  });

  it('names the active base filters in the closed section', async () => {
    const { element, store, update, sections } = await show({ sockets: 2 });
    expect(sections()[0].title).toBe('Base at least 2 sockets');

    const desecrated = [...element.querySelectorAll('label')].find((l) =>
      l.textContent!.includes('Desecrated'),
    )!;
    const select = desecrated.querySelector('select')!;
    select.value = 'yes';
    select.dispatchEvent(new Event('change'));
    update();
    expect(store.entries()[0].filters.desecrated).toBe('yes');
    expect(sections()[0].title).toBe('Base desecrated, at least 2 sockets');
  });
});
