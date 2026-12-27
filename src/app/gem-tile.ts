import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { Api } from './api';
import { BuildStore } from './build-store';
import { divine } from './format';
import { CELL } from './item-tile';

/** One lineage gem. It has nothing to set up, so a click anywhere counts it in the total or takes it out. */
@Component({
  selector: 'app-gem-tile',
  host: { class: 'rarity-gem' },
  template: `
    @let gem = entry().gem;
    <button
      type="button"
      class="tile"
      [class.included]="entry().included"
      [title]="gem.name"
      (click)="store.setGemIncluded(index(), !entry().included)"
    >
      @if (!iconFailed()) {
        <img
          [src]="api.iconUrl(gem.icon)"
          [style.width.px]="CELL"
          [style.height.px]="CELL"
          alt=""
          draggable="false"
          (error)="iconFailed.set(true)"
        />
      } @else {
        <span class="placeholder">{{ gem.name }}</span>
      }
      @if (gem.count > 1) {
        <span class="count">×{{ gem.count }}</span>
      }
      @if (store.rates()) {
        <span class="badge" [class.no-price]="price() === null">{{
          price() === null ? 'no price' : divine(price()!)
        }}</span>
      }
    </button>
    <input
      type="checkbox"
      [checked]="entry().included"
      [attr.aria-label]="'Include ' + gem.name + ' in the total'"
      title="Include in the total"
      (change)="store.setGemIncluded(index(), $any($event.target).checked)"
    />
  `,
  styleUrl: './tile.css',
})
export class GemTile {
  protected readonly api = inject(Api);
  protected readonly store = inject(BuildStore);
  protected readonly divine = divine;
  protected readonly CELL = CELL;
  readonly index = input.required<number>();

  protected readonly entry = computed(() => this.store.gems()[this.index()]);
  /** Of all copies together. */
  protected readonly price = computed(() => this.store.gemPrices()[this.index()]);
  private readonly icon = computed(() => this.entry().gem.icon);
  protected readonly iconFailed = linkedSignal({ source: this.icon, computation: () => false });
}
