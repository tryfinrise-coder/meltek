import { describe, expect, it } from 'vitest';
import { cpoPendency, cpoSchema } from '@meltek/schema';

const base = {
  type: 'single', customerId: 'c1', enquiryNo: 'ENQ-1', poNo: 'PO/77', value: 1000, poDate: '2026-12-20',
  pbgNo: 'NA', pbgAmount: 'NA', warrantyMonths: 12,
  lines: [{ itemId: 'fg1', rate: 10, salesCategory: 'LT', fiPerUnit: 0, gstPercent: 18, schQty: 5, lastDelDate: '2027-01-10', batchQtyTotal: 5 }],
};

const ro = (itemId: string, schQty = 40) => ({ itemId, rate: 10, fiPerUnit: 0, gstPercent: 18, schQty, lastDelDate: '2027-02-01', batchQtyTotal: schQty });

describe('customer order (CPO) form rules', () => {
  it('accepts a complete Single PO', () => expect(cpoSchema.safeParse(base).success).toBe(true));
  it('needs every item column on a Single or Scatter PO', () => {
    expect(cpoSchema.safeParse({ ...base, type: 'scatter', lines: [{ itemId: 'fg1', rate: 10, salesCategory: 'LT' }] }).success).toBe(false);
  });
  it('a rate contract needs its validity, but only item, rate and category per row', () => {
    const rc = { ...base, type: 'rc', lines: [{ itemId: 'fg1', rate: 10, salesCategory: 'HT' }] };
    expect(cpoSchema.safeParse(rc).success).toBe(false);
    expect(cpoSchema.safeParse({ ...rc, rcValidity: '2027-12-31' }).success).toBe(true);
  });
  it('a release order may only cover items of its rate contract', () => {
    const rc = { ...base, type: 'rc', rcValidity: '2027-12-31', lines: [{ itemId: 'fg1', rate: 10, salesCategory: 'HT' }] };
    expect(cpoSchema.safeParse({ ...rc, releases: [{ roNo: 'RO-1', lines: [ro('fg1')] }] }).success).toBe(true);
    expect(cpoSchema.safeParse({ ...rc, releases: [{ roNo: 'RO-2', lines: [ro('fg9')] }] }).success).toBe(false);
  });
});

describe('CPO pendency', () => {
  it('one row per PO item, and per release order item of a rate contract, less what production covers', () => {
    const single = { id: 'a', code: 'PO-0001', data: cpoSchema.parse(base) };
    const rc = { id: 'b', code: 'PO-0002', data: { ...cpoSchema.parse({ ...base, type: 'rc', rcValidity: '2027-12-31', lines: [{ itemId: 'fg1', rate: 10, salesCategory: 'HT' }],
      releases: [{ roNo: 'RO-1', lines: [ro('fg1', 40)] }, { roNo: 'RO-2', lines: [ro('fg1', 30)] }] }),
      allocations: [{ key: 'RO-2|fg1', itemId: 'fg1', qty: 12, at: '', by: '' }] } };
    const rows = cpoPendency([single, rc], [
      { cpo: { id: 'b', key: 'RO-1|fg1' }, qty: 25, status: 'progress', produced: null },
      { cpo: { id: 'b', key: 'RO-1|fg1' }, qty: 10, status: 'completed', produced: 8 },
      { cpo: { id: 'a', key: '|fg1' }, qty: 99, status: 'cancelled', produced: null },
    ]);
    expect(rows.map(row => [row.code, row.roNo, row.schedule, row.inProd, row.allocated, row.pending])).toEqual([
      ['PO-0001', null, 5, 0, 0, 5],
      ['PO-0002', 'RO-1', 40, 25, 8, 7],
      ['PO-0002', 'RO-2', 30, 0, 12, 18],
    ]);
  });
  it('a rate contract may not list the same RO No. twice', () => {
    expect(cpoSchema.safeParse({ ...base, type: 'rc', rcValidity: '2027-12-31', lines: [{ itemId: 'fg1', rate: 10, salesCategory: 'HT' }],
      releases: [{ roNo: 'RO-1', lines: [ro('fg1')] }, { roNo: 'ro-1', lines: [ro('fg1')] }] }).success).toBe(false);
  });
});
