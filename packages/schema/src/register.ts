import { z } from 'zod';
import type { MasterRecord } from './master.js';
import { planLines, planOutput, type PlanData } from './production.js';
import { poReceived, type PoData } from './purchase.js';
import { round, type GrnData, type StockMove } from './stock.js';

/** The Stock Register's figures that no stock bucket holds: they come from open plans, purchase orders and counts. */
export interface ItemFigures {
  /** Material in purchase: still to come on approved, open POs, in the stock UOM; and its value at the PO rate. */
  mip: number; mipValue: number;
  /** What open production plans still need: for the item itself and for making the SFGs inside it. */
  allocated: number;
  /** On the shop floor beyond what its plan needs; it can go back to physical. */
  excess: number;
  /** With outside job workers (part of WIP). */
  jobwork: number;
  /** Made and passed on plans without a customer order. */
  made: number;
  opening: { qty: number; at: string } | null;
}
/** One open PO line behind an item's MIP, in the stock UOM. */
export interface MipLine { itemId: string; po: string; vendor: string; due: string | null; planned: number; received: number; pending: number; createdAt: string }
/** One open plan still waiting for an item, behind the item's Allocated. `order` is the customer order it is made for; `inside` is the part of `pending` that goes into its SFGs. */
export interface AllocLine { itemId: string; plan: string; makes: string; makesName: string; qty: number; order: string; status: PlanData['status']; due: string | null; required: number; issued: number; pending: number; inside: number }
export const NO_FIGURES: ItemFigures = { mip: 0, mipValue: 0, allocated: 0, excess: 0, jobwork: 0, made: 0, opening: null };

/** Stock units in one purchase unit: 1 when both UOMs match, else the RM master's Base Qty (as the old system converts). */
export const factorOf = (item: Pick<MasterRecord, 'kind' | 'data'>): number =>
  item.kind !== 'rm' || !item.data.purchaseUom || item.data.purchaseUom === item.data.stockUom ? 1 : Number(item.data.baseQty) || 1;

/** Available as the old register counts it: in the store, coming in and spare on the floor, less what open plans still need. */
export const availableOf = (physical: number, figures: Pick<ItemFigures, 'mip' | 'excess' | 'allocated'>): number =>
  round(physical + figures.mip + figures.excess - figures.allocated);

/** Per item, what an open plan has on the floor beyond its need. */
export function floorExcess(plan: PlanData): Map<string, number> {
  if (['completed', 'cancelled'].includes(plan.status)) return new Map();
  return new Map(planLines(plan).map(line => [line.itemId, Math.max(0, Math.min(line.balance, round(line.issued - line.returned - line.required)))] as const).filter(([, qty]) => qty > 0));
}

/** What one piece of an SFG or FG is made of, by its master as it is now. */
export type BomOf = (itemId: string) => { itemId: string; perUnit: number }[];
export function bomsOf(items: readonly Pick<MasterRecord, 'id' | 'code' | 'kind' | 'data'>[]): BomOf {
  const byId = new Map(items.map(item => [item.id, item]));
  const byCode = new Map(items.map(item => [item.code, item.id]));
  return id => {
    const item = byId.get(id);
    if (!item || item.kind === 'rm' || !Array.isArray(item.data.components)) return [];
    return (item.data.components as { item?: unknown; quantity?: unknown }[]).flatMap(part => {
      const itemId = byCode.get(String(part.item ?? ''));
      return itemId ? [{ itemId, perUnit: Number(part.quantity) || 0 }] : [];
    });
  };
}

/** Adds the material to make `qty` of an item, down to the last raw material. What `spare` has of a made item, ready or already planned, is used first and taken from it. */
export function addInside(itemId: string, qty: number, bomOf: BomOf, spare: Map<string, number>, add: (itemId: string, qty: number) => void, path: readonly string[] = []): void {
  const parts = bomOf(itemId);
  if (!parts.length || path.includes(itemId)) return;
  const ready = Math.min(qty, Math.max(0, spare.get(itemId) ?? 0));
  if (ready > 0) spare.set(itemId, round(spare.get(itemId)! - ready));
  const make = qty - ready;
  if (make <= 0) return;
  for (const part of parts) {
    add(part.itemId, part.perUnit * make);
    addInside(part.itemId, part.perUnit * make, bomOf, spare, add, [...path, itemId]);
  }
}

