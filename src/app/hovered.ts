import { Injectable, signal } from '@angular/core';
import { Item } from './api';
import { LinkedGem } from './build-store';

/** The item or gem under the mouse, and where its tile is. */
@Injectable({ providedIn: 'root' })
export class Hovered {
  readonly current = signal<{ item?: Item; gem?: LinkedGem; tile: Element } | null>(null);

  leave(tile: Element): void {
    this.current.update((current) => (current?.tile === tile ? null : current));
  }
}
