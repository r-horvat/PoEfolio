import { WritableSignal, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Api, Rates, Usage } from './api';
import { BuildStore } from './build-store';
import { Summary } from './summary';

describe('Summary', () => {
  const text = (element: HTMLElement) => element.textContent?.replace(/\s+/g, ' ').trim();

  function show(total = 1.5, loadouts = ['Default']) {
    const store = {
      summary: signal({ included: 2, priced: 2, total }),
      leagueRates: signal({
        name: 'L',
        exaltedPerDivine: 300,
        chaosPerDivine: 20,
        divinePerMirror: 2666,
      }),
      rates: signal<Rates | null>(null),
      pricing: signal(false),
      unpriced: signal([]),
      priced: signal([]),
      build: signal({ loadouts: loadouts.map((name) => ({ name })) }),
      loadout: signal(0),
      loadoutSummary: signal({ included: 3, priced: 1, total: 12 }),
      league: signal('Old'),
      fetchedAt: signal(null),
      priceBasis: signal('minimum'),
      waitingUntil: signal(null),
      usage: signal(null) as WritableSignal<{ at: number; usage: Usage } | null>,
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: BuildStore, useValue: store },
        { provide: Api, useValue: { iconUrl: () => 'data:,' } },
      ],
    });
    const fixture = TestBed.createComponent(Summary);
    fixture.detectChanges();
    return { fixture, store, element: fixture.nativeElement as HTMLElement };
  }

  it('shows how much of the request limits is used, without requests that expired', () => {
    const { fixture, store, element } = show();
    expect(element.querySelector('.usage')).toBeNull();
    const usage = {
      searches: [
        { max: 5, periodSecs: 10, expiresIn: [1000, 9000] },
        { max: 30, periodSecs: 300, expiresIn: [1000, 9000, 200_000] },
      ],
      fetches: [{ max: 1000, periodSecs: 21600, expiresIn: [] }],
    };
    store.usage.set({ at: Date.now() - 5000, usage });
    fixture.detectChanges();
    const line = element.querySelector<HTMLElement>('.usage')!;
    expect(text(line)).toBe('Searches: 1/5 in 10 s, 2/30 in 5 min');
    expect(line.title).toBe('Listings: 0/1000 in 6 h');
  });

  it('shows amounts with currency icons', () => {
    const { element } = show();
    const icons = [...element.querySelectorAll('img')].map((i) => i.alt);
    expect(icons).toEqual(['Divine Orb', 'Chaos Orb', 'Divine Orb', 'Chaos Orb', 'Exalted Orb']);
    expect(text(element.querySelector('.total')!)).toBe('Total cost: 1.5 = 30 2 items included');
  });

  it('shows a build in mirrors when it costs at least one', () => {
    const { element } = show(3431.4);
    const read = (selector: string) => {
      const copy = element.querySelector(selector)!.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('img').forEach((i) => i.replaceWith(i.alt));
      return text(copy);
    };
    expect(read('strong')).toBe('1.29 Mirror of Kalandra = 3,431 Divine Orb');
    expect(read('.total')).not.toContain('Chaos');
    expect(read('.rates span')).toBe(
      '1 Mirror of Kalandra = 2,666 Divine Orb, 1 Divine Orb = 20.0 Chaos Orb = 300 Exalted Orb',
    );
  });

  it('shows the cost of the open loadout only if there are several', () => {
    expect(show().element.querySelector('.loadout')).toBeNull();
    TestBed.resetTestingModule();
    const { element } = show(1.5, ['Level 20', 'Level 50']);
    expect(text(element.querySelector('.loadout')!)).toBe(
      'Level 20:12 3 items included2 without a price',
    );
  });

  it('shows totals below one divine in exalted', () => {
    const { element } = show(0.5, ['Level 20', 'Level 50']);
    const total = element.querySelector('.total strong')!;
    expect([text(total as HTMLElement), total.querySelectorAll('img').length]).toEqual(['150', 1]);
    expect(total.querySelector('img')!.alt).toBe('Exalted Orb');
    // The loadout costs 12 divine here.
    expect(element.querySelector<HTMLImageElement>('.loadout img')!.alt).toBe('Divine Orb');
  });

  it('says only when the rates are old', () => {
    const { fixture, store, element } = show();
    const rates = () => element.querySelector('.rates')!;
    store.rates.set({ fetchedAt: 1, leagues: [], warning: null });
    fixture.detectChanges();
    expect(rates().children.length).toBe(1);
    store.rates.set({ fetchedAt: 1, leagues: [], warning: 'Offline' });
    fixture.detectChanges();
    const warning = rates().querySelector<HTMLElement>('.error')!;
    expect([warning.textContent, warning.title]).toEqual(['Rates out of date', 'Offline']);
  });

  it('falls back to names when icons cannot be loaded', () => {
    const { fixture, element } = show();
    element.querySelectorAll('img').forEach((i) => i.dispatchEvent(new Event('error')));
    fixture.detectChanges();
    expect(text(element.querySelector('.rates span')!)).toBe('1 div = 20.0 chaos = 300 ex');
  });
});
