import { z } from 'zod';

/**
 * Inventory rests on one ledger: every change to stock is a signed movement of one item in one
 * bucket. A balance is the sum of its movements, so the register, the history and the date-wise
 * report all come from the same rows and can never disagree.
 */

/** Items that carry stock. */
export const STOCK_KINDS = ['rm', 'sfg', 'fg'] as const;
export type StockKind = (typeof STOCK_KINDS)[number];
export const isStockKind = (value: string): value is StockKind => (STOCK_KINDS as readonly string[]).includes(value);

/** Where a quantity sits. Physical is usable stock; the rest are held apart until dealt with. */
export const STOCK_BUCKETS = ['physical', 'inspection', 'wip', 'damaged', 'lost', 'rejected'] as const;
export type StockBucket = (typeof STOCK_BUCKETS)[number];
export const STOCK_BUCKET_LABEL: Record<StockBucket, string> = {
  physical: 'Physical', inspection: 'In QC', wip: 'WIP', damaged: 'Damaged', lost: 'Lost / theft', rejected: 'Rejected',
};
/** Buckets a stock count can set. Goods waiting for a quality check only leave through the inspection. */
export const COUNT_BUCKETS = ['physical', 'damaged', 'lost', 'rejected'] as const;
export type CountBucket = (typeof COUNT_BUCKETS)[number];

/** What caused a movement. */
export const STOCK_MOVE_TYPES = ['opening', 'recon', 'grn', 'iqc', 'return', 'issue', 'production', 'fqc', 'dispatch', 'creturn'] as const;
export type StockMoveType = (typeof STOCK_MOVE_TYPES)[number];
export const STOCK_MOVE_LABEL: Record<StockMoveType, string> = {
  opening: 'Opening', recon: 'Count', grn: 'Inward', iqc: 'IQC', return: 'Return', issue: 'Issue', production: 'Production', fqc: 'Final QC', dispatch: 'Dispatch', creturn: 'Customer return',
};

export interface StockMove {
  id: string;
  itemId: string;
  itemKind: StockKind;
  bucket: StockBucket;
  /** Signed, in the item's stock UOM. */
  qty: number;
  type: StockMoveType;
  /** Document number the movement belongs to, e.g. SR-0001. */
  ref: string | null;
  note: string | null;
  /** When it happened (an opening date can be in the past). */
  at: string;
  actor: string;
}

/** Sum of one item's movements in one bucket. */
export interface StockBalance { itemId: string; bucket: StockBucket; qty: number; lastAt: string }

/** One item's stock, as the register shows it. */
export interface StockRow {
  itemId: string;
  kind: StockKind;
  qty: Record<StockBucket, number>;
  lastAt: string | null;
}

/** Who changed a saved document, when and why. */
export interface DocStamp { at: string; by: string; reason: string }
export const reasonSchema = z.object({ reason: z.string().trim().min(1, 'Enter the reason.').max(400) });

/**
 * What to book so that a document's movements add up to what it should have moved (nothing, when it is cancelled).
 * Working from the ledger itself, a second correction or a finished inspection comes out right too.
 */
export function ledgerFix(
  booked: readonly Pick<StockMove, 'itemId' | 'itemKind' | 'bucket' | 'qty'>[], wanted: readonly Pick<StockMove, 'itemId' | 'itemKind' | 'bucket' | 'qty'>[],
): Pick<StockMove, 'itemId' | 'itemKind' | 'bucket' | 'qty'>[] {
  const left = new Map<string, Pick<StockMove, 'itemId' | 'itemKind' | 'bucket' | 'qty'>>();
  const add = (move: Pick<StockMove, 'itemId' | 'itemKind' | 'bucket' | 'qty'>, sign: 1 | -1) => {
    const key = `${move.itemId}|${move.bucket}`;
    left.set(key, { itemId: move.itemId, itemKind: move.itemKind, bucket: move.bucket, qty: round((left.get(key)?.qty ?? 0) + sign * move.qty) });
  };
  for (const move of wanted) add(move, 1);
  for (const move of booked) add(move, -1);
  return [...left.values()].filter(move => move.qty !== 0);
}

