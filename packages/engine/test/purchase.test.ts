import { describe, expect, it } from 'vitest';
import { applyApproval, editPo, poReceived, poStatus, type GrnData, suggestedQty, type PoData } from '@meltek/schema';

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

  it('keeps its approval for a new date, and asks again when what is bought changes', () => {
    const data: PoData = { ...po(), status: 'approved', approvedAt: 'x', approvedBy: 'y', lines: po().lines.map(line => ({ ...line, status: 'approved' })) };
    const body = { vendorId: 'v', companyId: null, dueDate: '2027-01-05', note: 'n', lines: data.lines.map(({ itemId, qty, rate, gstPercent }) => ({ itemId, qty, rate, gstPercent })) };
    const more = { ...body, lines: [{ ...body.lines[0]!, qty: 12 }, body.lines[1]!] };
    const got = new Map([['a', 4]]);
    expect(editPo(data, body, got)).toMatchObject({ status: 'approved', dueDate: '2027-01-05' });
    expect(editPo(data, more, new Map())).toMatchObject({ status: 'pending', approvedAt: null, lines: [{ qty: 12, status: 'pending' }, { status: 'pending' }] });
    expect(editPo(data, more, got)).toMatch(/already received/);
    expect(editPo({ ...data, status: 'closed' }, body, new Map())).toMatch(/short closed/);
  });

  it('does not count a cancelled GRN as received', () => {
    const grn = { poId: 'p', lines: [{ itemId: 'a', receivedQty: 4 }] } as unknown as GrnData;
    expect(poReceived('p', [{ data: grn }, { data: { ...grn, cancelled: { at: '', by: '', reason: '' } } }]).get('a')).toBe(4);
  });

  it('suggests at least the MOQ, in whole packs', () => {
    expect(suggestedQty(1.5, 1, 10, 0)).toBe(10);
    expect(suggestedQty(1.5, 1, 10, 25)).toBe(25);
    expect(suggestedQty(700, 34, 0, 0)).toBe(21);
  });
});
