import { Component, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { BuildStore } from './build-store';
import { NameDialog } from './name-dialog';

/** The user's saved builds, to open, rename or delete. A double click opens one too. */
@Component({
  selector: 'app-saved-builds',
  imports: [NameDialog],
  template: `
    <form (submit)="open($event)">
      <fieldset>
        <legend class="muted">Saved builds</legend>
        @for (b of store.builds(); track b.id) {
          <label (dblclick)="opened.emit(b.id)">
            <input
              type="radio"
              name="build"
              [checked]="b.id === selected()"
              (change)="selected.set(b.id)"
            />
            <span class="name">{{ b.name }}</span>
            <span class="muted">Level {{ b.level }} {{ b.class }}</span>
          </label>
        }
      </fieldset>
      <div class="buttons">
        <button type="submit" class="primary" [disabled]="busy() || !build()">Open</button>
        <button type="button" [disabled]="busy() || !build()" (click)="rename()">Rename</button>
        <button type="button" [disabled]="busy() || !build()" (click)="deleting.showModal()">
          Delete
        </button>
      </div>
    </form>

    <app-name-dialog heading="Rename build" />

    <dialog #deleting aria-labelledby="delete-title">
      <h2 id="delete-title">{{ build()?.name }}</h2>
      <p>Are you sure you want to delete this build?</p>
      <div class="actions">
        <button type="button" (click)="deleting.close(); delete()">Yes</button>
        <button type="button" autofocus (click)="deleting.close()">No</button>
      </div>
    </dialog>
  `,
  styles: `
    form {
      display: grid;
      gap: 12px;
      margin-top: 12px;
    }
    fieldset {
      min-width: 0;
      max-height: 260px;
      margin: 0;
      padding: 0;
      overflow-y: auto;
      border: 1px solid var(--line);
      border-radius: 4px;
      background: var(--surface);
    }
    /* Out of the border, so that it scrolls with nothing and looks like a heading. */
    legend {
      float: left;
      width: 100%;
      padding: 6px 12px;
      font-size: 12px;
      border-bottom: 1px solid var(--line);
    }
    label {
      /* Keeps the hidden inputs inside the scrolling list. */
      position: relative;
      clear: both;
      display: flex;
      justify-content: space-between;
      gap: 16px;
      padding: 7px 12px;
      cursor: pointer;
      user-select: none;
    }
    label:hover {
      background: var(--surface-2);
    }
    label:has(:checked) {
      background: color-mix(in srgb, var(--accent) 22%, var(--surface));
    }
    label:has(:focus-visible) {
      outline: 2px solid var(--accent);
      outline-offset: -2px;
    }
    /* The whole row shows the selection. The arrow keys still work. */
    input {
      position: absolute;
      opacity: 0;
      pointer-events: none;
    }
    .name {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .name + span {
      flex: none;
    }
    .buttons {
      display: flex;
      gap: 8px;
    }
  `,
})
export class SavedBuilds {
  protected readonly store = inject(BuildStore);
  readonly busy = input(false);
  readonly opened = output<number>();
  protected readonly selected = signal<number | null>(null);
  protected readonly build = computed(() =>
    this.store.builds().find((b) => b.id === this.selected()),
  );
  private readonly naming = viewChild.required(NameDialog);

  protected open(event: Event): void {
    event.preventDefault();
    const build = this.build();
    if (build) this.opened.emit(build.id);
  }

  protected rename(): void {
    const build = this.build();
    if (build) this.naming().ask(build.name, (name) => this.store.renameBuild(build.id, name));
  }

  protected delete(): void {
    const build = this.build();
    if (build) void this.store.deleteBuild(build.id);
  }
}