/** Folds bucket balances into one row per item. Items with no movements are left out. */
export function stockRows(balances: readonly StockBalance[], kindOf: (itemId: string) => StockKind | null): StockRow[] {
  const rows = new Map<string, StockRow>();
  for (const balance of balances) {
    const kind = kindOf(balance.itemId);
    if (!kind) continue;
    const row = rows.get(balance.itemId) ?? { itemId: balance.itemId, kind, qty: { physical: 0, inspection: 0, wip: 0, damaged: 0, lost: 0, rejected: 0 }, lastAt: null };
    row.qty[balance.bucket] = round(row.qty[balance.bucket] + balance.qty);
    if (!row.lastAt || balance.lastAt > row.lastAt) row.lastAt = balance.lastAt;
    rows.set(balance.itemId, row);
  }
  return [...rows.values()];
}

/** Stock quantities are kept to 4 decimals, like the old system. */
export const round = (value: number): number => Math.round(value * 10_000) / 10_000;

const qty = z.number().finite().min(0, 'Quantities cannot be negative.').max(1e12).transform(round);

/**
 * A count: the actual quantity in each bucket. The server books the difference from the
 * system figure; a bucket left out is not touched.
 */
export const stockReconSchema = z.object({
  itemId: z.string().min(1, 'Choose an item.'),
  counted: z.object({ physical: qty.optional(), damaged: qty.optional(), lost: qty.optional(), rejected: qty.optional() }),
  /** Date the count is true for; defaults to now. */
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-06.').nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
}).refine(body => Object.values(body.counted).some(value => value !== undefined), { message: 'Enter at least one quantity.', path: ['counted'] });
export type StockReconDto = z.infer<typeof stockReconSchema>;

/** The movements a count books: one per bucket whose figure changes. */
export function reconMoves(current: Record<StockBucket, number>, counted: StockReconDto['counted']): { bucket: StockBucket; qty: number }[] {
  return COUNT_BUCKETS.flatMap(bucket => {
    const target = counted[bucket];
    if (target === undefined) return [];
    const delta = round(target - current[bucket]);
    return delta === 0 ? [] : [{ bucket, qty: delta }];
  });
}

/* ─────────── documents: inward (GRN), IQC, return challan, consumable indent ─────────── */

const docText = (max: number) => z.string().trim().max(max).nullable().optional();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-06.').nullable().optional();
const positive = z.number().finite().positive('Enter a quantity above zero.').max(1e12).transform(round);

export const GRN_TYPES = ['purchase', 'jobwork', 'replacement'] as const;
export type GrnType = (typeof GRN_TYPES)[number];
export const GRN_TYPE_LABEL: Record<GrnType, string> = { purchase: 'Purchase', jobwork: 'Job work', replacement: 'Challan (return replacement)' };

/** Goods received. Quantities are typed in the purchase UOM; factor turns them into the stock UOM. */
export const grnSchema = z.object({
  type: z.enum(GRN_TYPES),
  vendorId: z.string().min(1, 'Choose the supplier.'),
  invoiceNo: docText(80),
  invoiceDate: isoDate,
  poNo: docText(80),
  /** The approved purchase order this GRN receives against. */
  poId: z.string().nullable().optional(),
  transport: docText(120),
  /** The return challan a replacement comes in against. */
  challanId: z.string().nullable().optional(),
  note: docText(500),
  lines: z.array(z.object({
    itemId: z.string().min(1, 'Choose an item.'),
    /** As on the purchase order, if there is one: anything above it is vendor excess. */
    orderedQty: qty.nullable().optional(),
    receivedQty: positive,
    /** Stock units in one purchase unit. */
    factor: z.number().finite().positive('The UOM factor must be above zero.').max(1e9),
    rate: z.number().finite().min(0).max(1e12).nullable().optional(),
    gstPercent: z.number().finite().min(0).max(100).nullable().optional(),
  })).min(1, 'Add at least one item.').max(500),
}).refine(body => body.type !== 'replacement' || !!body.challanId, { message: 'Choose the return challan this replaces.', path: ['challanId'] })
  .refine(body => new Set(body.lines.map(line => line.itemId)).size === body.lines.length, { message: 'Each item can be on the GRN once.', path: ['lines'] });
