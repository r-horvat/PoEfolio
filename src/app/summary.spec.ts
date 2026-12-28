import { WritableSignal, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Api, Usage } from './api';
import { BuildStore } from './build-store';
import { Summary } from './summary';

describe('Summary', () => {
  const text = (element: HTMLElement) => element.textContent?.replace(/\s+/g, ' ').trim();

  function show(total = 1.5) {
    const store = {
      summary: signal({ included: 2, priced: 2, total }),
      leagueRates: signal({
        name: 'L',
        exaltedPerDivine: 300,
        chaosPerDivine: 20,
        divinePerMirror: 2666,
      }),
      rates: signal(null),
      pricing: signal(false),
      unpriced: signal([]),
      priced: signal([]),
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

  it('falls back to names when icons cannot be loaded', () => {
    const { fixture, element } = show();
    element.querySelectorAll('img').forEach((i) => i.dispatchEvent(new Event('error')));
    fixture.detectChanges();
    expect(text(element.querySelector('.rates span')!)).toBe('1 div = 20.0 chaos = 300 ex');
  });
});
