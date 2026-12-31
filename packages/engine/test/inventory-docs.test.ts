import { describe, expect, it } from 'vitest';
import {
  challanStatus, checkIqc, excessOf, grnSchema, indentStatus, nextCode,
  type ChallanData, type GrnData, type GrnLine, type IndentData,
} from '@meltek/schema';

const line = (patch: Partial<GrnLine> = {}): GrnLine => ({
  itemId: 'a', orderedQty: null, receivedQty: 10, factor: 1, stockQty: 10, rate: null, gstPercent: null,
  inspect: true, accepted: null, rejected: null, reason: null, ...patch,
});
const grn = (lines: GrnLine[]): GrnData => ({
  type: 'purchase', vendorId: 'v', invoiceNo: null, invoiceDate: null, poNo: null, transport: null, challanId: null, note: null,
  lines, iqc: 'pending', iqcReason: null, iqcAt: null, iqcBy: null,
});

describe('inventory documents', () => {
  it('IQC must account for every inspected unit and explain rejections', () => {
    const doc = grn([line(), line({ itemId: 'b', inspect: false })]);
    expect(checkIqc(doc, { lines: [{ accepted: 9, rejected: 0 }, { accepted: 0, rejected: 0 }] })).toMatch(/add up to 10/);
    expect(checkIqc(doc, { lines: [{ accepted: 8, rejected: 2 }, { accepted: 0, rejected: 0 }] })).toMatch(/reason/);
    const partial = checkIqc(doc, { reason: 'Dented', lines: [{ accepted: 8, rejected: 2 }, { accepted: 0, rejected: 0 }] });
    expect(partial).toMatchObject({ status: 'partial', lines: [{ accepted: 8, rejected: 2, reason: 'Dented' }, { inspect: false, accepted: null }] });
    expect(checkIqc(doc, { lines: [{ accepted: 10, rejected: 0 }, { accepted: 0, rejected: 0 }] })).toMatchObject({ status: 'approved' });
    expect(checkIqc({ ...doc, iqc: 'approved' }, { lines: [] })).toMatch(/already/);
  });

  it('excess is what came beyond the order, in stock units', () => {
    expect(excessOf(line({ orderedQty: 8, receivedQty: 10, factor: 100 }))).toBe(200);
    expect(excessOf(line({ orderedQty: 12 }))).toBe(0);
    expect(excessOf(line())).toBe(0);
  });

  it('a replacement GRN needs its challan, and an item only once', () => {
    const base = { type: 'replacement', vendorId: 'v', lines: [{ itemId: 'a', receivedQty: 1, factor: 1 }] };
    expect(grnSchema.safeParse(base).success).toBe(false);
    expect(grnSchema.safeParse({ ...base, challanId: 'c' }).success).toBe(true);
    expect(grnSchema.safeParse({ ...base, type: 'purchase', lines: [base.lines[0], base.lines[0]] }).success).toBe(false);
  });

  it('challan and indent status follow what came back or went out', () => {
    const challan: ChallanData = { type: 'rejected', vendorId: null, note: null, lines: [{ itemId: 'a', vendorId: 'v', qty: 5 }] };
    expect([0, 2, 5].map(qty => challanStatus(challan, qty))).toEqual(['pending', 'partial', 'replaced']);
    expect(challanStatus({ ...challan, type: 'scrap' }, 0)).toBe('scrap');
    const indent: IndentData = { purpose: 'p', department: 'd', note: null, cancelled: false, lines: [{ itemId: 'a', qty: 4, note: null, issued: 0 }] };
    expect(indentStatus(indent)).toBe('pending');
    expect(indentStatus({ ...indent, lines: [{ ...indent.lines[0]!, issued: 1 }] })).toBe('partial');
    expect(indentStatus({ ...indent, lines: [{ ...indent.lines[0]!, issued: 4 }] })).toBe('completed');
    expect(indentStatus({ ...indent, cancelled: true })).toBe('cancelled');
  });

  it('numbers continue from the highest used', () => {
    expect(nextCode('GRN-MEL-', [])).toBe('GRN-MEL-0001');
    expect(nextCode('GRN-MEL-', ['GRN-MEL-0002', 'GRN-MEL-0009', null, 'SRC-MEL-0050'])).toBe('GRN-MEL-0010');
  });
});

