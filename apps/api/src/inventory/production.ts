import { Router, type Request } from 'express';
import { randomUUID } from 'node:crypto';
import {
  excessReturnSchema, returnExcess, jobOrderSchema, nextCode, batchFigures, batchUse, planCheckSchema, fixIssue, planIssueFixSchema, planIssueSchema, planLines, planProduceSchema, planSchema, planStatusSchema, round,
  type MasterKind, type MasterRecord, type PlanData, type ProductionBatch, type StockKind, type StockMove, docInScope, masterInScope,
} from '@meltek/schema';
import { requirePermission } from '../auth/middleware.js';
import { actorOf, audit, companiesOf, param, store_, wrap } from '../http.js';
import { Refused, companyFor } from './docs.js';
import type { Store } from '../store/index.js';

/* shortcut: plans are rows of the generic master table under the private kind 'plan', like GRNs. */
const PLAN_KIND = 'plan' as unknown as MasterKind;


async function getPlan(req: Request, store: Store, id: string): Promise<MasterRecord & { data: PlanData }> {
  const record = await store.getMaster(id);
  if (!record || record.kind !== PLAN_KIND || !docInScope(record, companiesOf(req).allowed)) throw new Refused('That production plan no longer exists.');
  return record as MasterRecord & { data: PlanData };
}

async function stockItem(req: Request, store: Store, id: string): Promise<{ id: string; kind: StockKind }> {
  const item = await store.getMaster(id);
  if (!item || !['rm', 'sfg', 'fg'].includes(item.kind) || !masterInScope(item, companiesOf(req).allowed)) throw new Refused('One of the items no longer exists.');
  return { id: item.id, kind: item.kind as StockKind };
}

const save = (store: Store, record: MasterRecord, data: PlanData) =>
  store.saveMaster([{ ...record, data: data as unknown as Record<string, unknown>, updatedAt: new Date().toISOString() }]);
const toDoc = (record: MasterRecord, data: PlanData = record.data as unknown as PlanData) =>
  ({ id: record.id, code: record.code, data, createdAt: record.createdAt, createdBy: record.createdBy });

