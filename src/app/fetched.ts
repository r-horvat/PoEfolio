import { Component, computed, inject, input, signal } from '@angular/core';
import { Api } from './api';
import { Clock } from './clock';
import { dateTime, secondsAgo } from './format';

/** How long ago the last price was fetched. The mouseover shows the date and time. */
@Component({
  selector: 'app-fetched',
  template: `<span class="muted" [title]="date()">Fetched {{ ago() }}</span>`,
})
export class Fetched {
  private readonly clock = inject(Clock);
  /** In Unix seconds. */
  readonly at = input.required<number>();
  private readonly region = signal<string | null>(null);
  protected readonly ago = computed(() => secondsAgo(this.at(), this.clock.now()));
  protected readonly date = computed(() => dateTime(this.at(), this.region()));

  constructor() {
    inject(Api)
      .regionFormat()
      .then((region) => this.region.set(region))
      .catch((e) => console.warn('The regional format is unknown', e));
  }
}
