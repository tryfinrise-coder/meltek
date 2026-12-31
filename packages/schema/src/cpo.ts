import { z } from 'zod';
import { planOutput, type ProductionBatch } from './production.js';
import { round } from './stock.js';
import { MASTER_FILE_MAX_COUNT, type MasterFile } from './master.js';

/**
 * Customer order (CPO) registration, as in the old system: a Single PO, a Scatter PO, or a Rate
 * Contract PO whose deliveries come later as release orders against its items.
 */
export const CPO_TYPES = ['single', 'scatter', 'rc'] as const;
export type CpoType = (typeof CPO_TYPES)[number];
export const CPO_TYPE_LABEL: Record<CpoType, string> = { single: 'Single PO', scatter: 'Scatter PO', rc: 'Rate Contract PO' };
export const SALES_CATEGORIES = ['LT', 'HT', 'COPPER', 'OTHERS'] as const;

const text = (max: number, message: string) => z.string().trim().min(1, message).max(max);
const optional = (max: number) => z.string().trim().max(max).nullable().optional();
const date = (message: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, message);
const amount = (message: string) => z.number({ invalid_type_error: message }).finite().min(0, message).max(1e13).transform(round);
const files = z.array(z.object({ id: z.string().min(1), name: z.string(), size: z.number(), type: z.string() })).max(MASTER_FILE_MAX_COUNT).optional();

/** Set when an item is on the order again: 2 for its second line, and so on. It never changes, as dispatches and plans point at the line. */
const no = z.number().int().min(2).max(500).optional();
/** Names one line of an order: its item, with the line number when the item is there more than once. */
export const cpoItemKey = (row: { itemId: string; no?: number }) => (row.no ? `${row.itemId}#${row.no}` : row.itemId);
const repeats = (rows: { itemId: string; no?: number }[]) => new Set(rows.map(cpoItemKey)).size !== rows.length;

const line = z.object({
  no,
  itemId: z.string().min(1, 'Choose the item on every row.'),
  rate: amount('Enter the rate per unit.'),
  salesCategory: z.enum(SALES_CATEGORIES),
  // Single and Scatter POs only; a rate contract carries just item, rate and category.
  fiPerUnit: amount('Enter F&I per unit.').nullable().optional(),
  gstPercent: z.number().finite().min(0).max(100).nullable().optional(),
  schQty: z.number().finite().min(0).max(1e12).nullable().optional(),
  lastDelDate: date('Enter the last delivery date.').nullable().optional(),
  batchQtyTotal: z.number().finite().min(0).max(1e12).nullable().optional(),
});

/** One item of a release order: the delivery schedule a rate contract leaves open. */
const roLine = z.object({
  no,
  itemId: z.string().min(1),
  rate: amount('Enter the rate per unit of every release order item.'),
  fiPerUnit: amount('Enter F&I per unit of every release order item.'),
  gstPercent: z.number().finite().min(0).max(100),
  schQty: z.number().finite().min(0).max(1e12),
  lastDelDate: date('Enter the last delivery date of every release order item.'),
  batchQtyTotal: z.number().finite().min(0).max(1e12),
});

