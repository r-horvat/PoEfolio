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
      builds: () => [{ id: 7, name: 'Storm', level: 90, class: 'Stormweaver' }],
      openBuild: vi.fn(async () => {}),
      renameBuild: vi.fn(async () => {}),
      deleteBuild: vi.fn(async () => {}),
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
    expect(await text()).toContain('choose Generate, then Copy');
    expect(store.init).toHaveBeenCalledOnce();
  });

  it('opens a saved build with a double click, or with the button', async () => {
    const { store, text, finish, element } = await start();
    finish();
    await text();
    const row = element.querySelector('app-saved-builds label')!;
    const button = () => element.querySelector<HTMLButtonElement>('app-saved-builds .primary')!;
    expect([...row.querySelectorAll('span')].map((s) => s.textContent)).toEqual([
      'Storm',
      'Level 90 Stormweaver',
    ]);
    expect(button().disabled).toBe(true);
    row.dispatchEvent(new Event('dblclick'));
    expect(store.openBuild).toHaveBeenCalledExactlyOnceWith(7);
    await text();
    row.querySelector('input')!.click();
    await text();
    button().click();
    expect(store.openBuild).toHaveBeenCalledTimes(2);
  });

  it('renames a saved build, and deletes it only after a question', async () => {
    // The test browser cannot show dialogs.
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    const { store, text, finish, element } = await start();
    finish();
    await text();
    const click = async (label: string) => {
      const inside = element.querySelector('dialog[open]') ?? element;
      const buttons = [...inside.querySelectorAll('button')];
      buttons.find((b) => b.textContent.trim() === label)!.click();
      await text();
    };
    element.querySelector<HTMLInputElement>('app-saved-builds label input')!.click();
    await text();

    await click('Rename');
    const name = element.querySelector<HTMLInputElement>('dialog[open] input')!;
    expect(name.value).toBe('Storm');
    name.value = 'Thunder';
    await click('Save');
    expect(store.renameBuild).toHaveBeenCalledExactlyOnceWith(7, 'Thunder');

    await click('Delete');
    expect(element.querySelector('dialog[open]')!.textContent).toContain(
      'Are you sure you want to delete this build?',
    );
    await click('No');
    expect(store.deleteBuild).not.toHaveBeenCalled();
    await click('Delete');
    await click('Yes');
    expect(store.deleteBuild).toHaveBeenCalledExactlyOnceWith(7);
    expect(element.querySelector('dialog[open]')).toBeNull();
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
    expect(await text()).toContain('choose Generate, then Copy');
    expect(store.init).toHaveBeenCalledOnce();
  });
});
