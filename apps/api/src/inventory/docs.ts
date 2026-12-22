import { Router, type Request } from 'express';
import { randomUUID } from 'node:crypto';
import {
  CHALLAN_BUCKET, applyApproval, challanSchema, poApprovalSchema, poBatchSchema, poSchema, type PoDto, checkIqc, grnSchema, iqcSchema, indentSchema, issueSchema, isStockKind, nextCode, round,
  type ChallanData, type GrnData, type GrnLine, type IndentData, type PoData, type MasterKind, type MasterRecord, type Permission,
  type StockBucket, type StockKind, type StockMove, type StockMoveType, docInScope, masterInScope,
} from '@meltek/schema';
import { requirePermission } from '../auth/middleware.js';
import { actorOf, audit, companiesOf, param, store_, wrap } from '../http.js';
import type { Store } from '../store/index.js';

/*
 * shortcut: GRNs, return challans and indents are rows of the generic master table under private
 * kinds (like custom roles), so all three stores hold them with no new table. Their stock effect
 * lives in the stock_move ledger. Move them to their own tables if they need SQL reporting.
 */
const DOC_KINDS = { grn: 'grn', challan: 'challan', indent: 'indent', po: 'po' } as const;
type DocKind = keyof typeof DOC_KINDS;
const kindOf = (doc: DocKind) => DOC_KINDS[doc] as unknown as MasterKind;
const VIEW: Record<DocKind, Permission> = { grn: 'inward.view', challan: 'returns.view', indent: 'indent.view', po: 'purchase.view' };

export class Refused extends Error {}

/** Every new document belongs to the company chosen in the top bar; none chosen is refused once companies exist. */
export async function companyFor(req: Request, store: Store): Promise<string | null> {
  const { selected } = companiesOf(req);
  if (!selected && (await store.listMaster('vertical')).length) throw new Refused('Choose the company you are working for in the top bar first.');
  return selected;
}

async function stockItem(req: Request, store: Store, id: string, only?: StockKind): Promise<MasterRecord & { kind: StockKind }> {
  const item = await store.getMaster(id);
  if (!item || !isStockKind(item.kind) || (only && item.kind !== only) || !masterInScope(item, companiesOf(req).allowed)) throw new Refused('One of the items no longer exists.');
  return item as MasterRecord & { kind: StockKind };
}

async function vendor(req: Request, store: Store, id: string | null | undefined): Promise<void> {
  const record = id ? await store.getMaster(id) : null;
  if (!record || record.kind !== 'vendor' || !masterInScope(record, companiesOf(req).allowed)) throw new Refused('Choose a vendor from the Vendor master.');
}

async function balance(store: Store, itemId: string, bucket: StockBucket): Promise<number> {
  const moves = await store.listStockMoves({ itemId });
  return round(moves.filter(move => move.bucket === bucket).reduce((sum, move) => sum + move.qty, 0));
}

async function getDoc<T>(req: Request, store: Store, doc: DocKind, id: string): Promise<MasterRecord & { data: T }> {
  const record = await store.getMaster(id);
  if (!record || record.kind !== kindOf(doc) || !docInScope(record, companiesOf(req).allowed)) throw new Refused('That document no longer exists.');
  return record as MasterRecord & { data: T };
}

async function newDoc(store: Store, req: Request, doc: DocKind, prefix: string, data: object): Promise<MasterRecord> {
  // shortcut: two documents saved in the same instant could take the same number; add a sequence table if that ever matters.
  const code = nextCode(prefix, (await store.listMaster(kindOf(doc))).map(record => record.code));
  const company = await companyFor(req, store);
  const now = new Date().toISOString();
  const record: MasterRecord = {
    id: randomUUID(), kind: kindOf(doc), code, status: 'active', data: { ...data, company } as Record<string, unknown>,
    createdAt: now, updatedAt: now, createdBy: actorOf(req),
  };
  await store.saveMaster([record]);
  return record;
}

const move = (req: Request, item: { id: string; kind: StockKind }, bucket: StockBucket, qty: number, type: StockMoveType, ref: string, note: string | null): StockMove => ({
  id: randomUUID(), itemId: item.id, itemKind: item.kind, bucket, qty: round(qty), type, ref, note, at: new Date().toISOString(), actor: actorOf(req),
});

