import { Component, computed, inject, signal } from '@angular/core';
import { Api, PriceBasis, UpdateProgress, toAppError } from './api';
import { BuildStore } from './build-store';
import { Divider } from './divider';
import { Equipment } from './equipment';
import { ItemPanel } from './item-panel';
import { Summary } from './summary';
import { Tooltip } from './tooltip';

@Component({
  selector: 'app-root',
  imports: [Divider, Equipment, ItemPanel, Summary, Tooltip],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  private readonly api = inject(Api);
  protected readonly store = inject(BuildStore);
  protected readonly PRICE_BASES: { value: PriceBasis; label: string }[] = [
    { value: 'minimum', label: 'Minimum prices' },
    { value: 'median', label: 'Median prices' },
  ];
  protected readonly checkingForUpdate = signal(true);
  protected readonly update = signal<UpdateProgress | null>(null);
  protected readonly importing = signal(false);
  protected readonly importError = signal<string | null>(null);

  /** Keeps the saved league selectable even when the feed no longer lists it. */
  protected readonly leagueNames = computed(() => {
    const names = this.store.rates()?.leagues.map((l) => l.name) ?? [];
    const current = this.store.league();
    return current && !names.includes(current) ? [current, ...names] : names;
  });

  constructor() {
    void this.start();
  }

  /** The newest version comes first. Without a connection to it, the installed one has to do. */
  private async start(): Promise<void> {
    try {
      await this.api.onUpdateProgress((progress) => this.update.set(progress));
      await this.api.installUpdate();
    } catch (e) {
      console.warn('The update failed', e);
    }
    this.checkingForUpdate.set(false);
    await this.store.init();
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
