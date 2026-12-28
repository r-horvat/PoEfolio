import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Api } from './api';
import { BuildStore } from './build-store';
import { GemTile } from './gem-tile';

describe('GemTile', () => {
  function show(count: number, price: number | null, rates: object | null = {}) {
    const store = {
      gems: signal([
        { gem: { id: 'siege', name: "Vorana's Siege", icon: 'i', count }, included: false },
      ]),
      gemPrices: signal([price]),
      rates: signal(rates),
      leagueRates: signal(null),
      setGemIncluded: vi.fn(),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: BuildStore, useValue: store },
        { provide: Api, useValue: { iconUrl: () => 'data:,' } },
      ],
    });
    const fixture = TestBed.createComponent(GemTile);
    fixture.componentRef.setInput('index', 0);
    fixture.detectChanges();
    return { store, element: fixture.nativeElement as HTMLElement };
  }

  it('shows its price without being opened, and is included with a click', () => {
    const { store, element } = show(1, 35.56);
    expect(element.querySelector('.badge')!.textContent).toBe('35.6 div');
    expect(element.querySelector('.count')).toBeNull();
    element.querySelector('button')!.click();
    expect(store.setGemIncluded).toHaveBeenCalledWith(0, true);
  });

  it('shows how many copies the price is for', () => {
    expect(show(2, 71).element.querySelector('.count')!.textContent).toBe('×2');
  });

  it.each([
    [{}, 'no price'],
    [null, undefined],
  ])('without a price and with rates %o it says %s', (rates, text) => {
    expect(show(1, null, rates).element.querySelector('.badge')?.textContent).toBe(text);
  });
});
