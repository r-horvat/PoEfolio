import { Component, inject, input, linkedSignal } from '@angular/core';
import { Api } from './api';
import { LinkedGem } from './build-store';
import { CELL } from './item-tile';

/** What the mouseover of a lineage gem shows. */
@Component({
  selector: 'app-gem-tooltip',
  template: `
    @let shown = gem();
    <header>{{ shown.name }}</header>

    @if (shown.supports; as skill) {
      <p class="supports">
        <span>Supports </span>
        @if (skill.icon && !failed().has(skill.icon)) {
          <img [src]="api.iconUrl(skill.icon)" alt="" (error)="fail(skill.icon)" />
        }
        <b>{{ skill.name }}</b>
      </p>
      <hr />
    }
    <p>{{ shown.tags.join(', ') }}</p>
    @if (shown.category) {
      <p>
        <span class="category">Category: </span><b>{{ shown.category }}</b>
      </p>
    }
    @if (shown.level > 1) {
      <hr />
      <p>
        Requires: <b>Level {{ shown.level }}</b>
      </p>
    }
    <hr />
    <p class="text">{{ shown.text }}</p>
    @if (shown.lines.length) {
      <hr />
      @for (line of shown.lines; track $index) {
        <p class="mod">{{ line }}</p>
      }
    }
    @if (shown.flavour) {
      <hr />
      <p class="flavour">{{ shown.flavour }}</p>
    }
    <hr />
    <p>
      Place into a Skill's Support Gem socket in the Skills Panel to apply its effects to that
      Skill. You cannot have multiple Support Gems of the same Category socketed within one Skill.
    </p>
    @if (!failed().has(shown.icon)) {
      <hr />
      <img
        class="item"
        [src]="api.iconUrl(shown.icon)"
        [style.width.px]="CELL"
        [style.height.px]="CELL"
        alt=""
        (error)="fail(shown.icon)"
      />
    }
  `,
  styleUrls: ['./tooltip-text.css', './gem-tooltip.css'],
})
export class GemTooltip {
  protected readonly api = inject(Api);
  protected readonly CELL = CELL;
  readonly gem = input.required<LinkedGem>();

  protected readonly failed = linkedSignal({
    source: this.gem,
    computation: () => new Set<string>(),
  });

  protected fail(icon: string): void {
    this.failed.update((all) => new Set(all).add(icon));
  }
}
