import { TestBed } from '@angular/core/testing';
import { Api, Build, Item, LineageGem } from './api';
import { BuildStore } from './build-store';
import { ItemTile } from './item-tile';

const item = (change: Partial<Item>) =>
  ({
    slot: 'Weapon 1',
    rarity: 'RARE',
    icon: null,
    sockets: 0,
    runes: [],
    mods: [],
    defences: [],
    weaponStats: [],
    pseudo: [],
    ...change,
  }) as Item;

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
      importBuild: async () => ({ items: build, lineageGems: [] as LineageGem[] }) as Build,
      saveSettings: async () => undefined,
      iconUrl: (icon) => `data:,${icon}`,
    };
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }] });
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
    const runes = [{ name: 'Rune', icon: 'rune' }, null, { name: 'New Rune', icon: null }];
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
