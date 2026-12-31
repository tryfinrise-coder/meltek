import { useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  HiOutlineBan, HiOutlineCheckCircle, HiOutlineClipboardCheck, HiOutlineClipboardList, HiOutlineClock, HiOutlineCog, HiOutlineDocumentAdd, HiOutlineDocumentText, HiOutlineDownload,
  HiOutlineExclamation, HiOutlinePause, HiOutlinePlus, HiOutlineSearch, HiOutlineTruck, HiOutlineUserGroup,
} from 'react-icons/hi';
import type { IconType } from 'react-icons';
import { JOB_ORDER_TYPES, JOB_ORDER_TYPE_LABEL, PLAN_STATUSES, PLAN_STATUS_LABEL, batchFigures, planOutput, round, type InventoryDoc, type JobOrderType, type PlanData, type PlanStatus, type ProductionBatch } from '@meltek/schema';
import { api } from '../shared/api';
import { usePermission } from '../auth/session';
import { DateInput } from '../shared/DateInput';
import { Pager } from '../shared/Pager';
import { Button, Callout, Skeleton } from '../shared/primitives';
import { useKept } from '../shared/useKept';
import { saveWorkbook } from '../shared/xlsxWriter';
import { SearchSelect } from '../master/SearchSelect';
import { JobOrderSheet } from './JobOrderSheet';
import { ProduceDialog } from './ProductionBatches';
import { useProduction } from './ProductionListPage';
import { DocDialog, HeadTools, InvHero, Kpi, NoAccess, OrderLink, Tag, day, errorText, fmt, mTh, nameOf, stamp, stampLines, text, today, uomOf, useSort, useVendors } from './common';

type Plan = InventoryDoc<PlanData>;
const TONE: Record<PlanStatus, string> = { pending: 'pending', progress: 'partial', hold: 'scrap', cancelled: 'cancelled', completed: 'completed' };
const closed = (plan: Plan) => ['completed', 'cancelled'].includes(plan.data.status);
const startOf = ({ data }: Plan) => data.jobOrder?.startDate ?? data.startDate;
const dueOf = ({ data }: Plan) => data.jobOrder?.dueDate ?? data.dueDate;
/** The day of a moment on this computer's calendar, to compare with a chosen date. */
const localDay = (at: string) => new Date(at).toLocaleDateString('en-CA');
const has = (needle: string, ...parts: unknown[]) => { const all = parts.map(text).join(' ').toLowerCase(); return needle.toLowerCase().split(/\s+/).filter(Boolean).every(word => all.includes(word)); };
const row = (i: number) => ({ '--i': Math.min(i, 14) }) as CSSProperties;
/** True when a click on a row was meant for something inside it, or was selecting text. */
const inner = (event: MouseEvent) => !!(event.target as Element).closest('a, button, input') || !!window.getSelection()?.toString();

function usePages<T>(rows: T[]) {
  const [size, setSize] = useKept('rows', 50);
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pages - 1);
  const first = current * size;
  const foot = rows.length > 0 && (
    <div className="master-foot"><span>Showing <strong className="num">{first + 1}–{Math.min(first + size, rows.length)}</strong> of <strong className="num">{rows.length}</strong></span>
      <Pager current={current} pages={pages} size={size} onPage={setPage} onSize={next => { setSize(next); setPage(0); }} /></div>
  );
  return { shown: rows.slice(first, first + size), first, foot };
}

const Search = ({ value, hint, onChange }: { value: string; hint: string; onChange: (value: string) => void }) => (
  <label className="ux-search"><HiOutlineSearch aria-hidden="true" /><input type="search" placeholder={hint} aria-label={hint} value={value} onChange={event => onChange(event.target.value)} /></label>
);
const Excel = ({ onClick, disabled }: { onClick: () => void; disabled: boolean }) => (
  <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={onClick} disabled={disabled}><HiOutlineDownload aria-hidden="true" /></button>
);

