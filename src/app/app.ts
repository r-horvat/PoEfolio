import { Component, computed, inject, signal } from '@angular/core';
import { Api, PriceBasis, UpdateProgress, toAppError } from './api';
import { BuildStore } from './build-store';
import { BuildsMenu } from './builds-menu';
import { Divider } from './divider';
import { Equipment } from './equipment';
import { Fetched } from './fetched';
import { ItemPanel } from './item-panel';
import { SavedBuilds } from './saved-builds';
import { Summary } from './summary';
import { Tooltip } from './tooltip';

@Component({
  selector: 'app-root',
  imports: [BuildsMenu, Divider, Equipment, Fetched, ItemPanel, SavedBuilds, Summary, Tooltip],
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

  protected import(event: Event, code: string): Promise<void> {
    event.preventDefault();
    return this.load(() => this.store.import(code));
  }

  protected open(id: number): Promise<void> {
    return this.load(() => this.store.openBuild(id));
  }

  private async load(action: () => Promise<void>): Promise<void> {
    // A double click can come while the build is already loading.
    if (this.importing()) return;
    this.importing.set(true);
    this.importError.set(null);
    try {
      await action();
    } catch (e) {
      this.importError.set(toAppError(e).message);
    } finally {
      this.importing.set(false);
    }
  }
}
