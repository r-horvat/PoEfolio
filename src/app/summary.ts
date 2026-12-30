import { Component, computed, inject } from '@angular/core';
import { LimitUsage, PriceBasis } from './api';
import { BuildStore } from './build-store';
import { Clock } from './clock';
import { CurrencyIcon } from './currency-icon';
import { currencyAmount, divineAmount, mirrorAmount, period } from './format';

/** Total cost of the included items, and everything that decides about their prices. */
@Component({
  selector: 'app-summary',
  imports: [CurrencyIcon],
  template: `
    <div class="total" [class.alone]="!loadout()">
      <span class="muted">Total cost:</span>
      @if (store.summary(); as s) {
        @if (s.included === 0) {
          <strong>Nothing included</strong>
        } @else {
          @if (s.priced) {
            @if (mirrors(); as amount) {
              <strong>
                {{ amount }} <app-currency-icon of="mirror" /> = {{ divineAmount(s.total) }}
                <app-currency-icon of="divine" />
              </strong>
            } @else if (inExalted(s.total); as amount) {
              <strong>{{ amount }} <app-currency-icon of="exalted" /></strong>
            } @else {
              <strong>
                {{ divineAmount(s.total) }} <app-currency-icon of="divine" />
                @if (currencyAmount(s.total, store.leagueRates()?.chaosPerDivine); as amount) {
                  = {{ amount }} <app-currency-icon of="chaos" />
                }
              </strong>
            }
          } @else {
            <strong>No prices yet</strong>
          }
          <span class="muted"
            >{{ s.included }} {{ s.included === 1 ? 'item' : 'items' }} included</span
          >
          @if (s.included > s.priced) {
            <span class="missing">{{ s.included - s.priced }} without a price</span>
          }
        }
      }
    </div>
    <div class="settings">
      <div class="rates muted">
        @if (store.leagueRates(); as r) {
          <span>
            @if (mirrors()) {
              1 <app-currency-icon of="mirror" /> = {{ divineAmount(r.divinePerMirror!) }}
              <app-currency-icon of="divine" />,
            }
            1 <app-currency-icon of="divine" />
            @if (r.chaosPerDivine) {
              = {{ r.chaosPerDivine.toFixed(1) }} <app-currency-icon of="chaos" />
            }
            = {{ currencyAmount(1, r.exaltedPerDivine) ?? '?' }} <app-currency-icon of="exalted" />
          </span>
        }
        @if (store.rates(); as r) {
          @if (r.warning) {
            <span class="error" [title]="r.warning">{{
              r.fetchedAt ? 'Rates out of date' : 'No currency rates'
            }}</span>
          }
        } @else {
          <span>Loading currency rates</span>
        }
      </div>
      <select
        class="upward"
        aria-label="League"
        [disabled]="!store.rates()"
        (change)="store.setLeague($any($event.target).value)"
      >
        @for (name of leagueNames(); track name) {
          <option [value]="name" [selected]="name === store.league()">{{ name }}</option>
        }
      </select>
      <select
        class="upward"
        aria-label="Price of an item"
        (change)="store.setPriceBasis($any($event.target).value)"
      >
        @for (basis of PRICE_BASES; track basis.value) {
          <option [value]="basis.value" [selected]="basis.value === store.priceBasis()">
            {{ basis.label }}
          </option>
        }
      </select>
    </div>
    @if (loadout(); as l) {
      <div class="loadout">
        <span class="muted">{{ l.name }}:</span>
        @if (l.included === 0) {
          <span>Nothing included</span>
        } @else {
          @if (l.priced) {
            @if (inExalted(l.total); as amount) {
              <span>{{ amount }} <app-currency-icon of="exalted" /></span>
            } @else {
              <span>{{ divineAmount(l.total) }} <app-currency-icon of="divine" /></span>
            }
          } @else {
            <span>No prices yet</span>
          }
          <span class="muted"
            >{{ l.included }} {{ l.included === 1 ? 'item' : 'items' }} included</span
          >
          @if (l.included > l.priced) {
            <span class="missing">{{ l.included - l.priced }} without a price</span>
          }
        }
      </div>
    }
    <div class="controls">
      @if (usage(); as u) {
        <span class="usage muted" [title]="'Listings: ' + u.fetches"
          >Searches: {{ u.searches }}</span
        >
      }
      @if (store.pricing()) {
        <span class="muted">{{ waitText() ?? 'Searching the trade site' }}</span>
        <button type="button" (click)="store.stop()">Stop</button>
      } @else {
        <button
          type="button"
          title="Search again for the included items that already have a price"
          [disabled]="!store.priced().length"
          (click)="store.recheck()"
        >
          Recheck
        </button>
        <button
          type="button"
          class="primary"
          title="Search for the included items without a price"
          [disabled]="!store.unpriced().length"
          (click)="store.priceIncluded()"
        >
          Check prices
        </button>
      }
    </div>
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 8px 24px;
      align-items: center;
      padding: 12px 20px;
      background: var(--surface);
      border-top: 1px solid var(--line);
    }
    .total,
    .loadout {
      display: flex;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 4px 12px;
    }
    strong {
      font-size: 22px;
    }
    .missing {
      color: var(--danger);
    }
    .controls,
    .settings,
    .rates {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .controls,
    .settings {
      grid-column: 2;
      justify-content: flex-end;
    }
    .settings {
      grid-row: 1;
    }
    .controls {
      grid-row: 2;
    }
    /* Without a loadout below it, it belongs to both rows. */
    .alone {
      grid-row: 1 / 3;
    }
    .rates {
      white-space: nowrap;
    }
    .rates,
    .usage {
      font-size: 12px;
    }
  `,
})
export class Summary {
  protected readonly store = inject(BuildStore);
  protected readonly divineAmount = divineAmount;
  protected readonly currencyAmount = currencyAmount;
  protected readonly now = inject(Clock).now;
  protected readonly PRICE_BASES: { value: PriceBasis; label: string }[] = [
    { value: 'minimum', label: 'Minimum prices' },
    { value: 'median', label: 'Median prices' },
  ];