/** The table's card: loading, failed and empty states, then the table and its page numbers. */
function ListCard({ loading, error, icon: Icon, count, total, empty, hint, onClear, foot, children }: {
  loading: boolean; error: unknown; icon: IconType; count: number; total: number; empty: string; hint: string; onClear: () => void; foot: ReactNode; children: ReactNode;
}) {
  return (
    <section className="master-card cpo-card">
      {loading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : error ? <div className="p-5"><Callout tone="warn" title="The list did not load">{errorText(error)}</Callout></div> : <>
        <div className="master-scroll m-grid">
          {count > 0 ? <table className="m-table cpo-dense rg-table">{children}</table> : (
            <div className="master-empty cpo-empty">
              <span className="master-icon"><Icon aria-hidden="true" /></span>
              <strong>{total ? 'Nothing matches these filters' : empty}</strong><span>{total ? 'Clear the search and filters to see everything.' : hint}</span>
              {total > 0 && <button type="button" className="m-btn" onClick={onClear}>Clear filters</button>}
            </div>
          )}
        </div>
        {foot}
      </>}
    </section>
  );
}

/* ─────────── Job Order: plans still waiting for one ─────────── */

export function JobOrderPage() {
  const canView = usePermission('production.view');
  const canRaise = usePermission('production.create');
  const { plans, byId, loading, customer, por } = useProduction(canView);
  const [search, setSearch] = useKept('search', '');
  const [ticked, setTicked] = useState<string[]>([]);
  const [raising, setRaising] = useState(false);
  const [raised, setRaised] = useState<string[]>([]);
  const all = (plans.data ?? []).filter(plan => !plan.data.jobOrder && !closed(plan));
  const found = all.filter(plan => { const item = byId.get(plan.data.itemId); return has(search, plan.code, por(plan), customer(plan), plan.data.customerPo, item?.code, item?.data.itemName, item?.data.description); });
  const { sorted, th } = useSort(found, {
    code: plan => plan.code, por, sku: plan => byId.get(plan.data.itemId)?.code ?? '', customer, item: plan => nameOf(byId.get(plan.data.itemId)), qty: plan => plan.data.qty, due: plan => plan.data.dueDate ?? '',
  });
  const { shown, first, foot } = usePages(sorted);
  if (!canView) return <NoAccess page="Job Order" />;
  const picked = all.filter(plan => ticked.includes(plan.id));
  const allOn = found.length > 0 && found.every(plan => ticked.includes(plan.id));
  const toggle = (id: string) => setTicked(ticked.includes(id) ? ticked.filter(entry => entry !== id) : [...ticked, id]);
  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineDocumentAdd} title="Job Order" count={all.length}>
        {canRaise && <button type="button" className="m-btn primary" disabled={!picked.length} title={picked.length ? undefined : 'Tick at least one line first'} onClick={() => setRaising(true)}><HiOutlinePlus aria-hidden="true" />Raise Job Order{picked.length > 0 && ` (${picked.length})`}</button>}
      </InvHero>
      <HeadTools><Search value={search} onChange={setSearch} hint="Search by SKU Code, Customer, Item Name, Production ID or PO Number" /></HeadTools>
      {raised.length > 0 && <Callout tone="info" title={raised.length === 1 ? `${raised[0]} is raised` : `${raised[0]} to ${raised.at(-1)} are raised`}>The material can be issued now. See it in the <Link to="/production/job-register" className="underline">Job Work Register</Link>.</Callout>}
      <ListCard loading={loading} error={plans.error} icon={HiOutlineDocumentAdd} count={found.length} total={all.length} empty="Every plan has its job order" hint="Plan an order line in CPO Pendency and it waits here for its job order." onClear={() => setSearch('')} foot={foot}>
        <thead><tr>
          {canRaise && <th><input type="checkbox" aria-label="Tick every line" checked={allOn} onChange={() => setTicked(allOn ? ticked.filter(id => !found.some(plan => plan.id === id)) : [...new Set([...ticked, ...found.map(plan => plan.id)])])} /></th>}
          {mTh('S. No.', 'right m-fit')}{th('code', 'Production ID')}{th('por', 'PO Number')}{th('sku', 'SKU Code')}{th('customer', 'Customer Name')}{th('item', 'Item Name')}{mTh('Description')}{mTh('HSN/SAC')}{mTh('Type')}{mTh('UOM')}{th('qty', 'Qty', 'right rg-blue')}{th('due', 'Exp. Del. Date')}
        </tr></thead>
        <tbody>{shown.map((plan, i) => {
          const item = byId.get(plan.data.itemId);
          return (
            <tr key={plan.id} style={row(i)} className={canRaise ? 'cursor-pointer' : ''} onClick={event => { if (canRaise && !inner(event)) toggle(plan.id); }}>
              {canRaise && <td><input type="checkbox" aria-label={`Tick ${plan.code}`} checked={ticked.includes(plan.id)} onChange={() => toggle(plan.id)} /></td>}
              <td className="right num">{first + i + 1}</td>
              <td className="whitespace-nowrap"><Link to="/customer-order/production-details" search={{ id: plan.id }} className="m-code">{plan.code}</Link></td>
              <td className="whitespace-nowrap">{plan.data.cpo ? <OrderLink id={plan.data.cpo.id} code={por(plan)} /> : '—'}</td>
              <td className="num whitespace-nowrap"><b>{item?.code ?? '—'}</b></td><td className="wrap">{customer(plan)}</td><td className="wrap">{nameOf(item)}</td><td className="wrap">{text(item?.data.description) || '—'}</td>
              <td className="num">{text(item?.data.hsn) || '—'}</td><td><span className="m-chip">{plan.data.itemKind.toUpperCase()}</span></td><td>{item ? uomOf(item) : ''}</td><td className="right num rg-blue"><b>{fmt(plan.data.qty)}</b></td><td className="whitespace-nowrap">{day(plan.data.dueDate)}</td>
            </tr>
          );
        })}</tbody>
      </ListCard>
      {raising && <RaiseDialog plans={picked} label={plan => { const item = byId.get(plan.data.itemId); return `${item?.code ?? ''} · ${nameOf(item)}`; }} unit={plan => { const item = byId.get(plan.data.itemId); return item ? uomOf(item) : ''; }}
        onClose={() => setRaising(false)} onSaved={codes => { setRaising(false); setTicked([]); setRaised(codes); }} />}
    </div>
  );
}

