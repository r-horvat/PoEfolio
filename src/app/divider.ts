import { Component, ElementRef, booleanAttribute, inject, input, output } from '@angular/core';

const KEY_STEP = 2;

/** Separator between two panes. Drag it, or focus it and use the arrow keys. */
@Component({
  selector: 'app-divider',
  template: '',
  host: {
    role: 'separator',
    tabindex: '0',
    '[class.horizontal]': 'horizontal()',
    '[attr.aria-orientation]': "horizontal() ? 'horizontal' : 'vertical'",
    '[attr.aria-label]': 'label()',
    '[attr.aria-valuemin]': 'min()',
    '[attr.aria-valuemax]': 'max()',
    '[attr.aria-valuenow]': 'Math.round(value())',
    '(pointerdown)': 'start($event)',
    '(pointermove)': 'drag($event)',
    '(lostpointercapture)': 'moved.emit({ value: value(), done: true })',
    '(keydown.arrowleft)': 'step(-1, false)',
    '(keydown.arrowright)': 'step(1, false)',
    '(keydown.arrowup)': 'step(-1, true)',
    '(keydown.arrowdown)': 'step(1, true)',
  },
  styles: `
    :host {
      z-index: 1;
      flex: 0 0 9px;
      /* Easier to grab than the visible line, without taking up space. */
      margin: 0 -4px 0 -5px;
      cursor: col-resize;
      touch-action: none;
    }
    :host(:hover),
    :host(:active) {
      background: linear-gradient(var(--accent), var(--accent)) center / 3px 100% no-repeat;
    }
    :host(.horizontal) {
      margin: -5px 0 -4px;
      cursor: row-resize;
    }
    :host(.horizontal:hover),
    :host(.horizontal:active) {
      background-size: 100% 3px;
    }
  `,
})
export class Divider {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly Math = Math;

  /** Between two panes on top of each other instead of side by side. */
  readonly horizontal = input(false, { transform: booleanAttribute });
  readonly label = input.required<string>();
  /** Size of the left or upper pane in percent. */
  readonly value = input.required<number>();
  readonly min = input.required<number>();
  readonly max = input.required<number>();
  /** `done` is false while the separator is still being dragged. */
  readonly moved = output<{ value: number; done: boolean }>();

  protected start(event: PointerEvent): void {
    if (event.button !== 0) return;
    // Otherwise dragging would select text.
    event.preventDefault();
    this.element.setPointerCapture(event.pointerId);
  }

  protected drag(event: PointerEvent): void {
    if (!this.element.hasPointerCapture(event.pointerId)) return;
    const { left, width, top, height } = this.element.parentElement!.getBoundingClientRect();
    const share = this.horizontal()
      ? (event.clientY - top) / height
      : (event.clientX - left) / width;
    this.move(share * 100, false);
  }

  /** Only the arrow keys that point to one of its panes move it. */
  protected step(direction: number, vertically: boolean): void {
    if (vertically === this.horizontal()) this.move(this.value() + direction * KEY_STEP, true);
  }

  private move(value: number, done: boolean): void {
    this.moved.emit({ value: Math.min(this.max(), Math.max(this.min(), value)), done });
  }
}
