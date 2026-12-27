import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { Defence, ItemMod, ModKind, Price, WeaponStatKind } from './api';
import { BuildStore, Choice, Entry, ModFilter, canHaveQuality, describe } from './build-store';
import { age, divine, exalted, timeSince } from './format';

const TAGS: Partial<Record<ModKind, string>> = {
  desecrated: 'Desecrated',
  corruption: 'Corrupted',
  fractured: 'Fractured',
};

const EXPLICIT_TITLE = 'Explicit mods';

const GROUPS: { title: string; kinds: ModKind[] }[] = [
  { title: 'Corruption and anointment', kinds: ['corruption', 'anointment'] },
  { title: 'Implicit mods', kinds: ['implicit', 'skill'] },
  { title: EXPLICIT_TITLE, kinds: ['explicit', 'fractured', 'desecrated', 'crafted'] },
  { title: 'Runes', kinds: ['rune'] },
];

interface ModRow {
  index: number;
  mod: ItemMod;
  filter: ModFilter;
  lines: { text: string; tag?: string; tier: number | null; roll: string | null }[];
  hint: string | null;
}

/** A value of the whole item, searched for instead of the mods behind it. */
interface TotalRow {
  name: string;
  /** Set when the name does not contain it. */
  value?: number | string;
  filter: ModFilter;
  /** Of the single lines behind it. */
  tiers: { tier: number; line: string }[];
}

@Component({
  selector: 'app-item-panel',
  imports: [NgTemplateOutlet],
  templateUrl: './item-panel.html',
  styleUrl: './item-panel.css',
})
export class ItemPanel {
  protected readonly store = inject(BuildStore);
  readonly entry = input.required<Entry>();
  readonly index = input.required<number>();

  protected readonly choices: { value: Choice; label: string }[] = [
    { value: 'any', label: 'Any' },
    { value: 'yes', label: 'Yes' },
    { value: 'no', label: 'No' },
  ];
  protected readonly explicitTitle = EXPLICIT_TITLE;
  private readonly defenceNames: Record<Defence, string> = {
    armour: 'Armour',
    evasion: 'Evasion Rating',
    energyShield: 'Energy Shield',
    runicWard: 'Runic Ward',
  };
  private readonly weaponStatNames: Record<WeaponStatKind, string> = {
    totalDps: 'Total DPS',
    physicalDps: 'Physical DPS',
    elementalDps: 'Elemental DPS',
    attacksPerSecond: 'Attacks per Second',
    critChance: 'Critical Chance',
  };
  protected readonly sourceFilters = [
    { key: 'corrupted', label: 'Corrupted' },
    { key: 'fractured', label: 'Fractured' },
    { key: 'desecrated', label: 'Desecrated' },
  ] as const;
  protected readonly divine = divine;
  protected readonly age = age;
  protected readonly timeSince = timeSince;
  protected readonly describe = describe;

  protected readonly busy = computed(() =>
    ['queued', 'pricing'].includes(this.entry().price.status),
  );

  protected readonly categoryName = computed(() => {
    const { category } = this.entry().item;
    // The game data uses internal names for a few categories.
    const names: Record<string, string> = {
      Shield: 'tower shield',
      Targe: 'targe',
      CrestShield: 'crest shield',
      TrapTool: 'trap',
      Warstaff: 'quarterstaff',
    };
    return category ? (names[category] ?? category.toLowerCase()) : 'item';
  });

  protected readonly canHaveSockets = computed(() => {
    const { sockets, tradeCategory } = this.entry().item;
    return sockets > 0 || /^(armour(?!\.quiver)|weapon)\./.test(tradeCategory ?? '');
  });

  protected readonly canHaveQuality = computed(() => canHaveQuality(this.entry().item));

  protected readonly facts = computed(() => {
    const { item } = this.entry();
    return [
      item.itemLevel && `Item level ${item.itemLevel}`,
      item.quality && `quality ${item.quality}%`,
      item.twiceCorrupted ? 'twice corrupted' : item.corrupted && 'corrupted',
      item.fractured && 'fractured',
      item.desecrated && 'desecrated',
      item.mirrored && 'mirrored',
      item.sanctified && 'sanctified',
    ]
      .filter(Boolean)
      .join(', ');
  });