const toDoc = (record: MasterRecord) => ({ id: record.id, code: record.code, data: record.data, createdAt: record.createdAt, createdBy: record.createdBy });

/** Inventory documents: material inward (GRN) with IQC, return challans, consumable indents with issue slips. */
export function buildInventoryDocsRouter(): Router {
  const r = Router();
  const refusing = (fn: Parameters<typeof wrap>[0]) => wrap(async (req, res) => {
    try { return await fn(req, res); } catch (error) {
      if (error instanceof Refused) return res.status(400).json({ error: error.message });
      throw error;
    }
  });

  for (const doc of Object.keys(DOC_KINDS) as DocKind[]) {
    r.get(`/inventory/${doc}`, requirePermission(VIEW[doc]), wrap(async (req, res) => {
      const { scope } = companiesOf(req);
      const list = (await store_(req).listMaster(kindOf(doc))).filter(record => docInScope(record, scope));
      res.json(list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(toDoc));
    }));
  }

  /* ── material inward ── */
  r.post('/inventory/grn', requirePermission('inward.create'), refusing(async (req, res) => {
    const store = store_(req);
    const body = grnSchema.parse(req.body);
    await vendor(req, store, body.vendorId);
    if (body.type === 'replacement') {
      const challan = await getDoc<ChallanData>(req, store, 'challan', body.challanId!);
      if (challan.data.type !== 'rejected') throw new Refused('Only a rejected-goods challan is replaced.');
    }
    let poNo = body.poNo || null;
    if (body.poId) {
      if (body.type === 'replacement') throw new Refused('A replacement comes in against its challan, not a PO.');
      const po = await getDoc<PoData>(req, store, 'po', body.poId);
      if (po.data.vendorId !== body.vendorId) throw new Refused('That PO is for another vendor.');
      if (po.data.status !== 'approved' && po.data.status !== 'partial') throw new Refused('Only an approved PO can be received against.');
      for (const line of body.lines) {
        if (!po.data.lines.some(poLine => poLine.itemId === line.itemId && poLine.status === 'approved')) throw new Refused('Every item must be an approved line of the PO.');
      }
      poNo = po.code;
    }
    const items = await Promise.all(body.lines.map(line => stockItem(req, store, line.itemId)));
    const lines: GrnLine[] = body.lines.map((line, index) => ({
      itemId: line.itemId, orderedQty: line.orderedQty ?? null, receivedQty: line.receivedQty, factor: line.factor,
      stockQty: round(line.receivedQty * line.factor), rate: line.rate ?? null, gstPercent: line.gstPercent ?? null,
      inspect: items[index]!.data.qualityInspection === 'Required', accepted: null, rejected: null, reason: null,
    }));
    const data: GrnData = {
      type: body.type, vendorId: body.vendorId, invoiceNo: body.invoiceNo || null, invoiceDate: body.invoiceDate || null,
      poNo, poId: body.poId || null, transport: body.transport || null, challanId: body.type === 'replacement' ? body.challanId! : null,
      note: body.note || null, lines, iqc: lines.some(line => line.inspect) ? 'pending' : 'not-needed', iqcReason: null, iqcAt: null, iqcBy: null,
    };
    const record = await newDoc(store, req, 'grn', 'GRN-MEL-', data);
    // Goods that need inspection wait in IQC; the rest go straight to usable stock.
    await store.addStockMoves(lines.map((line, index) => move(req, items[index]!, line.inspect ? 'inspection' : 'physical', line.stockQty, 'grn', record.code!, data.invoiceNo ? `Invoice ${data.invoiceNo}` : null)));
    await audit(store, 'grn', record.id, 'create', actorOf(req), null, data);
    return res.status(201).json(toDoc(record));
  }));

  r.post('/inventory/grn/:id/iqc', requirePermission('iqc.inspect'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getDoc<GrnData>(req, store, 'grn', param(req, 'id'));
    const body = iqcSchema.parse(req.body);
    const result = checkIqc(record.data, body);
    if (typeof result === 'string') throw new Refused(result);
    const moves: StockMove[] = [];
    for (const line of result.lines) {
      if (!line.inspect) continue;
      const item = await stockItem(req, store, line.itemId);
      moves.push(move(req, item, 'inspection', -line.stockQty, 'iqc', record.code!, null));
      if (line.accepted) moves.push(move(req, item, 'physical', line.accepted, 'iqc', record.code!, 'Approved in IQC'));
      if (line.rejected) moves.push(move(req, item, 'rejected', line.rejected, 'iqc', record.code!, line.reason));
    }
    const data: GrnData = { ...record.data, lines: result.lines, iqc: result.status, iqcReason: body.reason || null, iqcAt: new Date().toISOString(), iqcBy: actorOf(req) };
    await store.saveMaster([{ ...record, data: data as unknown as Record<string, unknown>, updatedAt: data.iqcAt! }]);
    await store.addStockMoves(moves);
    await audit(store, 'grn', record.id, 'iqc', actorOf(req), record.data, data);
    return res.json(toDoc({ ...record, data: data as unknown as Record<string, unknown> }));
  }));

  /* ── return challan ── */
  r.post('/inventory/challan', requirePermission('returns.create'), refusing(async (req, res) => {
    const store = store_(req);
    const body = challanSchema.parse(req.body);
    const bucket = CHALLAN_BUCKET[body.type];
    const items: (MasterRecord & { kind: StockKind })[] = [];
    for (const line of body.lines) {
      const item = await stockItem(req, store, line.itemId);
      await vendor(req, store, body.type === 'scrap' ? body.vendorId : line.vendorId);
      const held = await balance(store, item.id, bucket);
      if (line.qty > held) throw new Refused(`${item.code ?? 'An item'} has only ${held} ${bucket} to send.`);
      items.push(item);
    }
    const data: ChallanData = {
      type: body.type, vendorId: body.type === 'scrap' ? body.vendorId! : null, note: body.note || null,
      lines: body.lines.map(line => ({ itemId: line.itemId, vendorId: body.type === 'scrap' ? body.vendorId! : line.vendorId!, qty: line.qty })),
    };
    const record = await newDoc(store, req, 'challan', 'SRC-MEL-', data);
    await store.addStockMoves(data.lines.map((line, index) => move(req, items[index]!, bucket, -line.qty, 'return', record.code!, data.note)));
    await audit(store, 'challan', record.id, 'create', actorOf(req), null, data);
    return res.status(201).json(toDoc(record));
  }));

  /* ── consumable indent ── */
  r.post('/inventory/indent', requirePermission('indent.create'), refusing(async (req, res) => {
    const store = store_(req);
    const body = indentSchema.parse(req.body);
    for (const line of body.lines) await stockItem(req, store, line.itemId, 'rm');
    const data: IndentData = {
      purpose: body.purpose, department: body.department, note: body.note || null, cancelled: false,
      lines: body.lines.map(line => ({ itemId: line.itemId, qty: line.qty, note: line.note || null, issued: 0 })),
    };
    const record = await newDoc(store, req, 'indent', `CI-${new Date().getFullYear()}-`, data);
    await audit(store, 'indent', record.id, 'create', actorOf(req), null, data);
    return res.status(201).json(toDoc(record));
  }));

  r.post('/inventory/indent/:id/issue', requirePermission('indent.issue'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getDoc<IndentData>(req, store, 'indent', param(req, 'id'));
    const body = issueSchema.parse(req.body);
    if (record.data.cancelled) throw new Refused('This indent was cancelled.');
    if (body.lines.length !== record.data.lines.length) throw new Refused('The issue slip does not match the indent.');
    const moves: StockMove[] = [];
    const lines = [];
    for (const [index, line] of record.data.lines.entries()) {
      const qty = body.lines[index]!;
      if (round(line.issued + qty) > line.qty) throw new Refused(`Line ${index + 1}: only ${round(line.qty - line.issued)} is still to issue.`);
      if (qty > 0) moves.push(move(req, await stockItem(req, store, line.itemId), 'physical', -qty, 'issue', record.code!, body.note || `${record.data.department}: ${record.data.purpose}`));
      lines.push({ ...line, issued: round(line.issued + qty) });
    }
    if (!moves.length) throw new Refused('Enter a quantity to issue.');
    const data: IndentData = { ...record.data, lines };
    await store.saveMaster([{ ...record, data: data as unknown as Record<string, unknown>, updatedAt: new Date().toISOString() }]);
    await store.addStockMoves(moves);
    await audit(store, 'indent', record.id, 'issue', actorOf(req), record.data, data);
    return res.json(toDoc({ ...record, data: data as unknown as Record<string, unknown> }));
  }));

  r.post('/inventory/indent/:id/cancel', requirePermission('indent.issue'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getDoc<IndentData>(req, store, 'indent', param(req, 'id'));
    if (record.data.cancelled) throw new Refused('This indent is already cancelled.');
    const data: IndentData = { ...record.data, cancelled: true };
    await store.saveMaster([{ ...record, data: data as unknown as Record<string, unknown>, updatedAt: new Date().toISOString() }]);
    await audit(store, 'indent', record.id, 'cancel', actorOf(req), record.data, data);
    return res.json(toDoc({ ...record, data: data as unknown as Record<string, unknown> }));
  }));

  /* ── purchase orders ── */
  const createPo = async (req: Request, body: PoDto) => {
    const store = store_(req);
    await vendor(req, store, body.vendorId);
    if (body.companyId && (await store.getMaster(body.companyId))?.kind !== 'vertical') throw new Refused('Choose the company from the Vertical master.');
    for (const line of body.lines) await stockItem(req, store, line.itemId, 'rm');
    const enquiryNo = nextCode('ENQ-', (await store.listMaster(kindOf('po'))).map(record => (record.data as unknown as PoData).enquiryNo));
    const data: PoData = {
      enquiryNo, vendorId: body.vendorId, companyId: body.companyId || null, dueDate: body.dueDate || null, note: body.note || null,
      lines: body.lines.map(line => ({ itemId: line.itemId, qty: line.qty, rate: line.rate, gstPercent: line.gstPercent ?? null, status: 'pending', reason: null })),
      status: 'pending', reason: null, approvedAt: null, approvedBy: null, closedAt: null, closedBy: null,
    };
    const record = await newDoc(store, req, 'po', 'PO/IS/', data);
    await audit(store, 'po', record.id, 'create', actorOf(req), null, data);
    return toDoc(record);
  };
  r.post('/inventory/po', requirePermission('purchase.create'), refusing(async (req, res) => res.status(201).json(await createPo(req, poSchema.parse(req.body)))));
  r.post('/inventory/po/batch', requirePermission('purchase.create'), refusing(async (req, res) => {
    const body = poBatchSchema.parse(req.body);
    const made = [];
    for (const order of body.orders) made.push(await createPo(req, order));
    return res.status(201).json(made);
  }));

  r.post('/inventory/po/:id/approve', requirePermission('purchase.approve'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getDoc<PoData>(req, store, 'po', param(req, 'id'));
    const body = poApprovalSchema.parse(req.body);
    const result = applyApproval(record.data, body);
    if (typeof result === 'string') throw new Refused(result);
    const now = new Date().toISOString();
    const data: PoData = { ...record.data, ...result, reason: body.reason || null, approvedAt: now, approvedBy: actorOf(req) };
    await store.saveMaster([{ ...record, data: data as unknown as Record<string, unknown>, updatedAt: now }]);
    await audit(store, 'po', record.id, 'approve', actorOf(req), record.data, data);
    return res.json(toDoc({ ...record, data: data as unknown as Record<string, unknown> }));
  }));

  r.post('/inventory/po/:id/close', requirePermission('purchase.approve'), refusing(async (req, res) => {
    const store = store_(req);
    const record = await getDoc<PoData>(req, store, 'po', param(req, 'id'));
    if (record.data.status !== 'approved' && record.data.status !== 'partial') throw new Refused('Only an approved PO can be short-closed.');
    const now = new Date().toISOString();
    const data: PoData = { ...record.data, status: 'closed', closedAt: now, closedBy: actorOf(req) };
    await store.saveMaster([{ ...record, data: data as unknown as Record<string, unknown>, updatedAt: now }]);
    await audit(store, 'po', record.id, 'short close', actorOf(req), record.data.status, 'closed');
    return res.json(toDoc({ ...record, data: data as unknown as Record<string, unknown> }));
  }));

  return r;
}
