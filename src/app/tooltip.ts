import { Component, ElementRef, afterRenderEffect, inject } from '@angular/core';
import { GemTooltip } from './gem-tooltip';
import { Hovered } from './hovered';
import { ItemTooltip } from './item-tooltip';
import { SocketableTooltip } from './socketable-tooltip';

/** Pixels between the tooltip and its tile, and the edge of the window. */
const GAP = 8;

/** Shows the hovered item, gem or rune like the game does. There is one for the whole window. */
@Component({
  selector: 'app-tooltip',
  imports: [GemTooltip, ItemTooltip, SocketableTooltip],
  host: { 'aria-hidden': 'true' },
  template: `
    @if (hovered.current(); as current) {
      @if (current.item; as item) {
        <div class="tooltip" [class]="'rarity-' + item.rarity.toLowerCase()">
          <app-item-tooltip [item]="item" />
        </div>
      } @else if (current.gem; as gem) {
        <div class="tooltip rarity-gem"><app-gem-tooltip [gem]="gem" /></div>
      } @else if (current.socketable; as socketable) {
        <div class="tooltip rarity-socketable">
          <app-socketable-tooltip [socketable]="socketable" />
        </div>
      }
    }
  `,
  styleUrl: './tooltip.css',
})
export class Tooltip {
  protected readonly hovered = inject(Hovered);

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    afterRenderEffect(() => {
      const current = this.hovered.current();
      const tooltip = host.querySelector<HTMLElement>('.tooltip');
      if (!current || !tooltip) return;
      const tile = current.tile.getBoundingClientRect();
      const { width, height } = tooltip.getBoundingClientRect();
      const right = tile.right + GAP;
      const left = tile.left - GAP - width;
      // Next to the tile, so it stays visible. Without enough room on either side, as far right as possible.
      const fits = right + width <= innerWidth - GAP || left < GAP;
      const x = fits ? Math.min(right, innerWidth - GAP - width) : left;
      const y = Math.min(tile.top + (tile.height - height) / 2, innerHeight - GAP - height);
      tooltip.style.translate = `${Math.round(Math.max(GAP, x))}px ${Math.round(Math.max(GAP, y))}px`;
    });
  }
}
