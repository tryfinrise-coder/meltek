import { describe, expect, it } from 'vitest';
import { addInside, availableOf, bomsOf, floorExcess, planLines, registerFigures, returnExcess, type GrnData, type PlanData, type PoData, type StockMove } from '@meltek/schema';

const plan = (over: Partial<PlanData> = {}) => ({
  itemId: 'sfg', qty: 10, status: 'progress', bom: [{ itemId: 'a', perUnit: 2 }, { itemId: 'b', perUnit: 1 }], returned: {}, consumed: {}, produced: null, jobOrder: { type: 'jobwork' },
  issues: [{ at: 't1', by: 'x', note: null, lines: [{ itemId: 'a', qty: 25 }, { itemId: 'b', qty: 4 }] }], ...over,
}) as unknown as PlanData;
const po = (over: Partial<PoData> = {}) => ({ id: 'p1', code: 'PO/1', createdAt: '2026-12-01', data: {
  vendorId: 'v', dueDate: '2027-01-05', status: 'partial', lines: [{ itemId: 'a', qty: 100, rate: 5, status: 'approved' }, { itemId: 'b', qty: 9, rate: 1, status: 'rejected' }], ...over } as unknown as PoData });
const grn = (receivedQty: number, cancelled = false) => ({ data: { poId: 'p1', cancelled: cancelled || undefined, lines: [{ itemId: 'a', receivedQty }] } as unknown as GrnData });
const figures = (input: Partial<Parameters<typeof registerFigures>[0]>) => registerFigures({ plans: [], pos: [], grns: [], opening: [], bomOf: () => [], ready: new Map(), factor: () => 1, vendor: id => id, item: id => ({ code: id, name: id }), order: id => id, ...input });