describe('production plans', () => {
  it('job orders: each plan once, a job worker for outside work, and dates in order', async () => {
    const { jobOrderSchema } = await import('@meltek/schema');
    const ok = (body: object) => jobOrderSchema.safeParse({ planIds: ['a', 'b'], type: 'inhouse', ...body }).success;
    expect(ok({})).toBe(true);
    expect(ok({ planIds: [] })).toBe(false);
    expect(ok({ planIds: ['a', 'a'] })).toBe(false);
    expect(ok({ type: 'jobwork' })).toBe(false);
    expect(ok({ type: 'jobwork', vendorId: 'v' })).toBe(true);
    expect(ok({ startDate: '2026-12-31', dueDate: '2026-12-30' })).toBe(false);
  });

  it('batches: passed goes to stock, rework waits again, a rejected piece is made again until the plan is finished', async () => {
    const { batchUse, cpoPendency, planCheckSchema, planOutput, planProduceSchema } = await import('@meltek/schema');
    const check = (passed: number, rework: number, rejected: number) => ({ at: '', by: '', passed, rework, rejected, reason: 'x' });
    const batch = { code: 'PRD-0001-1', at: '', by: '', qty: 40, note: null, inspect: true, checks: [check(30, 7, 3)] };
    const plan = { qty: 100, status: 'progress', produced: 60, batches: [batch, { ...batch, code: 'PRD-0001-2', qty: 20, checks: [] }] };
    expect(planOutput(plan)).toEqual({ made: 60, passed: 30, rejected: 3, waiting: 27, left: 43 });
    expect(planOutput({ ...plan, status: 'completed' }).left).toBe(0);
    expect(planOutput({ ...plan, batches: [{ ...batch, inspect: false, checks: [] }], produced: 40 })).toMatchObject({ passed: 40, waiting: 0, left: 60 });
    expect(planOutput({ qty: 10, status: 'completed', produced: 8 })).toMatchObject({ passed: 8, waiting: 0 });

    const order = { id: 'o', code: 'PO-1', data: { type: 'single', customerId: 'c', poNo: 'x', lines: [{ itemId: 'fg', rate: 1, schQty: 100 }] } as never };
    const row = (status: string) => { const [r] = cpoPendency([order], [{ ...plan, status, cpo: { id: 'o', key: '|fg' } }]); return [r!.inProd, r!.allocated, r!.pending]; };
    expect(row('progress')).toEqual([70, 30, 0]);
    expect(row('completed')).toEqual([27, 30, 43]);

    const wip = { ...plan, bom: [{ itemId: 'a', perUnit: 2 }], issues: [{ at: '', by: '', note: null, lines: [{ itemId: 'a', qty: 50 }, { itemId: 'b', qty: 4 }] }], returned: {}, consumed: { a: 10 } } as never;
    expect([...batchUse(wip, 15)]).toEqual([['a', 30], ['b', 0]]);
    expect(batchUse(wip, 90).get('a')).toBe(40);

    expect(planProduceSchema.safeParse({ qty: 0, finish: false, returns: [] }).success).toBe(false);
    expect(planProduceSchema.safeParse({ qty: 0, finish: true, returns: [] }).success).toBe(true);
    expect(planCheckSchema.safeParse({ batch: 'b', passed: 1, rework: 0, rejected: 1 }).success).toBe(false);
    expect(planCheckSchema.safeParse({ batch: 'b', passed: 1, rework: 0, rejected: 1, reason: 'crack' }).success).toBe(true);
  });
  it('works out required, issued, excess, pending and what is still in WIP', async () => {
    const { planLines } = await import('@meltek/schema');
    const plan = {
      itemId: 'fg', itemKind: 'fg' as const, qty: 10, customerId: null, customerPo: null, startDate: null, dueDate: null, note: null,
      status: 'progress' as const, issueCode: 'MI-2026-0001', jobOrder: null, produced: null, completedAt: null,
      bom: [{ itemId: 'a', perUnit: 1.5 }, { itemId: 'b', perUnit: 2 }],
      issues: [
        { at: '2026-12-01T00:00:00.000Z', by: 'x', note: null, lines: [{ itemId: 'a', qty: 10 }, { itemId: 'b', qty: 25 }] },
        { at: '2026-12-02T00:00:00.000Z', by: 'x', note: null, lines: [{ itemId: 'a', qty: 3 }] },
      ],
      returned: { b: 4 }, consumed: { b: 20 },
    };
    expect(planLines(plan)).toEqual([
      { itemId: 'a', required: 15, issued: 13, excess: 0, pending: 2, returned: 0, consumed: 0, balance: 13, lastIssued: '2026-12-02T00:00:00.000Z' },
      { itemId: 'b', required: 20, issued: 25, excess: 5, pending: 0, returned: 4, consumed: 20, balance: 1, lastIssued: '2026-12-01T00:00:00.000Z' },
    ]);
  });
});