function RaiseDialog({ plans, label, unit, onClose, onSaved }: { plans: Plan[]; label: (plan: Plan) => string; unit: (plan: Plan) => string; onClose: () => void; onSaved: (codes: string[]) => void }) {
  const qc = useQueryClient();
  const vendors = useVendors();
  const [type, setType] = useState<JobOrderType>('inhouse');
  const [vendorId, setVendorId] = useState('');
  const [startDate, setStartDate] = useState(today());
  const [dueDate, setDueDate] = useState('');
  const save = useMutation({
    mutationFn: () => api.raiseJobOrders({ planIds: plans.map(plan => plan.id), type, vendorId: type === 'jobwork' ? vendorId : null, startDate: startDate || null, dueDate: dueDate || null }),
    onSuccess: saved => { void qc.invalidateQueries({ queryKey: ['production'] }); void qc.invalidateQueries({ queryKey: ['stock'] }); onSaved(saved.map(plan => plan.data.jobOrder!.code)); },
  });
  return (
    <DocDialog icon={HiOutlineDocumentAdd} title="Raise Job Order" sub={plans.length === 1 ? 'The job order number is given when you save.' : `${plans.length} job orders, one for each line. Their numbers are given when you save.`} onClose={onClose}>
      <div className="st-grid">
        <div className="ux-field"><span>Manufacturing type</span><div className="uz-section" role="group" aria-label="Manufacturing type">{JOB_ORDER_TYPES.map(key => <button key={key} type="button" aria-pressed={type === key} aria-selected={type === key} onClick={() => setType(key)}>{JOB_ORDER_TYPE_LABEL[key]}</button>)}</div></div>
        {type === 'jobwork' && <div className="ux-field"><span>Vendor (job worker)<em className="text-[var(--brand)]"> *</em></span><SearchSelect label="Job worker" value={vendorId} options={vendors.list.map(vendor => ({ value: vendor.id, label: `${vendor.code ?? ''} — ${text(vendor.data.name)}` }))} onChange={setVendorId} /></div>}
        <div className="ux-field"><span>Start date</span><DateInput label="Start date" value={startDate} onChange={setStartDate} /></div>
        <div className="ux-field"><span>Exp. del. date</span><DateInput label="Expected delivery date" value={dueDate} min={startDate || undefined} onChange={setDueDate} /><small className="st-dim">Left empty, each plan keeps its own date.</small></div>
      </div>
      <div className="ux-card overflow-x-auto"><table className="ux-table st-table st-lines">
        <thead><tr><th>Production ID</th><th>Item</th><th className="r">Qty</th><th>Plan's exp. del. date</th></tr></thead>
        <tbody>{plans.map(plan => <tr key={plan.id}><td className="num"><b>{plan.code}</b></td><td>{label(plan)}</td><td className="r num">{fmt(plan.data.qty)} {unit(plan)}</td><td>{day(plan.data.dueDate)}</td></tr>)}</tbody>
      </table></div>
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}
      <div className="st-actions"><Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={(type === 'jobwork' && !vendorId) || (!!startDate && !!dueDate && dueDate < startDate) || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : plans.length === 1 ? 'Raise job order' : `Raise ${plans.length} job orders`}</Button></div>
    </DocDialog>
  );
}

