import { League } from './api';

/** Prices span from fractions of a Divine Orb to thousands, so precision follows the size. */
export function divineAmount(value: number): string {
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  if (value > 0 && value < 0.01) return String(Number(value.toPrecision(1)));
  return Number(value.toFixed(digits)).toLocaleString('en-US');
}

export const divine = (value: number) => `${divineAmount(value)} div`;

/** A value in Divine Orbs as an amount of a cheaper currency. */
export function currencyAmount(value: number, perDivine: number | null | undefined): string | null {
  if (!perDivine) return null;
  const amount = value * perDivine;
  if (amount > 0 && amount < 0.1) return String(Number(amount.toPrecision(1)));
  return Number(amount.toFixed(amount >= 10 ? 0 : 1)).toLocaleString('en-US');
}

export function exalted(value: number, perDivine: number | null | undefined): string | null {
  const amount = currencyAmount(value, perDivine);
  return amount && `${amount} ex`;
}

/** A value in Divine Orbs as an amount of mirrors. Null when it is less than one, or when their price is unknown. */
export function mirrorAmount(
  value: number,
  divinePerMirror: number | null | undefined,
): string | null {
  if (!divinePerMirror || value < divinePerMirror) return null;
  const digits = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return (value / divinePerMirror).toLocaleString('en-US', digits);
}

/** The price of one item. Never in mirrors, because an item can only be listed for whole ones. */
export function itemPrice(value: number, rates: League | null): string {
  return (value < 1 && exalted(value, rates?.exaltedPerDivine)) || divine(value);
}

export function age(unixSeconds: number, now = Date.now()): string {
  const minutes = Math.floor((now / 1000 - unixSeconds) / 60);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}

/** Age of an ISO date in its largest full unit, e.g. "1 hour" or "2 days". Empty when there is no date. */
export function timeSince(isoDate: string | null, now = Date.now()): string {
  const minutes = Math.floor((now - Date.parse(isoDate ?? '')) / 60_000);
  if (Number.isNaN(minutes)) return '';
  // Also covers a computer clock that runs slightly behind the site's.
  if (minutes < 1) return 'just now';
  const [count, unit] =
    minutes < 60
      ? [minutes, 'minute']
      : minutes < 24 * 60
        ? [Math.floor(minutes / 60), 'hour']
        : [Math.floor(minutes / (24 * 60)), 'day'];
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/** Like "5 seconds ago" or "2 days ago". */
export function secondsAgo(unixSeconds: number, now: number): string {
  const seconds = Math.max(0, Math.floor(now / 1000 - unixSeconds));
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'} ago`;
  return `${timeSince(new Date(unixSeconds * 1000).toISOString(), now)} ago`;
}

/** Date and time in a regional format like "de-DE". Windows also has names that browsers do not know. */
export function dateTime(unixSeconds: number, region: string | null): string {
  const date = new Date(unixSeconds * 1000);
  try {
    return date.toLocaleString(region ?? undefined);
  } catch {
    return date.toLocaleString();
  }
}

/** The game data uses internal names for a few categories. */
const CATEGORY_NAMES: Record<string, string> = {
  Coin: "Prospero's Coin",
  Shield: 'Tower Shield',
  CrestShield: 'Crest Shield',
  TrapTool: 'Trap',
  Warstaff: 'Quarterstaff',
};

export const categoryName = (category: string) => CATEGORY_NAMES[category] ?? category;

export function period(seconds: number): string {
  if (seconds % 3600 === 0) return `${seconds / 3600} h`;
  return seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`;
}
