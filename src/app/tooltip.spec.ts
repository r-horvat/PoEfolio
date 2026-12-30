import { TestBed } from '@angular/core/testing';
import { Api, Item, TooltipLine } from './api';
import { LinkedGem } from './build-store';
import { Hovered, Shown } from './hovered';
import { Tooltip } from './tooltip';

const line = (change: Partial<TooltipLine>): TooltipLine => ({
  text: 'Some mod',
  kind: 'explicit',
  affix: null,
  tier: null,
  rolls: [],
  icon: null,
  ...change,
});

const DAGGER = {
  name: 'Pain Fang',
  base: 'Storm Dagger',
  rarity: 'RARE',
  category: 'Dagger',
  itemLevel: 81,
  quality: 20,
  icon: null,
  tooltip: {
    facts: [],
    defences: [],
    weapon: {
      damage: {
        physical: [12, 72],
        fire: [0, 0],
        cold: [0, 0],
        lightning: [5, 175],
        chaos: [142, 233],
      },
      crit: 15,
      speed: 1.7,
      physicalDps: 71.4,
      elementalDps: 153,
      chaosDps: 318.75,
    },
    level: 77,
    attributes: [0, 98, 78],
    lines: [
      line({ text: 'Rune mod', kind: 'rune' }),
      line({ text: 'Skill', kind: 'skill' }),
      line({ text: 'Prefix with tier', affix: 'prefix', tier: 3, rolls: [0, 0.95] }),
      line({ text: 'Sum of prefixes', affix: 'prefix' }),
      line({ text: 'Crafted', kind: 'crafted', affix: 'suffix', tier: 1 }),
      line({ text: 'Suffix', affix: 'suffix', rolls: [1] }),
    ],
    flavour: null,
  },
} as unknown as Item;

const SIEGE: LinkedGem = {
  id: 'siege',
  name: "Vorana's Siege",
  icon: 'siege.png',
  tags: ['Support', 'Lineage', 'AoE'],
  category: 'Concentrated Area',
  level: 65,
  text: 'Supports Skills which Hit targets.',
  lines: ['Supported Skills have 35% increased Area of Effect'],
  flavour: 'Face me, coward!',
  supports: { name: 'Herald of Chayula', icon: 'herald.png' },
  count: 2,
};

describe('Tooltip', () => {
  async function show(shown: Shown) {
    TestBed.configureTestingModule({
      providers: [{ provide: Api, useValue: { iconUrl: (icon: string) => icon } }],
    });
    const fixture = TestBed.createComponent(Tooltip);
    const hovered = TestBed.inject(Hovered);
    const tile = document.createElement('button');
    hovered.current.set({ ...shown, tile });
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    const texts = (selector: string) =>
      [...element.querySelectorAll(selector)].map((e) => e.textContent.replace(/\s+/g, ' ').trim());
    return { fixture, hovered, tile, element, texts };
  }

  it('shows the values of a weapon', async () => {
    const { texts } = await show({ item: DAGGER });
    expect(texts('header div')).toEqual(['Pain Fang', 'Storm Dagger']);
    expect(texts('p')).toEqual([
      'Dagger',
      'Quality: +20%',
      'physical Damage: 12-72',
      'lightning Damage: 5-175',
      'chaos Damage: 142-233',
      'Critical Hit Chance: 15.00%',
      'Attacks per Second: 1.70',
      'Item Level: 81',
      'Requires: Level 77, 98 Dex, 78 Int',
      'DPS: 543 (71p / 153e / 319c)',
    ]);
  });

  it('marks where every line comes from', async () => {
    const { element, texts } = await show({ item: DAGGER });
    expect(texts('.box').length).toBe(3);
    const marks = [...element.querySelectorAll('.source')].map((e) => [
      e.textContent.trim(),
      e.classList.contains('prefix') ? 'prefix' : e.classList.contains('suffix') ? 'suffix' : '',
      e.querySelectorAll('i').length,
    ]);
    expect(marks).toEqual([
      ['', '', 0],
      ['R', '', 0],
      ['T3', 'prefix', 2],
      ['P', 'prefix', 0],
      ['C1', 'suffix', 0],
      ['S', 'suffix', 1],
    ]);
    expect(element.querySelectorAll('.perfect').length).toBe(1);
  });

  it('shows a gem with the skill it is linked to', async () => {
    const { element, texts } = await show({ gem: SIEGE });
    expect(texts('header')).toEqual(["Vorana's Siege"]);
    expect(texts('p').slice(0, -1)).toEqual([
      'Supports Herald of Chayula',
      'Support, Lineage, AoE',
      'Category: Concentrated Area',
      'Requires: Level 65',
      'Supports Skills which Hit targets.',
      'Supported Skills have 35% increased Area of Effect',
      'Face me, coward!',
    ]);
    const icons = [...element.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(icons).toEqual(['herald.png', 'siege.png']);
  });

  it('shows what a rune does in every kind of item', async () => {
    const socketable = {
      name: 'Bat Idol',
      icon: 'bat.png',
      details: {
        kind: 'Idol',
        stackSize: 10,
        level: 50,
        limit: '1',
        text: 'Place into a socket.',
        effects: [
          ['Boots', ['Drop Blood Ground', 'while moving']],
          ['Sceptres', ['Minions Leech Life']],
        ] as [string, string[]][],
      },
    };
    const { texts } = await show({ socketable });
    expect(texts('header')).toEqual(['Bat Idol']);
    expect(texts('p')).toEqual([
      'Stack Size: 1/10',
      'Idol',
      'Limited to: 1',
      'Requires: Level 50',
      'Boots: Drop Blood Ground',
      'while moving',
      'Sceptres: Minions Leech Life',
      'Place into a socket.',
    ]);
  });

  it('shows at least the name of a rune that is not known yet', async () => {
    const { texts } = await show({ socketable: { name: 'New Rune', icon: null, details: null } });
    expect([texts('header'), texts('p, hr, img')]).toEqual([['New Rune'], []]);
  });

  it('closes only for the tile it belongs to', async () => {
    const { fixture, hovered, tile, element } = await show({ item: DAGGER });
    hovered.leave(document.createElement('button'));
    await fixture.whenStable();
    expect(element.querySelector('.tooltip')).not.toBeNull();
    hovered.leave(tile);
    await fixture.whenStable();
    expect(element.querySelector('.tooltip')).toBeNull();
  });
});
