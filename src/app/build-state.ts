import { Build, Item, Price } from './api';
import type { Entry, Filters, GemEntry, PriceState } from './build-store';

/** One date for the whole build is enough, so the prices themselves have none. */
export type ItemPrice = Omit<Price, 'fetchedAt'>;

/** Everything the user did with a build. The build itself comes from its code. */
interface SavedState {
  /** Where the prices are from. Null without prices. */
  league: string | null;
  /** When the last price was fetched, in Unix seconds. */
  fetchedAt: number | null;
  /** The loadout that was open. Builds saved by version 1.0.1 have none. */
  loadout?: number;
  /** The included lineage gems. */
  gems: string[];
  items: SavedItem[];
}

interface SavedItem {
  key?: string;
  /** Version 1.0.1 had this instead of the key. It only knew the active loadout. */
  slot?: string;
  search: number;
  included: boolean;
  filters: Filters;
  price: ItemPrice | null;
}

export interface Contents {
  entries: Entry[];
  gems: GemEntry[];
  league: string | null;
  fetchedAt: number | null;
  loadout: number;
}

/** Also the old price of an item that is searched again. */
export function knownPrice(state: PriceState): ItemPrice | null {
  return ('price' in state && state.price) || null;
}

export function writeState({ entries, gems, league, fetchedAt, loadout }: Contents): string {
  const priced = entries.some((e) => knownPrice(e.price));
  const state: SavedState = {
    league: priced ? league : null,
    fetchedAt: priced ? fetchedAt : null,
    loadout,
    gems: gems.filter((g) => g.included).map((g) => g.gem.id),
    items: entries.map(({ item, included, filters, price }) => ({
      key: item.key,
      search: searchKey(item),
      included,
      filters,
      price: knownPrice(price),
    })),
  };
  return JSON.stringify(state);
}

/** The contents of a build as they were saved, or untouched if there is nothing saved. */
export function readState(
  build: Build,
  state: string | null,
  initialFilters: (item: Item) => Filters,
): Contents {
  const saved: SavedState | null = state === null ? null : JSON.parse(state);
  const { loadouts, activeLoadout } = build;
  const slots = new Map(loadouts[activeLoadout].slots);
  const entries = build.items.map((item, index): Entry => {
    const old = saved?.items.find((s) =>
      s.slot === undefined ? s.key === item.key : slots.get(s.slot) === index,
    );
    // After an update the app may read the item differently. Its old filters and price would then be wrong.
    const usable = old?.search === searchKey(item) ? old : undefined;
    return {
      item,
      included: old?.included ?? false,
      filters: { ...initialFilters(item), ...usable?.filters },
      price: usable?.price ? { status: 'done', price: usable.price } : { status: 'none' },
    };
  });
  return {
    entries,
    gems: build.lineageGems.map((gem) => ({ gem, included: !!saved?.gems.includes(gem.id) })),
    league: saved?.league ?? null,
    fetchedAt: saved?.fetchedAt ?? null,
    loadout: loadouts[saved?.loadout ?? -1] ? saved!.loadout! : activeLoadout,
  };
}

/** Changes when an item offers other filters or is searched differently. */
function searchKey(item: Item): number {
  const text = JSON.stringify([
    item.name,
    item.base,
    item.rarity,
    item.tradeCategory,
    item.defences.map((d) => d.kind),
    item.weaponStats.map((s) => s.kind),
    item.pseudo.map((p) => p.tradeId),
    item.mods.map((m) => [m.tradeId, m.inverted]),
  ]);
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  return hash;
}
