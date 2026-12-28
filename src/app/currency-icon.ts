import { Component, computed, inject, input, signal } from '@angular/core';
import { Api } from './api';

const CURRENCIES = {
  mirror: {
    name: 'Mirror of Kalandra',
    short: 'mirror',
    icon: 'https://repoe-fork.github.io/poe2/Art/2DItems/Currency/CurrencyDuplicate.png',
  },
  divine: {
    name: 'Divine Orb',
    short: 'div',
    icon: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lNb2RWYWx1ZXMiLCJzY2FsZSI6MSwicmVhbG0iOiJwb2UyIn1d/2986e220b3/CurrencyModValues.png',
  },
  exalted: {
    name: 'Exalted Orb',
    short: 'ex',
    icon: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lBZGRNb2RUb1JhcmUiLCJzY2FsZSI6MSwicmVhbG0iOiJwb2UyIn1d/ad7c366789/CurrencyAddModToRare.png',
  },
  chaos: {
    name: 'Chaos Orb',
    short: 'chaos',
    icon: 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQ3VycmVuY3kvQ3VycmVuY3lSZXJvbGxSYXJlIiwic2NhbGUiOjEsInJlYWxtIjoicG9lMiJ9XQ/c0ca392a78/CurrencyRerollRare.png',
  },
};

/** Icon of a currency, in the size of the text around it. Shows the short name if the icon cannot be loaded. */
@Component({
  selector: 'app-currency-icon',
  template: `
    @if (failed()) {
      {{ currency().short }}
    } @else {
      <img
        [src]="api.iconUrl(currency().icon)"
        [alt]="currency().name"
        [title]="currency().name"
        draggable="false"
        (error)="failed.set(true)"
      />
    }
  `,
  styles: `
    img {
      width: 1.5em;
      height: 1.5em;
      object-fit: contain;
      vertical-align: middle;
    }
  `,
})
export class CurrencyIcon {
  protected readonly api = inject(Api);
  readonly of = input.required<keyof typeof CURRENCIES>();
  protected readonly currency = computed(() => CURRENCIES[this.of()]);
  protected readonly failed = signal(false);
}
