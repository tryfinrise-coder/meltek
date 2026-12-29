import { describe, expect, it } from 'vitest';
import { fixIssue, ledgerFix, planLines, type PlanData, type StockBucket } from '@meltek/schema';

const m = (itemId: string, bucket: StockBucket, qty: number) => ({ itemId, itemKind: 'rm' as const, bucket, qty });

describe('correcting stock documents', () => {
  it('books only the difference to a corrected GRN', () => {
    expect(ledgerFix([m('a', 'physical', 1000), m('b', 'inspection', 5)], [m('a', 'physical', 100), m('c', 'physical', 2)]))
      .toEqual([m('a', 'physical', -900), m('c', 'physical', 2), m('b', 'inspection', -5)]);
    // A second correction starts from what is booked by now.
    expect(ledgerFix([m('a', 'physical', 1000), m('a', 'physical', -900)], [m('a', 'physical', 100)])).toEqual([]);
  });
  it('takes a cancelled GRN out of the buckets IQC put it in', () => {
    const booked = [m('a', 'inspection', 10), m('a', 'inspection', -10), m('a', 'physical', 8), m('a', 'rejected', 2)];
    expect(ledgerFix(booked, [])).toEqual([m('a', 'physical', -8), m('a', 'rejected', -2)]);
  });
});

describe('correcting a material issue', () => {
  const plan = {
    qty: 10, status: 'progress', bom: [{ itemId: 'a', perUnit: 2 }], returned: {}, consumed: { a: 6 },
    issues: [{ at: 't1', by: 'x', note: null, lines: [{ itemId: 'a', qty: 20 }] }],
  } as unknown as PlanData;
  const fix = (qty: number, over: Partial<PlanData> = {}) => fixIssue({ ...plan, ...over }, { at: 't1', reason: 'typo', lines: [{ itemId: 'a', qty }] }, 'me', 't2');
  it('changes the figures by the difference and keeps what it replaced', () => {
    const out = fix(8);
    if (typeof out === 'string') throw new Error(out);
    expect(out.changes).toEqual([{ itemId: 'a', qty: -12 }]);
    expect(planLines(out.plan)[0]).toMatchObject({ issued: 8, balance: 2, pending: 12 });
    expect(out.plan.issues[0]!.fixes).toEqual([{ at: 't2', by: 'me', reason: 'typo', was: [{ itemId: 'a', qty: 20 }] }]);
  });
  it('never takes back what is already used, nor touches a finished or held plan', () => {
    expect(fix(5)).toMatch(/Only 14/);
    expect(fix(20)).toBe('Nothing is changed.');
    expect(fix(8, { status: 'completed' })).toMatch(/completed/);
    expect(fix(25, { status: 'hold' })).toMatch(/on hold/);
  });
  it('puts a plan back to pending once nothing is issued', () => {
    const out = fix(0, { consumed: {} });
    expect(typeof out === 'object' && [out.plan.status, out.plan.issues[0]!.lines]).toEqual(['pending', []]);
  });
});
