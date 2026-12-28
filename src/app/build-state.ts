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
  /** The included lineage gems. */
  gems: string[];
  items: SavedItem[];
}

interface SavedItem {
  slot: string;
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
}

/** Also the old price of an item that is searched again. */
export function knownPrice(state: PriceState): ItemPrice | null {
  return ('price' in state && state.price) || null;
}

export function writeState({ entries, gems, league, fetchedAt }: Contents): string {
  const priced = entries.some((e) => knownPrice(e.price));
  const state: SavedState = {
    league: priced ? league : null,
    fetchedAt: priced ? fetchedAt : null,
    gems: gems.filter((g) => g.included).map((g) => g.gem.id),
    items: entries.map(({ item, included, filters, price }) => ({
      slot: item.slot,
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
  const entries = build.items.map((item): Entry => {
    const old = saved?.items.find((s) => s.slot === item.slot);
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