  /** Keeps the saved league selectable even when the feed no longer lists it. */
  protected readonly leagueNames = computed(() => {
    const names = this.store.rates()?.leagues.map((l) => l.name) ?? [];
    const current = this.store.league();
    return current && !names.includes(current) ? [current, ...names] : names;
  });

  /** Only set when there are several, because otherwise it costs the same as the build. */
  protected readonly loadout = computed(() => {
    const loadouts = this.store.build()?.loadouts ?? [];
    const { name } = loadouts[this.store.loadout()] ?? {};
    return loadouts.length > 1 ? { name, ...this.store.loadoutSummary() } : null;
  });

  /** Only set when the build costs at least one mirror. */
  protected readonly mirrors = computed(() =>
    mirrorAmount(this.store.summary().total, this.store.leagueRates()?.divinePerMirror),
  );

  /** Only for totals below one Divine Orb, like the prices of single items. */
  protected inExalted(total: number): string | null {
    return total < 1 ? currencyAmount(total, this.store.leagueRates()?.exaltedPerDivine) : null;
  }

  protected readonly waitText = computed(() => {
    const until = this.store.waitingUntil();
    const seconds = until === null ? 0 : Math.ceil((until - this.now()) / 1000);
    return seconds > 0 ? `Next search in ${seconds} s` : null;
  });

  /** Requests leave the count as time passes, so it goes down without new answers. */
  protected readonly usage = computed(() => {
    const known = this.store.usage();
    if (!known?.usage.searches.length) return null;
    const passed = this.now() - known.at;
    const text = (limits: LimitUsage[]) =>
      limits
        .map(({ max, periodSecs, expiresIn }) => {
          const used = expiresIn.filter((left) => left > passed).length;
          return `${used}/${max} in ${period(periodSecs)}`;
        })
        .join(', ');
    return {
      searches: text(known.usage.searches),
      fetches: text(known.usage.fetches) || 'none yet',
    };
  });
}
