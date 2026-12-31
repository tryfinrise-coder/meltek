import { readyToSend } from '@meltek/schema';
import { describe, expect, it } from 'vitest';
import { cpoPendency, cpoSchema, customerReturnSchema, rcProgress, returnedOf, dispatchCancelSchema, dispatchSchema } from '@meltek/schema';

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
  it('the same item on two lines keeps its own schedule, deliveries and production', () => {
    const [first] = base.lines;
    const twice = { ...base, type: 'scatter', lines: [first, { ...first, no: 2, schQty: 20, lastDelDate: '2027-02-10' }] };
    expect(cpoSchema.safeParse({ ...twice, lines: [first, first] }).success).toBe(false);
    const order = { id: 'a', code: 'PO-0001', data: cpoSchema.parse(twice) };
    const rows = cpoPendency([order], [{ cpo: { id: 'a', key: '|fg1#2' }, qty: 6, status: 'progress', produced: null }], [{ cpoId: 'a', lines: [{ key: '|fg1', itemId: 'fg1', qty: 4, rate: 10 }] }]);
    expect(rows.map(row => [row.key, row.schedule, row.delivered, row.inProd, row.pending])).toEqual([['|fg1', 5, 4, 0, 1], ['|fg1#2', 20, 0, 6, 14]]);
    // Stock is shared between the two lines, never counted twice.
    expect([...readyToSend(rows, new Map([['fg1', 10]])).values()]).toEqual([1, 9]);
  });
  it('a release order says which of two lines of the same item it covers', () => {
    const rc = { ...base, type: 'rc', rcValidity: '2027-12-31', lines: [{ itemId: 'fg1', rate: 10, salesCategory: 'HT' }, { itemId: 'fg1', no: 2, rate: 12, salesCategory: 'HT' }] };
    expect(cpoSchema.safeParse({ ...rc, releases: [{ roNo: 'RO-1', lines: [ro('fg1'), { ...ro('fg1'), no: 2 }] }] }).success).toBe(true);
    expect(cpoSchema.safeParse({ ...rc, releases: [{ roNo: 'RO-1', lines: [{ ...ro('fg1'), no: 3 }] }] }).success).toBe(false);
  });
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
  it('a dispatch raises delivered, uses up what was set aside, and never leaves more allocated than is still to go', () => {
    const order = { id: 'a', code: 'PO-0001', data: { ...cpoSchema.parse(base), lines: [{ ...cpoSchema.parse(base).lines[0]!, schQty: 100 }] } };
    const made = [{ cpo: { id: 'a', key: '|fg1' }, qty: 60, status: 'completed', produced: 60 }];
    const send = (qty: number) => cpoPendency([order], made, qty ? [{ cpoId: 'a', lines: [{ key: '|fg1', itemId: 'fg1', qty, rate: 10 }] }] : [])
      .map(row => [row.delivered, row.allocated, row.pending])[0];
    expect(send(0)).toEqual([0, 60, 40]);
    expect(send(25)).toEqual([25, 35, 40]);
    expect(send(80)).toEqual([80, 0, 20]);
    expect(send(100)).toEqual([100, 0, 0]);
    expect(cpoPendency([order], [{ ...made[0]!, produced: 130 }], [{ cpoId: 'a', lines: [{ key: '|fg1', itemId: 'fg1', qty: 90, rate: 10 }] }])[0]!.allocated).toBe(10);
  });
  it('a cancelled dispatch no longer counts as delivered', () => {
    const order = { id: 'a', code: 'PO-0001', data: cpoSchema.parse(base) };
    const sent = { cpoId: 'a', lines: [{ key: '|fg1', itemId: 'fg1', qty: 3, rate: 10 }] };
    const gone = { ...sent, cancelled: { at: '', by: '', reason: 'wrong qty' } };
    expect(cpoPendency([order], [], [sent, gone]).map(row => [row.delivered, row.pending])).toEqual([[3, 2]]);
    expect(dispatchCancelSchema.safeParse({ reason: '  ' }).success).toBe(false);
  });
  it('returned goods to be replaced are pending again; the good ones are held for the line, credited ones change nothing', () => {
    const order = { id: 'a', code: 'PO-0001', data: { ...cpoSchema.parse(base), lines: [{ ...cpoSchema.parse(base).lines[0]!, schQty: 100 }] } };
    const made = [{ cpo: { id: 'a', key: '|fg1' }, qty: 60, status: 'completed', produced: 60 }];
    const sent = [{ cpoId: 'a', lines: [{ key: '|fg1', itemId: 'fg1', qty: 60, rate: 10 }] }];
    const back = { cpoId: 'a', replace: true, lines: [{ key: '|fg1', itemId: 'fg1', good: 7, rejected: 3, rate: 10 }] };
    const figures = (...returns: (typeof back & { cancelled?: { at: string; by: string; reason: string } })[]) => cpoPendency([order], made, sent, returns).map(row => [row.delivered, row.allocated, row.pending])[0];
    expect(figures()).toEqual([60, 0, 40]);
    expect(figures(back)).toEqual([50, 7, 43]);
    expect(figures({ ...back, replace: false })).toEqual([60, 0, 40]);
    expect(figures({ ...back, cancelled: { at: '', by: '', reason: 'x' } })).toEqual([60, 0, 40]);
    const doc = { data: { ...back, dispatchId: 'd', dispatchCode: 'DO-1', date: '2027-01-01', reason: 'x' } };
    expect(returnedOf('d', [doc, doc]).get('|fg1')).toBe(20);
    const body = { date: '2027-01-01', replace: true, reason: 'broken', lines: [{ key: '|fg1', good: 0, rejected: 2 }] };
    expect(customerReturnSchema.safeParse(body).success).toBe(true);
    expect(customerReturnSchema.safeParse({ ...body, lines: [{ key: '|fg1', good: 0, rejected: 0 }] }).success).toBe(false);
    expect(customerReturnSchema.safeParse({ ...body, lines: [{ key: '|fg1', good: 5, rejected: -2 }] }).success).toBe(false);
  });
  it('a short closed quantity is off the line until it is reopened, and frees what was held beyond it', () => {
    const line = { ...cpoSchema.parse(base).lines[0]!, schQty: 100 };
    const shut = { key: '|fg1', itemId: 'fg1', qty: 70, reason: 'cancelled by customer', at: '', by: '' };
    const run = (closed: (typeof shut & { reopened?: { at: string; by: string } })[]) => cpoPendency(
      [{ id: 'a', code: 'PO-0001', data: { ...cpoSchema.parse(base), lines: [line], closed } }], [{ cpo: { id: 'a', key: '|fg1' }, qty: 50, status: 'completed', produced: 50 }],
      [{ cpoId: 'a', lines: [{ key: '|fg1', itemId: 'fg1', qty: 30, rate: 10 }] }]).map(row => [row.schedule, row.closed, row.delivered, row.allocated, row.pending])[0];
    expect(run([])).toEqual([100, 0, 30, 20, 50]);
    expect(run([shut])).toEqual([30, 70, 30, 0, 0]);
    expect(run([{ ...shut, reopened: { at: '', by: '' } }])).toEqual([100, 0, 30, 20, 50]);
  });
  it('a rate contract shows what its release orders called off, and goes below zero when they exceed it', () => {
    const line = { itemId: 'fg1', rate: 10, fiPerUnit: 1, gstPercent: 18, schQty: 40, lastDelDate: '2027-01-01', batchQtyTotal: 40 };
    const of = (value: number) => rcProgress({ type: 'rc', value, lines: [], releases: [{ roNo: 'RO-1', lines: [line] }, { roNo: 'RO-2', lines: [{ ...line, rate: 12.5, schQty: 20 }] }] });
    expect(of(1000)).toEqual({ received: 650, pending: 350, share: 65 });
    expect(of(600).pending).toBe(-50);
  });
  it('a dispatch needs a date and at least one quantity above zero, each line once', () => {
    const dto = { cpoId: 'a', date: '2026-12-28', lines: [{ key: '|fg1', qty: 5 }] };
    expect(dispatchSchema.safeParse(dto).success).toBe(true);
    expect(dispatchSchema.safeParse({ ...dto, date: '' }).success).toBe(false);
    expect(dispatchSchema.safeParse({ ...dto, lines: [] }).success).toBe(false);
    expect(dispatchSchema.safeParse({ ...dto, lines: [{ key: '|fg1', qty: 0 }] }).success).toBe(false);
    expect(dispatchSchema.safeParse({ ...dto, lines: [...dto.lines, ...dto.lines] }).success).toBe(false);
  });
  it('a rate contract may not list the same RO No. twice', () => {
    expect(cpoSchema.safeParse({ ...base, type: 'rc', rcValidity: '2027-12-31', lines: [{ itemId: 'fg1', rate: 10, salesCategory: 'HT' }],
      releases: [{ roNo: 'RO-1', lines: [ro('fg1')] }, { roNo: 'ro-1', lines: [ro('fg1')] }] }).success).toBe(false);
  });
});

describe('ready to send', () => {
  const row = (cpoId: string, schedule: number, delivered: number, allocated: number) => ({
    cpoId, code: cpoId, type: 'single' as const, customerId: 'c', poNo: 'x', roNo: null, itemId: 'fg', key: '|fg', lastDelDate: null, schedule, delivered, inProd: 0, allocated, pending: 0,
  });
  it('keeps held stock for its own order, then gives the rest to the earliest date', () => {
    const rows = [row('early', 50, 10, 0), row('held', 30, 0, 20)];
    expect([...readyToSend(rows, new Map([['fg', 45]])).values()]).toEqual([25, 20]);
    expect([...readyToSend(rows, new Map([['fg', 500]])).values()]).toEqual([40, 30]);
    expect([...readyToSend(rows, new Map([['fg', 5]])).values()]).toEqual([0, 5]);
    expect([...readyToSend(rows, new Map([['fg', -8]])).values()]).toEqual([0, 0]);
  });
});
