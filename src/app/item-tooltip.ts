import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { Api, Defence, Item, TooltipLine } from './api';
import { categoryName } from './format';
import { CELL } from './item-tile';

const DEFENCES: Record<Defence, string> = {
  armour: 'Armour',
  evasion: 'Evasion Rating',
  energyShield: 'Energy Shield',
  runicWard: 'Runic Ward',
};
const DAMAGE = ['physical', 'fire', 'cold', 'lightning', 'chaos'] as const;
/** Every box holds the lines of one source. */
const BOXES: TooltipLine['kind'][][] = [['rune'], ['corruption', 'anointment'], ['implicit']];
const EXPLICIT: TooltipLine['kind'][] = ['explicit', 'fractured', 'desecrated', 'crafted'];

/** What the mouseover of an item shows. Everything in it is also in the item's panel. */
@Component({
  selector: 'app-item-tooltip',
  template: `
    @let shown = item();
    <header>
      <div>{{ shown.name }}</div>
      @if (shown.base && !shown.name.includes(shown.base)) {
        <div>{{ shown.base }}</div>
      }
    </header>

    @if (shown.category) {
      <p>{{ categoryName(shown.category) }}</p>
    }
    @if (shown.quality) {
      <p>
        Quality: <b class="changed">+{{ shown.quality }}%</b>
      </p>
    }
    @for (fact of shown.tooltip.facts; track fact[0]) {
      <p>
        {{ fact[0] }}: <b>{{ fact[1] }}</b>
      </p>
    }
    @for (defence of shown.tooltip.defences; track defence[0]) {
      <p>
        {{ DEFENCES[defence[0]] }}: <b class="changed">{{ defence[1] }}</b>
      </p>
    }
    @if (shown.tooltip.weapon; as weapon) {
      @for (hit of damage(); track hit.type) {
        <p class="damage">
          {{ hit.type }} Damage: <b [class]="hit.type">{{ hit.range }}</b>
        </p>
      }
      <p>
        Critical Hit Chance: <b>{{ weapon.crit.toFixed(2) }}%</b>
      </p>
      <p>
        Attacks per Second: <b>{{ weapon.speed.toFixed(2) }}</b>
      </p>
    }
    @if (shown.itemLevel) {
      <p>
        Item Level: <b>{{ shown.itemLevel }}</b>
      </p>
    }

    @if (requirements(); as needed) {
      <hr />
      <p>
        Requires: <b>{{ needed }}</b>
      </p>
    }

    @for (part of parts(); track $index) {
      <hr />
      @for (box of part; track $index) {
        <div class="box" [class.plain]="box[0].kind === 'skill'">
          @for (line of box; track $index) {
            <div class="line" [class]="line.kind">
              <span class="source" [class]="line.affix ?? ''">
                {{ label(line) }}
                @if (line.rolls.length) {
                  <span class="rolls">
                    @for (roll of line.rolls; track $index) {
                      <i [class.perfect]="roll === 1" [style.--roll.%]="roll * 100"></i>
                    }
                  </span>
                }
              </span>
              <span>{{ line.text }}</span>
              <span class="icon">
                @if (line.icon && !failed().has(line.icon)) {
                  <img [src]="api.iconUrl(line.icon)" alt="" (error)="fail(line.icon)" />
                }
              </span>
            </div>
          }
        </div>
      }
    }
    @if (shown.corrupted) {
      <p class="corrupted">{{ shown.twiceCorrupted ? 'Twice Corrupted' : 'Corrupted' }}</p>
    }
    @if (shown.mirrored) {
      <p class="changed">Mirrored</p>
    }
    @if (shown.sanctified) {
      <p class="changed">Sanctified</p>
    }

    @if (dps(); as dps) {
      <hr />
      <p>
        DPS: <b>{{ dps.total }}</b><span> (</span>
        @for (part of dps.parts; track part.unit) {
          <span>{{ $first ? '' : ' / ' }}</span>
          <span [class]="part.type">{{ part.value }}{{ part.unit }}</span>
        }
        <span>)</span>
      </p>
      <div class="shares">
        @for (part of dps.parts; track part.unit) {
          <i [class]="part.type" [style.flex-grow]="part.value"></i>
        }
      </div>
    }
    @if (shown.tooltip.flavour) {
      <hr />
      <p class="flavour">{{ shown.tooltip.flavour }}</p>
    }
    @if (shown.icon && !failed().has(shown.icon)) {
      <hr />
      <img
        class="item"
        [src]="api.iconUrl(shown.icon)"
        [style.width.px]="shown.size && shown.size[0] * CELL"
        [style.height.px]="shown.size && shown.size[1] * CELL"
        alt=""
        (error)="fail(shown.icon)"
      />
    }
  `,
  styleUrls: ['./tooltip-text.css', './item-tooltip.css'],
})
export class ItemTooltip {
  protected readonly api = inject(Api);
  protected readonly categoryName = categoryName;
  protected readonly DEFENCES = DEFENCES;
  protected readonly CELL = CELL;

