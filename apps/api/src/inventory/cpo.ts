import { Router, type Request } from 'express';
import { randomUUID } from 'node:crypto';
import { cpoAllocateSchema, cpoPendency, cpoSchema, round, type CpoData, docInScope, type PlanData, masterInScope, nextCode, type CpoDto, type MasterKind, type MasterRecord } from '@meltek/schema';
import { requirePermission } from '../auth/middleware.js';
import { actorOf, audit, companiesOf, param, store_, wrap } from '../http.js';
import type { Store } from '../store/index.js';
import { Refused, companyFor } from './docs.js';

// shortcut: CPOs are rows of the generic master table under a private kind, like GRNs and POs; give them a table if they need SQL reporting.
const CPO_KIND = 'cpo' as unknown as MasterKind;

const toDoc = (record: MasterRecord) => ({ id: record.id, code: record.code, data: record.data, createdAt: record.createdAt, updatedAt: record.updatedAt, createdBy: record.createdBy });

async function check(req: Request, store: Store, body: CpoDto): Promise<void> {
  const { allowed } = companiesOf(req);
  const customer = await store.getMaster(body.customerId);
  if (!customer || customer.kind !== 'customer' || !masterInScope(customer, allowed)) throw new Refused('Choose the customer from the Customer master.');
  const ids = body.lines.map(row => row.itemId);
  if (new Set(ids).size !== ids.length) throw new Refused('Each item can be on the order once.');
  for (const id of ids) {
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
    res.json(list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(toDoc));
  }));

  /** CPO Pendency: per order item (per release order item for a rate contract), scheduled against what production covers. */
  const pendencyOf = async (store: Store, cpos: MasterRecord[]) => {
    const plans = (await store.listMaster('plan' as unknown as MasterKind)).map(record => record.data as unknown as PlanData);
    return cpoPendency(cpos.map(record => ({ id: record.id, code: record.code ?? '', data: record.data as unknown as CpoData })), plans);
  };
  /**
   * Made to stock: the item's physical stock less what is already set aside for orders.
   * shortcut: allocations are never released until Dispatch Order consumes them; build that with dispatch.
   */
  const madeToStock = async (store: Store, itemId: string) => {
    const physical = round((await store.listStockMoves({ itemId })).filter(move => move.bucket === 'physical').reduce((sum, move) => sum + move.qty, 0));
    const allocated = round((await store.listMaster(CPO_KIND)).flatMap(record => (record.data as unknown as CpoData).allocations ?? [])
      .filter(a => a.itemId === itemId).reduce((sum, a) => sum + a.qty, 0));
    return { physical, allocated, available: Math.max(0, round(physical - allocated)) };
  };

  r.get('/cpo/pendency', requirePermission('cpo.view'), wrap(async (req, res) => {
    const store = store_(req);
    const { scope } = companiesOf(req);
    res.json(await pendencyOf(store, (await store.listMaster(CPO_KIND)).filter(record => docInScope(record, scope))));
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
    const record: MasterRecord = { ...existing, data: { ...body, company: existing.data.company ?? null, allocations: existing.data.allocations ?? [] } as Record<string, unknown>, updatedAt: new Date().toISOString() };
    await store.saveMaster([record]);
    await audit(store, 'cpo', record.id, 'edit', actorOf(req), existing.data, record.data);
    return res.json(toDoc(record));
  }));

  r.delete('/cpo/:id', requirePermission('cpo.delete'), refusing(async (req, res) => {
    const store = store_(req);
    const existing = await getCpo(req, store);
    await store.deleteMaster(existing.id);
    await audit(store, 'cpo', existing.id, 'delete', actorOf(req), existing.data, null);
    return res.status(204).end();
  }));

  return r;
}