  /** What the collapsed base section adds to the search. */
  protected readonly baseFilters = computed(() => {
    const { item, filters } = this.entry();
    const { on, min, max } = filters.sockets;
    return [
      filters.exactBase && item.rarity !== 'UNIQUE' && item.base && `${item.base} only`,
      ...this.sourceFilters.map(({ key, label }) => {
        const name = label.toLowerCase();
        return filters[key] !== 'any' && (filters[key] === 'yes' ? name : `not ${name}`);
      }),
      on && min !== null && `at least ${min} ${min === 1 ? 'socket' : 'sockets'}`,
      on && max !== null && `at most ${max} ${max === 1 ? 'socket' : 'sockets'}`,
      filters.quality.on &&
        filters.quality.min !== null &&
        `at least ${filters.quality.min}% quality`,
    ]
      .filter(Boolean)
      .join(', ');
  });

  protected readonly defenceRows = computed<TotalRow[]>(() => {
    const { item, filters } = this.entry();
    return item.defences.map(({ kind, value }, i) => ({
      name: this.defenceNames[kind],
      value,
      filter: filters.defences[i],
      tiers: [],
    }));
  });

  protected readonly weaponRows = computed<TotalRow[]>(() => {
    const { item, filters } = this.entry();
    return item.weaponStats.map(({ kind, value }, i) => ({
      name: this.weaponStatNames[kind],
      // With two decimals, like on the item in the game.
      value: /Dps$/.test(kind) ? value : value.toFixed(2) + (kind === 'critChance' ? '%' : ''),
      filter: filters.weaponStats[i],
      tiers: [],
    }));
  });

  protected readonly pseudoRows = computed<TotalRow[]>(() => {
    const { item, filters } = this.entry();
    return item.pseudo.map(({ text, mods }, i) => ({
      name: text,
      filter: filters.pseudo[i],
      tiers: mods
        .map((m) => item.mods[m])
        .flatMap(({ lines, details }) =>
          details.flatMap(({ tier }, l) => (tier ? [{ tier, line: lines[l] }] : [])),
        ),
    }));
  });

  protected readonly groups = computed(() => {
    const { item, filters } = this.entry();
    const rows: ModRow[] = item.mods.map((mod, index) => ({
      index,
      mod,
      filter: filters.mods[index],
      lines: mod.lines.map((text, i) => {
        const { kind, tier, roll } = mod.details[i];
        // The sources of a unique's mods are part of the unique, except for corruption.
        const tag = item.rarity === 'UNIQUE' && kind !== 'corruption' ? undefined : TAGS[kind];
        return { text, tag, tier, roll };
      }),
      hint: hint(mod),
    }));
    return GROUPS.map(({ title, kinds }) => ({
      title,
      rows: rows.filter((r) => kinds.includes(r.mod.kind)),
    })).filter((g) => g.rows.length);
  });

  protected setSource(key: 'corrupted' | 'fractured' | 'desecrated', choice: Choice): void {
    this.store.setFilters(this.index(), { [key]: choice });
  }

  protected inExalted(value: number): string {
    const amount = exalted(value, this.store.leagueRates()?.exaltedPerDivine);
    return amount ? `about ${amount}` : '';
  }

  protected skippedText(skipped: Price['skipped']): string {
    return skipped
      .map((s) => (s.currency ? `${s.amount} ${s.currency}` : 'no price set'))
      .join(', ');
  }

  protected checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  protected value(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }

  protected choice(event: Event): Choice {
    return this.value(event) as Choice;
  }

  /** An empty or unreadable field means "no limit". */
  protected number(event: Event): number | null {
    const { valueAsNumber } = event.target as HTMLInputElement;
    return Number.isFinite(valueAsNumber) ? valueAsNumber : null;
  }
}

/** Shown on mouseover: why a mod is unchecked, or what its search values refer to. */
function hint(mod: ItemMod): string | null {
  const parts: string[] = [];
  if (!mod.tradeId) parts.push('The trade site cannot search for this');
  if (mod.inDefences) parts.push('Part of the defense values');
  if (mod.inWeaponStats) parts.push('Part of the weapon stats');
  if (mod.lines.length > 1 && mod.value !== null)
    parts.push(`Searched as ${format(mod.value)} in total`);
  // Searches use the increased form, so "17% reduced" is entered as -17.
  else if (mod.value !== null && mod.value < 0 && !mod.lines[0].startsWith('-')) {
    parts.push(`Searched as ${format(mod.value)}`);
  }
  return parts.join('\n') || null;
}

const format = (n: number) => String(Number(n.toFixed(2)));
