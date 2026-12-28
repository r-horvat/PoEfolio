import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BuildStore } from './build-store';
import { BuildsMenu } from './builds-menu';

describe('BuildsMenu', () => {
  function show(state: { buildId: number | null; unsaved: boolean }) {
    // The test browser cannot show dialogs.
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    const store = {
      buildId: signal(state.buildId),
      unsaved: signal(state.unsaved),
      closeBuild: vi.fn(),
      saveBuild: vi.fn(async () => true),
      saveBuildAs: vi.fn(async (_: string) => {}),
    };
    TestBed.configureTestingModule({ providers: [{ provide: BuildStore, useValue: store }] });
    const fixture = TestBed.createComponent(BuildsMenu);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;
    const [menu, unsaved, naming] = ['[popover]', 'dialog', 'app-name-dialog dialog'].map((s) =>
      element.querySelector<HTMLDialogElement>(s)!,
    );
    const button = (inside: HTMLElement, text: string) =>
      [...inside.querySelectorAll('button')].find((b) => b.textContent.trim() === text)!;
    const click = async (inside: HTMLElement, text: string) => {
      button(inside, text).click();
      await new Promise((r) => setTimeout(r));
      fixture.detectChanges();
    };
    return { store, menu, unsaved, naming, button, click };
  }

  it('leaves a build without changes right away', async () => {
    const { store, menu, unsaved, click, button } = show({ buildId: null, unsaved: false });
    expect(button(menu, 'Save').disabled).toBe(true);
    await click(menu, 'New');
    expect(unsaved.open).toBe(false);
    expect(store.closeBuild).toHaveBeenCalledOnce();
  });

  it('asks before it leaves a build with changes', async () => {
    const { store, menu, unsaved, click } = show({ buildId: 1, unsaved: true });
    await click(menu, 'New');
    expect(unsaved.open).toBe(true);
    await click(unsaved, 'Cancel');
    expect(unsaved.open).toBe(false);
    expect(store.closeBuild).not.toHaveBeenCalled();

    await click(menu, 'New');
    await click(unsaved, "Don't save");
    expect(unsaved.open).toBe(false);
    expect(store.closeBuild).toHaveBeenCalledOnce();
    expect(store.saveBuild).not.toHaveBeenCalled();
    store.closeBuild.mockClear();

    await click(menu, 'New');
    store.saveBuild.mockResolvedValueOnce(false);
    await click(unsaved, 'Save');
    expect(store.closeBuild).not.toHaveBeenCalled();
    await click(menu, 'New');
    await click(unsaved, 'Save');
    expect(store.closeBuild).toHaveBeenCalledOnce();
  });

  it('saves under a name, and stays open when the name is in use', async () => {
    const { store, menu, unsaved, naming, click, button } = show({ buildId: null, unsaved: true });
    const name = naming.querySelector('input')!;
    await click(menu, 'Save as');
    await click(naming, 'Save');
    expect(naming.textContent).toContain('Give the build a name');

    name.value = ' Storm ';
    store.saveBuildAs.mockRejectedValueOnce({ kind: 'input', message: 'In use' });
    await click(naming, 'Save');
    expect(store.saveBuildAs).toHaveBeenCalledWith('Storm');
    expect([naming.open, naming.textContent!.includes('In use')]).toEqual([true, true]);
    await click(naming, 'Save');
    expect(naming.open).toBe(false);
    expect(store.closeBuild).not.toHaveBeenCalled();

    // Asked for on the way to another build.
    await click(menu, 'New');
    expect(button(unsaved, 'Save').disabled).toBe(true);
    await click(unsaved, 'Save as');
    expect([unsaved.open, naming.open, name.value]).toEqual([false, true, '']);
    name.value = 'Other';
    await click(naming, 'Save');
    expect(store.closeBuild).toHaveBeenCalledOnce();
  });
});