export const cpoSchema = z.object({
  type: z.enum(CPO_TYPES),
  customerId: z.string().min(1, 'Choose the customer.'),
  enquiryNo: text(80, 'Enter the enquiry registration no.'),
  /** PO No., or RC No. for a rate contract. */
  poNo: text(80, 'Enter the PO / RC no.'),
  /** PO basic amount, or RC value. */
  value: amount('Enter the PO / RC value.'),
  poDate: date('Enter the PO date.'),
  rcValidity: date('Enter the RC validity.').nullable().optional(),
  pbgNo: text(80, 'Enter the PBG no.'),
  pbgAmount: text(80, 'Enter the PBG / security amount.'),
  warrantyMonths: z.number({ invalid_type_error: 'Enter the warranty period in months.' }).int().min(0).max(600),
  ldConditions: optional(500),
  poFiles: files,
  tsFiles: files,
  remarks: optional(1000),
  lines: z.array(line).min(1, 'Add at least one item.').max(500),
  releases: z.array(z.object({
    roNo: text(80, 'Enter the RO no.'),
    files,
    lines: z.array(roLine).min(1, 'Choose the items this release order covers.').max(500),
  })).max(500).optional(),
}).superRefine((body, ctx) => {
  if (repeats(body.lines)) ctx.addIssue({ code: 'custom', path: ['lines'], message: 'An item is on the order twice by mistake. Choose it again on the second row to confirm it.' });
  if (body.type === 'rc' && !body.rcValidity) ctx.addIssue({ code: 'custom', path: ['rcValidity'], message: 'Enter the RC validity.' });
  if (body.type !== 'rc') {
    body.lines.forEach((row, i) => {
      if (row.fiPerUnit == null || row.gstPercent == null || row.schQty == null || !row.lastDelDate || row.batchQtyTotal == null) {
        ctx.addIssue({ code: 'custom', path: ['lines', i], message: `Fill in every column of item row ${i + 1}.` });
      }
    });
  }
  if (body.type === 'rc' && body.releases?.some(ro => ro.lines.some(item => !body.lines.some(row => cpoItemKey(row) === cpoItemKey(item))))) {
    ctx.addIssue({ code: 'custom', path: ['releases'], message: 'A release order can only cover items of this rate contract.' });
  }
  const roNos = (body.releases ?? []).map(ro => ro.roNo.toLowerCase());
  if (new Set(roNos).size !== roNos.length) ctx.addIssue({ code: 'custom', path: ['releases'], message: 'Each RO No. can be entered once.' });
  if (body.releases?.some(ro => repeats(ro.lines))) {
    ctx.addIssue({ code: 'custom', path: ['releases'], message: 'A contract line can be on a release order once.' });
  }
});
export type CpoDto = z.infer<typeof cpoSchema>;
export type CpoData = Omit<CpoDto, 'poFiles' | 'tsFiles' | 'releases'> & {
  poFiles?: MasterFile[]; tsFiles?: MasterFile[];
  releases?: { roNo: string; files?: MasterFile[]; lines: z.infer<typeof roLine>[] }[];
  company?: string | null;
  /** Made-to-stock quantity set aside for an order line (Allocate from Stock on Production Planning). */
  allocations?: { key: string; itemId: string; qty: number; at: string; by: string }[];
  /** Short closed: this much of a line will not be sent any more. A reopened entry stays for the record but no longer counts. */
  closed?: { key: string; itemId: string; qty: number; reason: string; at: string; by: string; reopened?: { at: string; by: string } | null }[];
};
export interface CpoDoc { id: string; code: string; data: CpoData; createdAt: string; updatedAt: string; createdBy: string | null; createdByName?: string }

/** Which part of an order a production plan is made for: the order, and the item (with its release order for a rate contract). */
export interface CpoLink { id: string; key: string }
export const cpoLineKey = (roNo: string | null, row: { itemId: string; no?: number }) => `${roNo ?? ''}|${cpoItemKey(row)}`;

/** Allocate from Stock: finished stock set aside for one order line. */
export const cpoAllocateSchema = z.object({
  key: z.string().min(1).max(200),
  qty: z.number().finite().positive('Enter a quantity above zero.').max(1e12).transform(round),
});

/** Short close: the customer will not take the rest of these order lines. */
export const cpoCloseSchema = z.object({
  keys: z.array(z.string().min(1).max(200)).min(1, 'Tick at least one item to close.').max(500).refine(keys => new Set(keys).size === keys.length, 'Each item can be closed once.'),
  reason: text(400, 'Enter the reason for closing.'),
});
export const cpoReopenSchema = z.object({ key: z.string().min(1).max(200) });

/** How the goods travel, as listed on the old Create Dispatch Order form. */
export const DISPATCH_MODES = ['road', 'rail', 'air', 'sea', 'courier'] as const;
export const DISPATCH_MODE_LABEL: Record<(typeof DISPATCH_MODES)[number], string> = {
  road: 'Road Transport', rail: 'Rail Transport', air: 'Air Transport', sea: 'Sea Transport', courier: 'Courier',
};

/** Dispatch Order: goods sent to the customer against the lines of one customer order. */
export const dispatchSchema = z.object({
  cpoId: z.string().min(1, 'Choose the purchase order.'),
  date: date('Enter the dispatch date.'),
  invoiceNo: optional(80),
  mode: z.enum(DISPATCH_MODES).nullable().optional(),
  vehicle: optional(40),
  driver: optional(80),
  phone: optional(30),
  /** Where the goods go, written out as it was on the day; empty = the customer's registered address. */
  shipTo: optional(1500),
  remarks: optional(1000),
  lines: z.array(z.object({
    key: z.string().min(1).max(200),
    qty: z.number().finite().positive('Enter quantities above zero.').max(1e12).transform(round),
  })).min(1, 'Enter a dispatch quantity on at least one item.').max(500)
    .refine(lines => new Set(lines.map(row => row.key)).size === lines.length, 'Each order line can be on a dispatch once.'),
});
export type DispatchDto = z.infer<typeof dispatchSchema>;
export type DispatchData = Omit<DispatchDto, 'lines'> & {
  company?: string | null;
  /** The rate is kept as it was on the day, so a later change to the order does not rewrite what was sent. */
  lines: { key: string; itemId: string; qty: number; rate: number }[];
  /** A cancelled dispatch stays on record, but its goods are back in stock and pending again. */
  cancelled?: { at: string; by: string; reason: string } | null;
};
export const dispatchCancelSchema = z.object({ reason: text(400, 'Enter the reason for cancelling.') });
export interface DispatchDoc { id: string; code: string; data: DispatchData; createdAt: string; updatedAt: string; createdBy: string | null }

