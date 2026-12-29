import { z } from 'zod';
import { round, type DocStamp, type GrnData } from './stock.js';

/**
 * Purchase: an order to a vendor goes through approval line by line, then GRNs receive against
 * its approved lines. What is still to come is the order less what the GRNs brought in.
 */

export type PoStatus = 'pending' | 'approved' | 'partial' | 'rejected' | 'delivered' | 'closed' | 'cancelled';
export const PO_STATUS_LABEL: Record<PoStatus, string> = {
  pending: 'Pending approval', approved: 'Approved', partial: 'Partially approved', rejected: 'Rejected', delivered: 'Delivered', closed: 'Short closed', cancelled: 'Cancelled',
};
export type PoLineStatus = 'pending' | 'approved' | 'rejected';

const qty = z.number().finite().positive('Enter a quantity above zero.').max(1e12).transform(round);
const docText = (max: number) => z.string().trim().max(max).nullable().optional();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-06.').nullable().optional();

/** One PO per vendor. Quantities are in the purchase UOM. */
export const poSchema = z.object({
  vendorId: z.string().min(1, 'Choose the vendor.'),
  /** Which company (vertical) buys. */
  companyId: z.string().nullable().optional(),
  dueDate: isoDate,
  note: docText(500),
  lines: z.array(z.object({
    itemId: z.string().min(1, 'Choose an item.'),
    qty,
    rate: z.number().finite().min(0).max(1e12),
    gstPercent: z.number().finite().min(0).max(100).nullable().optional(),
  })).min(1, 'Add at least one item.').max(500),
}).refine(body => new Set(body.lines.map(line => line.itemId)).size === body.lines.length, { message: 'Each item can be on the PO once.', path: ['lines'] });
export type PoDto = z.infer<typeof poSchema>;

/** Raising POs from the compilation sheet: several vendors at once, one PO each. */
export const poBatchSchema = z.object({ orders: z.array(poSchema).min(1).max(100) });
export type PoBatchDto = z.infer<typeof poBatchSchema>;

/** Approval: per line (same order) approve or reject, and the rate may be corrected. */
export const poApprovalSchema = z.object({
  reason: docText(500),
  lines: z.array(z.object({ approved: z.boolean(), reason: docText(300), rate: z.number().finite().min(0).max(1e12) })).max(500),
});
export type PoApprovalDto = z.infer<typeof poApprovalSchema>;

export interface PoLine {
  itemId: string; qty: number; rate: number; gstPercent: number | null;
  status: PoLineStatus; reason: string | null;
}
export interface PoData {
  enquiryNo: string; vendorId: string; companyId: string | null; dueDate: string | null; note: string | null;
  lines: PoLine[];
  /** pending → approved / partial / rejected; closed when short-closed. Delivered is worked out from the GRNs. */
  status: Exclude<PoStatus, 'delivered'>;
  reason: string | null; approvedAt: string | null; approvedBy: string | null; closedAt: string | null; closedBy: string | null;
  cancelled?: DocStamp;
}

/** Checks an approval against its PO; an error message, or the updated lines and status. */
export function applyApproval(po: PoData, body: PoApprovalDto): string | { status: PoData['status']; lines: PoLine[] } {
  if (po.status !== 'pending') return 'This PO has already been approved or rejected.';
  if (body.lines.length !== po.lines.length) return 'The approval does not match the PO lines.';
  for (const [index, entry] of body.lines.entries()) {
    if (!entry.approved && !entry.reason && !body.reason) return `Line ${index + 1}: give a rejection reason.`;
  }
  const lines = po.lines.map((line, index) => {
    const entry = body.lines[index]!;
    return { ...line, rate: entry.rate, status: entry.approved ? 'approved' as const : 'rejected' as const, reason: entry.approved ? null : entry.reason || body.reason || null };
  });
  const approved = lines.filter(line => line.status === 'approved').length;
  return { status: approved === lines.length ? 'approved' : approved === 0 ? 'rejected' : 'partial', lines };
}

/**
 * A PO edited after saving: an error message, or the new data. A new date or remark keeps its approval;
 * anything that changes what is bought goes back for approval, and only while nothing has been received.
 */
export function editPo(po: PoData, body: PoDto, received: Map<string, number>): string | PoData {
  if (po.status === 'closed' || po.status === 'cancelled') return `This PO is ${po.status === 'closed' ? 'short closed' : 'cancelled'}.`;
  const data: PoData = { ...po, vendorId: body.vendorId, companyId: body.companyId || null, dueDate: body.dueDate || null, note: body.note || null };
  const same = data.vendorId === po.vendorId && data.companyId === po.companyId && body.lines.length === po.lines.length
    && body.lines.every((line, i) => { const was = po.lines[i]!; return line.itemId === was.itemId && line.qty === was.qty && line.rate === was.rate && (line.gstPercent ?? null) === was.gstPercent; });
  if (same) return data;
  if (received.size) return 'Goods were already received on this PO, so only its delivery date and remarks can change. Short close it and raise a new PO for the rest.';
  return {
    ...data, status: 'pending', reason: null, approvedAt: null, approvedBy: null,
    lines: body.lines.map(line => ({ itemId: line.itemId, qty: line.qty, rate: line.rate, gstPercent: line.gstPercent ?? null, status: 'pending', reason: null })),
  };
}

/** Received so far per PO item, in the purchase UOM, from GRNs made against the PO. */
export function poReceived(poId: string, grns: readonly { data: GrnData }[]): Map<string, number> {
  const received = new Map<string, number>();
  for (const grn of grns) {
    if (grn.data.poId !== poId || grn.data.cancelled) continue;
    for (const line of grn.data.lines) received.set(line.itemId, round((received.get(line.itemId) ?? 0) + line.receivedQty));
  }
  return received;
}

/** Delivered once every approved line has come in. */
export function poStatus(po: PoData, received: Map<string, number>): PoStatus {
  if (po.status !== 'approved' && po.status !== 'partial') return po.status;
  const open = po.lines.filter(line => line.status === 'approved');
  return open.every(line => (received.get(line.itemId) ?? 0) >= line.qty) ? 'delivered' : po.status;
}

/**
 * What the compilation sheet suggests buying, in the purchase UOM: the shortage turned into
 * purchase units and rounded up, at least the MOQ, and a whole number of packs.
 */
export function suggestedQty(shortStock: number, factor: number, moq: number, pack: number): number {
  const need = Math.ceil(round(shortStock / (factor || 1)));
  let qty = Math.max(need, moq || 0);
  if (pack > 0) qty = Math.ceil(round(qty / pack)) * pack;
  return round(qty);
}
