import { describe, expect, it } from 'vitest';
import { addDays, addMonths, dayText, monthDays, parseDay } from '../../../apps/web/src/shared/dates';

describe('calendar days', () => {
  it('reads typed dates day first and refuses days that do not exist', () => {
    for (const typed of ['28-12-2026', '28/12/26', '28.12.2026', '28122026']) expect(parseDay(typed)).toBe('2026-12-28');
    expect(parseDay('5-1-2027')).toBe('2027-01-05');
    for (const typed of ['31-02-2026', '12-28-2026', '28-12', '28-12-202', '29-02-2027', '']) expect(parseDay(typed)).toBeNull();
    expect(parseDay('29-02-2028')).toBe('2028-02-29');
    expect(dayText('2026-12-28')).toBe('28-12-2026');
  });
  it('moves by days and months across year ends', () => {
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
    expect(addMonths('2026-12-31', 2)).toBe('2027-02-28');
    expect(addMonths('2027-01-31', -1)).toBe('2026-12-31');
  });
  it('shows six full weeks from a Sunday', () => {
    const days = monthDays(2026, 11);
    expect([days.length, days[0], days[41]]).toEqual([42, '2026-11-29', '2027-01-09']);
    expect(monthDays(2026, 1)[0]).toBe('2026-02-01');
  });
});
