import { TestBed } from '@angular/core/testing';
import { Api, Build, Item } from './api';
import { BuildStore } from './build-store';
import { Equipment } from './equipment';
import { Hovered } from './hovered';

const item = (key: string, change: Partial<Item> = {}) =>
  ({
    key,
    name: key,
    icon: key,
    rarity: 'RARE',
    sockets: 0,
    jewelSockets: 0,
    runes: [],
    mods: [],
    defences: [],
    weaponStats: [],
    pseudo: [],
    ...change,
  }) as Partial<Item> as Item;

describe('Equipment', () => {
  it('shows a jewel in its socket, and with the other jewels', async () => {
    const runes = [{ name: 'Rune', icon: 'rune', details: null }, null];
    const build: Partial<Build> = {
      items: [
        item('gloves', { sockets: 2, runes, jewelSockets: 2 }),
        item('inside'),
        item('tree'),
        item('new'),
      ],
      loadouts: [
        {
          name: 'A',
          slots: [
            ['Gloves', 0],
            ['Gloves Jewel Socket 1', 1],
            ['Jewel 5', 2],
            ['Something new', 3],
          ],
          gems: [],
        },
      ],
      activeLoadout: 0,
      lineageGems: [],
    };
    const api: Partial<Api> = {
      importBuild: async () => build as Build,
      saveSession: async () => undefined,
      getRates: async () => ({ fetchedAt: null, leagues: [], warning: null }),
      iconUrl: (icon) => `data:,${icon}`,
    };
    TestBed.configureTestingModule({ providers: [{ provide: Api, useValue: api }] });
    await TestBed.inject(BuildStore).import('code');
    const fixture = TestBed.createComponent(Equipment);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    const texts = (selector: string) =>
      [...element.querySelectorAll(selector)].map((e) => e.textContent!.trim());
    expect(texts('h3')).toEqual(['Jewels', 'Other slots']);
    expect(texts('figcaption')).toEqual(['inside', 'tree', 'new']);
    const sockets = [...element.querySelectorAll('.socket')].map(
      (s) => s.querySelector('img')?.getAttribute('src') ?? null,
    );
    expect(sockets).toEqual(['data:,rune', null, 'data:,inside', null]);

    // The tooltip is about what is in the socket, but only as long as the mouse is right on it.
    const { current } = TestBed.inject(Hovered);
    const shown = () => {
      const { item, socketable } = current() ?? {};
      return (item ?? socketable)?.name;
    };
    const [rune, empty, jewel] = element.querySelectorAll('.socket');
    const gloves = rune.closest('button')!;
    const move = (type: string, to: Element) => to.dispatchEvent(new MouseEvent(type));
    move('mouseenter', gloves);
    expect(shown()).toBe('gloves');
    move('mouseenter', rune);
    expect([shown(), current()!.tile]).toEqual(['Rune', gloves]);
    move('mouseleave', rune);
    expect(shown()).toBe('gloves');
    move('mouseenter', empty);
    expect(shown()).toBe('gloves');
    move('mouseenter', jewel);
    expect(shown()).toBe('inside');
    move('mouseleave', jewel);
    move('mouseleave', gloves);
    expect(current()).toBeNull();
  });
});
