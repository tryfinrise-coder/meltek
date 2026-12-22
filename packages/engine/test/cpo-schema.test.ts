import { describe, expect, it } from 'vitest';
import { cpoSchema } from '@meltek/schema';

const base = {
  type: 'single', customerId: 'c1', enquiryNo: 'ENQ-1', poNo: 'PO/77', value: 1000, poDate: '2026-12-20',
  pbgNo: 'NA', pbgAmount: 'NA', warrantyMonths: 12,
  lines: [{ itemId: 'fg1', rate: 10, salesCategory: 'LT', fiPerUnit: 0, gstPercent: 18, schQty: 5, lastDelDate: '2027-01-10', batchQtyTotal: 5 }],
};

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
    expect(cpoSchema.safeParse({ ...rc, releases: [{ roNo: 'RO-1', itemIds: ['fg1'] }] }).success).toBe(true);
    expect(cpoSchema.safeParse({ ...rc, releases: [{ roNo: 'RO-2', itemIds: ['fg9'] }] }).success).toBe(false);
  });
});
