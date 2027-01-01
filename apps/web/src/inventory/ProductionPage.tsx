import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  HiOutlineCheckCircle, HiOutlineChip, HiOutlineClipboardList, HiOutlineClock, HiOutlineCog, HiOutlineDocumentText, HiOutlineExclamation, HiOutlineLockClosed, HiOutlineLogout, HiOutlinePause, HiOutlinePencil, HiOutlinePlus, HiOutlinePrinter, HiOutlineUserGroup,
} from 'react-icons/hi';
import {
  JOB_ORDER_TYPES, JOB_ORDER_TYPE_LABEL, MANUAL_PLAN_STATUSES, PLAN_STATUS_LABEL, masterRefLabel, planLines, round,
  type InventoryDoc, type JobOrderType, type MasterRecord, type PlanData, type PlanLine, type PlanStatus,
} from '@meltek/schema';
import { api } from '../shared/api';
import { DateInput } from '../shared/DateInput';
import { usePermission } from '../auth/session';
import { saveWorkbook } from '../shared/xlsxWriter';
import { SearchSelect } from '../master/SearchSelect';
import { Button, Callout } from '../shared/primitives';
import { useKept } from '../shared/useKept';
import { Excel, ListCard, PrintCell, Search, has, inner, row as rowAt, usePages } from './List';
import { ProduceDialog } from './ProductionBatches';
import { useProduction } from './ProductionListPage';
import { IssueSlip } from './Sheets';
import { DocDialog, HeadTools, InvHero, Kpi, NoAccess, OrderLink, QtyInput, ReasonField, Tag, day, errorText, fmt, mTh, nameOf, stampLines, text, today, uomOf, useSort, useItems, useVendors, when } from './common';

type Plan = InventoryDoc<PlanData>;
const STATUS_TONE: Record<PlanStatus, string> = { pending: 'pending', progress: 'partial', hold: 'scrap', cancelled: 'cancelled', completed: 'completed' };

function usePlans(enabled = true) {
  return useQuery({ queryKey: ['production', 'plans'], queryFn: api.plans, enabled });
}
function useCustomers() {
  const customers = useQuery({ queryKey: ['master', 'customer'], queryFn: () => api.listMaster('customer') });
  return useMemo(() => {
    const list = customers.data ?? [];
    return { list, name: (id: string | null) => text(list.find(customer => customer.id === id)?.data.name) || '—' };
  }, [customers.data]);
}
function usePhysical() {
  const stock = useQuery({ queryKey: ['stock'], queryFn: api.stock, enabled: usePermission('stock.view') });
  return useMemo(() => new Map((stock.data?.rows ?? []).map(row => [row.itemId, row.qty.physical])), [stock.data]);
}

