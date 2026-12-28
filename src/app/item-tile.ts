import {
  Component,
  ElementRef,
  OnDestroy,
  computed,
  inject,
  input,
  linkedSignal,
  viewChild,
} from '@angular/core';
import { Api } from './api';
import { BuildStore, Entry, mirrorsOf, priceOf } from './build-store';
import { itemPrice } from './format';
import { Hovered } from './hovered';
import { Sockets } from './sockets';

/** Pixels per inventory cell. Icons come in different resolutions, so their own size says nothing. */
export const CELL = 47;

/** One equipped item: click to open its panel, tick the corner to count it in the total. */
@Component({
  selector: 'app-item-tile',
  imports: [Sockets],
  host: { '[class]': "'rarity-' + entry().item.rarity.toLowerCase()" },
  template: `
    <button
      #tile
      type="button"
      class="tile"
      [class.selected]="store.selectedIndex() === index()"
      [class.included]="entry().included"
      [attr.aria-label]="entry().item.name"
      (click)="open(tile)"
      (mouseenter)="hover(tile)"
      (mouseleave)="hovered.leave(tile)"
    >
      @if (entry().item.icon && !iconFailed()) {
        <img
          [src]="api.iconUrl(entry().item.icon!)"
          [style.width.px]="iconSize()?.width"
          [style.height.px]="iconSize()?.height"
          alt=""
          draggable="false"
          (error)="iconFailed.set(true)"
        />
      } @else {
        <span class="placeholder">{{ placeholder() }}</span>
      }
      @if (entry().item.runes.length) {
        <app-sockets [sockets]="entry().item.runes" [thin]="entry().item.size?.[0] === 1" />
      }
      @if (badge(); as text) {
        <span class="badge" [class.no-price]="noPrice()">{{ text }}</span>
      }
    </button>
    <input
      type="checkbox"
      [checked]="entry().included"
      [attr.aria-label]="'Include ' + entry().item.name + ' in the total'"
      title="Include in the total"
      (change)="store.setIncluded(index(), $any($event.target).checked)"
    />
  `,
  styleUrl: './tile.css',
})
export class ItemTile implements OnDestroy {
  protected readonly api = inject(Api);
  protected readonly store = inject(BuildStore);
  protected readonly hovered = inject(Hovered);
  private readonly tile = viewChild.required<ElementRef<Element>>('tile');
  readonly index = input.required<number>();

  protected readonly entry = computed(() => this.store.entries()[this.index()]);
  private readonly icon = computed(() => this.entry().item.icon);
  /** Starts over with every icon, because the tile stays when another build is imported. */
  protected readonly iconFailed = linkedSignal({ source: this.icon, computation: () => false });
  protected readonly iconSize = computed(() => {
    const { size } = this.entry().item;
    return size && { width: size[0] * CELL, height: size[1] * CELL };
  });
  protected readonly placeholder = computed(() => {
    const { name, base } = this.entry().item;
    // Magic and normal items already have the base in their name.
    return base && !name.includes(base) ? `${name}\n${base}` : name;
  });
  protected readonly noPrice = computed(() => {
    const { status } = this.entry().price;
    return (
      status === 'error' ||
      (status === 'done' && priceOf(this.entry(), this.store.priceBasis()) === null)
    );
  });
  protected readonly badge = computed(() => {
    const value = priceOf(this.entry(), this.store.priceBasis());
    switch (this.entry().price.status) {
      case 'none':
        return null;
      case 'queued':
        return 'queued';
      case 'pricing':
        return 'searching';
      case 'error':
        return 'failed';
      case 'done': {
        const mirrors = mirrorsOf(this.entry(), this.store.priceBasis());
        if (mirrors) return `${mirrors} mirror`;
        return value === null ? 'no price' : itemPrice(value, this.store.leagueRates());
      }
    }
  });

  /** Opening the panel moves the tiles, so the tooltip would no longer be next to its own. */
  protected open(tile: Element): void {
    this.hovered.leave(tile);
    this.store.open(this.index());
  }

  /** A tile that is gone never reports that the mouse left it. */
  protected hover(tile: Element): void {
    // Without an entry the build was just closed, and this tile is about to go too.
    const entry: Entry | undefined = this.entry();
    if (entry) this.hovered.current.set({ item: entry.item, tile });
  }

  ngOnDestroy(): void {
    this.hovered.leave(this.tile().nativeElement);
  }
}
