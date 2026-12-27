import { Component, computed, inject, signal } from '@angular/core';
import { toAppError } from './api';
import { BuildStore } from './build-store';
import { Divider } from './divider';
import { Equipment } from './equipment';
import { ItemPanel } from './item-panel';
import { Summary } from './summary';

@Component({
  selector: 'app-root',
  imports: [Divider, Equipment, ItemPanel, Summary],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly store = inject(BuildStore);
  protected readonly importing = signal(false);
  protected readonly importError = signal<string | null>(null);

  /** Keeps the saved league selectable even when the feed no longer lists it. */
  protected readonly leagueNames = computed(() => {
    const names = this.store.rates()?.leagues.map((l) => l.name) ?? [];
    const current = this.store.league();
    return current && !names.includes(current) ? [current, ...names] : names;
  });

  constructor() {
    void this.store.init();
  }

  protected async import(event: Event, code: string): Promise<void> {
    event.preventDefault();
    this.importing.set(true);
    this.importError.set(null);
    try {
      await this.store.import(code);
    } catch (e) {
      this.importError.set(toAppError(e).message);
    } finally {
      this.importing.set(false);
    }
  }
}