/** Production plans, job orders, material issue and recording production. */
export function buildProductionRouter(): Router {
  const r = Router();
  const refusing = (fn: (req: Request, res: import('express').Response) => Promise<unknown>) => wrap(async (req, res) => {
    try { return await fn(req, res); } catch (error) {
      if (error instanceof Refused) return res.status(400).json({ error: error.message });
      throw error;
    }
  });
  const move = (req: Request, item: { id: string; kind: StockKind }, bucket: StockMove['bucket'], qty: number, type: StockMove['type'], ref: string, note: string | null): StockMove => ({
    id: randomUUID(), itemId: item.id, itemKind: item.kind, bucket, qty: round(qty), type, ref, note, at: new Date().toISOString(), actor: actorOf(req),
  });

  r.get('/production/plans', requirePermission('production.view'), wrap(async (req, res) => {
    const { scope } = companiesOf(req);
    const list = (await store_(req).listMaster(PLAN_KIND)).filter(record => docInScope(record, scope));
    res.json(list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(record => toDoc(record)));
  }));

  r.post('/production/plans', requirePermission('production.create'), refusing(async (req, res) => {
    const store = store_(req);
    const body = planSchema.parse(req.body);
    const item = await store.getMaster(body.itemId);
    if (!item || (item.kind !== 'sfg' && item.kind !== 'fg') || !masterInScope(item, companiesOf(req).allowed)) throw new Refused('Choose an SFG or FG item.');
    if (body.customerId && (await store.getMaster(body.customerId))?.kind !== 'customer') throw new Refused('Choose a customer from the Customer master.');
    // A plan for a customer order belongs to the order's company; any other to the one chosen in the top bar.
    let company: string | null = null;
    if (body.cpo) {
      const cpo = await store.getMaster(body.cpo.id);
      if (!cpo || (cpo.kind as string) !== 'cpo' || !docInScope(cpo, companiesOf(req).allowed)) throw new Refused('That customer order no longer exists.');
      company = String(cpo.data.company ?? '') || null;
    }
    company ??= await companyFor(req, store);
    // The BOM names components by code; turn them into item ids now, so later master edits do not change this plan.
    const byCode = new Map([...(await store.listMaster('rm')), ...(await store.listMaster('sfg')), ...(await store.listMaster('fg'))].map(record => [record.code, record.id]));
    const components = Array.isArray(item.data.components) ? (item.data.components as { item?: unknown; quantity?: unknown }[]) : [];
    const bom: PlanData['bom'] = [];
    for (const component of components) {
      const id = byCode.get(String(component.item ?? ''));
      if (!id) throw new Refused(`BOM component ${String(component.item ?? '?')} of ${item.code} is not in the RM, SFG or FG master.`);
      const existing = bom.find(line => line.itemId === id);
      if (existing) existing.perUnit = round(existing.perUnit + (Number(component.quantity) || 0));
      else bom.push({ itemId: id, perUnit: round(Number(component.quantity) || 0) });
    }
    if (!bom.length) throw new Refused(`${item.code} has no consumed components. Add its BOM in the ${item.kind.toUpperCase()} master first.`);

    const plans = await store.listMaster(PLAN_KIND);
    // shortcut: two plans saved in the same instant could take the same number; add a sequence table if that ever matters.
    const code = nextCode('PRD-', plans.map(plan => plan.code));
    const data: PlanData = {
      itemId: item.id, itemKind: item.kind, qty: body.qty, customerId: body.customerId || null, customerPo: body.customerPo || null, cpo: body.cpo ?? null, endDate: body.endDate || null, inspectionDate: body.inspectionDate || null, dispatchDate: body.dispatchDate || null,
      startDate: body.startDate || null, dueDate: body.dueDate || null, note: body.note || null, status: 'pending',
      issueCode: `MI-${new Date().getFullYear()}-${code.slice(4)}`, bom, jobOrder: null, issues: [], produced: null, completedAt: null, returned: {}, consumed: {},
    };
    const now = new Date().toISOString();
    const record: MasterRecord = { id: randomUUID(), kind: PLAN_KIND, code, status: 'active', data: { ...data, company } as unknown as Record<string, unknown>, createdAt: now, updatedAt: now, createdBy: actorOf(req) };
    await store.saveMaster([record]);
    await audit(store, 'plan', record.id, 'create', actorOf(req), null, data);
    return res.status(201).json(toDoc(record));
  }));

  /** One job order per plan, for all the plans ticked together or for none of them. */
  r.post('/production/job-orders', requirePermission('production.create'), refusing(async (req, res) => {
    const store = store_(req);
    const body = jobOrderSchema.parse(req.body);
    if (body.type === 'jobwork') {
      const vendor = await store.getMaster(body.vendorId!);
      if (vendor?.kind !== 'vendor' || !masterInScope(vendor, companiesOf(req).allowed)) throw new Refused('Choose the job worker from the Vendor master.');
    }
    const records = [];
    for (const id of body.planIds) {
      const record = await getPlan(req, store, id);
      if (record.data.jobOrder) throw new Refused(`${record.code} already has a job order.`);
      if (['cancelled', 'completed'].includes(record.data.status)) throw new Refused(`${record.code} is ${record.data.status}.`);
      records.push(record);
    }
    const codes = (await store.listMaster(PLAN_KIND)).map(plan => (plan.data as unknown as PlanData).jobOrder?.code ?? null);
    const at = new Date().toISOString();
    const saved = records.map(record => {
      const code = nextCode('JOB-MEL-', codes);
      codes.push(code);
      const jobOrder: PlanData['jobOrder'] = { code, type: body.type, vendorId: body.type === 'jobwork' ? body.vendorId! : null, at, by: actorOf(req), startDate: body.startDate || null, dueDate: body.dueDate || null };
      return { ...record, updatedAt: at, data: { ...record.data, jobOrder } };
    });
    await store.saveMaster(saved as unknown as MasterRecord[]);
    for (const record of saved) await audit(store, 'plan', record.id, 'job order', actorOf(req), null, record.data.jobOrder);
    return res.status(201).json(saved.map(record => toDoc(record)));
  }));

  r.post('/production/plans/:id/status', requirePermission('production.create'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getPlan(req, store, param(req, 'id'));
    const { status } = planStatusSchema.parse(req.body);
    if (record.data.status === 'completed') throw new Refused('This plan is completed.');
    if (status === 'cancelled' && record.data.batches?.length) throw new Refused('Some of this plan is already made. Finish it under Record production instead of cancelling.');
    if (status === 'cancelled' && planLines(record.data).some(line => line.balance > 0)) throw new Refused('Material is still issued to this plan. Finish it under Record production, returning what is left, instead of cancelling.');
    const data: PlanData = { ...record.data, status };
    await save(store, record, data);
    await audit(store, 'plan', record.id, 'status', actorOf(req), record.data.status, status);
    return res.json(toDoc(record, data));
  }));

  r.post('/production/plans/:id/issue', requirePermission('production.issue'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getPlan(req, store, param(req, 'id'));
    const body = planIssueSchema.parse(req.body);
    const plan = record.data;
    if (!plan.jobOrder) throw new Refused('Create the job order for this plan before issuing material.');
    if (['cancelled', 'completed', 'hold'].includes(plan.status)) throw new Refused(`This plan is ${plan.status === 'hold' ? 'on hold' : plan.status}.`);
    if (new Set(body.lines.map(line => line.itemId)).size !== body.lines.length) throw new Refused('Each item once per issue.');
    const moves: StockMove[] = [];
    for (const line of body.lines) {
      if (!plan.bom.some(component => component.itemId === line.itemId)) throw new Refused('Only items in this plan\'s BOM can be issued.');
      const item = await stockItem(req, store, line.itemId);
      const note = plan.jobOrder.code;
      moves.push(move(req, item, 'physical', -line.qty, 'issue', plan.issueCode, note), move(req, item, 'wip', line.qty, 'issue', plan.issueCode, note));
    }
    const data: PlanData = {
      ...plan, status: plan.status === 'pending' ? 'progress' : plan.status,
      issues: [...plan.issues, { at: new Date().toISOString(), by: actorOf(req), note: body.note || null, lines: body.lines }],
    };
    await save(store, record, data);
    await store.addStockMoves(moves);
    await audit(store, 'plan', record.id, 'issue', actorOf(req), null, body);
    return res.json(toDoc(record, data));
  }));

  /** Correct a saved issue: only the difference moves between the store and the floor, and never what is already used. */
  r.post('/production/plans/:id/issue/fix', requirePermission('production.issue'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getPlan(req, store, param(req, 'id'));
    const body = planIssueFixSchema.parse(req.body);
    const result = fixIssue(record.data, body, actorOf(req), new Date().toISOString());
    if (typeof result === 'string') throw new Refused(result);
    const moves: StockMove[] = [];
    for (const { itemId, qty } of result.changes) {
      const item = await stockItem(req, store, itemId);
      const note = `Issue corrected: ${body.reason}`;
      moves.push(move(req, item, 'physical', -qty, 'issue', record.data.issueCode, note), move(req, item, 'wip', qty, 'issue', record.data.issueCode, note));
    }
    await save(store, record, result.plan);
    await store.addStockMoves(moves);
    await audit(store, 'plan', record.id, 'correct issue', actorOf(req), record.data.issues, result.plan.issues);
    return res.json(toDoc(record, result.plan));
  }));

  /** Stock Register, Excess Qty: material on the floor beyond what its plans need goes back to the store, oldest plan first. */
  r.post('/stock/excess/return', requirePermission('production.issue'), refusing(async (req, res) => {
    const store = store_(req);
    const { itemId, qty } = excessReturnSchema.parse(req.body);
    const item = await stockItem(req, store, itemId);
    const plans = (await store.listMaster(PLAN_KIND)).filter(record => docInScope(record, companiesOf(req).allowed))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)) as unknown as (MasterRecord & { data: PlanData })[];
    const back = returnExcess(plans, itemId, qty);
    if (typeof back === 'string') throw new Refused(back);
    const note = 'Excess returned to store';
    for (const { plan, data } of back) await save(store, plan, data);
    await store.addStockMoves(back.flatMap(entry => [
      move(req, item, 'wip', -entry.qty, 'return', entry.data.issueCode, note), move(req, item, 'physical', entry.qty, 'return', entry.data.issueCode, note)]));
    for (const entry of back) await audit(store, 'plan', entry.plan.id, 'return excess', actorOf(req), null, { itemId, qty: entry.qty });
    return res.json({ returned: qty });
  }));

  /** Record a batch made. It waits in quality check unless the item's master says none is needed; "finish" also settles the material and closes the plan. */
  r.post('/production/plans/:id/produce', requirePermission('production.create'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getPlan(req, store, param(req, 'id'));
    const body = planProduceSchema.parse(req.body);
    const plan = record.data;
    if (['cancelled', 'completed'].includes(plan.status)) throw new Refused(`This plan is ${plan.status}.`);
    if (!plan.jobOrder) throw new Refused('This plan has no job order yet.');
    if (plan.status === 'hold' && !body.finish) throw new Refused('This plan is on hold. Resume it first, or record its last batch.');
    const use = batchUse(plan, body.qty);
    const moves: StockMove[] = [];
    const returned = { ...plan.returned };
    const consumed = { ...plan.consumed };
    for (const line of planLines(plan)) {
      const back = body.finish ? body.returns.find(entry => entry.itemId === line.itemId)?.qty ?? 0 : 0;
      if (back > line.balance) throw new Refused(`Only ${line.balance} of an item is in WIP to return.`);
      const used = body.finish ? round(line.balance - back) : use.get(line.itemId) ?? 0;
      if (!back && !used) continue;
      const item = await stockItem(req, store, line.itemId);
      if (back > 0) moves.push(move(req, item, 'wip', -back, 'return', plan.issueCode, 'Returned to store'), move(req, item, 'physical', back, 'return', plan.issueCode, 'Returned to store'));
      if (used > 0) moves.push(move(req, item, 'wip', -used, 'production', plan.issueCode, 'Consumed'));
      returned[line.itemId] = round((returned[line.itemId] ?? 0) + back);
      consumed[line.itemId] = round((consumed[line.itemId] ?? 0) + used);
    }
    const now = new Date().toISOString();
    const batches = [...(plan.batches ?? [])];
    if (body.qty > 0) {
      const inspect = (await store.getMaster(plan.itemId))?.data.qualityInspection !== 'Not-required';
      const codes = (await store.listMaster(PLAN_KIND)).flatMap(entry => (entry.data as unknown as PlanData).batches?.map(made => made.code) ?? []);
      const batch: ProductionBatch = { code: nextCode('PIN-MEL-', codes), at: now, by: actorOf(req), date: body.date || null, qty: body.qty, note: body.note || null, inspect, checks: [] };
      batches.push(batch);
      moves.push(move(req, await stockItem(req, store, plan.itemId), inspect ? 'inspection' : 'physical', body.qty, 'production', batch.code, body.note || 'Produced'));
    }
    const data: PlanData = {
      ...plan, batches, returned, consumed, produced: round((plan.produced ?? 0) + body.qty),
      status: body.finish ? 'completed' : plan.status === 'pending' ? 'progress' : plan.status, completedAt: body.finish ? now : null,
    };
    await save(store, record, data);
    await store.addStockMoves(moves);
    await audit(store, 'plan', record.id, body.finish ? 'complete' : 'produce', actorOf(req), null, body);
    return res.json(toDoc(record, data));
  }));

  /** Final quality check: what waits is passed into stock, rejected, or kept waiting for rework. */
  r.post('/production/plans/:id/check', requirePermission('production.check'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getPlan(req, store, param(req, 'id'));
    const body = planCheckSchema.parse(req.body);
    const batch = record.data.batches?.find(entry => entry.code === body.batch);
    if (!batch) throw new Refused('That batch no longer exists.');
    const { waiting } = batchFigures(batch);
    if (waiting <= 0) throw new Refused(`${batch.code} is already checked.`);
    if (round(body.passed + body.rework + body.rejected) !== waiting) throw new Refused(`Passed, rework and rejected together must be the ${waiting} waiting.`);
    const item = await stockItem(req, store, record.data.itemId);
    const moves: StockMove[] = [];
    const out = round(body.passed + body.rejected);
    if (out > 0) moves.push(move(req, item, 'inspection', -out, 'fqc', batch.code, 'Checked'));
    if (body.passed > 0) moves.push(move(req, item, 'physical', body.passed, 'fqc', batch.code, 'Passed'));
    if (body.rejected > 0) moves.push(move(req, item, 'rejected', body.rejected, 'fqc', batch.code, body.reason || 'Rejected'));
    const check = { at: new Date().toISOString(), by: actorOf(req), passed: body.passed, rework: body.rework, rejected: body.rejected, reason: body.reason || null };
    const data: PlanData = { ...record.data, batches: record.data.batches!.map(entry => (entry === batch ? { ...entry, checks: [...entry.checks, check] } : entry)) };
    await save(store, record, data);
    if (moves.length) await store.addStockMoves(moves);
    await audit(store, 'plan', record.id, 'quality check', actorOf(req), null, body);
    return res.json(toDoc(record, data));
  }));

  return r;
}
