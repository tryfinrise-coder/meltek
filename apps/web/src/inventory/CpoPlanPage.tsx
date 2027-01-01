import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import {
  HiOutlineArrowLeft, HiOutlineChevronRight, HiOutlineChip, HiOutlineCollection,
  HiOutlineExclamation, HiOutlineInformationCircle, HiOutlineRefresh, HiOutlineSearch, HiOutlineTemplate,
} from 'react-icons/hi';
import type { IconType } from 'react-icons';
import {
  MdOutlineBusiness, MdOutlineCategory, MdOutlineDescription, MdOutlineEditCalendar, MdOutlineEvent, MdOutlineEventAvailable, MdOutlineFactCheck, MdOutlineFlag, MdOutlineInventory2,
  MdOutlineLocalShipping, MdOutlineLock, MdOutlinePlayCircle, MdOutlinePrecisionManufacturing, MdOutlineReceiptLong, MdOutlineRestartAlt, MdOutlineSave, MdOutlineShoppingCart, MdOutlineTag,
} from 'react-icons/md';
import { CPO_TYPE_LABEL, addInside, bomsOf, round } from '@meltek/schema';
import { api } from '../shared/api';
import { DateInput } from '../shared/DateInput';
import { useKept } from '../shared/useKept';
import { materials, type Material } from '../master/BomSheet';
import { usePermission } from '../auth/session';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { Callout, Skeleton } from '../shared/primitives';
import { InvHero, NoAccess, OrderLink, QtyInput, Tag, day, errorText, fmt, mTh, nameOf, text, today, uomOf, useItems } from './common';

type Kind = 'fg' | 'sfg' | 'rm';
const KINDS: Kind[] = ['fg', 'sfg', 'rm'];
const TYPE_TONE = { single: 'approved', scatter: 'partial', rc: 'pending' } as const;

type Step = 'direct' | 'all';
/** A few codes as words: the first two, then how many more. */
const few = (codes: string[]) => (codes.length > 2 ? `${codes.slice(0, 2).join(', ')} and ${codes.length - 2} more` : codes.join(' and '));
/** Parts moving into the item: first what is assembled into it, then also what its SFGs are made of. */
function LevelsScene({ step, code, sfgs, materialCount }: { step: Step; code: string; sfgs: string[]; materialCount: number }) {
  const reduce = useReducedMotion();
  const cols = [...sfgs.slice(0, 2).map(label => ({ label, made: true })), ...(sfgs.length > 2 ? [{ label: `+${sfgs.length - 2} SFG`, made: true }] : []), ...(materialCount > 0 ? [{ label: `${materialCount} RM`, made: false }] : [])];
  const width = 348;
  const x = (index: number) => (width * (index + 0.5)) / cols.length;
  const all = step === 'all';
  const chip = (cx: number, y: number, label: string, tone: string) => <g className={`lv-chip ${tone}`}><rect x={cx - 40} y={y} width={80} height={26} rx={8} /><text x={cx} y={y + 17} textAnchor="middle">{label}</text></g>;
  const dot = (id: string, from: [number, number], to: [number, number], delay: number) => !reduce && (
    <motion.circle key={`${step}-${id}`} className="lv-dot" r={4} initial={{ cx: from[0], cy: from[1], opacity: 0 }} animate={{ cx: [from[0], to[0]], cy: [from[1], to[1]], opacity: [0, 1, 1, 0] }}
      transition={{ duration: 0.9, delay, repeat: 2, repeatDelay: all ? 1.5 : 0.6, ease: 'easeInOut' }} />
  );
  return (
    <svg viewBox={`0 0 ${width} 176`} className="lv-scene" aria-hidden="true">
      {cols.map((col, index) => <g key={col.label}>
        <line x1={x(index)} y1={74} x2={width / 2} y2={32} />
        {dot(`up-${index}`, [x(index), 74], [width / 2, 32], (all ? 1.3 : 0.5) + index * 0.12)}
        <motion.g initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + index * 0.1, duration: 0.3 }}>{chip(x(index), 74, col.label, col.made ? 'sfg' : 'rm')}</motion.g>
        {col.made && <motion.g initial={false} animate={{ opacity: all ? 1 : 0, y: all ? 0 : -22 }} transition={{ duration: reduce ? 0 : 0.45, delay: all && !reduce ? index * 0.12 : 0, ease: [0.2, 0.8, 0.2, 1] }}>
          <line x1={x(index)} y1={142} x2={x(index)} y2={101} />
          {all && dot(`in-${index}`, [x(index), 142], [x(index), 101], 0.5 + index * 0.12)}
          {chip(x(index), 142, 'its material', 'rm')}
        </motion.g>}
      </g>)}
      {chip(width / 2, 6, code, 'fg')}
    </svg>
  );
}

