import { describe, expect, it } from 'vitest';

import { formatWibTime, isSameWibDay, toIso, toWibDateKey, toWibDatetimeLocal } from './wib';

describe('wib time helpers', () => {
  it('converts datetime-local WIB to UTC ISO and back', () => {
    const iso = toIso('2026-12-04T08:15');
    expect(iso).toBe('2026-12-04T01:15:00.000Z');
    expect(toWibDatetimeLocal(new Date(iso!))).toBe('2026-12-04T08:15');
  });

  it('computes WIB calendar date across UTC midnight boundary', () => {
    // 16:59 UTC = 23:59 WIB (same date)
    expect(toWibDateKey(new Date('2026-12-04T16:59:00.000Z'))).toBe('2026-12-04');
    // 17:00 UTC = 00:00 WIB (next date)
    expect(toWibDateKey(new Date('2026-12-04T17:00:00.000Z'))).toBe('2026-12-05');
  });

  it('detects same-day WIB correctly across day rollover', () => {
    const morning = new Date('2026-12-04T01:00:00.000Z'); // 08:00 WIB on 4 Dec
    const lateNight = new Date('2026-12-04T16:59:59.000Z'); // 23:59:59 WIB on 4 Dec
    const nextDay = new Date('2026-12-04T17:00:00.000Z'); // 00:00:00 WIB on 5 Dec

    expect(isSameWibDay(morning, lateNight)).toBe(true);
    expect(isSameWibDay(morning, nextDay)).toBe(false);
  });

  it('formats short WIB time string', () => {
    expect(formatWibTime('2026-12-04T07:32:00.000Z')).toBe('14.32 WIB');
    expect(formatWibTime(new Date('2026-12-04T17:05:00.000Z'))).toBe('00.05 WIB');
    expect(formatWibTime('invalid')).toBe('');
  });
});
