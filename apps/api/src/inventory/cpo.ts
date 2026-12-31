import { Router, type Request } from 'express';
import { randomUUID } from 'node:crypto';
import { can, cpoAllocateSchema, cpoCloseSchema, cpoReopenSchema, customerReturnSchema, returnedOf, type CustomerReturnData, type CustomerReturnDoc, cpoPendency, planOutput, readyToSend, type GrnData, type Permission, type PoData, type WorkAlerts, cpoSchedule, cpoSchema, dispatchCancelSchema, dispatchSchema, isStockKind, round, type CpoData, type DispatchData, type StockMove, docInScope, type PlanData, masterInScope, nextCode, type CpoDto, type MasterKind, type MasterRecord } from '@meltek/schema';
import { requireAuth, requirePermission } from '../auth/middleware.js';
import { actorOf, audit, companiesOf, param, store_, wrap } from '../http.js';
import type { Store } from '../store/index.js';
import { Refused, companyFor } from './docs.js';

// shortcut: CPOs are rows of the generic master table under a private kind, like GRNs and POs; give them a table if they need SQL reporting.
const CPO_KIND = 'cpo' as unknown as MasterKind;

const DISPATCH_KIND = 'dispatch' as unknown as MasterKind;

const RETURN_KIND = 'creturn' as unknown as MasterKind;

const toDoc = (record: MasterRecord) => ({ id: record.id, code: record.code, data: record.data, createdAt: record.createdAt, updatedAt: record.updatedAt, createdBy: record.createdBy });

async function check(req: Request, store: Store, body: CpoDto): Promise<void> {
  const { allowed } = companiesOf(req);
  const customer = await store.getMaster(body.customerId);
  if (!customer || customer.kind !== 'customer' || !masterInScope(customer, allowed)) throw new Refused('Choose the customer from the Customer master.');
  for (const id of new Set(body.lines.map(row => row.itemId))) {
    const item = await store.getMaster(id);
    if (!item || (item.kind !== 'fg' && item.kind !== 'sfg') || !masterInScope(item, allowed)) throw new Refused('Every item must come from the FG or SFG master.');
  }
}

