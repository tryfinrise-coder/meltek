import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  HiOutlineArchive, HiOutlineArrowLeft, HiOutlineCalendar, HiOutlineCheckCircle, HiOutlineChip, HiOutlineClock, HiOutlineCollection, HiOutlineDocumentText,
  HiOutlineExclamation, HiOutlineInbox, HiOutlineLightningBolt, HiOutlineSave, HiOutlineSearch, HiOutlineTruck,
} from 'react-icons/hi';
import { CPO_TYPE_LABEL, round } from '@meltek/schema';
import { api } from '../shared/api';
import { usePermission } from '../auth/session';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { Button, Callout, Skeleton } from '../shared/primitives';
import { InvHero, Kpi, NoAccess, QtyInput, Tag, day, errorText, fmt, mTh, nameOf, text, today, uomOf, useItems } from './common';

const TYPE_TONE = { single: 'approved', scatter: 'partial', rc: 'pending' } as const;

/** Plan Prod. from CPO Pendency, as the old Production Planning page: make some, set some aside from stock, and the dates. */
export function CpoPlanPage() {
  const { cpo, key } = useSearch({ from: '/customer-order/plan' });
  const canPlan = usePermission('production.create');
  const navigate = useNavigate();
  const qc = useQueryClient();
  const plan = useQuery({ queryKey: ['cpo', 'plan', cpo, key], queryFn: () => api.cpoPlan(cpo, key), enabled: canPlan && Boolean(cpo) });
  const customers = useQuery({ queryKey: ['master', 'customer'], queryFn: () => api.listMaster('customer'), enabled: canPlan });
  const { items, byId } = useItems();
  // The store's stock, for what is short; without the right to see it the page shows only what is required.
  const canStock = usePermission('stock.view');
  const store = useQuery({ queryKey: ['stock'], queryFn: api.stock, enabled: canPlan && canStock });
  const inStore = useMemo(() => new Map((store.data?.rows ?? []).map(entry => [entry.itemId, entry.qty.physical])), [store.data]);
  const [find, setFind] = useState('');
  const [onlyShort, setOnlyShort] = useState(false);
  const byCode = useMemo(() => new Map(items.map(item => [item.code, item])), [items]);

  const [produce, setProduce] = useState<string | null>(null);
  const [allocate, setAllocate] = useState('0');
  const [start, setStart] = useState(today());
  const [end, setEnd] = useState('');
  const [inspection, setInspection] = useState('');
  const [dispatch, setDispatch] = useState('');
  const [delivery, setDelivery] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const { row } = plan.data!;
      const fromStock = Number(allocate) || 0;
      const made = Number(produce ?? Math.max(0, round(row.pending - fromStock))) || 0;
      // The plan first: it is refused when the item has no BOM, and then nothing is set aside either.
      if (made > 0) {
        await api.createPlan({
          itemId: row.itemId, qty: made, customerId: row.customerId, customerPo: row.poNo, cpo: { id: row.cpoId, key: row.key },
          startDate: start || null, endDate: end || null, inspectionDate: inspection || null, dispatchDate: dispatch || null, dueDate: (delivery ?? row.lastDelDate) || null,
          note: row.roNo ? `${row.code} / ${row.roNo}` : row.code,
        });
      }
      if (fromStock > 0) await api.allocateCpo(row.cpoId, { key: row.key, qty: fromStock });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['cpo'] });
      void qc.invalidateQueries({ queryKey: ['production'] });
      void navigate({ to: '/customer-order/pendency' });
    },
    onSettled: () => setAsking(false),
  });

  if (!canPlan) return <NoAccess page="Production Planning" />;
  if (plan.isLoading) return <div className="p-5"><Skeleton className="h-40 w-full" /></div>;
  if (!plan.data) return <div className="p-6"><Callout tone="warn" title="That order line was not found">{plan.error ? errorText(plan.error) : 'Open it again from CPO Pendency.'}</Callout></div>;

  const { row, stock } = plan.data;
  const item = byId.get(row.itemId);
  const fromStock = Number(allocate) || 0;
  // Until a figure is typed, production is whatever stock does not cover.
  const toMake = produce ?? String(Math.max(0, round(row.pending - fromStock)));
  const made = Number(toMake) || 0;
  const maxStock = Math.min(stock.available, row.pending);
  const problem = made < 0 || fromStock < 0 ? 'Quantities cannot be below zero.'
    : made + fromStock <= 0 ? 'Enter a production quantity or a quantity to allocate from stock.'
      : round(made + fromStock) > row.pending ? `Production and allocation together can be at most the pending ${fmt(row.pending)}.`
        : fromStock > maxStock ? `At most ${fmt(maxStock)} can be allocated from stock.`
          : end && start && end < start ? 'The end date is before the start date.' : null;
  const components = (Array.isArray(item?.data.components) ? item!.data.components as { item?: string; quantity?: number }[] : [])
    .map(line => ({ component: byCode.get(String(line.item ?? '')), code: String(line.item ?? ''), perUnit: Number(line.quantity) || 0 }));
  // A component listed twice draws on the same stock, so it is judged on its whole need.
  const needOf = new Map<string, number>();
  for (const { code, perUnit } of components) needOf.set(code, (needOf.get(code) ?? 0) + perUnit);
  const lines = components.map(line => {
    const need = round(needOf.get(line.code)! * made);
    const have = line.component ? inStore.get(line.component.id) ?? 0 : 0;
    return { ...line, have, short: Math.max(0, round(need - Math.max(0, have))), share: need > 0 ? Math.min(100, Math.floor((Math.max(0, have) / need) * 100)) : 100 };
  });
  const known = Boolean(store.data);
  const shortCount = new Set(lines.filter(line => line.short > 0).map(line => line.code)).size;
  const canMake = lines.length ? Math.min(...lines.map(line => { const per = needOf.get(line.code)!; return per > 0 ? Math.floor(round(Math.max(0, line.have) / per)) : Infinity; })) : 0;
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = lines.filter(line => (!onlyShort || line.short > 0) && words.every(word => `${line.code} ${line.component ? nameOf(line.component) : ''} ${text(line.component?.data.description)}`.toLowerCase().includes(word)));

  const customer = customers.data?.find(record => record.id === row.customerId);
  const unit = item ? uomOf(item) || 'units' : 'units';
  const due = delivery ?? row.lastDelDate ?? '';
  const late = due && start && due < start ? 'Expected delivery is before the start date.' : due && end && due < end ? 'Expected delivery is before the end date.' : null;
  const dateField = (label: string, value: string, set: (value: string) => void, min?: string) => (
    <label className="ux-field"><span>{label}</span><input className="st-in" type="date" value={value} min={min} onChange={event => set(event.target.value)} /></label>
  );
  const part = (qty: number) => `${row.schedule > 0 ? Math.max(0, Math.min(100, (qty / row.schedule) * 100)) : 0}%`;
  const uncovered = Math.max(0, round(row.pending - made - fromStock));

  return (
    <div className="cpo-page plan-page flex flex-col gap-2">
      <InvHero icon={HiOutlineChip} title={`Production Planning #${row.code}${row.roNo ? ` / ${row.roNo}` : ''}`}>
        <Tag tone={TYPE_TONE[row.type]}>{CPO_TYPE_LABEL[row.type].replace('Rate Contract PO', 'RC PO')}</Tag>
        <Link to="/customer-order/pendency" className="ux-tool"><HiOutlineArrowLeft className="mr-1 inline h-4 w-4" aria-hidden="true" />Back</Link>
      </InvHero>
      <dl className="st-cards kpis">
        <Kpi label="Schedule" value={row.schedule} format={fmt} foot="Ordered quantity" icon={HiOutlineDocumentText} />
        <Kpi label="Delivered" tone="ok" value={row.delivered} format={fmt} foot="Already dispatched" icon={HiOutlineTruck} />
        <Kpi label="In production" tone="hold" value={row.inProd} format={fmt} foot="On open plans" icon={HiOutlineChip} />
        <Kpi label="Allocated" value={row.allocated} format={fmt} foot="Set aside or made" icon={HiOutlineArchive} />
        <Kpi label="Pending" tone="warn" value={row.pending} format={fmt} foot="Still to be planned" icon={HiOutlineClock} />
        <Kpi label="Made to stock" tone="ok" value={stock.available} format={fmt} foot="Free to allocate" icon={HiOutlineInbox} />
        {known && <Kpi label="Can make now" tone="ok" value={Number.isFinite(canMake) ? canMake : 0} format={fmt} foot="From store stock" icon={HiOutlineLightningBolt} />}
        {known && <Kpi label="Short items" tone={shortCount ? 'warn' : 'ok'} value={shortCount} foot={shortCount ? 'Not enough in store' : 'All in store'} icon={HiOutlineExclamation} />}
      </dl>

      <section className="cpo-detail-in plan-top">
        <div className="cpo-panel">
          <header><HiOutlineDocumentText aria-hidden="true" /><h4>Order line</h4></header>
          <dl className="cpo-facts">
            <div><dt>POR No.</dt><dd>{row.code}</dd></div>
            {row.roNo && <div><dt>RO No.</dt><dd>{row.roNo}</dd></div>}
            <div><dt>PO/RC No.</dt><dd>{row.poNo}</dd></div>
            <div><dt>Customer</dt><dd>{text(customer?.data.name) || '—'}</dd></div>
            <div><dt>Item Code</dt><dd>{item ? <span className="m-code">{item.code}</span> : '—'}</dd></div>
            <div><dt>Item</dt><dd>{nameOf(item)}</dd></div>
            <div><dt>Last Del. Date</dt><dd>{day(row.lastDelDate)}</dd></div>
          </dl>
        </div>
        <div className="cpo-panel plan-form st-form">
          <header><HiOutlineCalendar aria-hidden="true" /><h4>Plan</h4>
            <span className="cpo-totals"><span>Pending <b className="num">{fmt(row.pending)}</b> {unit}</span></span></header>
          <div className="plan-body">
            <div className="plan-qty">
              <label className="ux-field"><span>Production Qty<button type="button" onClick={() => setProduce(null)}>All pending</button></span>
                <QtyInput label="Production quantity" value={toMake} onChange={setProduce} />
                <small className="st-dim">Max {fmt(Math.max(0, round(row.pending - fromStock)))}{known && lines.length > 0 && Number.isFinite(canMake) && <> · store has material for {fmt(canMake)}</>}</small></label>
              <label className="ux-field"><span>Allocate from Stock{maxStock > 0 && <button type="button" onClick={() => { setAllocate(String(maxStock)); setProduce(null); }}>Use {fmt(maxStock)}</button>}</span>
                <QtyInput label="Allocate from stock" value={allocate} onChange={setAllocate} disabled={maxStock === 0} />
                <small className="st-dim">{maxStock === 0 ? 'No free stock of this item' : `Available ${fmt(stock.available)} · Max ${fmt(maxStock)}`}</small></label>
              <div className="plan-cover">
                <span>After saving<b className="num">{fmt(round(row.schedule - uncovered))} of {fmt(row.schedule)} covered</b></span>
                <span className="cpo-bar" role="img" aria-label={`${fmt(row.delivered)} delivered, ${fmt(round(row.allocated + fromStock))} from stock, ${fmt(round(row.inProd + made))} in production, ${fmt(uncovered)} not covered`}>
                  <i className="d" style={{ width: part(row.delivered) }} /><i className="a" style={{ width: part(row.allocated + fromStock) }} /><i className="p" style={{ width: part(row.inProd + made) }} /></span>
                <small className="cpo-legend"><span><i className="d" />Delivered</span><span><i className="a" />Stock</span><span><i className="p" />Production</span></small>
              </div>
            </div>
            <div className="plan-dates">
              {dateField('Start', start, setStart)}
              {dateField('End', end, setEnd, start || undefined)}
              {dateField('Inspection', inspection, setInspection, start || undefined)}
              {dateField('Dispatch', dispatch, setDispatch, start || undefined)}
              {dateField('Expected Delivery', due, setDelivery)}
            </div>
          </div>
          <footer className="plan-foot">
            <span aria-live="polite" data-bad={problem ? true : undefined}>{problem ? <><HiOutlineExclamation aria-hidden="true" />{problem}</> : late ? <><HiOutlineExclamation aria-hidden="true" />{late}</> : <><HiOutlineCheckCircle className="ok" aria-hidden="true" />Ready to save</>}</span>
            <Button variant="primary" disabled={Boolean(problem) || save.isPending} onClick={() => setAsking(true)}><HiOutlineSave className="mr-1.5 h-4 w-4" aria-hidden="true" />{save.isPending ? 'Saving…' : 'Save plan'}</Button>
          </footer>
        </div>
      </section>
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}

      <section className="cpo-panel">
        <header className="plan-comp"><HiOutlineCollection aria-hidden="true" /><h4>Component Details<span className="m-count">{components.length}</span></h4>
          <span className="st-dim">for {fmt(made)} {unit}</span>
          {known && shortCount > 0 && <div className="uz-section" role="tablist" aria-label="Components">
            <button type="button" role="tab" aria-selected={!onlyShort} onClick={() => setOnlyShort(false)}>All<span>{lines.length}</span></button>
            <button type="button" role="tab" aria-selected={onlyShort} onClick={() => setOnlyShort(true)}>Short<span>{lines.filter(line => line.short > 0).length}</span></button>
          </div>}
          {components.length > 0 && <label className="ux-search"><HiOutlineSearch aria-hidden="true" /><input type="search" placeholder="Find a component…" aria-label="Find a component" value={find} onChange={event => setFind(event.target.value)} /></label>}
        </header>
        {components.length > 0 && <div className="overflow-x-auto">
          <table className="m-table cpo-dense">
            <thead><tr>{mTh('#', 'right m-fit')}{mTh('SKU Code')}{mTh('Item Name')}{mTh('Type')}{mTh('UOM')}{mTh('Per Unit', 'right')}{mTh('Required Qty', 'right')}{known && <>{mTh('In Stock', 'right')}{mTh('Short', 'right')}{mTh('Available')}</>}</tr></thead>
            <tbody>
              {shown.map(({ component, code, perUnit, have, short, share }, index) => (
                <tr key={`${code}-${index}`} style={{ '--i': Math.min(index, 14) } as React.CSSProperties}>
                  <td className="right num">{index + 1}</td>
                  <td><span className="m-code">{code}</span></td>
                  <td className="wrap">{component ? nameOf(component) : 'Not in the masters'}{text(component?.data.description) && <small className="block st-dim">{text(component?.data.description)}</small>}</td>
                  <td>{component ? <span className="m-chip">{component.kind.toUpperCase()}</span> : '—'}</td>
                  <td>{component ? uomOf(component) : '—'}</td>
                  <td className="right num">{fmt(perUnit)}</td>
                  <td className="right num"><b>{fmt(round(perUnit * made))}</b></td>
                  {known && <><td className={`right num ${have < 0 ? 'st-neg' : ''}`}>{fmt(have)}</td>
                    <td className={`right num ${short > 0 ? 'st-neg' : 'st-zero'}`}>{short > 0 ? <b>{fmt(short)}</b> : '—'}</td>
                    <td><span className="cpo-cover"><span className="cpo-bar" role="img" aria-label={`${share}% available`}><i className={short > 0 ? 'p' : 'd'} style={{ width: `${share}%` }} /></span><small className="num">{share}%</small></span></td></>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
        {components.length > 0 && shown.length === 0 && <p className="st-empty">No component matches.</p>}
        {components.length === 0 && <p className="st-empty">{item ? `${item.code} has no consumed components. Add its BOM in the ${item.kind.toUpperCase()} master before planning production.` : 'Loading items…'}</p>}
        {known && components.length > 0 && <p className="plan-note">In Stock is the whole store. Material needed by other open plans is not taken off.</p>}
      </section>

      <ConfirmDialog open={asking} onClose={() => setAsking(false)} tone="primary" confirmLabel="Save" busy={save.isPending} title={`Save the plan for ${row.code}?`} onConfirm={() => save.mutate()}>
        <p>{made > 0 && <>A production plan for <strong>{fmt(made)}</strong>{fromStock > 0 ? ' and ' : '.'}</>}{fromStock > 0 && <><strong>{fmt(fromStock)}</strong> set aside from stock.</>}</p>
      </ConfirmDialog>
    </div>
  );
}
