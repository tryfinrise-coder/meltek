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
    itemIds: z.array(z.string().min(1)).min(1, 'Choose the items this release order covers.'),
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
  if (body.type === 'rc' && body.releases?.some(ro => ro.itemIds.some(id => !body.lines.some(row => row.itemId === id)))) {
    ctx.addIssue({ code: 'custom', path: ['releases'], message: 'A release order can only cover items of this rate contract.' });
  }
});
export type CpoDto = z.infer<typeof cpoSchema>;
export type CpoData = Omit<CpoDto, 'poFiles' | 'tsFiles' | 'releases'> & {
  poFiles?: MasterFile[]; tsFiles?: MasterFile[];
  releases?: { roNo: string; files?: MasterFile[]; itemIds: string[] }[];
  company?: string | null;
};
export interface CpoDoc { id: string; code: string; data: CpoData; createdAt: string; updatedAt: string; createdBy: string | null }
