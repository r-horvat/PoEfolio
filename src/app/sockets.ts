import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { Api } from './api';
import { Shown } from './hovered';

/** The sockets of an item with what is in them, drawn over its icon in the same places as in the game. */
@Component({
  selector: 'app-sockets',
  // The names of socketables would only make the tile's own name harder to find.
  host: { 'aria-hidden': 'true', '[style.--rows]': 'rows()' },
  template: `
    @for (socket of placed(); track $index) {
      <span
        class="socket"
        [class.filled]="socket.content"
        [style.grid-column]="socket.column"
        [style.grid-row]="socket.row"
        (mouseenter)="socket.content && entered.emit(socket.content)"
        (mouseleave)="socket.content && left.emit()"
      >
        @if (socket.icon; as icon) {
          @if (!failed().has(icon)) {
            <img [src]="api.iconUrl(icon)" alt="" draggable="false" (error)="fail(icon)" />
          }
        }
      </span>
    }
  `,
  styles: `
    :host {
      position: absolute;
      inset: 0;
      container-type: size;
      display: grid;
      place-content: center;
      /* Clicks belong to the item, and so does the tooltip next to the filled sockets. */
      pointer-events: none;
    }
    .socket {
      /* Shrinks with the tile, so that all rows and two columns fit. */
      --size: min(40px, 31cqw, 80cqh / var(--rows));
      width: var(--size);
      height: var(--size);
      margin: calc(var(--size) * 0.12);
      padding: calc(var(--size) * 0.1);
      display: grid;
      border-radius: 50%;
      background:
        radial-gradient(circle at 50% 65%, #1b1512, #060505 70%) content-box,
        linear-gradient(150deg, #8a7763, #4a3c31 45%, #2a211b) border-box;
      box-shadow:
        0 0 0 1px #0b0908,
        0 1px 4px 1px #000000a6;
      overflow: hidden;
    }
    .filled {
      pointer-events: auto;
      background:
        radial-gradient(circle, #6f7f8a, #26323a 75%) content-box,
        linear-gradient(150deg, #8a7763, #4a3c31 45%, #2a211b) border-box;
    }
    .filled:has(img) {
      background:
        radial-gradient(circle, #1d2a33, #0a0f13) content-box,
        linear-gradient(150deg, #8a7763, #4a3c31 45%, #2a211b) border-box;
    }
    img {
      width: 100%;
      height: 100%;
      min-width: 0;
      min-height: 0;
      object-fit: contain;
      border-radius: 50%;
    }
  `,
})
export class Sockets {
  protected readonly api = inject(Api);
  /** Null for empty ones. */
  readonly sockets = input.required<(Shown | null)[]>();
  /** For items that are one inventory cell wide. */
  readonly thin = input(false);
  /** The mouse is over a filled socket. */
  readonly entered = output<Shown>();
  readonly left = output<void>();

  protected readonly placed = computed(() =>
    this.sockets().map((content, i) => ({
      content,
      icon: (content?.item ?? content?.socketable)?.icon,
      ...this.place(i),
    })),
  );
  protected readonly rows = computed(() => Math.max(...this.placed().map((s) => s.row)));
  protected readonly failed = linkedSignal({
    source: this.sockets,
    computation: () => new Set<string>(),
  });

  protected fail(icon: string): void {
    this.failed.update((all) => new Set(all).add(icon));
  }

  /** The game goes right in the first row, back left in the second, and so on. */
  private place(index: number): { column: number; row: number } {
    if (this.thin()) return { column: 1, row: index + 1 };
    const row = Math.floor(index / 2);
    const position = index % 2;
    return { column: (row % 2 ? 1 - position : position) + 1, row: row + 1 };
  }
}