/* ─────────── Job Work Register: every job order raised ─────────── */

export function JobRegisterPage() {
  const canView = usePermission('production.view');
  const navigate = useNavigate();
  const { plans, byId, loading, por } = useProduction(canView);
  const vendors = useVendors();
  const companies = useQuery({ queryKey: ['master', 'vertical'], queryFn: () => api.listMaster('vertical'), enabled: canView });
  const [search, setSearch] = useKept('search', '');
  const [status, setStatus] = useKept<PlanStatus | 'late' | ''>('status', '');
  const [type, setType] = useKept<JobOrderType | ''>('type', '');
  const [from, setFrom] = useKept('from', '');
  const [to, setTo] = useKept('to', '');
  const [printing, setPrinting] = useState<Plan | null>(null);
  const companyOf = (plan: Plan) => text((plan.data as { company?: string | null }).company);
  const maker = (plan: Plan) => (plan.data.jobOrder!.type === 'jobwork' ? vendors.name(plan.data.jobOrder!.vendorId) : companyOf(plan) || 'Own factory');
  const made = (plan: Plan) => (plan.data.jobOrder!.type === 'jobwork' ? 'Job work' : 'Inhouse');
  const late = (plan: Plan) => !closed(plan) && !!dueOf(plan) && dueOf(plan)! < today();
  const all = (plans.data ?? []).filter(plan => plan.data.jobOrder);
  const found = all.filter(plan => {
    const job = plan.data.jobOrder!; const item = byId.get(plan.data.itemId); const on = localDay(job.at);
    return (!type || job.type === type) && (!from || on >= from) && (!to || on <= to) && has(search, job.code, plan.code, por(plan), maker(plan), item?.code, item?.data.itemName);
  });
  const { sorted, th } = useSort(found.filter(plan => !status || (status === 'late' ? late(plan) : plan.data.status === status)).sort((a, b) => b.data.jobOrder!.code.localeCompare(a.data.jobOrder!.code, 'en', { numeric: true })), {
    at: plan => plan.data.jobOrder!.at, job: plan => plan.data.jobOrder!.code, code: plan => plan.code, por, item: plan => nameOf(byId.get(plan.data.itemId)), qty: plan => plan.data.qty, made: plan => planOutput(plan.data).made, type: made, vendor: maker,
    start: plan => startOf(plan) ?? '', due: plan => dueOf(plan) ?? '', done: plan => plan.data.completedAt ?? '',
  });
  const { shown, first, foot } = usePages(sorted);
  if (!canView) return <NoAccess page="Job Work Register" />;
  const count = (key: PlanStatus) => found.filter(plan => plan.data.status === key).length;
  const exportExcel = () => saveWorkbook(`Meltek_job_work_register_${today()}.xlsx`, [{
    name: 'Job work register',
    columns: [{ header: '#', kind: 'number', width: 6 }, { header: 'Created At', width: 22 }, { header: 'Job Order No.', width: 16 }, { header: 'Production ID', width: 14 }, { header: 'PO Number', width: 12 }, { header: 'SKU Code', width: 12 }, { header: 'Item Name', width: 50 }, { header: 'Qty', kind: 'number', width: 10 }, { header: 'Made', kind: 'number', width: 10 },
      { header: 'Manufacturing Type', width: 18 }, { header: 'Vendor', width: 34 }, { header: 'Start Date', width: 13 }, { header: 'Exp. Del. Date', width: 14 }, { header: 'Completed Date', width: 14 }, { header: 'Status', width: 13 }, { header: 'Created By', width: 26 }],
    rows: sorted.map((plan, i) => { const job = plan.data.jobOrder!; const item = byId.get(plan.data.itemId); return [i + 1, stamp(job.at), job.code, plan.code, por(plan), item?.code ?? '', nameOf(item), plan.data.qty, planOutput(plan.data).made,
      made(plan), maker(plan), day(startOf(plan)), day(dueOf(plan)), day(plan.data.completedAt), PLAN_STATUS_LABEL[plan.data.status], job.by]; }),
  }]);
  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineClipboardList} title="Job Work Register" count={all.length} />
      <HeadTools>
        <Search value={search} onChange={setSearch} hint="Search by Job Order No., Production ID, PO, Vendor or Item" />
        <select className="st-in" style={{ width: 'auto' }} aria-label="Status" value={status} onChange={event => setStatus(event.target.value as PlanStatus | 'late' | '')}>
          <option value="">All Statuses</option>{PLAN_STATUSES.map(key => <option key={key} value={key}>{PLAN_STATUS_LABEL[key]}</option>)}<option value="late">Overdue</option>
        </select>
        <select className="st-in" style={{ width: 'auto' }} aria-label="Manufacturing type" value={type} onChange={event => setType(event.target.value as JobOrderType | '')}>
          <option value="">All Types</option><option value="inhouse">Inhouse</option><option value="jobwork">Job work</option>
        </select>
        <DateInput style={{ width: 138 }} label="Raised from" title="Raised from" value={from} onChange={setFrom} />
        <DateInput style={{ width: 138 }} label="Raised to" title="Raised to" value={to} min={from || undefined} onChange={setTo} />
        <Excel onClick={exportExcel} disabled={!sorted.length} />
      </HeadTools>
      <dl className="st-cards kpis">
        <Kpi label="Total job works" value={found.length} foot="All job works" icon={HiOutlineClipboardList} />
        <Kpi label="Pending" value={count('pending')} foot="Awaiting start" icon={HiOutlineClock} />
        <Kpi label="In progress" tone="hold" value={count('progress')} foot="Active jobs" icon={HiOutlineCog} />
        <Kpi label="Completed" tone="ok" value={count('completed')} foot="Finished jobs" icon={HiOutlineCheckCircle} />
        <Kpi label="Cancelled" tone="warn" value={count('cancelled')} foot="Stopped jobs" icon={HiOutlineBan} />
        <Kpi label="On hold" tone="hold" value={count('hold')} foot="Paused jobs" icon={HiOutlinePause} />
        <Kpi label="Overdue" tone="warn" value={found.filter(late).length} foot="Past exp. del. date" icon={HiOutlineExclamation} />
        <Kpi label="With job workers" value={found.filter(plan => plan.data.jobOrder!.type === 'jobwork' && !closed(plan)).length} foot="Open jobs outside" icon={HiOutlineUserGroup} />
      </dl>
      <ListCard loading={loading} error={plans.error} icon={HiOutlineClipboardList} count={sorted.length} total={all.length} empty="No job orders yet" hint="Raise one under Job Order." foot={foot}
        onClear={() => { setSearch(''); setStatus(''); setType(''); setFrom(''); setTo(''); }}>
        <thead><tr>
          {mTh('#', 'right m-fit')}{th('at', 'Created At')}{th('job', 'Job Order No.')}{th('code', 'Production ID')}{th('por', 'PO Number')}{th('item', 'Item')}{th('qty', 'Qty', 'right rg-blue')}{th('made', 'Made', 'right rg-green')}{th('type', 'Manufacturing Type')}{th('vendor', 'Vendor')}{th('start', 'Start Date')}{th('due', 'Exp. Del. Date')}{th('done', 'Completed Date')}{mTh('Status')}{mTh('Created By')}{mTh('PDF', 'm-actions')}
        </tr></thead>
        <tbody>{shown.map((plan, i) => {
          const job = plan.data.jobOrder!; const item = byId.get(plan.data.itemId);
          return (
            <tr key={plan.id} style={row(i)} className="cursor-pointer" title="Open the production details" onClick={event => { if (!inner(event)) void navigate({ to: '/customer-order/production-details', search: { id: plan.id } }); }}>
              <td className="right num">{first + i + 1}</td><td className="st-dim whitespace-nowrap">{stampLines(job.at)}</td><td className="num whitespace-nowrap"><b>{job.code}</b></td>
              <td className="whitespace-nowrap"><Link to="/customer-order/production-details" search={{ id: plan.id }} className="m-code">{plan.code}</Link></td>
              <td className="whitespace-nowrap">{plan.data.cpo ? <OrderLink id={plan.data.cpo.id} code={por(plan)} /> : '—'}</td>
              <td className="wrap">{nameOf(item)}<small className="st-dim block">{item?.code}</small></td><td className="right num rg-blue"><b>{fmt(plan.data.qty)}</b></td><td className="right num rg-green">{fmt(planOutput(plan.data).made)}</td>
              <td className="whitespace-nowrap">{made(plan)}</td><td className="wrap">{maker(plan)}</td><td className="whitespace-nowrap">{day(startOf(plan))}</td>
              <td className="whitespace-nowrap">{day(dueOf(plan))}{late(plan) && <small className="cpo-due late">Overdue</small>}</td><td className="whitespace-nowrap">{day(plan.data.completedAt)}</td>
              <td className="whitespace-nowrap"><Tag tone={TONE[plan.data.status]}>{PLAN_STATUS_LABEL[plan.data.status]}</Tag></td><td className="st-dim wrap">{job.by}</td>
              <td className="m-actions"><button type="button" className="m-icon-btn" title="Print or save the job order" aria-label={`Print ${job.code}`} onClick={() => setPrinting(plan)}><HiOutlineDocumentText aria-hidden="true" /></button></td>
            </tr>
          );
        })}</tbody>
      </ListCard>
      {printing && <JobOrderSheet plan={printing} por={por(printing)} byId={byId} vendor={vendors.list.find(vendor => vendor.id === printing.data.jobOrder!.vendorId)} company={companies.data?.find(record => record.data.name === companyOf(printing))} onClose={() => setPrinting(null)} />}
    </div>
  );
}

