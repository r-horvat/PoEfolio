import { WritableSignal, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Api, Usage } from './api';
import { BuildStore } from './build-store';
import { Summary } from './summary';

describe('Summary', () => {
  const text = (element: HTMLElement) => element.textContent?.replace(/\s+/g, ' ').trim();

  function show() {
    const store = {
      summary: signal({ included: 2, priced: 2, total: 1.5 }),
      leagueRates: signal({ name: 'L', exaltedPerDivine: 300, chaosPerDivine: 20 }),
      rates: signal(null),
      pricing: signal(false),
      unpriced: signal([]),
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
    expect(icons).toEqual(['Divine Orb', 'Exalted Orb', 'Divine Orb', 'Chaos Orb', 'Exalted Orb']);
    expect(text(element.querySelector('.total')!)).toContain('1.5 about 450 2 items included');
  });

  it('falls back to names when icons cannot be loaded', () => {
    const { fixture, element } = show();
    element.querySelectorAll('img').forEach((i) => i.dispatchEvent(new Event('error')));
    fixture.detectChanges();
    expect(text(element.querySelector('.rates span')!)).toBe('1 div = 20.0 chaos = 300 ex');
  });
});
