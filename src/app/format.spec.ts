import { League } from './api';
import { dateTime, itemPrice, secondsAgo, timeSince } from './format';

describe('itemPrice', () => {
  const rates = { exaltedPerDivine: 300, divinePerMirror: 2666 } as League;

  it.each([
    [0.0001, '0.03 ex'],
    [0.05, '15 ex'],
    [0.999, '300 ex'],
    [1, '1 div'],
    [2665, '2,665 div'],
    [3000, '3,000 div'],
  ])('%d divine is %s', (value, expected) => expect(itemPrice(value, rates)).toBe(expected));

  it('stays in divine when a rate is missing', () => {
    const unknown = { exaltedPerDivine: null, divinePerMirror: null } as League;
    expect(itemPrice(0.5, unknown)).toBe('0.5 div');
    expect(itemPrice(9000, unknown)).toBe('9,000 div');
    expect(itemPrice(0.5, null)).toBe('0.5 div');
  });
});

describe('timeSince', () => {
  const now = Date.parse('2026-12-26T12:00:00Z');

  it.each([
    ['2026-12-26T12:00:30Z', 'just now'],
    ['2026-12-26T11:59:00Z', '1 minute'],
    ['2026-12-26T11:01:00Z', '59 minutes'],
    ['2026-12-26T10:30:00Z', '1 hour'],
    ['2026-12-25T12:00:01Z', '23 hours'],
    ['2026-12-25T12:00:00Z', '1 day'],
    ['2026-12-24T11:00:00Z', '2 days'],
    [null, ''],
    ['not a date', ''],
  ])('%s is %s', (date, expected) => expect(timeSince(date, now)).toBe(expected));
});

describe('secondsAgo', () => {
  it.each([
    // The computer clock may run behind.
    [1005, '0 seconds ago'],
    [999, '1 second ago'],
    [941, '59 seconds ago'],
    [940, '1 minute ago'],
    [1000 - 7200, '2 hours ago'],
    [1000 - 3 * 86400, '3 days ago'],
  ])('%i is %s', (at, expected) => expect(secondsAgo(at, 1_000_000)).toBe(expected));
});

describe('dateTime', () => {
  const noon = new Date(2026, 11, 28, 12, 30, 5).getTime() / 1000;

  it('follows the regional format', () => {
    expect(dateTime(noon, 'de-DE')).toBe('28.12.2026, 12:30:05');
    expect(dateTime(noon, 'en-GB')).toBe('28/12/2026, 12:30:05');
  });

  it('copes with a name that only Windows knows', () => {
    expect(dateTime(noon, 'es-ES_tradnl')).toBe(new Date(noon * 1000).toLocaleString());
  });
});