  readonly item = input.required<Item>();

  protected readonly failed = linkedSignal({
    source: this.item,
    computation: () => new Set<string>(),
  });

  protected readonly damage = computed(() => {
    const damage = this.item().tooltip.weapon?.damage;
    return DAMAGE.flatMap((type) => {
      const [low, high] = damage?.[type] ?? [0, 0];
      return high > 0 ? [{ type, range: `${low}-${high}` }] : [];
    });
  });

  protected readonly dps = computed(() => {
    const weapon = this.item().tooltip.weapon;
    if (!weapon) return null;
    const { fire, cold, lightning } = weapon.damage;
    const strongest = Math.max(fire[1], cold[1], lightning[1]);
    const elemental =
      strongest === lightning[1] ? 'lightning' : strongest === fire[1] ? 'fire' : 'cold';
    const parts = [
      { type: 'physical-dps', unit: 'p', value: Math.round(weapon.physicalDps) },
      { type: elemental, unit: 'e', value: Math.round(weapon.elementalDps) },
      { type: 'chaos', unit: 'c', value: Math.round(weapon.chaosDps) },
    ].filter((part) => part.value > 0);
    const total = Math.round(weapon.physicalDps + weapon.elementalDps + weapon.chaosDps);
    return total > 0 ? { total, parts } : null;
  });

  protected readonly requirements = computed(() => {
    const tooltip = this.item().tooltip;
    const attributes = tooltip.attributes.map((value, i) =>
      value ? `${value} ${['Str', 'Dex', 'Int'][i]}` : '',
    );
    return [tooltip.level ? `Level ${tooltip.level}` : '', ...attributes]
      .filter(Boolean)
      .join(', ');
  });

  /** What the item has before and after its explicit mods begin, in boxes. */
  protected readonly parts = computed(() => {
    const lines = this.item().tooltip.lines;
    const box = (kinds: TooltipLine['kind'][]) => lines.filter((l) => kinds.includes(l.kind));
    // Granted skills are no modifiers, so each one stands alone.
    const skills = box(['skill']).map((line) => [line]);
    return [[...skills, ...BOXES.map(box)], [box(EXPLICIT)]]
      .map((boxes) => boxes.filter((b) => b.length))
      .filter((boxes) => boxes.length);
  });

  /** The colour says whether it is a prefix or a suffix, so with a tier the letter is free for other things. */
  protected label({ kind, affix, tier }: TooltipLine): string {
    if (kind === 'rune') return 'R';
    if (['crafted', 'corruption', 'anointment'].includes(kind)) return `C${tier ?? ''}`;
    if (tier) return `T${tier}`;
    return affix ? affix[0].toUpperCase() : '';
  }

  protected fail(icon: string): void {
    this.failed.update((all) => new Set(all).add(icon));
  }
}
