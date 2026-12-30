import { Injectable, signal } from '@angular/core';
import { Item, Socketable } from './api';
import { LinkedGem } from './build-store';

/** What a tooltip can be about. Only one of them is set. */
export interface Shown {
  item?: Item;
  gem?: LinkedGem;
  /** A rune or similar in a socket. A jewel in a socket is an item. */
  socketable?: Socketable;
}

/** What is under the mouse, and where its tile is. */
@Injectable({ providedIn: 'root' })
export class Hovered {
  readonly current = signal<(Shown & { tile: Element }) | null>(null);

  leave(tile: Element): void {
    this.current.update((current) => (current?.tile === tile ? null : current));
  }
}
