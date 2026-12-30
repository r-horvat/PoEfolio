import { Component, computed, inject, signal } from '@angular/core';
import { BuildStore } from './build-store';
import { GemTile } from './gem-tile';
import { ItemTile } from './item-tile';

/** Grid areas of the equipment layout by PoB2 slot name. */
const AREAS: Record<string, string> = {
  Helmet: 'helmet',
  'Body Armour': 'body',
  Gloves: 'gloves',
  Boots: 'boots',
  Belt: 'belt',
  Amulet: 'amulet',
  'Ring 1': 'ring1',
  'Ring 2': 'ring2',
  'Ring 3': 'ring3',
  'Flask 1': 'life',
  'Flask 2': 'mana',
};
const CHARMS = ['Charm 1', 'Charm 2', 'Charm 3'];
const WEAPON_SETS = [
  { label: 'I', slots: ['Weapon 1', 'Weapon 2'] },
  { label: 'II', slots: ['Weapon 1 Swap', 'Weapon 2 Swap'] },
  { label: 'III', slots: ['Weapon 1 Set 3', 'Weapon 2 Set 3'] },
];

@Component({
  selector: 'app-equipment',
  imports: [GemTile, ItemTile],
  template: `
    <div class="top">
      @if (weaponSets().length > 1) {
        <div class="sets" role="group" aria-label="Weapon set">
          @for (set of weaponSets(); track set.label) {
            <button
              type="button"
              [attr.aria-pressed]="set === weaponSet()"
              (click)="chosenSet.set(set.label)"
            >
              {{ set.label }}
            </button>
          }
        </div>
      }
      <div class="all">
        <button type="button" [disabled]="store.allIncluded()" (click)="store.includeAll()">
          Select all
        </button>
        <button
          type="button"
          [disabled]="!store.loadoutSummary().included"
          (click)="store.excludeAll()"
        >
          Deselect all
        </button>
      </div>
    </div>
    <div class="grid">
      @for (cell of cells(); track cell.key) {
        <div [style.grid-area]="cell.area">
          @if (cell.index !== undefined) {
            <app-item-tile [index]="cell.index" />
          } @else if (cell.area !== 'ring3') {
            <div class="empty"></div>
          }
        </div>
      }
      <div class="charms">
        @for (index of charms(); track index) {
          <app-item-tile [index]="index" />
        }
      </div>
    </div>
    @for (group of rows(); track group.title) {
      <h3>{{ group.title }}</h3>
      <div class="row">
        @for (entry of group.gems; track entry.index) {
          <figure>
            <app-gem-tile [entry]="entry" />
            <figcaption [title]="entry.gem.name">{{ entry.gem.name }}</figcaption>
          </figure>
        }
        @for (index of group.indexes; track index) {
          <figure>
            <app-item-tile [index]="index" />
            <figcaption [title]="store.entries()[index].item.name">
              {{ shortName(store.entries()[index].item.name) }}
            </figcaption>
          </figure>
        }
      </div>
    }
  `,
  styles: `
    :host {
      --gap: 8px;
      /* Shrinks when its side of the window gets narrow. */
      --cell: min(60px, (100cqw - 7 * var(--gap)) / 8);
      display: block;
      width: calc(8 * var(--cell) + 7 * var(--gap));
      margin: 0 auto;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(8, var(--cell));
      grid-template-rows: repeat(8, var(--cell));
      gap: var(--gap);
      grid-template-areas:
        'w1 w1 .     helmet helmet .     w2 w2'
        'w1 w1 .     helmet helmet .     w2 w2'
        'w1 w1 ring3 body   body   amulet w2 w2'
        'w1 w1 ring1 body   body   ring2 w2 w2'
        '.  gloves gloves body body boots boots .'
        '.  gloves gloves belt belt boots boots .'
        '.  life charms charms charms charms mana .'
        '.  life charms charms charms charms mana .';
    }
    .grid > div > app-item-tile,
    .empty {
      height: 100%;
    }
    .grid > div {
      min-width: 0;
      min-height: 0;
    }
    .empty {
      background: var(--surface);
      border-radius: 3px;
    }
    .charms {
      grid-area: charms;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .charms app-item-tile {
      width: var(--cell);
      height: var(--cell) !important;
    }
    .top,
    .top > div {
      display: flex;
      gap: 6px;
    }
    .top {
      flex-wrap: wrap;
      margin-bottom: 8px;
    }
    .top button {
      min-width: 32px;
      padding: 4px 8px;
      white-space: nowrap;
    }
    .all {
      margin-left: auto;
    }
    .sets button[aria-pressed='true'] {
      border-color: var(--accent);
      color: var(--accent);
    }
    h3 {
      margin: 20px 0 8px;
      font-size: 12px;
      font-weight: 600;
      color: var(--muted);
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: var(--gap);
    }
    figure {
      margin: 0;
      width: var(--cell);
    }
    figure > :first-child {
      height: var(--cell);
    }
    figcaption {
      margin-top: 2px;
      font-size: 11px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  `,
})
export class Equipment {
  protected readonly store = inject(BuildStore);
  protected readonly chosenSet = signal('I');

  private readonly bySlot = computed(() => new Map(this.store.slots()));

  /** Weapon sets with at least one item. The first set always shows, even when empty. */
  protected readonly weaponSets = computed(() =>
    WEAPON_SETS.filter((set, i) => i === 0 || set.slots.some((s) => this.bySlot().has(s))),
  );
  protected readonly weaponSet = computed(
    () => this.weaponSets().find((s) => s.label === this.chosenSet()) ?? this.weaponSets()[0],
  );

  protected readonly cells = computed(() => {
    const [w1, w2] = this.weaponSet().slots;
    return Object.entries({ [w1]: 'w1', [w2]: 'w2', ...AREAS }).map(([slot, area]) => ({
      area,
      index: this.bySlot().get(slot),
      // By slot, so switching weapon sets builds new tiles instead of reusing the old ones' state.
      key: slot,
    }));
  });

  protected readonly charms = computed(() =>
    CHARMS.map((slot) => this.bySlot().get(slot)).filter((i) => i !== undefined),
  );

  /** All coins start with the same words, so only the rest says which one it is. */
  protected shortName(name: string): string {
    return name.replace(/^Prospero's Coin - /, '');
  }

  /** Jewels, lineage gems, coins, and slots the layout has no place for, so no item is ever hidden. */
  protected readonly rows = computed(() => {
    const placed = new Set([
      ...Object.keys(AREAS),
      ...CHARMS,
      ...WEAPON_SETS.flatMap((s) => s.slots),
    ]);
    const rest = [...this.bySlot()].filter(([slot]) => !placed.has(slot));
    // In the passive tree ("Jewel 123"), or in another item ("Gloves Jewel Socket 1").
    const isJewel = (slot: string) => slot.includes('Jewel');
    const isCoin = (slot: string) => slot.startsWith("Prospero's Coin");
    const items = (title: string, belongs: (slot: string) => boolean) => ({
      title,
      indexes: rest.filter(([slot]) => belongs(slot)).map(([, i]) => i),
      gems: [],
    });
    return [
      items('Jewels', isJewel),
      { title: 'Lineage gems', indexes: [], gems: this.store.shownGems() },
      items("Prospero's Coins", isCoin),
      items('Other slots', (slot) => !isJewel(slot) && !isCoin(slot)),
    ].filter((group) => group.indexes.length || group.gems.length);
  });
}
