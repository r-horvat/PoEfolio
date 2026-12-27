/** Prices span from fractions of a Divine Orb to thousands, so precision follows the size. */
export function divineAmount(value: number): string {
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  if (value > 0 && value < 0.01) return String(Number(value.toPrecision(1)));
  return Number(value.toFixed(digits)).toLocaleString('en-US');
}

export const divine = (value: number) => `${divineAmount(value)} div`;

/** A value in Divine Orbs as an amount of Exalted Orbs. */
export function exaltedAmount(value: number, perDivine: number | null | undefined): string | null {
  if (!perDivine) return null;
  const amount = value * perDivine;
  return Number(amount.toFixed(amount >= 10 ? 0 : 1)).toLocaleString('en-US');
}

export function exalted(value: number, perDivine: number | null | undefined): string | null {
  const amount = exaltedAmount(value, perDivine);
  return amount && `${amount} ex`;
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

export function period(seconds: number): string {
  if (seconds % 3600 === 0) return `${seconds / 3600} h`;
  return seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`;
}
