import { timeSince } from './format';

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
