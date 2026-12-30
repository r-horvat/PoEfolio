import { Component, inject, input, linkedSignal } from '@angular/core';
import { Api, Socketable } from './api';
import { CELL } from './item-tile';

/** What the mouseover of a rune, soul core or similar shows. */
@Component({
  selector: 'app-socketable-tooltip',
  template: `
    @let shown = socketable();
    <header>{{ shown.name }}</header>

    @if (shown.details; as details) {
      @if (details.stackSize) {
        <p>
          Stack Size: <b>1/{{ details.stackSize }}</b>
        </p>
      }
      <p>{{ details.kind }}</p>
      @if (details.limit) {
        <p>
          Limited to: <b>{{ details.limit }}</b>
        </p>
      }
      @if (details.level) {
        <hr />
        <p>
          Requires: <b>Level {{ details.level }}</b>
        </p>
      }
      <hr />
      @for (effect of details.effects; track $index) {
        @for (line of effect[1]; track $index) {
          <p class="mod">{{ $first ? effect[0] + ': ' : '' }}{{ line }}</p>
        }
      }
      <hr />
      <p>{{ details.text }}</p>
    }
    @if (shown.icon && !iconFailed()) {
      <hr />
      <img
        class="item"
        [src]="api.iconUrl(shown.icon)"
        [style.width.px]="CELL"
        [style.height.px]="CELL"
        alt=""
        (error)="iconFailed.set(true)"
      />
    }
  `,
  styleUrl: './tooltip-text.css',
  styles: `
    .mod {
      color: var(--mod);
    }
  `,
})
export class SocketableTooltip {
  protected readonly api = inject(Api);
  protected readonly CELL = CELL;
  readonly socketable = input.required<Socketable>();

  protected readonly iconFailed = linkedSignal({
    source: this.socketable,
    computation: () => false,
  });
}