/** Customer order (CPO) registration: list, add, edit and delete. */
export function buildCpoRouter(): Router {
  const r = Router();
  const refusing = (fn: Parameters<typeof wrap>[0]) => wrap(async (req, res) => {
    try { return await fn(req, res); } catch (error) {
      if (error instanceof Refused) return res.status(400).json({ error: error.message });
      throw error;
    }
  });
  const getCpo = async (req: Request, store: Store) => {
    const record = await store.getMaster(param(req, 'id'));
    if (!record || record.kind !== CPO_KIND || !docInScope(record, companiesOf(req).allowed)) throw new Refused('That customer order no longer exists.');
    return record;
  };

  r.get('/cpo', requirePermission('cpo.view'), wrap(async (req, res) => {
    const { scope } = companiesOf(req);
    const list = (await store_(req).listMaster(CPO_KIND)).filter(record => docInScope(record, scope));
    const names = new Map((await store_(req).listUsers()).map(user => [user.email.toLowerCase(), user.name]));
    res.json(list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(record => ({ ...toDoc(record), createdByName: names.get(record.createdBy?.toLowerCase() ?? '') })));
  }));

  /** CPO Pendency: per order item (per release order item for a rate contract), scheduled against what production covers. */
  const pendencyOf = async (store: Store, cpos: MasterRecord[]) => {
    const plans = (await store.listMaster('plan' as unknown as MasterKind)).map(record => record.data as unknown as PlanData);
    return cpoPendency(cpos.map(record => ({ id: record.id, code: record.code ?? '', data: record.data as unknown as CpoData })), plans, await dispatchesOf(store), (await returnsOf(store)).map(entry => entry.data));
  };
  /** The pendency the caller may see. Stock is shared by every company's orders, so what is ready is worked out over all of them. */
  const pendencyWithReady = async (store: Store, scope: string[] | null) => {
    const cpos = await store.listMaster(CPO_KIND);
    const visible = new Set(cpos.filter(record => docInScope(record, scope)).map(record => record.id));
    const [rows, balances] = await Promise.all([pendencyOf(store, cpos), store.stockBalances()]);
    const ready = readyToSend(rows, new Map(balances.filter(balance => balance.bucket === 'physical').map(balance => [balance.itemId, balance.qty])));
    return rows.filter(row => visible.has(row.cpoId)).map(row => ({ ...row, ready: ready.get(`${row.cpoId}#${row.key}`) ?? 0 }));
  };
  const dispatchesOf = async (store: Store) => (await store.listMaster(DISPATCH_KIND)).map(record => record.data as unknown as DispatchData);
  const returnsOf = async (store: Store) => (await store.listMaster(RETURN_KIND)).map(record => toDoc(record) as unknown as CustomerReturnDoc);
  const physicalOf = async (store: Store, itemId: string) =>
    round((await store.listStockMoves({ itemId })).filter(move => move.bucket === 'physical').reduce((sum, move) => sum + move.qty, 0));
  /** Made to stock: the item's physical stock less what orders still hold of it, made for them or set aside. */
  const madeToStock = async (store: Store, itemId: string) => {
    const physical = await physicalOf(store, itemId);
    const allocated = round((await pendencyOf(store, await store.listMaster(CPO_KIND))).filter(row => row.itemId === itemId).reduce((sum, row) => sum + row.allocated, 0));
    return { physical, allocated, available: Math.max(0, round(physical - allocated)) };
  };

  r.get('/cpo/pendency', requirePermission('cpo.view'), wrap(async (req, res) => {
    const store = store_(req);
    res.json(await pendencyWithReady(store, companiesOf(req).scope));
  }));

  /** The bell: what needs someone today, each only for those who may open its page. */
  r.get('/alerts', requireAuth, wrap(async (req, res) => {
    const store = store_(req);
    const { scope } = companiesOf(req);
    const may = (permission: Permission) => can(req.user, permission);
    const docs = async <T>(kind: string) => (await store.listMaster(kind as unknown as MasterKind)).filter(record => docInScope(record, scope)).map(record => record.data as unknown as T);
    // The works' day, wherever the server runs.
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const count: WorkAlerts = {};
    if (may('cpo.view')) {
      const rows = (await pendencyWithReady(store, scope)).filter(row => row.delivered < row.schedule);
      count.overdueLines = rows.filter(row => row.lastDelDate && row.lastDelDate < today).length;
      count.readyLines = rows.filter(row => row.ready > 0).length;
    }
    if (may('production.view')) {
      const plans = await docs<PlanData>('plan');
      count.qcPlans = plans.filter(plan => planOutput(plan).waiting > 0).length;
      count.latePlans = plans.filter(plan => !['completed', 'cancelled'].includes(plan.status) && plan.dueDate && plan.dueDate < today).length;
    }
    if (may('inward.view')) count.iqcGrns = (await docs<GrnData>('grn')).filter(grn => grn.iqc === 'pending' && !grn.cancelled).length;
    if (may('purchase.view')) count.draftPos = (await docs<PoData>('po')).filter(po => po.status === 'pending').length;
    if (may('stock.view')) {
      const physical = new Map((await store.stockBalances()).filter(balance => balance.bucket === 'physical').map(balance => [balance.itemId, balance.qty]));
      count.lowItems = (await store.listMaster('rm')).filter(item => masterInScope(item, scope) && Number(item.data.reorderLevel) > 0 && (physical.get(item.id) ?? 0) <= Number(item.data.reorderLevel)).length;
    }
    res.json(count);
  }));

  /** Production Planning for one order line: the line's pendency and the item's stock that can be set aside. */
  r.get('/cpo/:id/plan', requirePermission('cpo.view'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getCpo(req, store);
    const row = (await pendencyOf(store, [record])).find(line => line.key === String(req.query.key ?? ''));
    if (!row) throw new Refused('That order line no longer exists.');
    return res.json({ row, stock: await madeToStock(store, row.itemId) });
  }));

  /** Allocate from Stock: set finished stock aside for an order line, up to what the line still needs and what is free. */
  r.post('/cpo/:id/allocate', requirePermission('production.create'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getCpo(req, store);
    const body = cpoAllocateSchema.parse(req.body);
    const row = (await pendencyOf(store, [record])).find(line => line.key === body.key);
    if (!row) throw new Refused('That order line no longer exists.');
    if (body.qty > row.pending) throw new Refused(`Only ${row.pending} is still pending on this line.`);
    const { available } = await madeToStock(store, row.itemId);
    if (body.qty > available) throw new Refused(`Only ${available} of this item is free in stock.`);
    const data = record.data as unknown as CpoData;
    const allocations = [...(data.allocations ?? []), { key: body.key, itemId: row.itemId, qty: body.qty, at: new Date().toISOString(), by: actorOf(req) }];
    const saved: MasterRecord = { ...record, data: { ...record.data, allocations }, updatedAt: new Date().toISOString() };
    await store.saveMaster([saved]);
    await audit(store, 'cpo', record.id, 'allocate from stock', actorOf(req), null, allocations.at(-1));
    return res.status(201).json(toDoc(saved));
  }));

  /** Short close: what is left of these lines will not be sent, so it is no longer pending anywhere. */
  r.post('/cpo/:id/close', requirePermission('cpo.edit'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getCpo(req, store);
    const { keys, reason } = cpoCloseSchema.parse(req.body);
    const rows = await pendencyOf(store, [record]);
    const at = new Date().toISOString();
    const added = keys.map(key => {
      const row = rows.find(line => line.key === key);
      if (!row) throw new Refused('One of the order lines no longer exists.');
      const qty = round(row.schedule - row.delivered);
      if (qty <= 0) throw new Refused('One of these items has nothing left to close. Refresh the page and try again.');
      return { key, itemId: row.itemId, qty, reason, at, by: actorOf(req) };
    });
    const saved: MasterRecord = { ...record, data: { ...record.data, closed: [...((record.data as unknown as CpoData).closed ?? []), ...added] }, updatedAt: at };
    await store.saveMaster([saved]);
    await audit(store, 'cpo', record.id, 'short close', actorOf(req), null, added);
    return res.json(toDoc(saved));
  }));

  r.post('/cpo/:id/reopen', requirePermission('cpo.edit'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getCpo(req, store);
    const { key } = cpoReopenSchema.parse(req.body);
    const before = (record.data as unknown as CpoData).closed ?? [];
    if (!before.some(entry => entry.key === key && !entry.reopened)) throw new Refused('That item is not closed.');
    const at = new Date().toISOString();
    const closed = before.map(entry => (entry.key === key && !entry.reopened ? { ...entry, reopened: { at, by: actorOf(req) } } : entry));
    const saved: MasterRecord = { ...record, data: { ...record.data, closed }, updatedAt: at };
    await store.saveMaster([saved]);
    await audit(store, 'cpo', record.id, 'reopen', actorOf(req), before, closed);
    return res.json(toDoc(saved));
  }));

  /* ── dispatch orders ── */
  r.get('/dispatch', requirePermission('cpo.view'), wrap(async (req, res) => {
    const { scope } = companiesOf(req);
    const list = (await store_(req).listMaster(DISPATCH_KIND)).filter(record => docInScope(record, scope));
    res.json(list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(toDoc));
  }));

  /** Physical stock of every item on an order, for the New Dispatch form. */
  r.get('/cpo/:id/stock', requirePermission('cpo.view'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getCpo(req, store);
    const ids = [...new Set((record.data as unknown as CpoData).lines.map(row => row.itemId))];
    return res.json(Object.fromEntries(await Promise.all(ids.map(async id => [id, await physicalOf(store, id)] as const))));
  }));

  /** Send goods against an order: never more than the line still has to get; physical stock goes down (it may go negative, as with material issue). */
  r.post('/dispatch', requirePermission('cpo.dispatch'), refusing(async (req, res) => {
    const store = store_(req);
    const body = dispatchSchema.parse(req.body);
    const order = await store.getMaster(body.cpoId);
    if (!order || order.kind !== CPO_KIND || !docInScope(order, companiesOf(req).allowed)) throw new Refused('That customer order no longer exists.');
    const rows = await pendencyOf(store, [order]);
    const schedule = cpoSchedule(order.data as unknown as CpoData);
    const now = new Date().toISOString();
    // shortcut: two dispatches saved in the same instant could take the same number; add a sequence table if that ever matters.
    const code = nextCode('DO-MEL-', (await store.listMaster(DISPATCH_KIND)).map(record => record.code));
    const lines: DispatchData['lines'] = [];
    const moves: StockMove[] = [];
    for (const { key, qty } of body.lines) {
      const row = rows.find(entry => entry.key === key);
      const item = row && await store.getMaster(row.itemId);
      if (!row || !item || !isStockKind(item.kind)) throw new Refused('One of the order lines no longer exists.');
      const left = round(row.schedule - row.delivered);
      if (qty > left) throw new Refused(`Only ${left} of ${item.code} is still to be dispatched on this order.`);
      lines.push({ key, itemId: item.id, qty, rate: schedule.find(entry => entry.key === key)!.rate });
      moves.push({
        id: randomUUID(), itemId: item.id, itemKind: item.kind, bucket: 'physical', qty: -qty, type: 'dispatch', ref: code, note: `${order.code}${body.invoiceNo ? ` · Invoice ${body.invoiceNo}` : ''}`,
        // The stock leaves on the dispatch date, so date-wise stock is right when it is entered later.
        at: body.date < now.slice(0, 10) ? `${body.date}T${now.slice(11)}` : now, actor: actorOf(req),
      });
    }
    const record: MasterRecord = {
      id: randomUUID(), kind: DISPATCH_KIND, code, status: 'active', data: { ...body, lines, company: order.data.company ?? null } as Record<string, unknown>,
      createdAt: now, updatedAt: now, createdBy: actorOf(req),
    };
    await store.saveMaster([record]);
    await store.addStockMoves(moves);
    await audit(store, 'dispatch', record.id, 'create', actorOf(req), null, record.data);
    return res.status(201).json(toDoc(record));
  }));

  /** Cancel a dispatch: puts back exactly the stock it took, today, and makes the quantity pending again. The record stays. */
  r.post('/dispatch/:id/cancel', requirePermission('cpo.dispatch'), refusing(async (req, res) => {
    const store = store_(req);
    const { reason } = dispatchCancelSchema.parse(req.body);
    const record = await store.getMaster(param(req, 'id'));
    if (!record || record.kind !== DISPATCH_KIND || !docInScope(record, companiesOf(req).allowed)) throw new Refused('That dispatch no longer exists.');
    if ((record.data as unknown as DispatchData).cancelled) throw new Refused(`${record.code} is already cancelled.`);
    if (returnedOf(record.id, await returnsOf(store)).size) throw new Refused(`Goods of ${record.code} already came back on a customer return. Cancel that return first.`);
    const now = new Date().toISOString();
    const taken = (await store.listStockMoves({ refPrefix: record.code! })).filter(move => move.ref === record.code && move.type === 'dispatch');
    const saved: MasterRecord = { ...record, data: { ...record.data, cancelled: { at: now, by: actorOf(req), reason } }, updatedAt: now };
    await store.saveMaster([saved]);
    await store.addStockMoves(taken.map(move => ({ ...move, id: randomUUID(), qty: -move.qty, note: `Dispatch cancelled: ${reason}`, at: now, actor: actorOf(req) })));
    await audit(store, 'dispatch', record.id, 'cancel', actorOf(req), record.data, saved.data);
    return res.json(toDoc(saved));
  }));

  /* ── customer returns ── */
  r.get('/dispatch-returns', requirePermission('cpo.view'), wrap(async (req, res) => {
    const { scope } = companiesOf(req);
    const list = (await store_(req).listMaster(RETURN_KIND)).filter(record => docInScope(record, scope));
    res.json(list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(toDoc));
  }));

  /** Goods of a dispatch came back: good pieces go to physical stock, rejected ones to rejected stock. */
  r.post('/dispatch/:id/return', requirePermission('cpo.dispatch'), refusing(async (req, res) => {
    const store = store_(req);
    const body = customerReturnSchema.parse(req.body);
    const dispatch = await store.getMaster(param(req, 'id'));
    if (!dispatch || dispatch.kind !== DISPATCH_KIND || !docInScope(dispatch, companiesOf(req).allowed)) throw new Refused('That dispatch no longer exists.');
    const sent = dispatch.data as unknown as DispatchData;
    if (sent.cancelled) throw new Refused(`${dispatch.code} was cancelled, so nothing can come back from it.`);
    if (body.date < sent.date) throw new Refused('The goods cannot come back before they were sent.');
    const back = returnedOf(dispatch.id, await returnsOf(store));
    const now = new Date().toISOString();
    // shortcut: two returns saved in the same instant could take the same number; add a sequence table if that ever matters.
    const code = nextCode('CR-MEL-', (await store.listMaster(RETURN_KIND)).map(record => record.code));
    const lines: CustomerReturnData['lines'] = [];
    const moves: StockMove[] = [];
    for (const { key, good, rejected } of body.lines) {
      const line = sent.lines.find(entry => entry.key === key);
      const item = line && await store.getMaster(line.itemId);
      if (!line || !item || !isStockKind(item.kind)) throw new Refused('One of the items is not on this dispatch.');
      const left = round(line.qty - (back.get(key) ?? 0));
      if (round(good + rejected) > left) throw new Refused(`Only ${left} of ${item.code} can still come back from ${dispatch.code}.`);
      lines.push({ key, itemId: item.id, good, rejected, rate: line.rate });
      for (const [bucket, qty] of [['physical', good], ['rejected', rejected]] as const) if (qty > 0) moves.push({
        id: randomUUID(), itemId: item.id, itemKind: item.kind, bucket, qty, type: 'creturn', ref: code, note: `${dispatch.code} · ${body.reason}`,
        at: body.date < now.slice(0, 10) ? `${body.date}T${now.slice(11)}` : now, actor: actorOf(req),
      });
    }
    const data: CustomerReturnData = { ...body, lines, cpoId: sent.cpoId, dispatchId: dispatch.id, dispatchCode: dispatch.code!, company: sent.company ?? null };
    const record: MasterRecord = { id: randomUUID(), kind: RETURN_KIND, code, status: 'active', data: data as unknown as Record<string, unknown>, createdAt: now, updatedAt: now, createdBy: actorOf(req) };
    await store.saveMaster([record]);
    await store.addStockMoves(moves);
    await audit(store, 'creturn', record.id, 'create', actorOf(req), null, record.data);
    return res.status(201).json(toDoc(record));
  }));

  /** Cancel a return entered by mistake: its goods leave stock again and count as delivered again. */
  r.post('/dispatch-returns/:id/cancel', requirePermission('cpo.dispatch'), refusing(async (req, res) => {
    const store = store_(req);
    const { reason } = dispatchCancelSchema.parse(req.body);
    const record = await store.getMaster(param(req, 'id'));
    if (!record || record.kind !== RETURN_KIND || !docInScope(record, companiesOf(req).allowed)) throw new Refused('That customer return no longer exists.');
    const data = record.data as unknown as CustomerReturnData;
    if (data.cancelled) throw new Refused(`${record.code} is already cancelled.`);
    if (data.replace) {
      const order = await store.getMaster(data.cpoId);
      const rows = order ? await pendencyOf(store, [order]) : [];
      for (const line of data.lines) {
        const row = rows.find(entry => entry.key === line.key);
        if (!row || round(row.schedule - row.delivered) < round(line.good + line.rejected)) throw new Refused('The replacement was already sent, or the rest of the order was closed since. Undo that first.');
      }
    }
    const now = new Date().toISOString();
    const booked = (await store.listStockMoves({ refPrefix: record.code! })).filter(move => move.ref === record.code && move.type === 'creturn');
    const saved: MasterRecord = { ...record, data: { ...record.data, cancelled: { at: now, by: actorOf(req), reason } }, updatedAt: now };
    await store.saveMaster([saved]);
    await store.addStockMoves(booked.map(move => ({ ...move, id: randomUUID(), qty: -move.qty, note: `Return cancelled: ${reason}`, at: now, actor: actorOf(req) })));
    await audit(store, 'creturn', record.id, 'cancel', actorOf(req), record.data, saved.data);
    return res.json(toDoc(saved));
  }));

  r.post('/cpo', requirePermission('cpo.create'), refusing(async (req, res) => {
    const store = store_(req);
    const body = cpoSchema.parse(req.body);
    await check(req, store, body);
    // shortcut: two orders saved in the same instant could take the same number; add a sequence table if that ever matters.
    const code = nextCode('PO-', (await store.listMaster(CPO_KIND)).map(record => record.code));
    const now = new Date().toISOString();
    const record: MasterRecord = {
      id: randomUUID(), kind: CPO_KIND, code, status: 'active', data: { ...body, company: await companyFor(req, store) } as Record<string, unknown>,
      createdAt: now, updatedAt: now, createdBy: actorOf(req),
    };
    await store.saveMaster([record]);
    await audit(store, 'cpo', record.id, 'create', actorOf(req), null, record.data);
    return res.status(201).json(toDoc(record));
  }));

  r.put('/cpo/:id', requirePermission('cpo.edit'), refusing(async (req, res) => {
    const store = store_(req);
    const existing = await getCpo(req, store);
    const body = cpoSchema.parse(req.body);
    await check(req, store, body);
    const record: MasterRecord = { ...existing, data: { ...body, company: existing.data.company ?? null, allocations: existing.data.allocations ?? [], closed: existing.data.closed ?? [] } as Record<string, unknown>, updatedAt: new Date().toISOString() };
    // What was already dispatched or short closed must still fit the order.
    const after = cpoSchedule(body as CpoData);
    for (const row of await pendencyOf(store, [existing])) {
      const kept = after.find(line => line.key === row.key);
      if (row.closed > 0 && (!kept || kept.schedule < round(row.delivered + row.closed))) {
        throw new Refused(`${row.closed} of ${(await store.getMaster(row.itemId))?.code ?? 'an item'}${row.roNo ? ` on ${row.roNo}` : ''} is short closed. Reopen it on the order page before changing that line.`);
      }
      if (row.delivered > 0 && (!kept || kept.schedule < row.delivered)) {
        throw new Refused(`${row.delivered} of ${(await store.getMaster(row.itemId))?.code ?? 'an item'}${row.roNo ? ` on ${row.roNo}` : ''} is already dispatched, so it must stay on the order with at least that Sch. Qty.`);
      }
    }
    await store.saveMaster([record]);
    await audit(store, 'cpo', record.id, 'edit', actorOf(req), existing.data, record.data);
    return res.json(toDoc(record));
  }));

  r.delete('/cpo/:id', requirePermission('cpo.delete'), refusing(async (req, res) => {
    const store = store_(req);
    const existing = await getCpo(req, store);
    if ((await dispatchesOf(store)).some(dispatch => dispatch.cpoId === existing.id && !dispatch.cancelled)) throw new Refused('Goods were already dispatched on this order, so it cannot be deleted. Cancel its dispatches first.');
    await store.deleteMaster(existing.id);
    await audit(store, 'cpo', existing.id, 'delete', actorOf(req), existing.data, null);
    return res.status(204).end();
  }));

  return r;
}
