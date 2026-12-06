import { describe, expect, it } from 'vitest';
import { applyApproval, poStatus, suggestedQty, type PoData } from '@meltek/schema';

const po = (): PoData => ({
  enquiryNo: 'ENQ-0001', vendorId: 'v', companyId: null, dueDate: null, note: null, status: 'pending', reason: null,
  approvedAt: null, approvedBy: null, closedAt: null, closedBy: null,
  lines: [
    { itemId: 'a', qty: 10, rate: 5, gstPercent: 18, status: 'pending', reason: null },
    { itemId: 'b', qty: 10, rate: 5, gstPercent: 18, status: 'pending', reason: null },
  ],
});

describe('purchase orders', () => {
  it('approves part of a PO and needs a reason to reject', () => {
    expect(applyApproval(po(), { reason: null, lines: [{ approved: true, reason: null, rate: 6 }, { approved: false, reason: null, rate: 5 }] }))
      .toBe('Line 2: give a rejection reason.');
    const out = applyApproval(po(), { reason: null, lines: [{ approved: true, reason: null, rate: 6 }, { approved: false, reason: 'no', rate: 5 }] });
    expect(typeof out === 'object' && out.status).toBe('partial');
    expect(typeof out === 'object' && out.lines[0]!.rate).toBe(6);
  });

  it('is delivered once every approved line is in', () => {
    const out = applyApproval(po(), { reason: null, lines: [{ approved: true, reason: null, rate: 5 }, { approved: false, reason: 'no', rate: 5 }] });
    const data = { ...po(), ...(out as object) } as PoData;
    expect(poStatus(data, new Map([['a', 4]]))).toBe('partial');
    expect(poStatus(data, new Map([['a', 10]]))).toBe('delivered');
  });

  it('suggests at least the MOQ, in whole packs', () => {
    expect(suggestedQty(1.5, 1, 10, 0)).toBe(10);
    expect(suggestedQty(1.5, 1, 10, 25)).toBe(25);
    expect(suggestedQty(700, 34, 0, 0)).toBe(21);
  });
});