/** Customer Return: goods of one dispatch that came back, each line split into good (back to stock) and rejected. */
export const customerReturnSchema = z.object({
  date: date('Enter the date the goods came back.'),
  /** True: the customer gets these pieces again, so they are pending on the order. False: they are credited. */
  replace: z.boolean(),
  noteNo: optional(80),
  reason: text(400, 'Enter why the goods came back.'),
  lines: z.array(z.object({
    key: z.string().min(1).max(200),
    good: z.number().finite().min(0, 'A quantity cannot be below zero.').max(1e12).transform(round),
    rejected: z.number().finite().min(0, 'A quantity cannot be below zero.').max(1e12).transform(round),
  }).refine(row => row.good + row.rejected > 0, 'Enter quantities above zero.')).min(1, 'Enter a returned quantity on at least one item.').max(500)
    .refine(lines => new Set(lines.map(row => row.key)).size === lines.length, 'Each item can be on a return once.'),
});
export type CustomerReturnDto = z.infer<typeof customerReturnSchema>;
export type CustomerReturnData = Omit<CustomerReturnDto, 'lines'> & {
  cpoId: string; dispatchId: string; dispatchCode: string; company?: string | null;
  lines: { key: string; itemId: string; good: number; rejected: number; rate: number }[];
  cancelled?: { at: string; by: string; reason: string } | null;
};
export interface CustomerReturnDoc { id: string; code: string; data: CustomerReturnData; createdAt: string; updatedAt: string; createdBy: string | null }

/** How much of each line of a dispatch has come back, over its returns that still stand. */
export function returnedOf(dispatchId: string, returns: readonly Pick<CustomerReturnDoc, 'data'>[]): Map<string, number> {
  const back = new Map<string, number>();
  for (const { data } of returns) if (data.dispatchId === dispatchId && !data.cancelled) for (const row of data.lines) back.set(row.key, round((back.get(row.key) ?? 0) + row.good + row.rejected));
  return back;
}

export interface ScheduleLine { key: string; roNo: string | null; itemId: string; rate: number; schedule: number; lastDelDate: string | null; batchQty: number | null }
/** What an order asks to be delivered: its items, or for a rate contract the items of each release order. */
export function cpoSchedule(data: Pick<CpoData, 'type' | 'lines' | 'releases'>): ScheduleLine[] {
  const line = (roNo: string | null, row: { itemId: string; no?: number; rate: number; schQty?: number | null; lastDelDate?: string | null; batchQtyTotal?: number | null }): ScheduleLine => ({
    key: cpoLineKey(roNo, row), roNo, itemId: row.itemId, rate: row.rate, schedule: row.schQty ?? 0, lastDelDate: row.lastDelDate ?? null, batchQty: row.batchQtyTotal ?? null,
  });
  return data.type === 'rc' ? (data.releases ?? []).flatMap(ro => (ro.lines ?? []).map(row => line(ro.roNo, row))) : data.lines.map(row => line(null, row));
}

/** RC-PO Report: how much of a rate contract's value its release orders have called off (basic amounts). Pending is below zero when they exceed it. */
export function rcProgress(data: Pick<CpoData, 'type' | 'lines' | 'releases' | 'value'>): { received: number; pending: number; share: number } {
  const received = round(cpoSchedule(data).reduce((sum, line) => sum + line.schedule * line.rate, 0));
  return { received, pending: round(data.value - received), share: data.value > 0 ? Math.floor((received / data.value) * 100) : 0 };
}

export interface PendencyRow {
  cpoId: string; code: string; type: CpoType; customerId: string; poNo: string; roNo: string | null; itemId: string; key: string;
  lastDelDate: string | null; schedule: number; delivered: number; inProd: number; allocated: number; pending: number;
  /** Short closed: ordered but not to be sent any more. `schedule` is already without it. */
  closed: number;
  /** What could be sent today from the stock there is; the server adds it. */
  ready?: number;
}

/**
 * CPO pendency, as the old report: one row per item of a Single or Scatter PO, and per item of each
 * release order of a rate contract. In production = linked plans not yet completed; delivered = what dispatch
 * orders sent; allocated = what completed linked plans made plus stock set aside for the line, less what was
 * delivered from it, and never more than the line still has to get (the rest is free stock again).
 * Goods that came back to be replaced are no longer delivered; the good ones are held for the line again.
 */
