import { z } from 'zod';
import { round } from './stock.js';

/**
 * Production plans: make a quantity of an SFG or FG from its BOM (the master's consumed components).
 * Material is issued from physical stock into WIP against the plan; completing the plan uses the
 * WIP up, sends any leftover back to the store, and adds the made item to stock.
 */

export const PLAN_STATUSES = ['pending', 'progress', 'hold', 'cancelled', 'completed'] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];
export const PLAN_STATUS_LABEL: Record<PlanStatus, string> = {
  pending: 'Pending', progress: 'In progress', hold: 'On hold', cancelled: 'Cancelled', completed: 'Completed',
};
/** Statuses a person sets by hand; Completed comes from recording production. */
export const MANUAL_PLAN_STATUSES = ['pending', 'progress', 'hold', 'cancelled'] as const;

export const JOB_ORDER_TYPES = ['inhouse', 'jobwork'] as const;
export type JobOrderType = (typeof JOB_ORDER_TYPES)[number];
export const JOB_ORDER_TYPE_LABEL: Record<JobOrderType, string> = { inhouse: 'In-house', jobwork: 'Job work (outside)' };

const qty = z.number().finite().positive('Enter a quantity above zero.').max(1e12).transform(round);
const zeroOrMore = z.number().finite().min(0).max(1e12).transform(round);
const docText = (max: number) => z.string().trim().max(max).nullable().optional();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-06.').nullable().optional();

export const planSchema = z.object({
  itemId: z.string().min(1, 'Choose the SFG or FG to make.'),
  qty,
  customerId: z.string().nullable().optional(),
  /** The customer's order number. */
  customerPo: docText(80),
  /** The customer order line this plan is made for, from CPO Pendency's Plan Prod. */
  cpo: z.object({ id: z.string().min(1), key: z.string().min(1).max(200) }).nullable().optional(),
  startDate: isoDate,
  dueDate: isoDate,
  /** Production Planning's own dates, as in the old system. */
  endDate: isoDate,
  inspectionDate: isoDate,
  dispatchDate: isoDate,
  note: docText(500),
});
export type PlanDto = z.infer<typeof planSchema>;

export const jobOrderSchema = z.object({
  type: z.enum(JOB_ORDER_TYPES),
  /** The job worker, for job work. */
  vendorId: z.string().nullable().optional(),
}).refine(body => body.type !== 'jobwork' || !!body.vendorId, { message: 'Choose the job worker.', path: ['vendorId'] });
export type JobOrderDto = z.infer<typeof jobOrderSchema>;

export const planStatusSchema = z.object({ status: z.enum(MANUAL_PLAN_STATUSES) });

export const planIssueSchema = z.object({
  lines: z.array(z.object({ itemId: z.string().min(1), qty })).min(1, 'Enter a quantity to issue.').max(500),
  note: docText(300),
});
export type PlanIssueDto = z.infer<typeof planIssueSchema>;

/** Recording production: how much was made, and what leftover material goes back to the store. */
export const planCompleteSchema = z.object({
  produced: qty,
  returns: z.array(z.object({ itemId: z.string().min(1), qty: zeroOrMore })).max(500),
  note: docText(300),
});
export type PlanCompleteDto = z.infer<typeof planCompleteSchema>;

export interface PlanData {
  itemId: string; itemKind: 'sfg' | 'fg'; qty: number;
  customerId: string | null; customerPo: string | null; cpo?: { id: string; key: string } | null; startDate: string | null; dueDate: string | null;
  endDate?: string | null; inspectionDate?: string | null; dispatchDate?: string | null; note: string | null;
  status: PlanStatus;
  /** The issue order number, e.g. MI-2026-0007. */
  issueCode: string;
  /** The BOM as it was when the plan was made: quantity of each component per unit made. */
  bom: { itemId: string; perUnit: number }[];
  jobOrder: { code: string; type: JobOrderType; vendorId: string | null; at: string; by: string } | null;
  issues: { at: string; by: string; note: string | null; lines: { itemId: string; qty: number }[] }[];
  produced: number | null; completedAt: string | null;
  returned: Record<string, number>;
  consumed: Record<string, number>;
}

export interface PlanLine {
  itemId: string; required: number; issued: number; excess: number; pending: number;
  returned: number; consumed: number;
  /** Still in WIP (or with the job worker): issued less consumed and returned. */
  balance: number;
  lastIssued: string | null;
}

/** Each component's figures for a plan: needed for the plan quantity, issued so far, and what is left. */
export function planLines(plan: PlanData): PlanLine[] {
  const ids = [...new Set([...plan.bom.map(line => line.itemId), ...plan.issues.flatMap(issue => issue.lines.map(line => line.itemId))])];
  return ids.map(itemId => {
    const required = round((plan.bom.find(line => line.itemId === itemId)?.perUnit ?? 0) * plan.qty);
    let issued = 0;
    let lastIssued: string | null = null;
    for (const issue of plan.issues) {
      for (const line of issue.lines) if (line.itemId === itemId) { issued = round(issued + line.qty); lastIssued = issue.at; }
    }
    const returned = plan.returned[itemId] ?? 0;
    const consumed = plan.consumed[itemId] ?? 0;
    return {
      itemId, required, issued, excess: Math.max(0, round(issued - required)), pending: Math.max(0, round(required - issued)),
      returned, consumed, balance: round(issued - returned - consumed), lastIssued,
    };
  });
}
