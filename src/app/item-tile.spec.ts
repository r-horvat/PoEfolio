import { TestBed } from '@angular/core/testing';
import { Api, Build, Item, Price, PriceBasis } from './api';
import { BuildStore } from './build-store';
import { ItemTile } from './item-tile';

const item = (change: Partial<Item>) =>
  ({
    key: '1/1',
    rarity: 'RARE',
    icon: null,
    sockets: 0,
    jewelSockets: 0,
    runes: [],
    mods: [],
    defences: [],
    weaponStats: [],
    pseudo: [],
    ...change,
  }) as Item;

const LEAGUE = {
  name: 'L',
  exaltedPerDivine: 300,
  chaosPerDivine: 20,
  divinePerMirror: 2600,
  gems: {},
};

describe('ItemTile', () => {
  let build: Item[];

  async function show() {
    const store = TestBed.inject(BuildStore);
    await store.import('code');
    const fixture = TestBed.createComponent(ItemTile);
    fixture.componentRef.setInput('index', 0);
    fixture.detectChanges();
    const find = (selector: string) => fixture.nativeElement.querySelector(selector);
    return { store, fixture, find };
  }

  beforeEach(() => {
    const api: Partial<Api> = {
      importBuild: async () =>
        ({
          items: build,
          loadouts: [{ name: 'A', slots: build.map((_, i) => [`Ring ${i}`, i]), gems: [] }],
          activeLoadout: 0,
          lineageGems: [],
        }) as Partial<Build> as Build,
      saveSettings: async () => undefined,
      getRates: async () => ({ fetchedAt: 1, leagues: [LEAGUE], warning: null }),
      iconUrl: (icon) => `data:,${icon}`,
    };
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }] });
  });

  it.each<[PriceBasis, string[], string]>([
    // More than a mirror, but nobody asks for 1.15 mirrors.
    ['minimum', ['3000 divine'], '3,000 div'],
    ['minimum', ['1 mirror', '3000 divine'], '1 mirror'],
    ['median', ['2900 divine', '2 mirror', '9000 divine'], '2 mirror'],
    ['median', ['1 mirror', '1 mirror'], '1 mirror'],
    // The price is between the two.
    ['median', ['1 mirror', '3000 divine'], '2,800 div'],
    ['median', ['1 mirror', '2 mirror'], '3,900 div'],
    ['minimum', ['60 exalted'], '60 ex'],
  ])('shows the %s of %j as %s', async (basis, listed, expected) => {
    build = [item({ name: 'A' })];
    const { store, fixture, find } = await show();
    const values: Record<string, number> = { mirror: 2600, divine: 1, exalted: 1 / 300 };
    const listings = listed.map((text) => {
      const [amount, currency] = text.split(' ');
      return { amount: +amount, currency, divine: +amount * values[currency], posted: null };
    });
    const middle = [listings[(listed.length - 1) >> 1], listings[listed.length >> 1]];
    const medianDivine = (middle[0].divine + middle[1].divine) / 2;
    const price: Price = { medianDivine, listings, skipped: [], total: 9, fetchedAt: 0 };
    store.rates.set({ fetchedAt: 1, leagues: [LEAGUE], warning: null });
    store.league.set('L');
    store.setPriceBasis(basis);
    store.entries.update(([entry]) => [{ ...entry, price: { status: 'done', price } }]);
    fixture.detectChanges();
    expect(find('.badge').textContent).toBe(expected);
  });

  it('names the base under the item when there is no icon', async () => {
    build = [item({ name: 'Eagle Stinger', base: 'Honed Dagger' })];
    const { find } = await show();
    expect(find('.placeholder').textContent).toBe('Eagle Stinger\nHoned Dagger');
  });

  it('does not repeat a base that is part of the name', async () => {
    build = [
      item({ rarity: 'MAGIC', name: 'Thawing Charm of the Apprentice', base: 'Thawing Charm' }),
    ];
    const { find } = await show();
    expect(find('.placeholder').textContent).toBe('Thawing Charm of the Apprentice');
  });

  it('sizes icons by inventory cells', async () => {
    build = [item({ name: 'A', base: 'B', icon: 'dagger', size: [1, 3] })];
    const { find } = await show();
    expect(find('img').style.width).toBe('47px');
    expect(find('img').style.height).toBe('141px');
  });

  /** Column and row of every socket, from left to right and top to bottom. */
  const places = (element: HTMLElement) =>
    [...element.querySelectorAll<HTMLElement>('.socket')].map(({ style }) => [
      +style.gridColumn,
      +style.gridRow,
    ]);
  const empty = (count: number) => Array<null>(count).fill(null);

  it.each([
    [0, []],
    [1, [[1, 1]]],
    [
      2,
      [
        [1, 1],
        [2, 1],
      ],
    ],
    [
      3,
      [
        [1, 1],
        [2, 1],
        [2, 2],
      ],
    ],
    [
      5,
      [
        [1, 1],
        [2, 1],
        [2, 2],
        [1, 2],
        [1, 3],
      ],
    ],
  ])('places %i sockets like the game', async (count, expected) => {
    build = [item({ name: 'A', size: [2, 3], runes: empty(count) })];
    const { fixture } = await show();
    expect(places(fixture.nativeElement)).toEqual(expected);
  });

  it('places the sockets of thin items below each other', async () => {
    build = [item({ name: 'A', size: [1, 3], runes: empty(2) })];
    const { fixture } = await show();
    expect(places(fixture.nativeElement)).toEqual([
      [1, 1],
      [1, 2],
    ]);
  });

  it('shows what is in the sockets', async () => {
    const runes = [
      { name: 'Rune', icon: 'rune', details: null },
      null,
      { name: 'New Rune', icon: null, details: null },
    ];
    build = [item({ name: 'A', runes })];
    const { fixture, find } = await show();
    const sockets = () =>
      [...fixture.nativeElement.querySelectorAll('.socket')].map((s: HTMLElement) => [
        s.classList.contains('filled'),
        s.querySelector('img')?.getAttribute('src'),
      ]);
    expect(sockets()).toEqual([
      [true, 'data:,rune'],
      [false, undefined],
      [true, undefined],
    ]);
    // Without its icon, a filled socket still differs from an empty one.
    find('.socket img').dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(sockets()[0]).toEqual([true, undefined]);
  });

  it('tries the next icon after one failed', async () => {
    build = [item({ name: 'A', base: 'B', icon: 'first' })];
    const { store, fixture, find } = await show();
    find('img').dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(find('.placeholder').textContent).toBe('A\nB');

    build = [item({ name: 'C', base: 'D', icon: 'second' })];
    await store.import('code');
    fixture.detectChanges();
    expect(find('img').getAttribute('src')).toBe('data:,second');
  });
});
