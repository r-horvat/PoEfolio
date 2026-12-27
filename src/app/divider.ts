import { Component, ElementRef, inject, input, output } from '@angular/core';

/** Neither side may take less than this share of the width. */
const MIN = 30;
const MAX = 100 - MIN;
const KEY_STEP = 2;

/** Separator between two panes. Drag it, or focus it and use the arrow keys. */
@Component({
  selector: 'app-divider',
  template: '',
  host: {
    role: 'separator',
    tabindex: '0',
    'aria-orientation': 'vertical',
    'aria-label': 'Resize the item panel',
    'aria-valuemin': `${MIN}`,
    'aria-valuemax': `${MAX}`,
    '[attr.aria-valuenow]': 'Math.round(value())',
    '(pointerdown)': 'start($event)',
    '(pointermove)': 'drag($event)',
    '(lostpointercapture)': 'moved.emit({ value: value(), done: true })',
    '(keydown.arrowleft)': 'step(-1)',
    '(keydown.arrowright)': 'step(1)',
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
  `,
})
export class Divider {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly Math = Math;

  /** Width of the left pane in percent. */
  readonly value = input.required<number>();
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
    const { left, width } = this.element.parentElement!.getBoundingClientRect();
    this.move(((event.clientX - left) / width) * 100, false);
  }

  protected step(direction: number): void {
    this.move(this.value() + direction * KEY_STEP, true);
  }

  private move(value: number, done: boolean): void {
    this.moved.emit({ value: Math.min(MAX, Math.max(MIN, value)), done });
  }
}
