import { Component, ElementRef, inject, viewChild } from '@angular/core';
import { BuildStore } from './build-store';
import { NameDialog } from './name-dialog';

/** Saves the open build, or makes room for another one. */
@Component({
  selector: 'app-builds-menu',
  imports: [NameDialog],
  template: `
    <button type="button" class="opener" popovertarget="builds-menu">
      Build <span aria-hidden="true">▾</span>
    </button>
    <div id="builds-menu" popover>
      <button
        type="button"
        popovertarget="builds-menu"
        popovertargetaction="hide"
        (click)="importNew()"
      >
        New
      </button>
      <button
        type="button"
        popovertarget="builds-menu"
        popovertargetaction="hide"
        [disabled]="store.buildId() === null"
        (click)="store.saveBuild()"
      >
        Save
      </button>
      <button
        type="button"
        popovertarget="builds-menu"
        popovertargetaction="hide"
        (click)="askName(false)"
      >
        Save as
      </button>
    </div>

    <dialog #unsaved aria-labelledby="unsaved-title">
      <h2 id="unsaved-title">Unsaved changes</h2>
      <p>Save this build before you import another one?</p>
      <div class="actions">
        <button
          type="button"
          class="primary"
          [disabled]="store.buildId() === null"
          (click)="saveAndLeave()"
        >
          Save
        </button>
        <button type="button" (click)="unsaved.close(); askName(true)">Save as</button>
        <button type="button" (click)="unsaved.close(); store.closeBuild()">Don't save</button>
        <button type="button" (click)="unsaved.close()">Cancel</button>
      </div>
    </dialog>

    <app-name-dialog heading="Save build as" />
  `,
  styles: `
    .opener {
      anchor-name: --builds;
    }
    [popover] {
      position-anchor: --builds;
      position-area: block-end span-inline-start;
      inset: auto;
      min-width: 150px;
      margin: 4px 0;
      padding: 4px;
      color: inherit;
      background: var(--surface-2);
      border: 1px solid var(--line);
      border-radius: 4px;
      box-shadow: 0 6px 20px rgb(0 0 0 / 0.5);
    }
    [popover] button {
      display: block;
      width: 100%;
      text-align: left;
      border-color: transparent;
    }
    [popover] button:hover:not(:disabled) {
      background: var(--line);
    }
  `,
})
export class BuildsMenu {
  protected readonly store = inject(BuildStore);
  private readonly unsaved = viewChild.required<ElementRef<HTMLDialogElement>>('unsaved');
  private readonly naming = viewChild.required(NameDialog);

  protected importNew(): void {
    if (this.store.unsaved()) this.unsaved().nativeElement.showModal();
    else this.store.closeBuild();
  }

  protected async saveAndLeave(): Promise<void> {
    const saved = await this.store.saveBuild();
    this.unsaved().nativeElement.close();
    if (saved) this.store.closeBuild();
  }

  /** After that, the import the user asked for can go on. */
  protected askName(leaving: boolean): void {
    this.naming().ask('', async (name) => {
      await this.store.saveBuildAs(name);
      if (leaving) this.store.closeBuild();
    });
  }
}