describe('Stock Register figures', () => {
  it('MIP is what approved lines of open POs still bring, in the stock UOM', () => {
    const { figures: got, mip } = figures({ pos: [po()], grns: [grn(40), grn(10, true)], factor: () => 3 });
    expect(got.get('a')).toMatchObject({ mip: 180, mipValue: 300 });
    expect(got.has('b')).toBe(false);
    expect(mip).toEqual([{ itemId: 'a', po: 'PO/1', vendor: 'v', due: '2027-01-05', planned: 300, received: 120, pending: 180, createdAt: '2026-12-01' }]);
    for (const status of ['pending', 'closed', 'cancelled', 'rejected'] as const) expect(figures({ pos: [po({ status })] }).mip).toEqual([]);
    expect(figures({ pos: [po()], grns: [grn(120)] }).mip).toEqual([]);
  });
  it('allocated, excess, job work and made to stock come from the plans', () => {
    const { figures: got } = figures({ plans: [plan(), plan({ status: 'completed', produced: 7 }), plan({ status: 'completed', produced: 5, cpo: { id: 'c', key: 'k' } })].map(data => ({ code: 'PRD-1', data })) });
    expect(got.get('a')).toMatchObject({ allocated: 0, excess: 5 });
    expect(got.get('b')).toMatchObject({ allocated: 6, excess: 0 });
    expect(got.get('sfg')!.made).toBe(7);
  });
  it('allocated names the open plans still waiting for the item', () => {
    const { alloc } = figures({ plans: [{ code: 'PRD-1', data: plan({ dueDate: '2027-01-05', cpo: { id: 'c', key: 'k' } }) }, { code: 'PRD-2', data: plan({ status: 'cancelled' }) }] });
    expect(alloc).toEqual([{ itemId: 'b', plan: 'PRD-1', makes: 'sfg', makesName: 'sfg', qty: 10, order: 'c', status: 'progress', due: '2027-01-05', required: 10, issued: 4, pending: 6, inside: 0 }]);
  });
  describe('the material for SFGs inside the item', () => {
    // FG: 0.1 glue, 3 × S. S: 0.05 glue, 1 × T. T: 0.028 glue. Ten FG need 1 + 1.5 + 0.84 = 3.34 glue.
    const part = (item: string, quantity: number) => ({ item, quantity });
    const bomOf = bomsOf([
      { id: 'fg', code: 'FG', kind: 'fg', data: { components: [part('GLUE', 0.1), part('S', 3)] } }, { id: 's', code: 'S', kind: 'sfg', data: { components: [part('GLUE', 0.05), part('T', 1)] } },
      { id: 't', code: 'T', kind: 'sfg', data: { components: [part('GLUE', 0.028)] } }, { id: 'glue', code: 'GLUE', kind: 'rm', data: {} },
    ] as unknown as Parameters<typeof bomsOf>[0]);
    const make = (code: string, itemId: string, qty: number, over: Partial<PlanData> = {}) => ({ code, data: plan({ itemId, qty, status: 'pending', bom: bomOf(itemId), issues: [], jobOrder: null, ...over }) });
    const glue = (plans: ReturnType<typeof make>[], ready: [string, number][] = [], more = {}) => figures({ plans, bomOf, ready: new Map(ready), ...more }).figures.get('glue')?.allocated;
    const order = make('PRD-1', 'fg', 10);
    it('is held by the plan, and named apart from what goes straight in', () => {
      expect(glue([order])).toBe(3.34);
      expect(figures({ plans: [order], bomOf }).alloc.find(line => line.itemId === 'glue')).toMatchObject({ required: 3.34, issued: 0, pending: 3.34, inside: 2.34 });
      expect(glue([make('PRD-1', 'fg', 10, { status: 'completed' }), make('PRD-2', 'fg', 10, { status: 'cancelled' })])).toBeUndefined();
    });
    it('stays the same total when the SFGs get their own plans, in any order', () => {
      expect(glue([order, make('PRD-2', 's', 30)])).toBe(3.34);
      expect(glue([make('PRD-0', 't', 30), make('PRD-2', 's', 30), order])).toBe(3.34);
      const { alloc } = figures({ plans: [order, make('PRD-2', 's', 30)], bomOf });
      expect(alloc.filter(line => line.itemId === 'glue').map(line => [line.plan, line.pending, line.inside])).toEqual([['PRD-1', 1, 0], ['PRD-2', 2.34, 0.84]]);
      // Made for a customer's own order, those pieces are not for this plan.
      expect(glue([order, make('PRD-2', 's', 30, { cpo: { id: 'c', key: 'k' } })])).toBe(5.68);
    });
    it('leaves out SFGs that are ready or on order, once, the oldest plan first', () => {
      expect(glue([order], [['s', 30]])).toBe(1);
      expect(glue([order], [['s', 10], ['t', 5]])).toBe(2.42);
      expect(glue([order], [['s', -4]])).toBe(3.34);
      expect(glue([order], [], { pos: [po({ lines: [{ itemId: 's', qty: 30, rate: 1, status: 'approved' }] } as unknown as Partial<PoData>)] })).toBe(1);
      const two = figures({ plans: [make('PRD-2', 'fg', 10), order], bomOf, ready: new Map([['s', 30]]) });
      expect(two.alloc.filter(line => line.itemId === 'glue').map(line => [line.plan, line.pending])).toEqual([['PRD-1', 1], ['PRD-2', 3.34]]);
      expect(two.spare.get('s')).toBe(0);
    });
    it('goes down as the material and the SFGs are issued', () => {
      const issue = (itemId: string, qty: number) => ({ issues: [{ at: 't', by: 'x', note: null, lines: [{ itemId, qty }] }] });
      expect(glue([make('PRD-1', 'fg', 10, issue('glue', 1))])).toBe(2.34);
      expect(glue([make('PRD-1', 'fg', 10, issue('s', 30))])).toBe(1);
    });
    it('a BOM that contains itself does not hang', () => {
      const got = new Map<string, number>();
      addInside('a', 2, id => (id === 'a' ? [{ itemId: 'b', perUnit: 1 }] : [{ itemId: 'a', perUnit: 1 }]), new Map(), (id, qty) => got.set(id, (got.get(id) ?? 0) + qty));
      expect([...got]).toEqual([['b', 2], ['a', 2]]);
    });
  });
  it('available matches the old register (RM-1153, RM-059)', () => {
    expect(availableOf(159.87, { mip: 546.13, excess: 2, allocated: 651 })).toBe(57);
    expect(availableOf(25600, { mip: 0, excess: 6882, allocated: 26784 })).toBe(5698);
  });
  it('opening is the first physical count', () => {
    const move = (type: string, bucket: string, qty: number) => ({ itemId: 'a', type, bucket, qty, at: 'd' }) as unknown as StockMove;
    expect(figures({ opening: [move('opening', 'physical', 9), move('opening', 'lost', 2), move('recon', 'physical', 1)] }).figures.get('a')!.opening).toEqual({ qty: 9, at: 'd' });
  });
});

describe('returning excess to physical', () => {
  it('takes it plan by plan, never more than the excess, and available does not change', () => {
    const plans = [{ data: plan() }, { data: plan({ status: 'completed' }) }, { data: plan({ consumed: { a: 23 } }) }];
    expect(plans.map(entry => floorExcess(entry.data).get('a') ?? 0)).toEqual([5, 0, 2]);
    const out = returnExcess(plans, 'a', 6);
    if (typeof out === 'string') throw new Error(out);
    expect(out.map(entry => entry.qty)).toEqual([5, 1]);
    expect(floorExcess(out[0]!.data).size).toBe(0);
    expect(planLines(out[0]!.data)[0]).toMatchObject({ balance: 20, pending: 0 });
    expect(returnExcess(plans, 'a', 8)).toMatch(/Only 7/);
    expect(returnExcess(plans, 'b', 1)).toMatch(/Only 0/);
  });
});
