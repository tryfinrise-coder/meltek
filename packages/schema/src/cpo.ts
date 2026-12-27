import { z } from 'zod';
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

const line = z.object({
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
  if (body.type === 'rc' && !body.rcValidity) ctx.addIssue({ code: 'custom', path: ['rcValidity'], message: 'Enter the RC validity.' });
  if (body.type !== 'rc') {
    body.lines.forEach((row, i) => {
      if (row.fiPerUnit == null || row.gstPercent == null || row.schQty == null || !row.lastDelDate || row.batchQtyTotal == null) {
        ctx.addIssue({ code: 'custom', path: ['lines', i], message: `Fill in every column of item row ${i + 1}.` });
      }
    });
  }
  if (body.type === 'rc' && body.releases?.some(ro => ro.lines.some(item => !body.lines.some(row => row.itemId === item.itemId)))) {
    ctx.addIssue({ code: 'custom', path: ['releases'], message: 'A release order can only cover items of this rate contract.' });
  }
  const roNos = (body.releases ?? []).map(ro => ro.roNo.toLowerCase());
  if (new Set(roNos).size !== roNos.length) ctx.addIssue({ code: 'custom', path: ['releases'], message: 'Each RO No. can be entered once.' });
  if (body.releases?.some(ro => new Set(ro.lines.map(item => item.itemId)).size !== ro.lines.length)) {
    ctx.addIssue({ code: 'custom', path: ['releases'], message: 'An item can be on a release order once.' });
  }
});
export type CpoDto = z.infer<typeof cpoSchema>;
export type CpoData = Omit<CpoDto, 'poFiles' | 'tsFiles' | 'releases'> & {
  poFiles?: MasterFile[]; tsFiles?: MasterFile[];
  releases?: { roNo: string; files?: MasterFile[]; lines: z.infer<typeof roLine>[] }[];
  company?: string | null;
  /** Made-to-stock quantity set aside for an order line (Allocate from Stock on Production Planning). */
  allocations?: { key: string; itemId: string; qty: number; at: string; by: string }[];
};
export interface CpoDoc { id: string; code: string; data: CpoData; createdAt: string; updatedAt: string; createdBy: string | null }

/** Which part of an order a production plan is made for: the order, and the item (with its release order for a rate contract). */
export interface CpoLink { id: string; key: string }
export const cpoLineKey = (roNo: string | null, itemId: string) => `${roNo ?? ''}|${itemId}`;

/** Allocate from Stock: finished stock set aside for one order line. */
export const cpoAllocateSchema = z.object({
  key: z.string().min(1).max(200),
  qty: z.number().finite().positive('Enter a quantity above zero.').max(1e12).transform(round),
});

export interface PendencyRow {
  cpoId: string; code: string; type: CpoType; customerId: string; poNo: string; roNo: string | null; itemId: string; key: string;
  lastDelDate: string | null; schedule: number; delivered: number; inProd: number; allocated: number; pending: number;
}

/**
 * CPO pendency, as the old report: one row per item of a Single or Scatter PO, and per item of each
 * release order of a rate contract. In production = linked plans not yet completed; allocated = what
 * completed linked plans made plus stock set aside for the line. shortcut: delivered stays 0 until Dispatch Order is built.
 */
export function cpoPendency(
  cpos: readonly Pick<CpoDoc, 'id' | 'code' | 'data'>[],
  plans: readonly { cpo?: CpoLink | null; qty: number; status: string; produced: number | null }[],
): PendencyRow[] {
  const made = new Map<string, { inProd: number; allocated: number }>();
  for (const plan of plans) {
    if (!plan.cpo || plan.status === 'cancelled') continue;
    const id = `${plan.cpo.id}#${plan.cpo.key}`;
    const sum = made.get(id) ?? { inProd: 0, allocated: 0 };
    if (plan.status === 'completed') sum.allocated = round(sum.allocated + (plan.produced ?? 0));
    else sum.inProd = round(sum.inProd + plan.qty);
    made.set(id, sum);
  }
  const rows: PendencyRow[] = [];
  for (const cpo of cpos) {
    const add = (roNo: string | null, itemId: string, schedule: number, lastDelDate: string | null) => {
      const key = cpoLineKey(roNo, itemId);
      const fromPlans = made.get(`${cpo.id}#${key}`) ?? { inProd: 0, allocated: 0 };
      const inProd = fromPlans.inProd;
      const allocated = round(fromPlans.allocated + (cpo.data.allocations ?? []).filter(a => a.key === key).reduce((sum, a) => sum + a.qty, 0));
      const delivered = 0;
      rows.push({
        cpoId: cpo.id, code: cpo.code, type: cpo.data.type, customerId: cpo.data.customerId, poNo: cpo.data.poNo, roNo, itemId, key,
        lastDelDate, schedule, delivered, inProd, allocated, pending: Math.max(0, round(schedule - delivered - inProd - allocated)),
      });
    };
    if (cpo.data.type === 'rc') for (const ro of cpo.data.releases ?? []) for (const item of ro.lines ?? []) add(ro.roNo, item.itemId, item.schQty, item.lastDelDate);
    else for (const row of cpo.data.lines) add(null, row.itemId, row.schQty ?? 0, row.lastDelDate ?? null);
  }
  return rows.sort((a, b) => (a.lastDelDate ?? '9999').localeCompare(b.lastDelDate ?? '9999'));
}