/** The plan list, shared by Production plans and Material Issue. */
function PlanTable({ from, issuing, onOpen }: { from: ReturnType<typeof useProduction>; issuing?: boolean; onOpen: (plan: Plan) => void }) {
  const { plans, byId, loading, customer, por, jobWork } = from;
  const [search, setSearch] = useKept('search', '');
  const [status, setStatus] = useKept<PlanStatus | 'all'>('status', 'all');
  const [printing, setPrinting] = useState<Plan | null>(null);
  const all = plans.data ?? [];
  const found = all.filter(plan => {
    const item = byId.get(plan.data.itemId);
    return (status === 'all' || plan.data.status === status) && has(search, plan.code, plan.data.issueCode, plan.data.jobOrder?.code, por(plan), plan.data.customerPo, item?.code, nameOf(item), customer(plan));
  });
  const { sorted, th } = useSort(found, {
    at: plan => plan.createdAt, code: plan => plan.code, issue: plan => plan.data.issueCode, por, job: plan => plan.data.jobOrder?.code ?? '', sku: plan => byId.get(plan.data.itemId)?.code ?? '', item: plan => nameOf(byId.get(plan.data.itemId)), customer, qty: plan => plan.data.qty,
    start: plan => plan.data.startDate ?? '', due: plan => plan.data.dueDate ?? '', done: plan => plan.data.completedAt ?? '', status: plan => PLAN_STATUS_LABEL[plan.data.status],
  });
  const { shown, first, foot } = usePages(sorted);
  const count = (key: PlanStatus) => all.filter(plan => plan.data.status === key).length;
  const late = (plan: Plan) => !['cancelled', 'completed'].includes(plan.data.status) && !!plan.data.dueDate && plan.data.dueDate < today();
  const exportExcel = () => saveWorkbook(`Meltek_production_${today()}.xlsx`, [{
    name: 'Production', freezeColumns: 1,
    columns: [{ header: 'Prod. no.', width: 12 }, { header: 'Issue ID', width: 14 }, { header: 'Job order', width: 14 }, { header: 'Customer', width: 26 }, { header: 'Customer PO', width: 14 },
      { header: 'SKU', width: 12 }, { header: 'Item', width: 36 }, { header: 'Type', width: 6 }, { header: 'Prod. qty', kind: 'number', width: 10 },
      { header: 'Start', width: 12 }, { header: 'Expected delivery', width: 14 }, { header: 'Completed', width: 14 }, { header: 'Status', width: 12 }],
    rows: sorted.map(plan => { const item = byId.get(plan.data.itemId); return [plan.code, plan.data.issueCode, plan.data.jobOrder?.code ?? 'Not created', customer(plan), plan.data.customerPo ?? '',
      item?.code ?? '', nameOf(item), plan.data.itemKind.toUpperCase(), plan.data.qty, day(plan.data.startDate), day(plan.data.dueDate), day(plan.data.completedAt), PLAN_STATUS_LABEL[plan.data.status]]; }),
  }]);

  return <>
    <HeadTools>
      <Search value={search} onChange={setSearch} hint="Search by Prod. No., Issue ID, Job Order, PO, Customer or Item" />
      <div className="ux-segments" role="group" aria-label="Status">
        {(['all', 'pending', 'progress', 'hold', 'completed', 'cancelled'] as const).map(key => (
          <button key={key} type="button" aria-pressed={status === key} onClick={() => setStatus(key)}>{key === 'all' ? 'All' : PLAN_STATUS_LABEL[key]}</button>
        ))}
      </div>
      <Excel onClick={exportExcel} disabled={!sorted.length} />
    </HeadTools>
    <dl className="st-cards kpis">
      <Kpi label={issuing ? 'Total issues' : 'Total plans'} value={all.length} foot="All production plans" icon={HiOutlineClipboardList} />
      <Kpi label="Pending" tone="hold" value={count('pending')} foot="Awaiting start" icon={HiOutlineClock} />
      <Kpi label="In progress" value={count('progress')} foot="Being made" icon={HiOutlineCog} />
      <Kpi label="Completed" tone="ok" value={count('completed')} foot="Finished" icon={HiOutlineCheckCircle} />
      <Kpi label="On hold" tone="hold" value={count('hold')} foot="Paused" icon={HiOutlinePause} />
      <Kpi label="Overdue" tone="warn" value={all.filter(late).length} foot="Past expected delivery" icon={HiOutlineExclamation} />
    </dl>
    <ListCard loading={loading} error={plans.error} icon={issuing ? HiOutlineLogout : HiOutlineChip} count={sorted.length} total={all.length} empty="No production plans yet" hint="Plan an order line in CPO Pendency, or add a plan under Production plans." foot={foot} onClear={() => { setSearch(''); setStatus('all'); }}>
      <thead><tr>
        {mTh('#', 'right m-fit')}{th('at', 'Created At')}{th('code', 'Prod. No.')}{issuing && th('issue', 'Issue ID')}{th('por', 'PO No.')}{th('job', 'Job Order')}{th('sku', 'SKU Code')}{th('item', 'Item Name')}{mTh('Type')}{!issuing && th('customer', 'Customer')}{th('qty', 'Prod. Qty', 'right rg-blue')}{th('start', 'Start Date')}{th('due', 'Expected Delivery')}{th('done', 'Completion Date')}{th('status', 'Status')}{mTh(issuing ? 'Actions' : 'PDF', 'm-actions')}
      </tr></thead>
      <tbody>{shown.map((plan, i) => {
        const item = byId.get(plan.data.itemId);
        const canIssue = plan.data.jobOrder && !['cancelled', 'completed', 'hold'].includes(plan.data.status);
        return (
          <tr key={plan.id} style={rowAt(i)} className="cursor-pointer" title={`Open ${plan.code}`} onClick={event => { if (!inner(event)) onOpen(plan); }}>
            <td className="right num">{first + i + 1}</td><td className="st-dim whitespace-nowrap">{stampLines(plan.createdAt)}</td><td className="whitespace-nowrap"><button type="button" className="m-code" onClick={() => onOpen(plan)}>{plan.code}</button></td>{issuing && <td className="num whitespace-nowrap">{plan.data.issueCode}</td>}
            <td className="whitespace-nowrap">{plan.data.cpo ? <OrderLink id={plan.data.cpo.id} code={por(plan)} /> : '—'}</td><td className="whitespace-nowrap">{plan.data.jobOrder ? <><b className="num">{plan.data.jobOrder.code}</b><small className="st-dim block">{jobWork(plan)}</small></> : <Tag tone="scrap">Not created</Tag>}</td>
            <td className="num whitespace-nowrap"><b>{item?.code ?? '—'}</b></td><td className="wrap">{nameOf(item)}</td><td><span className="m-chip">{plan.data.itemKind.toUpperCase()}</span></td>{!issuing && <td className="wrap">{customer(plan)}</td>}<td className="right num rg-blue"><b>{fmt(plan.data.qty)}</b></td>
            <td className="whitespace-nowrap">{day(plan.data.startDate)}</td><td className="whitespace-nowrap">{day(plan.data.dueDate)}{late(plan) && <small className="cpo-due late">Overdue</small>}</td><td className="whitespace-nowrap">{day(plan.data.completedAt)}</td><td className="whitespace-nowrap"><Tag tone={STATUS_TONE[plan.data.status]}>{PLAN_STATUS_LABEL[plan.data.status]}</Tag></td>
            {issuing ? <td className="m-actions"><button type="button" className="ux-tool cpo-plan" aria-label={`${canIssue ? 'Issue' : 'View'} ${plan.data.issueCode}`} onClick={() => onOpen(plan)}><HiOutlineLogout aria-hidden="true" />{canIssue ? 'Issue' : 'View'}</button></td> : <PrintCell code={plan.data.issueCode} onClick={() => setPrinting(plan)} />}
          </tr>
        );
      })}</tbody>
    </ListCard>
    {printing && <IssueSlip plan={printing} onClose={() => setPrinting(null)} />}
  </>;
}

const PlanLink = ({ plan }: { plan: Plan }) => <Link to="/customer-order/production-details" search={{ id: plan.id }} className="m-code">{plan.code}</Link>;

/* ─────────── Production plans ─────────── */

export function PlansPage() {
  const canView = usePermission('production.view');
  const canCreate = usePermission('production.create');
  const from = useProduction(canView);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  if (!canView) return <NoAccess page="Production plans" />;
  const open = from.plans.data?.find(plan => plan.id === openId);
  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineChip} title="Production Plans" count={from.plans.data?.length}>
        {canCreate && <button type="button" className="m-btn primary" onClick={() => setCreating(true)}><HiOutlinePlus aria-hidden="true" />New plan</button>}
      </InvHero>
      <PlanTable from={from} onOpen={plan => setOpenId(plan.id)} />
      {creating && <NewPlanDialog onClose={() => setCreating(false)} onSaved={id => { setCreating(false); setOpenId(id); }} />}
      {open && <PlanDialog plan={open} mode="plan" onClose={() => setOpenId(null)} />}
    </div>
  );
}

function NewPlanDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (id: string) => void }) {
  const qc = useQueryClient();
  const { items } = useItems();
  const customers = useCustomers();
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [customerPo, setCustomerPo] = useState('');
  const [startDate, setStartDate] = useState(today());
  const [dueDate, setDueDate] = useState('');
  const [note, setNote] = useState('');
  const item = items.find(record => record.id === itemId);
  const byCode = useMemo(() => new Map(items.map(record => [record.code, record])), [items]);
  const bom = Array.isArray(item?.data.components) ? (item!.data.components as { item?: string; quantity?: number }[]) : [];
  const save = useMutation({
    mutationFn: () => api.createPlan({ itemId, qty: Number(qty), customerId: customerId || null, customerPo: customerPo.trim() || null, startDate: startDate || null, dueDate: dueDate || null, note: note.trim() || null }),
    onSuccess: plan => { void qc.invalidateQueries({ queryKey: ['production'] }); void qc.invalidateQueries({ queryKey: ['stock'] }); onSaved(plan.id); },
  });
  const options = useMemo(() => items.filter(record => record.kind === 'sfg' || record.kind === 'fg').map(record => ({ value: record.id, label: `${masterRefLabel(record)} (${record.kind.toUpperCase()})` })), [items]);
  const customerOptions = useMemo(() => customers.list.map(customer => ({ value: customer.id, label: `${customer.code ?? ''} — ${text(customer.data.name)}` })), [customers.list]);

  return (
    <DocDialog icon={HiOutlineChip} title="New production plan" sub="The plan number is given when you save." onClose={onClose}>
      <div className="st-grid">
        <div className="ux-field"><span>SFG / FG to make</span><SearchSelect label="Item to make" value={itemId} options={options} onChange={setItemId} /></div>
        <label className="ux-field"><span>Production qty</span><QtyInput label="Production quantity" value={qty} onChange={setQty} /></label>
        <div className="ux-field"><span>Customer</span><SearchSelect label="Customer" value={customerId} options={customerOptions} onChange={setCustomerId} /></div>
        <label className="ux-field"><span>Customer PO no.</span><input className="st-in" value={customerPo} maxLength={80} onChange={event => setCustomerPo(event.target.value)} /></label>
        <label className="ux-field"><span>Start date</span><DateInput value={startDate} onChange={setStartDate} /></label>
        <label className="ux-field"><span>Expected delivery</span><DateInput value={dueDate} min={startDate} onChange={setDueDate} /></label>
      </div>
      {item && (
        <div className="ux-card overflow-x-auto">
          <table className="ux-table st-table st-lines">
            <thead><tr><th>BOM component</th><th className="r">Per unit</th><th className="r">Needed for {fmt(Number(qty) || 0)}</th></tr></thead>
            <tbody>
              {bom.map((line, index) => {
                const component = byCode.get(String(line.item ?? ''));
                return (
                  <tr key={index}>
                    <td><span className="st-item"><b>{component ? nameOf(component) : `${line.item} — not in the masters`}</b><small>{line.item}</small></span></td>
                    <td className="r num">{fmt(Number(line.quantity) || 0)}</td>
                    <td className="r num"><b>{fmt(round((Number(line.quantity) || 0) * (Number(qty) || 0)))}</b> <small className="st-dim">{component ? uomOf(component) : ''}</small></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {bom.length === 0 && <p className="st-empty">This item has no consumed components. Add its BOM in the {item.kind.toUpperCase()} master first.</p>}
        </div>
      )}
      <label className="ux-field"><span>Remarks</span><input className="st-in" value={note} maxLength={500} onChange={event => setNote(event.target.value)} /></label>
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}
      <div className="st-actions">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!itemId || !(Number(qty) > 0) || !bom.length || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Create plan'}</Button>
      </div>
    </DocDialog>
  );
}

/** One plan: its job order, its material (with issuing), status and recording production. */
function PlanDialog({ plan, mode, onClose }: { plan: Plan; mode: 'plan' | 'issue'; onClose: () => void }) {
  const qc = useQueryClient();
  const canCreate = usePermission('production.create');
  const canIssue = usePermission('production.issue');
  const { byId } = useItems();
  const vendors = useVendors();
  const customers = useCustomers();
  const physical = usePhysical();
  const d = plan.data;
  const item = byId.get(d.itemId);
  const lines = planLines(d);
  const closed = d.status === 'cancelled' || d.status === 'completed';
  const done = () => { void qc.invalidateQueries({ queryKey: ['production'] }); void qc.invalidateQueries({ queryKey: ['stock'] }); };

  const [joType, setJoType] = useState<JobOrderType>('inhouse');
  const [joVendor, setJoVendor] = useState('');
  const jobOrder = useMutation({ mutationFn: () => api.raiseJobOrders({ planIds: [plan.id], type: joType, vendorId: joType === 'jobwork' ? joVendor : null }), onSuccess: done });
  const status = useMutation({ mutationFn: (next: string) => api.planStatus(plan.id, next), onSuccess: done });

  const [issueQty, setIssueQty] = useState<Record<string, string>>(() => Object.fromEntries(lines.map(line => [line.itemId, line.pending ? String(line.pending) : ''])));
  const [issueNote, setIssueNote] = useState('');
  const issue = useMutation({
    mutationFn: () => api.planIssue(plan.id, { note: issueNote.trim() || null, lines: lines.filter(line => Number(issueQty[line.itemId]) > 0).map(line => ({ itemId: line.itemId, qty: Number(issueQty[line.itemId]) })) }),
    onSuccess: () => { done(); setIssueQty({}); setIssueNote(''); },
  });
  const canIssueNow = mode === 'issue' && canIssue && !!d.jobOrder && !closed && d.status !== 'hold';

  const [completing, setCompleting] = useState(false);
  const [printing, setPrinting] = useState(false);
  const error = jobOrder.error ?? status.error ?? issue.error;

  const section = (title: string, list: PlanLine[]) => list.length > 0 && (
    <div className="ux-card overflow-x-auto">
      <div className="st-sec-title">{title}</div>
      <table className="ux-table st-table st-lines">
        <thead><tr><th>Item</th><th>Location</th><th className="r">Required</th><th className="r">Issued till date</th><th className="r">Excess</th><th className="r">Pending</th>
          {canIssueNow && <><th className="r">Physical</th><th className="r">Issue qty</th></>}
          {!canIssueNow && <><th className="r">Returned</th><th className="r">Consumed</th><th>Last issued</th></>}
        </tr></thead>
        <tbody>
          {list.map(line => {
            const component = byId.get(line.itemId);
            const stock = physical.get(line.itemId) ?? 0;
            return (
              <tr key={line.itemId}>
                <td><span className="st-item"><b>{nameOf(component)}</b><small>{component?.code} · {component ? uomOf(component) : ''}</small></span></td>
                <td className="st-dim">{text(component?.data.location) || '—'}</td>
                <td className="r num">{fmt(line.required)}</td>
                <td className="r num st-pos">{fmt(line.issued)}</td>
                <td className={`r num ${line.excess ? 'st-held' : 'st-zero'}`}>{line.excess ? fmt(line.excess) : '—'}</td>
                <td className={`r num ${line.pending ? 'st-neg' : 'st-zero'}`}>{line.pending ? fmt(line.pending) : '—'}</td>
                {canIssueNow && <>
                  <td className={`r num ${stock > 0 ? '' : 'st-neg'}`}>{fmt(stock)}</td>
                  <td className="r"><QtyInput label="Issue quantity" value={issueQty[line.itemId] ?? ''} onChange={value => setIssueQty({ ...issueQty, [line.itemId]: value })} /></td>
                </>}
                {!canIssueNow && <>
                  <td className="r num">{line.returned ? fmt(line.returned) : '—'}</td>
                  <td className="r num">{line.consumed ? fmt(line.consumed) : '—'}</td>
                  <td className="st-dim">{line.lastIssued ? when(line.lastIssued) : '—'}</td>
                </>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <DocDialog icon={mode === 'issue' ? HiOutlineLogout : HiOutlineChip} title={mode === 'issue' ? `Material issue ${d.issueCode}` : plan.code}
      sub={`${nameOf(item)} (${item?.code ?? ''}) · ${fmt(d.qty)} ${item ? uomOf(item) : ''} · ${customers.name(d.customerId)}${d.customerPo ? ` · PO ${d.customerPo}` : ''}`} onClose={onClose}>
      <dl className="st-facts">
        <div><dt>Plan</dt><dd>{plan.code} · <Tag tone={STATUS_TONE[d.status]}>{PLAN_STATUS_LABEL[d.status]}</Tag></dd></div>
        <div><dt>Job order</dt><dd>{d.jobOrder ? `${d.jobOrder.code} · ${JOB_ORDER_TYPE_LABEL[d.jobOrder.type]}${d.jobOrder.vendorId ? ` · ${vendors.name(d.jobOrder.vendorId)}` : ''}` : 'Not created'}</dd></div>
        <div><dt>Start · delivery</dt><dd>{day(d.startDate)} · {day(d.dueDate)}</dd></div>
        <div><dt>{d.completedAt ? 'Completed' : 'Created'}</dt><dd>{d.completedAt ? `${day(d.completedAt)} · made ${fmt(d.produced ?? 0)}` : `${day(plan.createdAt)} · ${plan.createdBy ?? ''}`}</dd></div>
      </dl>

      {!d.jobOrder && !closed && (mode === 'issue'
        ? <Callout tone="info" title="Job order not created – material issue view only">Material cannot be issued until the job order for this plan is created under Production plans.</Callout>
        : canCreate && (
          <div className="st-jo">
            <HiOutlineLockClosed aria-hidden="true" />
            <b>Create the job order</b>
            <select className="st-in" value={joType} aria-label="Job order type" onChange={event => setJoType(event.target.value as JobOrderType)}>
              {JOB_ORDER_TYPES.map(type => <option key={type} value={type}>{JOB_ORDER_TYPE_LABEL[type]}</option>)}
            </select>
            {joType === 'jobwork' && <div className="min-w-[260px]"><SearchSelect label="Job worker" value={joVendor} options={vendors.list.map(vendor => ({ value: vendor.id, label: `${vendor.code ?? ''} — ${text(vendor.data.name)}` }))} onChange={setJoVendor} /></div>}
            <Button variant="primary" disabled={(joType === 'jobwork' && !joVendor) || jobOrder.isPending} onClick={() => jobOrder.mutate()}>Create job order</Button>
          </div>
        ))}

      {section('Required SFGs / FGs', lines.filter(line => ['sfg', 'fg'].includes(byId.get(line.itemId)?.kind ?? '')))}
      {section('Required RMs (BOM × production qty)', lines.filter(line => !['sfg', 'fg'].includes(byId.get(line.itemId)?.kind ?? '')))}

      {canIssueNow && (
        <div className="st-actions st-actions-left">
          <input className="st-in" aria-label="Issue remarks" placeholder="Remarks for this issue" value={issueNote} maxLength={300} onChange={event => setIssueNote(event.target.value)} />
          <Button variant="primary" disabled={issue.isPending || !lines.some(line => Number(issueQty[line.itemId]) > 0)} onClick={() => issue.mutate()}>{issue.isPending ? 'Issuing…' : 'Issue material'}</Button>
        </div>
      )}

      {mode === 'issue' && <IssuesMade plan={plan} byId={byId} canFix={canIssue && !closed} onSaved={done} />}

      {error && <Callout tone="warn" title="That did not save">{errorText(error)}</Callout>}
      {mode === 'plan' && canCreate && !closed && (
        <div className="st-actions">
          {MANUAL_PLAN_STATUSES.filter(next => next !== d.status).map(next => (
            <Button key={next} variant={next === 'cancelled' ? 'ghost' : 'secondary'} disabled={status.isPending} onClick={() => status.mutate(next)}>{next === 'cancelled' ? 'Cancel plan' : `Mark ${PLAN_STATUS_LABEL[next].toLowerCase()}`}</Button>
          ))}
          {d.jobOrder && <Button variant="primary" onClick={() => setCompleting(true)}>Record production…</Button>}
        </div>
      )}
      {mode === 'issue' && <div className="st-actions"><Button variant="ghost" onClick={onClose}>Close</Button><Button variant="secondary" onClick={() => setPrinting(true)}><HiOutlinePrinter className="mr-1.5 h-4 w-4" aria-hidden="true" />Print / PDF issue slip</Button></div>}
      {printing && <IssueSlip plan={plan} onClose={() => setPrinting(false)} />}
      {completing && <ProduceDialog plan={plan} byId={byId} onClose={() => setCompleting(false)} />}
    </DocDialog>
  );
}

/** What was issued to a plan, issue by issue, each open to correction while its material is still on the floor. */
function IssuesMade({ plan, byId, canFix, onSaved }: { plan: Plan; byId: Map<string, MasterRecord>; canFix: boolean; onSaved: () => void }) {
  const [fixing, setFixing] = useState<string | null>(null);
  const [printAt, setPrintAt] = useState<string | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  const fix = useMutation({
    mutationFn: (issue: PlanData['issues'][number]) => api.fixPlanIssue(plan.id, { at: issue.at, reason: reason.trim(), lines: issue.lines.map(line => ({ itemId: line.itemId, qty: Number(qty[line.itemId]) || 0 })) }),
    onSuccess: () => { onSaved(); setFixing(null); },
  });
  const start = (issue: PlanData['issues'][number]) => { fix.reset(); setReason(''); setQty(Object.fromEntries(issue.lines.map(line => [line.itemId, String(line.qty)]))); setFixing(issue.at); };
  if (!plan.data.issues.length) return null;
  const listed = (lines: { itemId: string; qty: number }[]) => lines.map(line => `${byId.get(line.itemId)?.code ?? 'item'} × ${fmt(line.qty)}`).join(', ');
  const floor = new Map(planLines(plan.data).map(line => [line.itemId, line.balance]));
  return (
    <div className="ux-card overflow-x-auto">
      <div className="st-sec-title">Issued so far</div>
      <table className="ux-table st-table st-lines">
        <thead><tr><th>Issued at</th><th>Issued by</th><th>Items</th><th>Remarks</th><th aria-label="Actions" /></tr></thead>
        <tbody>{[...plan.data.issues].reverse().map(issue => {
          const open = fixing === issue.at;
          const changed = issue.lines.some(line => (Number(qty[line.itemId]) || 0) !== line.qty);
          return (
            <tr key={issue.at}>
              <td className="st-dim">{when(issue.at)}</td>
              <td className="st-dim">{issue.by}</td>
              <td>
                {open ? (
                  <div className="flex flex-col gap-2 py-1">
                    {issue.lines.map(line => (
                      <label key={line.itemId} className="flex items-center justify-between gap-3">
                        <span className="st-item"><b>{nameOf(byId.get(line.itemId))}</b><small>{byId.get(line.itemId)?.code} · issued {fmt(line.qty)} · {fmt(floor.get(line.itemId) ?? 0)} on the floor</small></span>
                        <QtyInput label="Correct quantity" value={qty[line.itemId] ?? ''} onChange={value => setQty({ ...qty, [line.itemId]: value })} />
                      </label>
                    ))}
                    <ReasonField value={reason} onChange={setReason} />
                    {fix.error && <Callout tone="warn" title="That did not save">{errorText(fix.error)}</Callout>}
                    <div className="st-actions">
                      <Button size="sm" variant="ghost" onClick={() => setFixing(null)}>Keep as it is</Button>
                      <Button size="sm" variant="secondary" onClick={() => setQty(Object.fromEntries(issue.lines.map(line => [line.itemId, '0'])))}>Take all back</Button>
                      <Button size="sm" variant="primary" disabled={!changed || !reason.trim() || fix.isPending} onClick={() => fix.mutate(issue)}>{fix.isPending ? 'Saving…' : 'Save correction'}</Button>
                    </div>
                  </div>
                ) : listed(issue.lines) || <Tag tone="cancelled">Taken back</Tag>}
                {issue.fixes?.map(entry => <small key={entry.at} className="st-dim block">Corrected {when(entry.at)} by {entry.by}: {entry.reason} (was {listed(entry.was)})</small>)}
              </td>
              <td className="st-dim">{issue.note ?? '—'}</td>
              <td><span className="flex justify-end gap-1.5">{!open && issue.lines.length > 0 && <>
                <button type="button" className="st-count" onClick={() => setPrintAt(issue.at)}><HiOutlinePrinter aria-hidden="true" />Slip</button>
                {canFix && <button type="button" className="st-count" onClick={() => start(issue)}><HiOutlinePencil aria-hidden="true" />Correct</button>}
              </>}</span></td>
            </tr>
          );
        })}</tbody>
      </table>
      {printAt && <IssueSlip plan={plan} at={printAt} onClose={() => setPrintAt(null)} />}
    </div>
  );
}

/* ─────────── Material issue ─────────── */

export function IssuePage() {
  const canView = usePermission('production.view');
  const from = useProduction(canView);
  const [openId, setOpenId] = useState<string | null>(null);
  if (!canView) return <NoAccess page="Material issue" />;
  const open = from.plans.data?.find(plan => plan.id === openId);
  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineLogout} title="Material Issue" count={from.plans.data?.length} />
      <PlanTable from={from} issuing onOpen={plan => setOpenId(plan.id)} />
      {open && <PlanDialog plan={open} mode="issue" onClose={() => setOpenId(null)} />}
    </div>
  );
}

/* ─────────── Issued history ─────────── */

export function IssuedPage() {
  const canView = usePermission('production.view');
  const plans = usePlans(canView);
  const { byId } = useItems();
  const [view, setView] = useKept<'plan' | 'item'>('view', 'plan');
  const [search, setSearch] = useKept('search', '');
  const [printing, setPrinting] = useState<{ plan: Plan; at?: string } | null>(null);
  // An issue taken back in full no longer counts; it stays listed under Material issue.
  const issued = (plans.data ?? []).map(plan => ({ ...plan, data: { ...plan.data, issues: plan.data.issues.filter(issue => issue.lines.length > 0) } })).filter(plan => plan.data.issues.length > 0);
  const items = issued.flatMap(plan => plan.data.issues.flatMap(issue => issue.lines.map(line => ({ plan, issue, line }))))
    .sort((a, b) => b.issue.at.localeCompare(a.issue.at));
  const matches = (plan: Plan, itemId: string) => has(search, plan.code, plan.data.issueCode, plan.data.jobOrder?.code, byId.get(itemId)?.code, nameOf(byId.get(itemId)));
  const last = (plan: Plan) => plan.data.issues.at(-1)!.at;
  const byPlan = useSort(issued.filter(plan => matches(plan, plan.data.itemId)).sort((a, b) => last(b).localeCompare(last(a))), {
    at: last, issue: plan => plan.data.issueCode, job: plan => plan.data.jobOrder?.code ?? '', code: plan => plan.code, sku: plan => byId.get(plan.data.itemId)?.code ?? '', item: plan => nameOf(byId.get(plan.data.itemId)), qty: plan => plan.data.qty,
  });
  const byItem = useSort(items.filter(row => matches(row.plan, row.line.itemId)), {
    at: row => row.issue.at, issue: row => row.plan.data.issueCode, code: row => row.plan.code, sku: row => byId.get(row.line.itemId)?.code ?? '', item: row => nameOf(byId.get(row.line.itemId)), qty: row => row.line.qty,
  });
  const plansShown = byPlan.sorted; const itemsShown = byItem.sorted;
  const planPages = usePages(plansShown); const itemPages = usePages(itemsShown);
  if (!canView) return <NoAccess page="Issued history" />;
  // The whole plan as saved, as the slip counts its issues from the first.
  const saved = (plan: Plan) => plans.data!.find(entry => entry.id === plan.id)!;
  const exportExcel = () => saveWorkbook(`Meltek_issued_${view === 'plan' ? 'consolidated' : 'item_wise'}_${today()}.xlsx`, [view === 'plan' ? {
    name: 'Consolidated',
    columns: [{ header: 'Last issued', width: 20 }, { header: 'Issue ID', width: 14 }, { header: 'Job order', width: 14 }, { header: 'Prod. no.', width: 12 }, { header: 'SKU', width: 12 },
      { header: 'Item', width: 36 }, { header: 'Type', width: 6 }, { header: 'Prod. qty', kind: 'number', width: 10 }, { header: 'Issues', kind: 'number', width: 8 }, { header: 'Status', width: 12 }],
    rows: plansShown.map(plan => [when(plan.data.issues.at(-1)!.at), plan.data.issueCode, plan.data.jobOrder?.code ?? '', plan.code, byId.get(plan.data.itemId)?.code ?? '', nameOf(byId.get(plan.data.itemId)),
      plan.data.itemKind.toUpperCase(), plan.data.qty, plan.data.issues.length, PLAN_STATUS_LABEL[plan.data.status]]),
  } : {
    name: 'Item wise',
    columns: [{ header: 'Issued at', width: 20 }, { header: 'Issue ID', width: 14 }, { header: 'Prod. no.', width: 12 }, { header: 'SKU', width: 12 }, { header: 'Item', width: 36 },
      { header: 'Qty', kind: 'number', width: 10 }, { header: 'UOM', width: 8 }, { header: 'Issued by', width: 26 }, { header: 'Remarks', width: 24 }],
    rows: itemsShown.map(({ plan, issue, line }) => { const component = byId.get(line.itemId); return [when(issue.at), plan.data.issueCode, plan.code, component?.code ?? '', nameOf(component), line.qty, component ? uomOf(component) : '', issue.by, issue.note ?? '']; }),
  }]);

  const kpis = { slips: issued.reduce((sum, plan) => sum + plan.data.issues.length, 0), month: items.filter(row => new Date(row.issue.at).toLocaleDateString('en-CA').slice(0, 7) === today().slice(0, 7)).length };
  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineDocumentText} title="Material Issued History" count={view === 'plan' ? issued.length : items.length} />
      <HeadTools>
        <div className="uz-section" role="tablist" aria-label="View">
          <button type="button" role="tab" aria-selected={view === 'plan'} onClick={() => setView('plan')}>Consolidated <span className="num">{issued.length}</span></button>
          <button type="button" role="tab" aria-selected={view === 'item'} onClick={() => setView('item')}>Item Wise <span className="num">{items.length}</span></button>
        </div>
        <Search value={search} onChange={setSearch} hint="Search by Issue ID, Prod. No., Job Order or Item" />
        <Excel onClick={exportExcel} disabled={!(view === 'plan' ? plansShown : itemsShown).length} />
      </HeadTools>
      <dl className="st-cards kpis">
        <Kpi label="Issue orders" value={issued.length} foot="Plans with material issued" icon={HiOutlineClipboardList} />
        <Kpi label="Times issued" value={kpis.slips} foot="Issue slips" icon={HiOutlineLogout} />
        <Kpi label="Item lines" tone="ok" value={items.length} foot="Items given out" icon={HiOutlineDocumentText} />
        <Kpi label="Lines this month" tone="ok" value={kpis.month} foot="Since the 1st" icon={HiOutlineClock} />
      </dl>
      <ListCard loading={plans.isLoading} error={plans.error} icon={HiOutlineDocumentText} count={(view === 'plan' ? plansShown : itemsShown).length} total={issued.length} empty="No material issued yet" hint="What the store gives under Material Issue is listed here." foot={view === 'plan' ? planPages.foot : itemPages.foot} onClear={() => setSearch('')}>
        {view === 'plan' ? <>
          <thead><tr>{mTh('#', 'right m-fit')}{byPlan.th('at', 'Last Issued At')}{byPlan.th('issue', 'Issue ID')}{byPlan.th('job', 'Job Order')}{byPlan.th('code', 'Prod. No.')}{byPlan.th('sku', 'SKU Code')}{byPlan.th('item', 'Item Name')}{mTh('Type')}{byPlan.th('qty', 'Prod. Qty', 'right rg-blue')}{mTh('Issues', 'right rg-green')}{mTh('Start Date')}{mTh('Exp. Delivery')}{mTh('Completion Date')}{mTh('Status')}{mTh('PDF', 'm-actions')}</tr></thead>
          <tbody>{planPages.shown.map((plan, i) => { const item = byId.get(plan.data.itemId); return (
            <tr key={plan.id} style={rowAt(i)}>
              <td className="right num">{planPages.first + i + 1}</td><td className="st-dim whitespace-nowrap">{stampLines(last(plan))}</td><td className="num whitespace-nowrap"><b>{plan.data.issueCode}</b></td><td className="num whitespace-nowrap">{plan.data.jobOrder?.code ?? '—'}</td><td className="whitespace-nowrap"><PlanLink plan={plan} /></td><td className="num whitespace-nowrap">{item?.code ?? '—'}</td><td className="wrap">{nameOf(item)}</td><td><span className="m-chip">{plan.data.itemKind.toUpperCase()}</span></td>
              <td className="right num rg-blue"><b>{fmt(plan.data.qty)}</b></td><td className="right num rg-green">{plan.data.issues.length}</td><td className="whitespace-nowrap">{day(plan.data.startDate)}</td><td className="whitespace-nowrap">{day(plan.data.dueDate)}</td><td className="whitespace-nowrap">{day(plan.data.completedAt)}</td><td className="whitespace-nowrap"><Tag tone={STATUS_TONE[plan.data.status]}>{PLAN_STATUS_LABEL[plan.data.status]}</Tag></td>
              <PrintCell code={plan.data.issueCode} onClick={() => setPrinting({ plan: saved(plan) })} />
            </tr>
          ); })}</tbody>
        </> : <>
          <thead><tr>{mTh('#', 'right m-fit')}{byItem.th('at', 'Issued At')}{byItem.th('issue', 'Issue ID')}{byItem.th('code', 'Prod. No.')}{byItem.th('sku', 'SKU Code')}{byItem.th('item', 'Item Name')}{byItem.th('qty', 'Issued Qty', 'right rg-green')}{mTh('UOM')}{mTh('Issued By')}{mTh('Remarks')}{mTh('PDF', 'm-actions')}</tr></thead>
          <tbody>{itemPages.shown.map(({ plan, issue, line }, i) => { const part = byId.get(line.itemId); return (
            <tr key={`${plan.id}-${issue.at}-${line.itemId}`} style={rowAt(i)}>
              <td className="right num">{itemPages.first + i + 1}</td><td className="st-dim whitespace-nowrap">{stampLines(issue.at)}</td><td className="num whitespace-nowrap"><b>{plan.data.issueCode}</b></td><td className="whitespace-nowrap"><PlanLink plan={plan} /></td><td className="num whitespace-nowrap">{part?.code ?? '—'}</td><td className="wrap">{nameOf(part)}</td><td className="right num rg-green"><b>{fmt(line.qty)}</b></td><td>{part ? uomOf(part) : ''}</td><td className="st-dim wrap">{issue.by}</td><td className="wrap">{issue.note ?? '—'}</td>
              <PrintCell code={plan.data.issueCode} onClick={() => setPrinting({ plan: saved(plan), at: issue.at })} />
            </tr>
          ); })}</tbody>
        </>}
      </ListCard>
      {printing && <IssueSlip {...printing} onClose={() => setPrinting(null)} />}
    </div>
  );
}

/* ─────────── Job work stock ─────────── */

export function JobWorkPage() {
  const canView = usePermission('production.view');
  const plans = usePlans(canView);
  const vendors = useVendors();
  const { byId } = useItems();
  const [vendorId, setVendorId] = useKept('vendorId', '');
  const [search, setSearch] = useKept('search', '');
  const all = (plans.data ?? []).filter(plan => plan.data.jobOrder?.type === 'jobwork').flatMap(plan => planLines(plan.data).map(line => ({ plan, line })));
  const rows = all.filter(({ plan, line }) => (!vendorId || plan.data.jobOrder!.vendorId === vendorId) && has(search, plan.data.jobOrder!.code, plan.code, plan.data.customerPo, vendors.name(plan.data.jobOrder!.vendorId), byId.get(line.itemId)?.code, nameOf(byId.get(line.itemId))));
  const { sorted, th } = useSort(rows, {
    job: row => row.plan.data.jobOrder!.code, code: row => row.plan.code, vendor: row => vendors.name(row.plan.data.jobOrder!.vendorId), sku: row => byId.get(row.line.itemId)?.code ?? '', item: row => nameOf(byId.get(row.line.itemId)),
    required: row => row.line.required, issued: row => row.line.issued, excess: row => row.line.excess, consumed: row => row.line.consumed, returned: row => row.line.returned, balance: row => row.line.balance, last: row => row.line.lastIssued ?? '',
  });
  const { shown, first, foot } = usePages(sorted);
  if (!canView) return <NoAccess page="Job work stock" />;
  const vendorCount = new Set(all.filter(row => row.line.balance > 0).map(row => row.plan.data.jobOrder!.vendorId)).size;
  const vendorOptions = [...new Set((plans.data ?? []).flatMap(plan => (plan.data.jobOrder?.type === 'jobwork' && plan.data.jobOrder.vendorId ? [plan.data.jobOrder.vendorId] : [])))]
    .map(id => ({ value: id, label: vendors.name(id) }));
  const exportExcel = () => saveWorkbook(`Meltek_job_work_stock_${today()}.xlsx`, [{
    name: 'Job work stock', freezeColumns: 1,
    columns: [{ header: 'J.O. no.', width: 14 }, { header: 'Prod. no.', width: 12 }, { header: 'Customer PO', width: 14 }, { header: 'Job worker', width: 28 }, { header: 'Item code', width: 12 },
      { header: 'Item', width: 36 }, ...['Allocated', 'Issued', 'Excess', 'Consumed', 'Returned', 'Balance'].map(header => ({ header, kind: 'number' as const, width: 11 })), { header: 'Last updated', width: 20 }],
    rows: sorted.map(({ plan, line }) => { const item = byId.get(line.itemId); return [plan.data.jobOrder!.code, plan.code, plan.data.customerPo ?? '', vendors.name(plan.data.jobOrder!.vendorId), item?.code ?? '', nameOf(item),
      line.required, line.issued, line.excess, line.consumed, line.returned, line.balance, line.lastIssued ? when(line.lastIssued) : '']; }),
  }]);

  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineUserGroup} title="Job Worker Stock Register" count={all.length} />
      <HeadTools>
        <Search value={search} onChange={setSearch} hint="Search by J.O. No., Prod. No., Job Worker or Item" />
        <select className="st-in" style={{ width: 'auto', maxWidth: 260 }} aria-label="Job worker" value={vendorId} onChange={event => setVendorId(event.target.value)}><option value="">All Job Workers</option>{vendorOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
        <Excel onClick={exportExcel} disabled={!sorted.length} />
      </HeadTools>
      <dl className="st-cards kpis">
        <Kpi label="Job orders outside" value={new Set(all.map(row => row.plan.id)).size} foot="Given to job workers" icon={HiOutlineClipboardList} />
        <Kpi label="Job workers holding stock" tone="hold" value={vendorCount} foot="With our material now" icon={HiOutlineUserGroup} />
        <Kpi label="Items with them" tone="ok" value={all.filter(row => row.line.balance > 0).length} foot="Lines with a balance" icon={HiOutlineCog} />
        <Kpi label="Still to issue" tone="warn" value={all.filter(row => row.line.pending > 0 && !['cancelled', 'completed'].includes(row.plan.data.status)).length} foot="Lines waiting for material" icon={HiOutlineClock} />
      </dl>
      <ListCard loading={plans.isLoading} error={plans.error} icon={HiOutlineUserGroup} count={sorted.length} total={all.length} empty="No material with job workers" hint="Raise a job order as Job work and its material shows here." foot={foot} onClear={() => { setSearch(''); setVendorId(''); }}>
        <thead><tr>{mTh('#', 'right m-fit')}{th('job', 'J.O. No.')}{th('code', 'Prod. ID')}{mTh('Customer PO')}{th('vendor', 'Vendor')}{th('sku', 'Item Code')}{th('item', 'Item Name')}{mTh('UOM')}{th('required', 'Allocated', 'right rg-indigo')}{th('issued', 'Issued', 'right rg-green')}{th('excess', 'Excess', 'right rg-amber')}{th('consumed', 'Consumed Till Date', 'right rg-orange')}{th('returned', 'Returned', 'right rg-blue')}{th('balance', 'J.W. Stock', 'right rg-green')}{th('last', 'Last Updated')}</tr></thead>
        <tbody>{shown.map(({ plan, line }, i) => { const item = byId.get(line.itemId); return (
          <tr key={`${plan.id}-${line.itemId}`} style={rowAt(i)}>
            <td className="right num">{first + i + 1}</td><td className="num whitespace-nowrap"><b>{plan.data.jobOrder!.code}</b></td><td className="whitespace-nowrap"><PlanLink plan={plan} /></td><td>{plan.data.customerPo ?? '—'}</td><td className="wrap">{vendors.name(plan.data.jobOrder!.vendorId)}</td><td className="num whitespace-nowrap">{item?.code ?? '—'}</td><td className="wrap">{nameOf(item)}</td><td>{item ? uomOf(item) : ''}</td>
            <td className="right num rg-indigo">{fmt(line.required)}</td><td className="right num rg-green">{fmt(line.issued)}</td><td className="right num rg-amber">{fmt(line.excess)}</td><td className="right num rg-orange">{fmt(line.consumed)}</td><td className="right num rg-blue">{fmt(line.returned)}</td><td className="right num rg-green"><b>{fmt(line.balance)}</b></td><td className="st-dim whitespace-nowrap">{line.lastIssued ? stampLines(line.lastIssued) : '—'}</td>
          </tr>
        ); })}</tbody>
      </ListCard>
    </div>
  );
}
