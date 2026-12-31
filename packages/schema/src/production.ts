import { z } from 'zod';
import { round, type DocStamp } from './stock.js';

/**
 * Production plans: make a quantity of an SFG or FG from its BOM (the master's consumed components).
 * Material is issued from physical stock into WIP against the plan. What is made is recorded batch by
 * batch: each batch uses up its share of the WIP, and waits in quality check until it is passed into
 * stock. Finishing the plan uses up the rest of the WIP or sends it back to the store.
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

/** Raise Job Order: one job order for each ticked plan, all with the same maker and dates. */
export const jobOrderSchema = z.object({
  planIds: z.array(z.string().min(1)).min(1, 'Choose at least one plan.').max(200).refine(ids => new Set(ids).size === ids.length, 'Each plan once.'),
  type: z.enum(JOB_ORDER_TYPES),
  /** The job worker, for job work. */
  vendorId: z.string().nullable().optional(),
  /** Left empty, the plan's own dates apply. */
  startDate: isoDate,
  dueDate: isoDate,
}).refine(body => body.type !== 'jobwork' || !!body.vendorId, { message: 'Choose the job worker.', path: ['vendorId'] })
  .refine(body => !body.startDate || !body.dueDate || body.dueDate >= body.startDate, { message: 'The expected delivery is before the start date.', path: ['dueDate'] });
export type JobOrderDto = z.infer<typeof jobOrderSchema>;

export const planStatusSchema = z.object({ status: z.enum(MANUAL_PLAN_STATUSES) });

export const planIssueSchema = z.object({
  lines: z.array(z.object({ itemId: z.string().min(1), qty })).min(1, 'Enter a quantity to issue.').max(500),
  note: docText(300),
});
export type PlanIssueDto = z.infer<typeof planIssueSchema>;

/** Correcting a saved issue: what each of its items should have been; zero takes that item back. */
export const planIssueFixSchema = z.object({
  /** The moment of the issue, which names it. */
  at: z.string().min(1),
  lines: z.array(z.object({ itemId: z.string().min(1), qty: zeroOrMore })).min(1).max(500),
  reason: z.string().trim().min(1, 'Enter the reason.').max(400),
});
export type PlanIssueFixDto = z.infer<typeof planIssueFixSchema>;

/** Recording production: one batch made, or (finish) the last one, saying what leftover material goes back to the store. */
export const planProduceSchema = z.object({
  /** Zero only when finishing a plan with nothing more to make. */
  qty: zeroOrMore,
  finish: z.boolean(),
  returns: z.array(z.object({ itemId: z.string().min(1), qty: zeroOrMore })).max(500),
  /** The day the goods came in, when it is not the day of typing. */
  date: isoDate,
  note: docText(300),
}).refine(body => body.finish || body.qty > 0, { message: 'Enter the quantity made.', path: ['qty'] });
export type PlanProduceDto = z.infer<typeof planProduceSchema>;

/** Final quality check of a batch: everything waiting is passed, sent for rework (it is checked again later) or rejected. */
export const planCheckSchema = z.object({
  batch: z.string().min(1),
  passed: zeroOrMore, rework: zeroOrMore, rejected: zeroOrMore,
  reason: docText(300),
}).refine(body => body.passed + body.rework + body.rejected > 0, { message: 'Enter what passed, needs rework or is rejected.', path: ['passed'] })
  .refine(body => body.rework + body.rejected === 0 || !!body.reason, { message: 'Enter the reason for the rework or rejection.', path: ['reason'] });
export type PlanCheckDto = z.infer<typeof planCheckSchema>;

export interface ProductionBatch {
  /** The production inward number, e.g. PIN-MEL-0012; older batches carry the plan's number, e.g. PRD-0007-2. */
  code: string; at: string; by: string; qty: number; note: string | null; date?: string | null;
  /** False when the item's master says no quality inspection: it went straight to stock. */
  inspect: boolean;
  checks: { at: string; by: string; passed: number; rework: number; rejected: number; reason: string | null }[];
}
export function batchFigures(batch: ProductionBatch): { passed: number; rejected: number; waiting: number; status: 'check' | 'rework' | 'done' } {
  if (!batch.inspect) return { passed: batch.qty, rejected: 0, waiting: 0, status: 'done' };
  const passed = round(batch.checks.reduce((sum, check) => sum + check.passed, 0));
  const rejected = round(batch.checks.reduce((sum, check) => sum + check.rejected, 0));
  const waiting = round(batch.qty - passed - rejected);
  return { passed, rejected, waiting, status: waiting <= 0 ? 'done' : batch.checks.length ? 'rework' : 'check' };
}