export function registerFigures({ plans, pos, grns, opening, bomOf, ready, factor, vendor, item, order }: {
  plans: readonly { code: string | null; data: PlanData }[]; pos: readonly { id: string; code: string | null; createdAt: string; data: PoData }[]; grns: readonly { data: GrnData }[];
  opening: readonly StockMove[]; bomOf: BomOf;
  /** Pieces of a made item in the store or in quality check that no customer order holds. */
  ready: ReadonlyMap<string, number>; factor: (itemId: string) => number; vendor: (id: string) => string;
  item: (id: string) => { code: string; name: string }; order: (id: string) => string;
}): { figures: Map<string, ItemFigures>; mip: MipLine[]; alloc: AllocLine[]; spare: Map<string, number> } {
  const figures = new Map<string, ItemFigures>();
  const of = (id: string) => { const found = figures.get(id) ?? { ...NO_FIGURES }; figures.set(id, found); return found; };
  for (const { data: plan } of plans) {
    for (const line of planLines(plan)) {
      if (plan.jobOrder?.type === 'jobwork') of(line.itemId).jobwork = round(of(line.itemId).jobwork + line.balance);
    }
    for (const [id, qty] of floorExcess(plan)) of(id).excess = round(of(id).excess + qty);
    if (!plan.cpo && plan.status !== 'cancelled') of(plan.itemId).made = round(of(plan.itemId).made + planOutput(plan).passed);
  }
  const mip: MipLine[] = [];
  for (const po of pos) {
    if (po.data.status !== 'approved' && po.data.status !== 'partial') continue;
    const received = poReceived(po.id, grns);
    for (const line of po.data.lines) {
      const got = received.get(line.itemId) ?? 0;
      const left = round(line.qty - got);
      if (line.status !== 'approved' || left <= 0) continue;
      const each = factor(line.itemId);
      const pending = round(left * each);
      const sum = of(line.itemId);
      sum.mip = round(sum.mip + pending); sum.mipValue = round(sum.mipValue + left * line.rate);
      mip.push({ itemId: line.itemId, po: po.code ?? '', vendor: vendor(po.data.vendorId), due: po.data.dueDate, planned: round(line.qty * each), received: round(got * each), pending, createdAt: po.createdAt });
    }
  }
  // Made items no open plan has to make again: ready, on order, or still to come from a plan. Goods planned for a customer's order go to the customer.
  const spare = new Map(ready);
  const more = (id: string, qty: number) => spare.set(id, round((spare.get(id) ?? 0) + qty));
  for (const line of mip) more(line.itemId, line.pending);
  for (const { data: plan } of plans) if (plan.status !== 'cancelled') more(plan.itemId, plan.cpo ? -planOutput(plan).waiting : planOutput(plan).left);
  const alloc: AllocLine[] = [];
  // The oldest plan takes what is ready first.
  for (const { code, data: plan } of [...plans].sort((a, b) => (a.code ?? '').localeCompare(b.code ?? ''))) {
    if (['completed', 'cancelled'].includes(plan.status)) continue;
    const lines = planLines(plan);
    const inside = new Map<string, number>();
    const add = (id: string, qty: number) => { inside.set(id, (inside.get(id) ?? 0) + qty); };
    for (const line of lines) if (line.pending > 0) addInside(line.itemId, line.pending, bomOf, spare, add, [plan.itemId]);
    for (const id of new Set([...lines.map(line => line.itemId), ...inside.keys()])) {
      const line = lines.find(entry => entry.itemId === id);
      const within = round(inside.get(id) ?? 0);
      const pending = round((line?.pending ?? 0) + within);
      if (pending <= 0) continue;
      of(id).allocated = round(of(id).allocated + pending);
      const makes = item(plan.itemId);
      alloc.push({ itemId: id, plan: code ?? '', makes: makes.code, makesName: makes.name, qty: plan.qty, order: plan.cpo ? order(plan.cpo.id) : '', status: plan.status, due: plan.dueDate,
        required: round((line?.required ?? 0) + within), issued: line?.issued ?? 0, pending, inside: within });
    }
  }
  for (const move of opening) if (move.type === 'opening' && move.bucket === 'physical') of(move.itemId).opening = { qty: move.qty, at: move.at };
  return { figures, mip, alloc, spare };
}

export const excessReturnSchema = z.object({
  itemId: z.string().min(1),
  qty: z.number().finite().positive('Enter a quantity above zero.').max(1e12).transform(round),
});

/** Takes an item's floor excess back to the store, plan by plan in the order given: an error message, or the plans it changes. */
export function returnExcess<T extends { data: PlanData }>(plans: readonly T[], itemId: string, qty: number): string | { plan: T; data: PlanData; qty: number }[] {
  const out: { plan: T; data: PlanData; qty: number }[] = [];
  let left = qty;
  for (const plan of plans) {
    const take = Math.min(left, floorExcess(plan.data).get(itemId) ?? 0);
    if (take <= 0) continue;
    out.push({ plan, qty: take, data: { ...plan.data, returned: { ...plan.data.returned, [itemId]: round((plan.data.returned[itemId] ?? 0) + take) } } });
    left = round(left - take);
  }
  return left > 0 ? `Only ${round(qty - left)} of this item is in excess on the shop floor.` : out;
}