export type GrnDto = z.infer<typeof grnSchema>;

export type IqcStatus = 'not-needed' | 'pending' | 'approved' | 'partial' | 'rejected';
export const IQC_STATUS_LABEL: Record<IqcStatus, string> = {
  'not-needed': 'Not needed', pending: 'Pending', approved: 'Approved', partial: 'Partially approved', rejected: 'Rejected',
};

export interface GrnLine {
  itemId: string; orderedQty: number | null; receivedQty: number; factor: number;
  /** receivedQty × factor, in the stock UOM. */
  stockQty: number;
  rate: number | null; gstPercent: number | null;
  /** The item master asks for quality inspection, so the goods wait in IQC. */
  inspect: boolean;
  accepted: number | null; rejected: number | null; reason: string | null;
}
export interface GrnData {
  type: GrnType; vendorId: string; invoiceNo: string | null; invoiceDate: string | null; poNo: string | null; poId?: string | null;
  transport: string | null; challanId: string | null; note: string | null; lines: GrnLine[];
  iqc: IqcStatus; iqcReason: string | null; iqcAt: string | null; iqcBy: string | null;
  /** The last correction; every one is in the audit log. */
  corrected?: DocStamp;
  /** A cancelled GRN stays on record and counts nowhere. */
  cancelled?: DocStamp;
}

/** Received beyond the order, in the stock UOM (0 when no order quantity was given). */
export const excessOf = (line: GrnLine): number =>
  line.orderedQty === null ? 0 : Math.max(0, round((line.receivedQty - line.orderedQty) * line.factor));

/** An inspection: per GRN line (same order), how much passed and how much failed, in the stock UOM. */
export const iqcSchema = z.object({
  reason: docText(500),
  lines: z.array(z.object({ accepted: qty, rejected: qty, reason: docText(300) })).max(500),
});
export type IqcDto = z.infer<typeof iqcSchema>;

/** Checks an inspection against its GRN and works out the outcome: an error message, or the result. */
export function checkIqc(grn: GrnData, body: IqcDto): string | { status: IqcStatus; lines: GrnLine[] } {
  if (grn.cancelled) return 'This GRN is cancelled.';
  if (grn.iqc !== 'pending') return 'This GRN has already been inspected.';
  if (body.lines.length !== grn.lines.length) return 'The inspection does not match the GRN lines.';
  let accepted = 0;
  let rejected = 0;
  const lines: GrnLine[] = [];
  for (const [index, line] of grn.lines.entries()) {
    if (!line.inspect) { lines.push(line); continue; }
    const entry = body.lines[index]!;
    if (round(entry.accepted + entry.rejected) !== line.stockQty) return `Line ${index + 1}: approved + rejected must add up to ${line.stockQty}.`;
    if (entry.rejected > 0 && !entry.reason && !body.reason) return `Line ${index + 1}: give a rejection reason.`;
    accepted += entry.accepted;
    rejected += entry.rejected;
    lines.push({ ...line, accepted: entry.accepted, rejected: entry.rejected, reason: entry.rejected > 0 ? entry.reason || body.reason || null : null });
  }
  return { status: rejected === 0 ? 'approved' : accepted === 0 ? 'rejected' : 'partial', lines };
}

export const CHALLAN_TYPES = ['rejected', 'scrap'] as const;
export type ChallanType = (typeof CHALLAN_TYPES)[number];
export const CHALLAN_TYPE_LABEL: Record<ChallanType, string> = { rejected: 'Rejected (return to vendor)', scrap: 'Scrap (damaged items)' };
/** Which bucket a challan takes stock out of. */
export const CHALLAN_BUCKET: Record<ChallanType, StockBucket> = { rejected: 'rejected', scrap: 'damaged' };

