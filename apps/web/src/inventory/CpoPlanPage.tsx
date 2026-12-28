import { Fragment, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  HiOutlineArrowLeft, HiOutlineCalendar, HiOutlineCheckCircle, HiOutlineChevronRight, HiOutlineChip, HiOutlineCollection, HiOutlineDocumentText,
  HiOutlineExclamation, HiOutlineInformationCircle, HiOutlineSave, HiOutlineSearch, HiOutlineTemplate,
} from 'react-icons/hi';
import { CPO_TYPE_LABEL, round } from '@meltek/schema';
import { api } from '../shared/api';
import { DateInput } from '../shared/DateInput';
import { useKept } from '../shared/useKept';
import { materials, type Material } from '../master/BomSheet';
import { usePermission } from '../auth/session';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { Button, Callout, Skeleton } from '../shared/primitives';
import { InvHero, NoAccess, OrderLink, QtyInput, Tag, day, errorText, fmt, mTh, nameOf, text, today, uomOf, useItems } from './common';

type Kind = 'fg' | 'sfg' | 'rm';
const KINDS: Kind[] = ['fg', 'sfg', 'rm'];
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
  const [view, setView] = useKept<'direct' | 'all'>('view', 'direct');
  const [kind, setKind] = useKept<Kind | ''>(`kind:${cpo}:${key}`, '');
  const [onlyShort, setOnlyShort] = useKept(`short:${cpo}:${key}`, false);
  const [find, setFind] = useKept(`find:${cpo}:${key}`, '');
  const [open, setOpen] = useState<string | null>(null);
  const item = byId.get(plan.data?.row.itemId ?? '');
  const needed = useMemo(() => (item ? materials(item, items) : []), [item, items]);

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
  const known = Boolean(store.data);
  const isDirect = (line: Material) => line.usedIn.some(use => use.level === 0);
  const direct = needed.filter(isDirect);
  const lines = (view === 'all' ? needed : direct).map(line => {
    const perUnit = view === 'all' ? line.need : line.direct;
    const need = round(perUnit * made);
    const have = line.item ? inStore.get(line.item.id) ?? 0 : 0;
    return { ...line, perUnit, required: need, have, short: Math.max(0, round(need - Math.max(0, have))), share: need > 0 ? Math.min(100, Math.floor((Math.max(0, have) / need) * 100)) : 100 };
  });
  const canMake = direct.length ? Math.min(...direct.map(line => (line.direct > 0 ? Math.floor(round(Math.max(0, line.item ? inStore.get(line.item.id) ?? 0 : 0) / line.direct)) : Infinity))) : 0;
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matching = lines.filter(line => (!onlyShort || !known || line.short > 0) && words.every(word => `${line.code} ${line.item ? nameOf(line.item) : ''} ${text(line.item?.data.description)}`.toLowerCase().includes(word)));
  const shown = matching.filter(line => !kind || line.item?.kind === kind);

  const customer = customers.data?.find(record => record.id === row.customerId);
  const unit = item ? uomOf(item) || 'units' : 'units';
  const due = delivery ?? row.lastDelDate ?? '';
  const late = due && start && due < start ? 'Expected delivery is before the start date.' : due && end && due < end ? 'Expected delivery is before the end date.' : null;
  const dateField = (label: string, value: string, set: (value: string) => void, min?: string) => (
    <label className="ux-field"><span>{label}</span><DateInput value={value} min={min} onChange={set} /></label>
  );
  const uncovered = Math.max(0, round(row.pending - made - fromStock));

  return (
    <div className="cpo-page plan-page flex flex-col gap-2">
      <InvHero icon={HiOutlineChip} title={`Production Planning #${row.code}${row.roNo ? ` / ${row.roNo}` : ''}`}>
        <Tag tone={TYPE_TONE[row.type]}>{CPO_TYPE_LABEL[row.type].replace('Rate Contract PO', 'RC PO')}</Tag>
        <Link to="/customer-order/pendency" className="ux-tool"><HiOutlineArrowLeft className="mr-1 inline h-4 w-4" aria-hidden="true" />Back</Link>
      </InvHero>
      <section className="cpo-detail-in plan-top">
        <div className="cpo-panel">
          <header><HiOutlineDocumentText aria-hidden="true" /><h4>Order line</h4></header>
          <dl className="cpo-facts plan-facts">
            <div><dt>POR No.</dt><dd><OrderLink id={row.cpoId} code={row.code} />{row.roNo && ` / ${row.roNo}`}</dd></div>
            <div><dt>PO/RC No.</dt><dd>{row.poNo}</dd></div>
            <div className="wide"><dt>Customer</dt><dd>{text(customer?.data.name) || '—'}</dd></div>
            <div className="wide"><dt>Item</dt><dd>{item && <span className="m-code">{item.code}</span>} {nameOf(item)}</dd></div>
            <div><dt>Last Del. Date</dt><dd>{day(row.lastDelDate)}</dd></div>
            <div><dt>Order Qty</dt><dd>{fmt(row.schedule)} {unit}</dd></div>
          </dl>
        </div>
        <div className="cpo-panel plan-form st-form">
          <header><HiOutlineCalendar aria-hidden="true" /><h4>Plan</h4>
            <span className="cpo-totals"><span>Pending <b className="num">{fmt(row.pending)}</b> {unit}</span><span>After saving <b className="num">{fmt(round(row.schedule - uncovered))} of {fmt(row.schedule)}</b> covered</span></span></header>
          <div className="plan-body">
            <fieldset className="plan-group"><legend>Quantity</legend>
              <label className="ux-field"><span>Production Qty<button type="button" onClick={() => setProduce(null)}>All pending</button></span>
                <span className="plan-unit"><QtyInput label="Production quantity" value={toMake} onChange={setProduce} /><i>{unit}</i></span>
                <small className="st-dim">Max {fmt(Math.max(0, round(row.pending - fromStock)))}{known && direct.length > 0 && Number.isFinite(canMake) && <> · material for {fmt(canMake)}</>}</small></label>
              <label className="ux-field"><span>Allocate from Stock{maxStock > 0 && <button type="button" onClick={() => { setAllocate(String(maxStock)); setProduce(null); }}>Use {fmt(maxStock)}</button>}</span>
                <span className="plan-unit"><QtyInput label="Allocate from stock" value={allocate} onChange={setAllocate} disabled={maxStock === 0} /><i>{unit}</i></span>
                <small className="st-dim">{maxStock === 0 ? 'No free stock' : `Available ${fmt(stock.available)} · Max ${fmt(maxStock)}`}</small></label>
            </fieldset>
            <fieldset className="plan-group dates"><legend>Dates</legend>
              {dateField('Start', start, setStart)}
              {dateField('End', end, setEnd, start || undefined)}
              {dateField('Inspection', inspection, setInspection, start || undefined)}
              {dateField('Dispatch', dispatch, setDispatch, start || undefined)}
              {dateField('Expected Delivery', due, setDelivery)}
            </fieldset>
          </div>
          <footer className="plan-foot">
            <span aria-live="polite" data-bad={problem ? true : undefined}>{problem ? <><HiOutlineExclamation aria-hidden="true" />{problem}</> : late ? <><HiOutlineExclamation aria-hidden="true" />{late}</> : <><HiOutlineCheckCircle className="ok" aria-hidden="true" />Ready to save</>}</span>
            <Button variant="primary" disabled={Boolean(problem) || save.isPending} onClick={() => setAsking(true)}><HiOutlineSave className="mr-1.5 h-4 w-4" aria-hidden="true" />{save.isPending ? 'Saving…' : 'Save plan'}</Button>
          </footer>
        </div>
      </section>
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}

      <section className="cpo-panel">
        <header className="plan-comp"><HiOutlineCollection aria-hidden="true" /><h4>Component Details</h4>
          {needed.length > 0 && <>
            <div className="uz-section" role="tablist" aria-label="BOM levels">
              <button type="button" role="tab" aria-selected={view === 'direct'} title="What this item's own BOM uses" onClick={() => setView('direct')}>Direct<span>{direct.length}</span></button>
              <button type="button" role="tab" aria-selected={view === 'all'} title="Also what goes into each SFG and FG, down to the raw material" onClick={() => setView('all')}>All levels<span>{needed.length}</span></button>
            </div>
            <div className="uz-section" role="tablist" aria-label="Item type">
              <button type="button" role="tab" aria-selected={!kind} onClick={() => setKind('')}>All<span>{matching.length}</span></button>
              {KINDS.map(entry => <button key={entry} type="button" role="tab" aria-selected={kind === entry} onClick={() => setKind(entry)}>{entry.toUpperCase()}<span>{matching.filter(line => line.item?.kind === entry).length}</span></button>)}
            </div>
            {known && <label className="plan-short"><input type="checkbox" checked={onlyShort} onChange={event => setOnlyShort(event.target.checked)} />Short only</label>}
            <label className="ux-search"><HiOutlineSearch aria-hidden="true" /><input type="search" placeholder="Find a component…" aria-label="Find a component" value={find} onChange={event => setFind(event.target.value)} /></label>
          </>}
        </header>
        {shown.length > 0 && <div className="overflow-x-auto">
          <table className="m-table cpo-dense">
            <thead><tr>{mTh('', 'm-fit')}{mTh('#', 'right m-fit')}{mTh('SKU Code')}{mTh('Item Name')}{mTh('Type')}{view === 'all' && mTh('Needed In')}{mTh('UOM')}{mTh(`For 1 ${unit}`, 'right')}{mTh(`For ${fmt(made)} ${unit}`, 'right')}{known && <>{mTh('In Stock', 'right')}{mTh('Short', 'right')}{mTh('Available')}</>}</tr></thead>
            <tbody>
              {shown.map(({ item: component, code, perUnit, required, usedIn, have, short, share }, index) => (
                <Fragment key={`${view}-${code}`}>
                  <tr className={open === code ? 'cpo-open' : undefined} style={{ '--i': Math.min(index, 14) } as React.CSSProperties}>
                    <td><button type="button" className="m-icon-btn cpo-toggle" aria-expanded={open === code} aria-label={`Details of ${code}`} title="Description and where it is needed" onClick={() => setOpen(open === code ? null : code)}><HiOutlineChevronRight aria-hidden="true" /></button></td>
                    <td className="right num">{index + 1}</td>
                    <td><span className="m-code">{code}</span></td>
                    <td className="wrap">{component ? nameOf(component) : 'Not in the masters'}</td>
                    <td>{component ? <span className="m-chip">{component.kind.toUpperCase()}</span> : '—'}</td>
                    {view === 'all' && <td><span className="m-chips">{usedIn.slice(0, 3).map(use => <span key={use.record.id} className="m-chip" title={nameOf(use.record)}>{use.record.code}</span>)}{usedIn.length > 3 && <span className="m-chip">+{usedIn.length - 3}</span>}</span></td>}
                    <td>{component ? uomOf(component) : '—'}</td>
                    <td className="right num">{fmt(round(perUnit))}</td>
                    <td className="right num"><b>{fmt(required)}</b></td>
                    {known && <><td className={`right num ${have < 0 ? 'st-neg' : ''}`}>{fmt(have)}</td>
                      <td className={`right num ${short > 0 ? 'st-neg' : 'st-zero'}`}>{short > 0 ? <b>{fmt(short)}</b> : '—'}</td>
                      <td><span className="cpo-cover"><span className="cpo-bar" role="img" aria-label={`${share}% available`}><i className={short > 0 ? 'p' : 'd'} style={{ width: `${share}%` }} /></span><small className="num">{share}%</small></span></td></>}
                  </tr>
                  {open === code && <tr className="cpo-detail"><td colSpan={12}>
                    <div className="cpo-detail-in plan-part">
                      <section className="cpo-panel"><header><HiOutlineInformationCircle aria-hidden="true" /><h4>Description</h4></header>
                        <p>{text(component?.data.description) || 'No description in the master.'}</p></section>
                      <section className="cpo-panel"><header><HiOutlineTemplate aria-hidden="true" /><h4>Where it is needed<span className="m-count">{usedIn.length}</span></h4></header>
                        <div className="master-scroll"><table className="m-table cpo-inner">
                          <thead><tr>{mTh('Goes into')}{mTh('Type')}{mTh('In each', 'right')}{mTh(`For 1 ${unit}`, 'right')}{mTh(`For ${fmt(made)} ${unit}`, 'right')}</tr></thead>
                          <tbody>{usedIn.map(use => (
                            <tr key={use.record.id}>
                              <td className="wrap"><span className="cpo-item"><span className="m-code">{use.record.code}</span><span>{nameOf(use.record)}{use.level === 0 && <small className="st-dim"> · this item</small>}</span></span></td>
                              <td><span className="m-chip">{use.record.kind.toUpperCase()}</span></td><td className="right num">{fmt(round(use.per))}</td><td className="right num">{fmt(round(use.need))}</td><td className="right num"><b>{fmt(round(use.need * made))}</b></td>
                            </tr>
                          ))}</tbody>
                        </table></div></section>
                    </div>
                  </td></tr>}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>}
        {needed.length > 0 && shown.length === 0 && <p className="st-empty">{view === 'direct' && kind && !matching.some(line => line.item?.kind === kind) && needed.some(line => line.item?.kind === kind)
          ? <>No {kind.toUpperCase()} to show here. <button type="button" className="m-btn quiet" onClick={() => setView('all')}>See {kind.toUpperCase()} at all levels</button></> : 'No component matches.'}</p>}
        {needed.length === 0 && <p className="st-empty">{item ? `${item.code} has no consumed components. Add its BOM in the ${item.kind.toUpperCase()} master before planning production.` : 'Loading items…'}</p>}
        {needed.length > 0 && (known || view === 'all') && <p className="plan-note">{view === 'all' && 'All levels counts making every SFG and FG from the start; ready ones in stock are not taken off. '}{known && 'In Stock is the whole store. Material needed by other open plans is not taken off.'}</p>}
      </section>

      <ConfirmDialog open={asking} onClose={() => setAsking(false)} tone="primary" confirmLabel="Save" busy={save.isPending} title={`Save the plan for ${row.code}?`} onConfirm={() => save.mutate()}>
        <p>{made > 0 && <>A production plan for <strong>{fmt(made)}</strong>{fromStock > 0 ? ' and ' : '.'}</>}{fromStock > 0 && <><strong>{fmt(fromStock)}</strong> set aside from stock.</>}</p>
      </ConfirmDialog>
    </div>
  );
}