/* ─────────── What came in: from our own floor, or from job workers ─────────── */

const QC = { check: ['pending', 'Waiting for QC'], rework: ['partial', 'In rework'], done: ['completed', 'Checked'] } as const;
const dateOf = (batch: ProductionBatch) => batch.date || localDay(batch.at);

function ReceiptPage({ outside }: { outside: boolean }) {
  const title = outside ? 'Job Work Material Receipt' : 'Production Inward';
  const icon = outside ? HiOutlineTruck : HiOutlineClipboardCheck;
  const canView = usePermission('production.view');
  const canMake = usePermission('production.create');
  const { plans, byId, loading } = useProduction(canView);
  const vendors = useVendors();
  const [search, setSearch] = useKept('search', '');
  const [from, setFrom] = useKept('from', '');
  const [to, setTo] = useKept('to', '');
  const [adding, setAdding] = useState(false);
  const [jobId, setJobId] = useState('');
  const jobs = (plans.data ?? []).filter(plan => plan.data.jobOrder && (plan.data.jobOrder.type === 'jobwork') === outside);
  // Each receipt with everything received on its job order up to and including it.
  const all = jobs.flatMap(plan => { let total = 0; return (plan.data.batches ?? []).map(batch => { total = round(total + batch.qty); return { plan, batch, total, pending: Math.max(0, round(plan.data.qty - total)) }; }); })
    .sort((a, b) => b.batch.at.localeCompare(a.batch.at));
  const vendor = (plan: Plan) => vendors.name(plan.data.jobOrder!.vendorId);
  const found = all.filter(({ plan, batch }) => { const item = byId.get(plan.data.itemId); const on = dateOf(batch); return (!from || on >= from) && (!to || on <= to) && has(search, batch.code, plan.data.jobOrder!.code, plan.code, outside && vendor(plan), item?.code, item?.data.itemName); });
  const { sorted, th } = useSort(found, {
    at: entry => entry.batch.at, code: entry => entry.batch.code, date: entry => dateOf(entry.batch), job: entry => entry.plan.data.jobOrder!.code, plan: entry => entry.plan.code, vendor: entry => vendor(entry.plan),
    sku: entry => byId.get(entry.plan.data.itemId)?.code ?? '', item: entry => nameOf(byId.get(entry.plan.data.itemId)), order: entry => entry.plan.data.qty, qty: entry => entry.batch.qty, total: entry => entry.total, pending: entry => entry.pending,
  });
  const { shown, first, foot } = usePages(sorted);
  if (!canView) return <NoAccess page={title} />;
  const open = jobs.filter(plan => !closed(plan));
  const job = open.find(plan => plan.id === jobId);
  const close = () => { setAdding(false); setJobId(''); };
  const exportExcel = () => saveWorkbook(`Meltek_${outside ? 'job_work_receipts' : 'production_inward'}_${today()}.xlsx`, [{
    name: title.slice(0, 31),
    columns: [{ header: '#', kind: 'number', width: 6 }, { header: 'Created At', width: 22 }, { header: outside ? 'Receipt No.' : 'Inward No.', width: 16 }, { header: 'Date', width: 13 }, { header: 'Job Order No.', width: 16 }, { header: 'Production ID', width: 14 }, ...(outside ? [{ header: 'Vendor', width: 34 }] : []),
      { header: 'SKU Code', width: 12 }, { header: 'Item Name', width: 50 }, { header: 'Description', width: 50 }, { header: 'HSN/SAC', width: 12 }, { header: 'Type', width: 7 }, { header: 'UOM', width: 8 }, ...['Original Qty.', 'Recvd. Qty.', 'Total Recvd. Qty.', 'Pending Qty.'].map(header => ({ header, kind: 'number' as const, width: 14 })), { header: 'Quality Check', width: 16 }, { header: 'Remarks', width: 30 }],
    rows: sorted.map(({ plan, batch, total, pending }, i) => { const item = byId.get(plan.data.itemId); return [i + 1, stamp(batch.at), batch.code, day(dateOf(batch)), plan.data.jobOrder!.code, plan.code, ...(outside ? [vendor(plan)] : []), item?.code ?? '', nameOf(item), text(item?.data.description), text(item?.data.hsn), plan.data.itemKind.toUpperCase(), item ? uomOf(item) : '',
      plan.data.qty, batch.qty, total, pending, batch.inspect ? QC[batchFigures(batch).status][1] : 'No check needed', batch.note ?? '']; }),
  }]);
  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={icon} title={title} count={all.length}>
        {canMake && <button type="button" className="m-btn primary" onClick={() => setAdding(true)}><HiOutlinePlus aria-hidden="true" />{outside ? 'Receive material' : 'Production Inward'}</button>}
      </InvHero>
      <HeadTools>
        <Search value={search} onChange={setSearch} hint={outside ? 'Search by Receipt No., Job Order No., Vendor or Item' : 'Search by Inward No., Job Order No. or Item'} />
        <DateInput style={{ width: 138 }} label="Date from" title="Date from" value={from} onChange={setFrom} />
        <DateInput style={{ width: 138 }} label="Date to" title="Date to" value={to} min={from || undefined} onChange={setTo} />
        <Excel onClick={exportExcel} disabled={!sorted.length} />
      </HeadTools>
      <ListCard loading={loading} error={plans.error} icon={icon} count={sorted.length} total={all.length} empty={outside ? 'Nothing received from job workers yet' : 'Nothing made yet'} hint={`Press ${outside ? 'Receive material' : 'Production Inward'} and choose the job order.`} foot={foot} onClear={() => { setSearch(''); setFrom(''); setTo(''); }}>
        <thead><tr>
          {mTh('#', 'right m-fit')}{!outside && th('at', 'Created At')}{th('date', outside ? 'Receipt Date' : 'Date')}{th('code', outside ? 'Receipt No.' : 'Inward No.')}{th('job', 'Job Order No.')}{outside ? th('vendor', 'Vendor') : th('plan', 'Production ID')}{th('sku', 'SKU Code')}{th('item', 'Item Name')}
          {outside && <>{mTh('Description')}{mTh('HSN/SAC')}</>}{mTh('Type')}{mTh('UOM')}{th('order', outside ? 'Original Qty.' : 'Job Qty.', 'right rg-blue')}{th('qty', outside ? 'Latest Recvd. Qty.' : 'Rcv. Qty.', 'right rg-green')}{th('total', 'Total Recvd. Qty.', 'right rg-green')}{th('pending', 'Pending Qty.', 'right rg-red')}{mTh('Quality Check')}
        </tr></thead>
        <tbody>{shown.map(({ plan, batch, total, pending }, i) => {
          const item = byId.get(plan.data.itemId); const [tone, label] = QC[batchFigures(batch).status];
          return (
            <tr key={batch.code} style={row(i)}>
              <td className="right num">{first + i + 1}</td>{!outside && <td className="st-dim whitespace-nowrap">{stampLines(batch.at)}</td>}<td className="whitespace-nowrap">{day(dateOf(batch))}</td><td className="num whitespace-nowrap"><b>{batch.code}</b></td>
              <td className="num whitespace-nowrap">{plan.data.jobOrder!.code}</td>{outside ? <td className="wrap">{vendor(plan)}</td> : <td className="whitespace-nowrap"><Link to="/customer-order/production-details" search={{ id: plan.id }} className="m-code">{plan.code}</Link></td>}
              <td className="num whitespace-nowrap">{item?.code ?? '—'}</td><td className="wrap">{nameOf(item)}</td>{outside && <><td className="wrap">{text(item?.data.description) || '—'}</td><td className="num">{text(item?.data.hsn) || '—'}</td></>}
              <td><span className="m-chip">{plan.data.itemKind.toUpperCase()}</span></td><td>{item ? uomOf(item) : ''}</td><td className="right num rg-blue">{fmt(plan.data.qty)}</td><td className="right num rg-green"><b>{fmt(batch.qty)}</b></td><td className="right num rg-green">{fmt(total)}</td><td className={`right num ${pending ? 'rg-red' : ''}`}>{fmt(pending)}</td>
              <td className="whitespace-nowrap"><Link to="/customer-order/production-details" search={{ id: plan.id }} title="Open the production details"><Tag tone={tone}>{batch.inspect ? label : 'No check needed'}</Tag></Link></td>
            </tr>
          );
        })}</tbody>
      </ListCard>
      {adding && !job && (
        <DocDialog icon={icon} title={outside ? 'Receive from a job worker' : 'Create Production Inward'} sub="Choose the job order the goods were made for." onClose={close}>
          <div className="ux-field"><span>Job order no.<em className="text-[var(--brand)]"> *</em></span><SearchSelect label="Job order" value="" empty="No open job orders." onChange={setJobId}
            options={open.map(plan => { const item = byId.get(plan.data.itemId); return { value: plan.id, label: `${plan.data.jobOrder!.code} — ${item?.code ?? ''} ${nameOf(item)} · ${fmt(planOutput(plan.data).left)} to make${outside ? ` · ${vendor(plan)}` : ''}` }; })} /></div>
          {!open.length && <Callout tone="info" title="No open job orders">Raise {outside ? 'a job work order' : 'one'} under <Link to="/production/job-order" className="underline">Job Order</Link> first.</Callout>}
        </DocDialog>
      )}
      {adding && job && <ProduceDialog key={job.id} plan={job} byId={byId} onClose={close} />}
    </div>
  );
}
export const ProductionInwardPage = () => <ReceiptPage outside={false} />;
export const JobReceiptPage = () => <ReceiptPage outside />;