/** The i button beside the two component lists: what each one counts, played out with the item on screen. */
function LevelsHelp({ code, sfgs, count, total, tip }: { code: string; sfgs: string[]; count: number; total: number; tip: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('direct');
  // Every play starts the scene afresh; choosing a side by hand (play 0) stops it from moving on.
  const [play, setPlay] = useState(1);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!open || !play || reduce) return;
    const timer = setTimeout(() => setStep('all'), 4500);
    return () => clearTimeout(timer);
  }, [open, play, reduce]);
  const replay = () => { setStep('direct'); setPlay(play + 1); };
  const parts = few(sfgs);
  // Under the button, kept inside the window.
  const place = (box: HTMLElement) => {
    const at = button.current!.getBoundingClientRect();
    box.style.left = `${Math.max(12, Math.min(at.left, window.innerWidth - box.offsetWidth - 12))}px`;
    box.style.top = `${Math.max(12, Math.min(at.bottom + 8, window.innerHeight - box.offsetHeight - 12))}px`;
  };
  const says: Record<Step, ReactNode> = {
    direct: <><p>Only the parts that go straight into <b>{code}</b>.{parts && <> {parts} {sfgs.length > 1 ? 'are' : 'is'} counted as ready-made.</>}</p><p className="use">Use it when the SFGs are already in stock.</p><p>{parts ? 'Saving the plan also holds the material to make them: see the full breakdown.' : 'Saving the plan holds exactly this list in the Stock Register.'}</p></>,
    all: parts ? <><p>The same parts, <b>plus the material to make {parts}</b>, down to the last raw material.</p><p className="use">Use it when the SFGs still have to be made.</p><p>Saving the plan holds all of this in the Stock Register, less the material of SFGs that are ready or already have a plan.</p></>
      : <p>{code} has no SFG inside it, so both lists are the same.</p>,
  };
  return <>
    <button ref={button} type="button" className="plan-i" popoverTarget="levels-help" aria-label="What do Final assembly and Full breakdown mean?" title={`${tip}\n\nClick to see how it works.`}>i</button>
    <div id="levels-help" popover="auto" className="plan-help" role="dialog" aria-label="Final assembly and Full breakdown"
      onToggle={event => { const shown = event.newState === 'open'; if (shown) { place(event.currentTarget); replay(); } setOpen(shown); }}>
      <div className="uz-section" role="group" aria-label="Explain">
        {(['direct', 'all'] as const).map(entry => <button key={entry} type="button" aria-pressed={step === entry} onClick={() => { setPlay(0); setStep(entry); }}>{entry === 'direct' ? 'Final assembly' : 'Full breakdown'}<span>{entry === 'direct' ? count : total}</span></button>)}
      </div>
      <div className="lv-stage">{open && <LevelsScene key={play} step={step} code={code} sfgs={sfgs} materialCount={count - sfgs.length} />}</div>
      {/* Both texts share one place, so the window keeps its size when they change. */}
      <div className="lv-says">{(['direct', 'all'] as const).map(entry => <motion.div key={entry} aria-hidden={step !== entry} initial={false} animate={{ opacity: step === entry ? 1 : 0, y: step === entry ? 0 : 8 }} transition={{ duration: reduce ? 0 : 0.3 }}>{says[entry]}</motion.div>)}</div>
      <footer><small>A material used in more than one place is added up on one line. SFGs already in stock are not taken off the full breakdown.</small>
        {!reduce && <button type="button" className="m-btn quiet" onClick={replay}><HiOutlineRefresh aria-hidden="true" />Replay</button>}</footer>
    </div>
  </>;
}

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
  const register = useQuery({ queryKey: ['stock', 'register'], queryFn: api.stockRegister, enabled: canPlan && canStock });
  const inStore = useMemo(() => new Map((store.data?.rows ?? []).map(entry => [entry.itemId, entry.qty.physical])), [store.data]);
  const [view, setView] = useKept<'direct' | 'all'>('view', 'all');
  const [kind, setKind] = useKept<Kind | ''>(`kind:${cpo}:${key}`, '');
  const [onlyShort, setOnlyShort] = useKept(`short:${cpo}:${key}`, false);
  const [find, setFind] = useKept(`find:${cpo}:${key}`, '');
  const [open, setOpen] = useState<string | null>(null);
  const item = byId.get(plan.data?.row.itemId ?? '');
  const needed = useMemo(() => (item ? materials(item, items) : []), [item, items]);
  const bomOf = useMemo(() => bomsOf(items), [items]);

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
      void qc.invalidateQueries({ queryKey: ['stock'] });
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
  // What saving adds to Alloc. Qty, worked out as the Stock Register does: SFGs that are ready or already planned need no material.
  const spare = new Map(Object.entries(register.data?.spare ?? {}));
  const held = new Map<string, number>();
  const hold = (id: string, qty: number) => { held.set(id, (held.get(id) ?? 0) + qty); };
  if (item) for (const part of bomOf(item.id)) { hold(part.itemId, part.perUnit * made); addInside(part.itemId, part.perUnit * made, bomOf, spare, hold, [item.id]); }
  const lines = (view === 'all' ? needed : direct).map(line => {
    const perUnit = view === 'all' ? line.need : line.direct;
    const need = round(perUnit * made);
    const have = line.item ? inStore.get(line.item.id) ?? 0 : 0;
    return { ...line, perUnit, required: need, holds: round(held.get(line.item?.id ?? '') ?? 0), have, short: Math.max(0, round(need - Math.max(0, have))), share: need > 0 ? Math.min(100, Math.floor((Math.max(0, have) / need) * 100)) : 100 };
  });
  const sfgs = direct.filter(line => line.item?.kind !== 'rm').map(line => line.code);
  // SFGs and FGs inside it that are not ready, on order or planned yet: they need their own plan.
  const toPlan = direct.filter(line => line.item && line.item.kind !== 'rm')
    .map(line => ({ code: line.code, qty: round(line.direct * made - Math.max(0, register.data?.spare?.[line.item!.id] ?? 0)) })).filter(line => line.qty > 0);
  // Some of its SFGs are ready or already planned, so the plan holds less than the full breakdown.
  const split = view === 'all' && lines.some(line => line.holds < line.required);
  // Shown on the i button: what saving holds, for the list on screen.
  const tip = split ? 'Saving this plan adds the "This plan holds" column to Alloc. Qty in the Stock Register. It is less than the full need where SFGs are already in stock or already have their own plan.'
    : view === 'all' || !sfgs.length ? `Saving this plan adds exactly these quantities to Alloc. Qty in the Stock Register.${sfgs.length > 0 ? ' The material to make its SFGs is included.' : ''}`
      : `These are only the parts for final assembly. Saving the plan also holds the material to make ${few(sfgs)}: see Full breakdown for the total.`;
  const canMake = direct.length ? Math.min(...direct.map(line => (line.direct > 0 ? Math.floor(round(Math.max(0, line.item ? inStore.get(line.item.id) ?? 0 : 0) / line.direct)) : Infinity))) : 0;
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matching = lines.filter(line => (!onlyShort || !known || line.short > 0) && words.every(word => `${line.code} ${line.item ? nameOf(line.item) : ''} ${text(line.item?.data.description)}`.toLowerCase().includes(word)));
  const shown = matching.filter(line => !kind || line.item?.kind === kind);

  const customer = customers.data?.find(record => record.id === row.customerId);
  const unit = item ? uomOf(item) || 'units' : 'units';
  const due = delivery ?? row.lastDelDate ?? '';
  const late = due && start && due < start ? 'Expected delivery is before the start date.' : due && end && due < end ? 'Expected delivery is before the end date.' : null;
  const box = (Icon: IconType, on: boolean, field: ReactNode) => (
    <span className="plan-box" data-on={on || undefined}><span className="plan-box-ico"><Icon aria-hidden="true" /></span>{field}</span>
  );
  const dateField = (Icon: IconType, label: string, value: string, set: (value: string) => void, min?: string) => (
    <label className="ux-field"><span>{label}</span>{box(Icon, Boolean(value), <DateInput value={value} min={min} onChange={set} />)}</label>
  );
  const fact = (Icon: IconType, label: string, value: ReactNode, title?: string, wide?: boolean) => (
    <li className={wide ? 'wide' : undefined}><Icon aria-hidden="true" /><small>{label}</small><b title={title}>{value}</b></li>
  );
  const uncovered = Math.max(0, round(row.pending - made - fromStock));
  const dirty = produce !== null || allocate !== '0' || start !== today() || Boolean(end || inspection || dispatch) || delivery !== null;
  const reset = () => { setProduce(null); setAllocate('0'); setStart(today()); setEnd(''); setInspection(''); setDispatch(''); setDelivery(null); };

  return (
    <div className="cpo-page plan-page flex flex-col gap-2">
      <InvHero icon={HiOutlineChip} title={`Production Planning #${row.code}${row.roNo ? ` / ${row.roNo}` : ''}`}>
        <Tag tone={TYPE_TONE[row.type]}>{CPO_TYPE_LABEL[row.type].replace('Rate Contract PO', 'RC PO')}</Tag>
        <Link to="/customer-order/pendency" className="ux-tool"><HiOutlineArrowLeft className="mr-1 inline h-4 w-4" aria-hidden="true" />Back</Link>
      </InvHero>
      <section className="cpo-detail-in plan-top">
        <div className="cpo-panel">
          <header><span className="plan-ico"><MdOutlineDescription aria-hidden="true" /></span><h4>Order line</h4></header>
          <ul className="plan-facts">
            {fact(MdOutlineReceiptLong, 'POR No.', <><OrderLink id={row.cpoId} code={row.code} />{row.roNo && ` / ${row.roNo}`}</>)}
            {fact(MdOutlineTag, 'PO/RC No.', row.poNo, row.poNo)}
            {fact(MdOutlineBusiness, 'Customer', text(customer?.data.name) || '—', text(customer?.data.name), true)}
            {fact(MdOutlineCategory, 'Item', <>{item && <span className="m-code">{item.code}</span>} {nameOf(item)}</>, nameOf(item), true)}
            {fact(MdOutlineEvent, 'Last Del. Date', <span className="whitespace-nowrap">{day(row.lastDelDate)}</span>)}
            {fact(MdOutlineShoppingCart, 'Order Qty', `${fmt(row.schedule)} ${unit}`)}
          </ul>
        </div>
        <div className="cpo-panel plan-form st-form">
          <header><span className="plan-ico"><MdOutlineEditCalendar aria-hidden="true" /></span><h4>Plan</h4>
            <span role="status">{(problem ?? late) && <span className="plan-hint" data-bad={problem ? true : undefined}><HiOutlineExclamation aria-hidden="true" />{problem ?? late}</span>}</span>
            <span className="cpo-totals"><span className="plan-chip">Pending <b className="num">{fmt(row.pending)}</b> {unit}</span>
              <span className="plan-chip">After saving <b className="num">{fmt(round(row.schedule - uncovered))} of {fmt(row.schedule)}</b> covered<i className="plan-meter" aria-hidden="true"><i style={{ width: `${row.schedule > 0 ? Math.min(100, ((row.schedule - uncovered) / row.schedule) * 100) : 0}%` }} /></i></span></span></header>
          <div className="plan-body">
            <label className="ux-field"><span>Production Qty<button type="button" onClick={() => setProduce(null)}>All pending</button></span>
              {box(MdOutlinePrecisionManufacturing, made > 0, <><QtyInput label="Production quantity" value={toMake} onChange={setProduce} /><i>{unit}</i></>)}
              <small className="st-dim">Max {fmt(Math.max(0, round(row.pending - fromStock)))}{known && direct.length > 0 && Number.isFinite(canMake) && <> · material for {fmt(canMake)}</>}</small></label>
            <label className="ux-field"><span>Allocate from Stock{maxStock > 0 && <button type="button" onClick={() => { setAllocate(String(maxStock)); setProduce(null); }}>Use {fmt(maxStock)}</button>}</span>
              {box(MdOutlineInventory2, fromStock > 0, <><QtyInput label="Allocate from stock" value={allocate} onChange={setAllocate} disabled={maxStock === 0} /><i>{unit}</i></>)}
              <small className="st-dim">{maxStock === 0 ? 'No free stock' : `Available ${fmt(stock.available)} · Max ${fmt(maxStock)}`}</small></label>
            {dateField(MdOutlinePlayCircle, 'Start', start, setStart)}
            {dateField(MdOutlineFlag, 'End', end, setEnd, start || undefined)}
            {dateField(MdOutlineFactCheck, 'Inspection', inspection, setInspection, start || undefined)}
            {dateField(MdOutlineLocalShipping, 'Dispatch', dispatch, setDispatch, start || undefined)}
            {dateField(MdOutlineEventAvailable, 'Expected Delivery', due, setDelivery)}
            <div className="ux-field plan-actions"><span aria-hidden="true">&nbsp;</span>
              <div>
                <button type="button" className="ux-tool" disabled={!dirty || save.isPending} title="Put the quantities and dates back as they were" onClick={reset}><MdOutlineRestartAlt aria-hidden="true" />Reset</button>
                <button type="button" className="plan-go" disabled={Boolean(problem) || save.isPending} onClick={() => setAsking(true)}><MdOutlineSave aria-hidden="true" />{save.isPending ? 'Saving…' : 'Save plan'}</button>
              </div></div>
          </div>
        </div>
      </section>
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}

      <section className="cpo-panel plan-list">
        <header className="plan-comp"><HiOutlineCollection aria-hidden="true" /><h4>Component Details</h4>
          {needed.length > 0 && <>
            <div className="uz-section" role="tablist" aria-label="BOM levels">
              <button type="button" role="tab" aria-selected={view === 'direct'} title="Parts to assemble this item, with its SFGs ready-made" onClick={() => setView('direct')}>Final assembly<span>{direct.length}</span></button>
              <button type="button" role="tab" aria-selected={view === 'all'} title="Also the material to make its SFGs, down to the last raw material" onClick={() => setView('all')}>Full breakdown<span>{needed.length}</span></button>
            </div>
            {item && <LevelsHelp code={item.code ?? ''} sfgs={sfgs} count={direct.length} total={needed.length} tip={tip} />}
            <div className="uz-section" role="tablist" aria-label="Item type">
              <button type="button" role="tab" aria-selected={!kind} onClick={() => setKind('')}>All<span>{matching.length}</span></button>
              {KINDS.map(entry => <button key={entry} type="button" role="tab" aria-selected={kind === entry} onClick={() => setKind(entry)}>{entry.toUpperCase()}<span>{matching.filter(line => line.item?.kind === entry).length}</span></button>)}
            </div>
            {known && <label className="plan-short"><input type="checkbox" checked={onlyShort} onChange={event => setOnlyShort(event.target.checked)} />Short only</label>}
            <label className="ux-search"><HiOutlineSearch aria-hidden="true" /><input type="search" placeholder="Find a component…" aria-label="Find a component" value={find} onChange={event => setFind(event.target.value)} /></label>
          </>}
        </header>
        {shown.length > 0 && <div className="overflow-x-auto plan-rows" key={`${view}|${kind}`}>
          <table className="m-table cpo-dense">
            <thead><tr>{mTh('', 'm-fit')}{mTh('#', 'right m-fit')}{mTh('SKU Code')}{mTh('Item Name')}{mTh('Type')}{view === 'all' && mTh('Needed In')}{mTh('UOM')}{mTh(`For 1 ${unit}`, 'right')}{mTh(`For ${fmt(made)} ${unit}`, 'right')}{split && mTh('This plan holds', 'right')}{known && <>{mTh('In Stock', 'right')}{mTh('Short', 'right')}{mTh('Available')}</>}</tr></thead>
            <tbody>
              {shown.map(({ item: component, code, perUnit, required, holds, usedIn, have, short, share }, index) => (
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
                    {split && <td className={`right num ${holds > 0 ? 'rg-indigo' : 'st-zero'}`}>{holds > 0 ? fmt(holds) : '—'}</td>}
                    {known && <><td className={`right num ${have < 0 ? 'st-neg' : ''}`}>{fmt(have)}</td>
                      <td className={`right num ${short > 0 ? 'st-neg' : 'st-zero'}`}>{short > 0 ? <b>{fmt(short)}</b> : '—'}</td>
                      <td><span className="cpo-cover"><span className="cpo-bar" role="img" aria-label={`${share}% available`}><i className={short > 0 ? 'p' : 'd'} style={{ width: `${share}%` }} /></span><small className="num">{share}%</small></span></td></>}
                  </tr>
                  {open === code && <tr className="cpo-detail"><td colSpan={14}>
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
          ? <>No {kind.toUpperCase()} to show here. <button type="button" className="m-btn quiet" onClick={() => setView('all')}>See {kind.toUpperCase()} in the full breakdown</button></> : 'No component matches.'}</p>}
        {needed.length === 0 && <p className="st-empty">{item ? `${item.code} has no consumed components. Add its BOM in the ${item.kind.toUpperCase()} master before planning production.` : 'Loading items…'}</p>}
        {needed.length > 0 && (known || view === 'all') && <p className="plan-note">{view === 'all' && 'Full breakdown counts making every SFG and FG from the start. '}{known && 'In Stock is the whole store. Material needed by other open plans is not taken off.'}</p>}
      </section>

      <ConfirmDialog open={asking} onClose={() => setAsking(false)} tone="primary" icon={MdOutlineSave} confirmLabel="Save plan" busy={save.isPending} title={`Save plan for ${row.code}?`} onConfirm={() => save.mutate()}>
        <ul className="cf-facts">
          {made > 0 && fact(MdOutlinePrecisionManufacturing, 'Produce', `${fmt(made)} ${unit}`)}
          {fromStock > 0 && fact(MdOutlineInventory2, 'From stock', `${fmt(fromStock)} ${unit}`)}
          {due && fact(MdOutlineEventAvailable, 'Delivery', day(due))}
          {made > 0 && fact(MdOutlineLock, 'Material', 'Reserved on saving')}
          {toPlan.length > 0 && fact(MdOutlineEditCalendar, 'Plan next', <>{toPlan.slice(0, 4).map(line => <span key={line.code}><span className="m-code">{line.code}</span> {fmt(line.qty)}</span>)}{toPlan.length > 4 && <span>+{toPlan.length - 4} more</span>}</>)}
        </ul>
      </ConfirmDialog>
    </div>
  );
}