export function cpoPendency(
  cpos: readonly Pick<CpoDoc, 'id' | 'code' | 'data'>[],
  plans: readonly { cpo?: CpoLink | null; qty: number; status: string; produced: number | null; batches?: ProductionBatch[] }[],
  dispatches: readonly Pick<DispatchData, 'cpoId' | 'lines' | 'cancelled'>[] = [],
  returns: readonly Pick<CustomerReturnData, 'cpoId' | 'lines' | 'replace' | 'cancelled'>[] = [],
): PendencyRow[] {
  const sent = new Map<string, number>();
  for (const dispatch of dispatches) if (!dispatch.cancelled) for (const row of dispatch.lines) {
    const id = `${dispatch.cpoId}#${row.key}`;
    sent.set(id, round((sent.get(id) ?? 0) + row.qty));
  }
  const back = new Map<string, { good: number; all: number }>();
  for (const entry of returns) if (entry.replace && !entry.cancelled) for (const row of entry.lines) {
    const id = `${entry.cpoId}#${row.key}`;
    const sum = back.get(id) ?? { good: 0, all: 0 };
    back.set(id, { good: round(sum.good + row.good), all: round(sum.all + row.good + row.rejected) });
  }
  const made = new Map<string, { inProd: number; allocated: number }>();
  for (const plan of plans) {
    if (!plan.cpo || plan.status === 'cancelled') continue;
    const id = `${plan.cpo.id}#${plan.cpo.key}`;
    const sum = made.get(id) ?? { inProd: 0, allocated: 0 };
    // Only what passed the quality check is there for the order; a rejected piece of a finished plan is pending again.
    const { passed, waiting, left } = planOutput(plan);
    sum.allocated = round(sum.allocated + passed);
    sum.inProd = round(sum.inProd + waiting + left);
    made.set(id, sum);
  }
  const rows: PendencyRow[] = [];
  for (const cpo of cpos) {
    for (const { key, roNo, itemId, schedule: ordered, lastDelDate } of cpoSchedule(cpo.data)) {
      const closed = round((cpo.data.closed ?? []).filter(entry => entry.key === key && !entry.reopened).reduce((sum, entry) => sum + entry.qty, 0));
      const schedule = Math.max(0, round(ordered - closed));
      const fromPlans = made.get(`${cpo.id}#${key}`) ?? { inProd: 0, allocated: 0 };
      const inProd = fromPlans.inProd;
      const gross = sent.get(`${cpo.id}#${key}`) ?? 0;
      const returned = back.get(`${cpo.id}#${key}`) ?? { good: 0, all: 0 };
      const delivered = round(gross - returned.all);
      const setAside = fromPlans.allocated + (cpo.data.allocations ?? []).filter(a => a.key === key).reduce((sum, a) => sum + a.qty, 0);
      const allocated = Math.max(0, round(Math.min(setAside - gross + returned.good, schedule - delivered)));
      rows.push({
        cpoId: cpo.id, code: cpo.code, type: cpo.data.type, customerId: cpo.data.customerId, poNo: cpo.data.poNo, roNo, itemId, key,
        lastDelDate, schedule, closed, delivered, inProd, allocated, pending: Math.max(0, round(schedule - delivered - inProd - allocated)),
      });
    }
  }
  return rows.sort((a, b) => (a.lastDelDate ?? '9999').localeCompare(b.lastDelDate ?? '9999'));
}

/**
 * How much of each order line can go out today. Stock first serves what is held for a line (made for it or set
 * aside), then the free rest goes to the earliest delivery date. `rows` must be every open order, as cpoPendency sorts them.
 */
export function readyToSend(rows: readonly PendencyRow[], physical: ReadonlyMap<string, number>): Map<string, number> {
  const left = new Map(physical);
  const ready = new Map<string, number>();
  const take = (row: PendencyRow, want: number) => {
    const qty = round(Math.max(0, Math.min(want, left.get(row.itemId) ?? 0)));
    left.set(row.itemId, round((left.get(row.itemId) ?? 0) - qty));
    ready.set(`${row.cpoId}#${row.key}`, round((ready.get(`${row.cpoId}#${row.key}`) ?? 0) + qty));
  };
  for (const row of rows) take(row, Math.min(row.allocated, row.schedule - row.delivered));
  for (const row of rows) take(row, row.schedule - row.delivered - ready.get(`${row.cpoId}#${row.key}`)!);
  return ready;
}

/** What the bell counts; a figure is missing when the user may not open its page. */
export interface WorkAlerts { overdueLines?: number; readyLines?: number; qcPlans?: number; latePlans?: number; iqcGrns?: number; draftPos?: number; lowItems?: number }