/** Sends rejected stock back to its vendors, or damaged stock to a scrap dealer. */
export const challanSchema = z.object({
  type: z.enum(CHALLAN_TYPES),
  /** Scrap: the one dealer. Rejected: each line names its own vendor. */
  vendorId: z.string().nullable().optional(),
  note: docText(500),
  lines: z.array(z.object({ itemId: z.string().min(1, 'Choose an item.'), vendorId: z.string().nullable().optional(), qty: positive }))
    .min(1, 'Add at least one item.').max(500),
}).refine(body => body.type !== 'scrap' || !!body.vendorId, { message: 'Choose the scrap dealer.', path: ['vendorId'] })
  .refine(body => body.type !== 'rejected' || body.lines.every(line => !!line.vendorId), { message: 'Choose the vendor for every item.', path: ['lines'] })
  .refine(body => new Set(body.lines.map(line => line.itemId)).size === body.lines.length, { message: 'Each item can be on the challan once.', path: ['lines'] });
export type ChallanDto = z.infer<typeof challanSchema>;
export interface ChallanData {
  type: ChallanType; vendorId: string | null; note: string | null;
  lines: { itemId: string; vendorId: string | null; qty: number }[];
}
export type ChallanStatus = 'pending' | 'partial' | 'replaced' | 'scrap';
export const CHALLAN_STATUS_LABEL: Record<ChallanStatus, string> = { pending: 'Pending', partial: 'Partially replaced', replaced: 'Replaced', scrap: 'Scrap' };
/** A rejected challan is replaced as replacement GRNs bring the goods back. */
export function challanStatus(challan: ChallanData, replacedQty: number): ChallanStatus {
  if (challan.type === 'scrap') return 'scrap';
  const sent = challan.lines.reduce((sum, line) => sum + line.qty, 0);
  return replacedQty <= 0 ? 'pending' : round(replacedQty) >= round(sent) ? 'replaced' : 'partial';
}

/** A request for shop consumables, issued later by the store. */
export const indentSchema = z.object({
  purpose: z.string().trim().min(1, 'Enter the purpose.').max(200),
  department: z.string().trim().min(1, 'Enter the department.').max(120),
  note: docText(500),
  lines: z.array(z.object({ itemId: z.string().min(1, 'Choose an item.'), qty: positive, note: docText(200) }))
    .min(1, 'Add at least one item.').max(200),
}).refine(body => new Set(body.lines.map(line => line.itemId)).size === body.lines.length, { message: 'Each item can be on the indent once.', path: ['lines'] });
export type IndentDto = z.infer<typeof indentSchema>;
export interface IndentData {
  purpose: string; department: string; note: string | null; cancelled: boolean;
  lines: { itemId: string; qty: number; note: string | null; issued: number }[];
}
export type IndentStatus = 'pending' | 'partial' | 'completed' | 'cancelled';
export const INDENT_STATUS_LABEL: Record<IndentStatus, string> = { pending: 'Issue pending', partial: 'Partially issued', completed: 'Completed', cancelled: 'Cancelled' };
export function indentStatus(indent: IndentData): IndentStatus {
  if (indent.lines.every(line => line.issued >= line.qty)) return 'completed';
  if (indent.cancelled) return 'cancelled';
  return indent.lines.some(line => line.issued > 0) ? 'partial' : 'pending';
}

/** An issue slip against an indent: quantity per indent line (same order). */
export const issueSchema = z.object({ lines: z.array(qty).max(200), note: docText(300) });
export type IssueDto = z.infer<typeof issueSchema>;

/** Next number in a series like GRN-MEL-0007, from the codes already used. */
export function nextCode(prefix: string, codes: readonly (string | null)[]): string {
  const used = codes.filter((code): code is string => !!code && code.startsWith(prefix)).map(code => Number(code.slice(prefix.length)) || 0);
  return `${prefix}${String(Math.max(0, ...used) + 1).padStart(4, '0')}`;
}

/** A saved inventory document as the API returns it. */
export interface InventoryDoc<T> { id: string; code: string; data: T; createdAt: string; createdBy: string | null }
