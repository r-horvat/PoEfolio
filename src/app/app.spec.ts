import { TestBed } from '@angular/core/testing';
import { Api, UpdateProgress } from './api';
import { App } from './app';
import { BuildStore } from './build-store';

describe('App', () => {
  async function start() {
    let finish = () => {};
    let fail = (_: Error) => {};
    let report = (_: UpdateProgress) => {};
    const api = {
      onUpdateProgress: async (handler: typeof report) => void (report = handler),
      installUpdate: () =>
        new Promise<void>((resolve, reject) => {
          finish = resolve;
          fail = reject;
        }),
    };
    const store = {
      init: vi.fn(async () => {}),
      build: () => null,
      ready: () => true,
      notice: () => null,
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: Api, useValue: api },
        { provide: BuildStore, useValue: store },
      ],
    });
    const fixture = TestBed.createComponent(App);
    const element = fixture.nativeElement as HTMLElement;
    const text = async () => {
      await new Promise((r) => setTimeout(r));
      await fixture.whenStable();
      const parts = [...element.querySelectorAll('h1, label, p')].map((e) => e.textContent.trim());
      return parts.join(' ');
    };
    await text();
    return { store, text, finish, fail, report, element };
  }

  it('opens after the check for updates', async () => {
    const { store, text, finish } = await start();
    expect(await text()).toBe('PoEfolio Checking for updates');
    expect(store.init).not.toHaveBeenCalled();
    finish();
    expect(await text()).toContain('Paste a Path of Building 2 code');
    expect(store.init).toHaveBeenCalledOnce();
  });

  it('shows the progress of an update', async () => {
    const { text, report, element } = await start();
    report({ version: '1.1.0', percent: 40 });
    expect(await text()).toBe('PoEfolio Updating to version 1.1.0 40%');
    expect(element.querySelector('progress')!.value).toBe(40);
    report({ version: '1.1.0', percent: 100 });
    expect(await text()).toContain('Installing');
  });

  it('opens when the update fails', async () => {
    const { store, text, fail } = await start();
    fail(new Error('offline'));
    expect(await text()).toContain('Paste a Path of Building 2 code');
    expect(store.init).toHaveBeenCalledOnce();
  });
});
