import { Component, computed, inject } from '@angular/core';
import { LimitUsage } from './api';
import { BuildStore } from './build-store';
import { Clock } from './clock';
import { CurrencyIcon } from './currency-icon';
import { age, currencyAmount, divineAmount, mirrorAmount, period } from './format';

/** Total cost of the included items, and the controls for pricing them. */
@Component({
  selector: 'app-summary',
  imports: [CurrencyIcon],
  template: `
    <div class="total">
      <span class="muted">Total cost:</span>
      @if (store.summary(); as s) {
        @if (s.included === 0) {
          <strong>Nothing included</strong>
          <span class="muted">Tick the corner of an item to count it</span>
        } @else {
          @if (s.priced) {
            @if (mirrors(); as amount) {
              <strong>
                {{ amount }} <app-currency-icon of="mirror" /> = {{ divineAmount(s.total) }}
                <app-currency-icon of="divine" />
              </strong>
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
    <div class="controls">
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
        <span>{{
          r.fetchedAt ? 'Rates loaded ' + age(r.fetchedAt, now()) : 'No currency rates'
        }}</span>
        @if (r.warning) {
          <span class="error">{{ r.warning }}</span>
        }
      } @else {
        <span>Loading currency rates</span>
      }
      @if (usage(); as u) {
        <span class="usage" [title]="'Listings: ' + u.fetches">Searches: {{ u.searches }}</span>
      }
    </div>
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: 1fr auto;
      gap: 6px 24px;
      align-items: center;
      padding: 12px 20px;
      background: var(--surface);
      border-top: 1px solid var(--line);
    }
    .total {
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
    .rates {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .rates {
      grid-column: 1 / -1;
      flex-wrap: wrap;
      font-size: 12px;
    }
    .usage {
      margin-left: auto;
    }
  `,
})
export class Summary {
  protected readonly store = inject(BuildStore);
  protected readonly divineAmount = divineAmount;
  protected readonly currencyAmount = currencyAmount;
  protected readonly age = age;
  protected readonly now = inject(Clock).now;

  /** Only set when the build costs at least one mirror. */
  protected readonly mirrors = computed(() =>
    mirrorAmount(this.store.summary().total, this.store.leagueRates()?.divinePerMirror),
  );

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
