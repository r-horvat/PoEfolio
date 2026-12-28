import { Component, ElementRef, input, signal, viewChild } from '@angular/core';
import { toAppError } from './api';

/** Asks for the name of a build. Stays open with a message when the name cannot be used. */
@Component({
  selector: 'app-name-dialog',
  template: `
    <dialog #dialog aria-labelledby="name-title">
      <form (submit)="submit($event)">
        <h2 id="name-title">{{ heading() }}</h2>
        <input #name aria-label="Name" placeholder="Name" maxlength="80" autocomplete="off" />
        @if (error(); as message) {
          <p class="error" role="alert">{{ message }}</p>
        }
        <div class="actions">
          <button type="submit" class="primary" [disabled]="saving()">Save</button>
          <button type="button" (click)="dialog.close()">Cancel</button>
        </div>
      </form>
    </dialog>
  `,
  styles: `
    form {
      display: grid;
      gap: 12px;
    }
    input {
      padding: 7px 10px;
    }
  `,
})
export class NameDialog {
  readonly heading = input.required<string>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly name = viewChild.required<ElementRef<HTMLInputElement>>('name');
  protected readonly error = signal<string | null>(null);
  protected readonly saving = signal(false);
  private save: (name: string) => Promise<void> = async () => {};

  ask(name: string, save: (name: string) => Promise<void>): void {
    this.save = save;
    this.error.set(null);
    const input = this.name().nativeElement;
    input.value = name;
    this.dialog().nativeElement.showModal();
    input.select();
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    const name = this.name().nativeElement.value.trim();
    if (!name) {
      this.error.set('Give the build a name');
      return;
    }
    this.saving.set(true);
    try {
      await this.save(name);
      this.dialog().nativeElement.close();
    } catch (e) {
      this.error.set(toAppError(e).message);
    } finally {
      this.saving.set(false);
    }
  }
}