export interface PlanData {
  itemId: string; itemKind: 'sfg' | 'fg'; qty: number;
  customerId: string | null; customerPo: string | null; cpo?: { id: string; key: string } | null; startDate: string | null; dueDate: string | null;
  endDate?: string | null; inspectionDate?: string | null; dispatchDate?: string | null; note: string | null;
  status: PlanStatus;
  /** The issue order number, e.g. MI-2026-0007. */
  issueCode: string;
  /** The BOM as it was when the plan was made: quantity of each component per unit made. */
  bom: { itemId: string; perUnit: number }[];
  jobOrder: { code: string; type: JobOrderType; vendorId: string | null; at: string; by: string; startDate?: string | null; dueDate?: string | null } | null;
  issues: { at: string; by: string; note: string | null; lines: { itemId: string; qty: number }[];
    /** Corrections, oldest first, each with the quantities it replaced. */
    fixes?: (DocStamp & { was: { itemId: string; qty: number }[] })[] }[];
  /** Made so far, all batches together. */
  produced: number | null; batches?: ProductionBatch[]; completedAt: string | null;
  returned: Record<string, number>;
  consumed: Record<string, number>;
}

/** What a plan has made: passed into stock, rejected, waiting for the quality check, and good pieces still to come from it. */
export function planOutput(plan: Pick<PlanData, 'qty' | 'produced' | 'batches'> & { status: string }) {
  const made = plan.produced ?? 0;
  // Plans finished before batches existed put everything straight into stock.
  const sum = { passed: plan.batches ? 0 : made, rejected: 0, waiting: 0 };
  for (const batch of plan.batches ?? []) {
    const { passed, rejected, waiting } = batchFigures(batch);
    sum.passed = round(sum.passed + passed); sum.rejected = round(sum.rejected + rejected); sum.waiting = round(sum.waiting + waiting);
  }
  // A rejected piece has to be made again while the plan is open.
  const left = ['completed', 'cancelled'].includes(plan.status) ? 0 : Math.max(0, round(plan.qty - sum.passed - sum.waiting));
  return { made, ...sum, left };
}

/** Material a batch uses up: its share by the BOM, never more than is in WIP; the last batch settles everything. */
export function batchUse(plan: PlanData, qty: number): Map<string, number> {
  return new Map(planLines(plan).map(line => [line.itemId, Math.max(0, Math.min(line.balance, round((plan.bom.find(part => part.itemId === line.itemId)?.perUnit ?? 0) * qty)))]));
}

/** Applies a correction to one issue: an error message, or the plan and what each item changes by. */
export function fixIssue(plan: PlanData, body: PlanIssueFixDto, by: string, now: string): string | { plan: PlanData; changes: { itemId: string; qty: number }[] } {
  if (plan.status === 'completed' || plan.status === 'cancelled') return `This plan is ${plan.status}, so its material is already settled.`;
  const issue = plan.issues.find(entry => entry.at === body.at);
  if (!issue) return 'That issue no longer exists.';
  const lines = issue.lines.map(line => ({ ...line, qty: body.lines.find(entry => entry.itemId === line.itemId)?.qty ?? line.qty }));
  const changes = lines.map((line, i) => ({ itemId: line.itemId, qty: round(line.qty - issue.lines[i]!.qty) })).filter(change => change.qty !== 0);
  if (!changes.length) return 'Nothing is changed.';
  const figures = planLines(plan);
  for (const change of changes) {
    if (change.qty > 0 && plan.status === 'hold') return 'This plan is on hold, so no more material can go to it.';
    const { balance } = figures.find(line => line.itemId === change.itemId)!;
    if (-change.qty > balance) return `Only ${balance} of an item is still on the floor; the rest is already used or returned.`;
  }
  const issues = plan.issues.map(entry => (entry === issue
    ? { ...issue, lines: lines.filter(line => line.qty > 0), fixes: [...(issue.fixes ?? []), { at: now, by, reason: body.reason, was: issue.lines }] } : entry));
  // Nothing issued and nothing made: the plan has not started after all.
  const status = plan.status === 'progress' && !plan.batches?.length && issues.every(entry => !entry.lines.length) ? 'pending' : plan.status;
  return { plan: { ...plan, issues, status }, changes };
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
