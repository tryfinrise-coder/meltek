import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  HiOutlineChip, HiOutlineDocumentText, HiOutlineDownload, HiOutlineLockClosed, HiOutlineLogout, HiOutlinePencil, HiOutlinePlus, HiOutlineSearch, HiOutlineUserGroup,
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
import { Button, Callout, Skeleton } from '../shared/primitives';
import { useKept } from '../shared/useKept';
import { ProduceDialog } from './ProductionBatches';
import { DocDialog, HeadTools, InvHero, NoAccess, QtyInput, ReasonField, Tag, day, errorText, fmt, nameOf, text, today, uomOf, useItems, useVendors, when } from './common';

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

function PlanCards({ plans }: { plans: Plan[] }) {
  const count = (status: PlanStatus) => plans.filter(plan => plan.data.status === status).length;
  return (
    <dl className="st-cards">
      <div><dt>Total plans</dt><dd className="num">{plans.length}</dd></div>
      <div className="hold"><dt>Pending</dt><dd className="num">{count('pending')}</dd></div>
      <div className="ok"><dt>In progress</dt><dd className="num">{count('progress')}</dd></div>
      <div><dt>On hold</dt><dd className="num">{count('hold')}</dd></div>
      <div className="ok"><dt>Completed</dt><dd className="num">{count('completed')}</dd></div>
    </dl>
  );
}

/** The plan list, shared by Production plans and Material issue. */
function PlanTable({ plans, loading, byId, customerName, onOpen, action }: {
  plans: Plan[]; loading: boolean; byId: Map<string, MasterRecord>; customerName: (id: string | null) => string; onOpen: (plan: Plan) => void; action?: string;
}) {
  const [search, setSearch] = useKept('search', '');
  const [status, setStatus] = useKept<PlanStatus | 'all'>('status', 'all');
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = plans.filter(plan => {
    if (status !== 'all' && plan.data.status !== status) return false;
    const item = byId.get(plan.data.itemId);
    const hay = `${plan.code} ${plan.data.issueCode} ${plan.data.jobOrder?.code ?? ''} ${plan.data.customerPo ?? ''} ${item?.code ?? ''} ${nameOf(item)} ${customerName(plan.data.customerId)}`.toLowerCase();
    return words.every(word => hay.includes(word));
  });
  const exportExcel = () => saveWorkbook(`Meltek_production_${today()}.xlsx`, [{
    name: 'Production', freezeColumns: 1,
    columns: [{ header: 'Prod. no.', width: 12 }, { header: 'Issue ID', width: 14 }, { header: 'Job order', width: 14 }, { header: 'Customer', width: 26 }, { header: 'Customer PO', width: 14 },
      { header: 'SKU', width: 12 }, { header: 'Item', width: 36 }, { header: 'Type', width: 6 }, { header: 'Prod. qty', kind: 'number', width: 10 },
      { header: 'Start', width: 12 }, { header: 'Expected delivery', width: 14 }, { header: 'Completed', width: 14 }, { header: 'Status', width: 12 }],
    rows: shown.map(plan => { const item = byId.get(plan.data.itemId); return [plan.code, plan.data.issueCode, plan.data.jobOrder?.code ?? 'Not created', customerName(plan.data.customerId), plan.data.customerPo ?? '',
      item?.code ?? '', nameOf(item), plan.data.itemKind.toUpperCase(), plan.data.qty, plan.data.startDate ?? '', plan.data.dueDate ?? '', plan.data.completedAt ? day(plan.data.completedAt) : '', PLAN_STATUS_LABEL[plan.data.status]]; }),
  }]);

  return (
    <section className="ux-card">
      <PlanCards plans={plans} />
      <HeadTools>
        <label className="ux-search">
          <HiOutlineSearch aria-hidden="true" />
          <input type="search" placeholder="Search plan, job order, customer or item" value={search} aria-label="Search plans" onChange={event => setSearch(event.target.value)} />
        </label>
        <div className="ux-segments" role="group" aria-label="Status">
          {(['all', 'pending', 'progress', 'hold', 'completed'] as const).map(key => (
            <button key={key} type="button" aria-pressed={status === key} onClick={() => setStatus(key)}>{key === 'all' ? 'All' : PLAN_STATUS_LABEL[key]}</button>
          ))}
        </div>
        <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!shown.length}><HiOutlineDownload aria-hidden="true" /></button>
      </HeadTools>
      {loading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : (
        <div className="overflow-x-auto">
          <table className="ux-table st-table">
            <thead><tr><th>Prod. no.</th><th>Job order</th><th>Item</th><th className="r">Qty</th><th>Customer</th><th>Start</th><th>Expected delivery</th><th>Status</th>{action && <th aria-label="Actions" />}</tr></thead>
            <tbody>
              {shown.map(plan => {
                const item = byId.get(plan.data.itemId);
                return (
                  <tr key={plan.id} className="cursor-pointer" onClick={() => onOpen(plan)}>
                    <td className="num"><b>{plan.code}</b><small className="st-dim block">{plan.data.issueCode}</small></td>
                    <td>{plan.data.jobOrder ? <><b className="num">{plan.data.jobOrder.code}</b><small className="st-dim block">{JOB_ORDER_TYPE_LABEL[plan.data.jobOrder.type]}</small></> : <Tag tone="scrap">Not created</Tag>}</td>
                    <td><span className="st-item"><b>{nameOf(item)}</b><small>{item?.code} · {plan.data.itemKind.toUpperCase()}</small></span></td>
                    <td className="r num">{fmt(plan.data.qty)}</td>
                    <td><span className="st-item"><b>{customerName(plan.data.customerId)}</b><small>{plan.data.customerPo ?? ''}</small></span></td>
                    <td className="st-dim">{day(plan.data.startDate)}</td>
                    <td className="st-dim">{day(plan.data.dueDate)}</td>
                    <td><Tag tone={STATUS_TONE[plan.data.status]}>{PLAN_STATUS_LABEL[plan.data.status]}</Tag></td>
                    {action && <td><button type="button" className="st-count"><HiOutlineLogout aria-hidden="true" />{action}</button></td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {shown.length === 0 && <p className="st-empty">{plans.length ? 'No plans match.' : 'No production plans yet.'}</p>}
        </div>
      )}
    </section>
  );
}

/* ─────────── Production plans ─────────── */

export function PlansPage() {
  const canView = usePermission('production.view');
  const canCreate = usePermission('production.create');
  const plans = usePlans(canView);
  const customers = useCustomers();
  const { byId } = useItems();
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  if (!canView) return <NoAccess page="Production plans" />;
  const open = plans.data?.find(plan => plan.id === openId);
  return (
    <div className="flex flex-col gap-2">
      <InvHero icon={HiOutlineChip} title="Production plans">
        {canCreate && <Button variant="primary" onClick={() => setCreating(true)}><HiOutlinePlus className="mr-1.5 h-4 w-4" aria-hidden="true" />New plan</Button>}
      </InvHero>
      <PlanTable plans={plans.data ?? []} loading={plans.isLoading} byId={byId} customerName={customers.name} onOpen={plan => setOpenId(plan.id)} />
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
    onSuccess: plan => { void qc.invalidateQueries({ queryKey: ['production'] }); onSaved(plan.id); },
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
            <Button key={next} variant="ghost" disabled={status.isPending} onClick={() => status.mutate(next)}>{next === 'cancelled' ? 'Cancel plan' : `Mark ${PLAN_STATUS_LABEL[next].toLowerCase()}`}</Button>
          ))}
          {d.jobOrder && <Button variant="primary" onClick={() => setCompleting(true)}>Record production…</Button>}
        </div>
      )}
      {completing && <ProduceDialog plan={plan} byId={byId} onClose={() => setCompleting(false)} />}
    </DocDialog>
  );
}

/** What was issued to a plan, issue by issue, each open to correction while its material is still on the floor. */
function IssuesMade({ plan, byId, canFix, onSaved }: { plan: Plan; byId: Map<string, MasterRecord>; canFix: boolean; onSaved: () => void }) {
  const [fixing, setFixing] = useState<string | null>(null);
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
        <thead><tr><th>Issued at</th><th>Issued by</th><th>Items</th><th>Remarks</th>{canFix && <th aria-label="Actions" />}</tr></thead>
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
              {canFix && <td>{!open && issue.lines.length > 0 && <button type="button" className="st-count" onClick={() => start(issue)}><HiOutlinePencil aria-hidden="true" />Correct</button>}</td>}
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

/* ─────────── Material issue ─────────── */

export function IssuePage() {
  const canView = usePermission('production.view');
  const plans = usePlans(canView);
  const customers = useCustomers();
  const { byId } = useItems();
  const [openId, setOpenId] = useState<string | null>(null);
  if (!canView) return <NoAccess page="Material issue" />;
  const open = plans.data?.find(plan => plan.id === openId);
  return (
    <div className="flex flex-col gap-2">
      <InvHero icon={HiOutlineLogout} title="Material issue" />
      <PlanTable plans={plans.data ?? []} loading={plans.isLoading} byId={byId} customerName={customers.name} onOpen={plan => setOpenId(plan.id)} action="Issue" />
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
  if (!canView) return <NoAccess page="Issued history" />;
  // An issue taken back in full no longer counts; it stays listed under Material issue.
  const issued = (plans.data ?? []).map(plan => ({ ...plan, data: { ...plan.data, issues: plan.data.issues.filter(issue => issue.lines.length > 0) } })).filter(plan => plan.data.issues.length > 0);
  const items = issued.flatMap(plan => plan.data.issues.flatMap(issue => issue.lines.map(line => ({ plan, issue, line }))))
    .sort((a, b) => b.issue.at.localeCompare(a.issue.at));
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (plan: Plan, itemId: string) => words.every(word => `${plan.code} ${plan.data.issueCode} ${plan.data.jobOrder?.code ?? ''} ${byId.get(itemId)?.code ?? ''} ${nameOf(byId.get(itemId))}`.toLowerCase().includes(word));
  const plansShown = issued.filter(plan => matches(plan, plan.data.itemId));
  const itemsShown = items.filter(row => matches(row.plan, row.line.itemId));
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

  return (
    <div className="flex flex-col gap-2">
      <InvHero icon={HiOutlineDocumentText} title="Issued history">
        <div className="uz-section" role="tablist" aria-label="View">
          <button type="button" role="tab" aria-selected={view === 'plan'} onClick={() => setView('plan')}>Consolidated <span className="num">{issued.length}</span></button>
          <button type="button" role="tab" aria-selected={view === 'item'} onClick={() => setView('item')}>Item wise <span className="num">{items.length}</span></button>
        </div>
      </InvHero>
      <section className="ux-card">
        <HeadTools>
          <label className="ux-search"><HiOutlineSearch aria-hidden="true" /><input type="search" placeholder="Search issue ID, plan, job order or item" value={search} aria-label="Search issues" onChange={event => setSearch(event.target.value)} /></label>
          <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!(view === 'plan' ? plansShown : itemsShown).length}><HiOutlineDownload aria-hidden="true" /></button>
        </HeadTools>
        {plans.isLoading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : (
          <div className="overflow-x-auto">
            {view === 'plan' ? (
              <table className="ux-table st-table">
                <thead><tr><th>Last issued</th><th>Issue ID</th><th>Job order</th><th>Prod. no.</th><th>Item</th><th className="r">Prod. qty</th><th className="r">Issues</th><th>Expected delivery</th><th>Status</th></tr></thead>
                <tbody>
                  {plansShown.map(plan => { const item = byId.get(plan.data.itemId); return (
                    <tr key={plan.id}>
                      <td className="st-dim">{when(plan.data.issues.at(-1)!.at)}</td>
                      <td className="num"><b>{plan.data.issueCode}</b></td>
                      <td className="num">{plan.data.jobOrder?.code ?? '—'}</td>
                      <td className="num">{plan.code}</td>
                      <td><span className="st-item"><b>{nameOf(item)}</b><small>{item?.code} · {plan.data.itemKind.toUpperCase()}</small></span></td>
                      <td className="r num">{fmt(plan.data.qty)}</td>
                      <td className="r num">{plan.data.issues.length}</td>
                      <td className="st-dim">{day(plan.data.dueDate)}</td>
                      <td><Tag tone={STATUS_TONE[plan.data.status]}>{PLAN_STATUS_LABEL[plan.data.status]}</Tag></td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            ) : (
              <table className="ux-table st-table">
                <thead><tr><th>Issued at</th><th>Issue ID</th><th>Prod. no.</th><th>Item</th><th className="r">Qty</th><th>Issued by</th><th>Remarks</th></tr></thead>
                <tbody>
                  {itemsShown.map(({ plan, issue, line }, index) => { const component = byId.get(line.itemId); return (
                    <tr key={`${plan.id}-${index}`}>
                      <td className="st-dim">{when(issue.at)}</td>
                      <td className="num"><b>{plan.data.issueCode}</b></td>
                      <td className="num">{plan.code}</td>
                      <td><span className="st-item"><b>{nameOf(component)}</b><small>{component?.code}</small></span></td>
                      <td className="r num">{fmt(line.qty)} <small className="st-dim">{component ? uomOf(component) : ''}</small></td>
                      <td className="st-dim">{issue.by}</td>
                      <td className="st-dim">{issue.note ?? '—'}</td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            )}
            {(view === 'plan' ? plansShown : itemsShown).length === 0 && <p className="st-empty">No material issued yet.</p>}
          </div>
        )}
      </section>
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
  if (!canView) return <NoAccess page="Job work stock" />;
  const rows = (plans.data ?? []).filter(plan => plan.data.jobOrder?.type === 'jobwork' && (!vendorId || plan.data.jobOrder.vendorId === vendorId))
    .flatMap(plan => planLines(plan.data).map(line => ({ plan, line })));
  const vendorOptions = [...new Set((plans.data ?? []).flatMap(plan => (plan.data.jobOrder?.type === 'jobwork' && plan.data.jobOrder.vendorId ? [plan.data.jobOrder.vendorId] : [])))]
    .map(id => ({ value: id, label: vendors.name(id) }));
  const exportExcel = () => saveWorkbook(`Meltek_job_work_stock_${today()}.xlsx`, [{
    name: 'Job work stock', freezeColumns: 1,
    columns: [{ header: 'J.O. no.', width: 14 }, { header: 'Prod. no.', width: 12 }, { header: 'Customer PO', width: 14 }, { header: 'Job worker', width: 28 }, { header: 'Item code', width: 12 },
      { header: 'Item', width: 36 }, ...['Allocated', 'Issued', 'Excess', 'Consumed', 'Returned', 'Balance'].map(header => ({ header, kind: 'number' as const, width: 11 })), { header: 'Last updated', width: 20 }],
    rows: rows.map(({ plan, line }) => { const item = byId.get(line.itemId); return [plan.data.jobOrder!.code, plan.code, plan.data.customerPo ?? '', vendors.name(plan.data.jobOrder!.vendorId), item?.code ?? '', nameOf(item),
      line.required, line.issued, line.excess, line.consumed, line.returned, line.balance, line.lastIssued ? when(line.lastIssued) : '']; }),
  }]);

  return (
    <div className="flex flex-col gap-2">
      <InvHero icon={HiOutlineUserGroup} title="Job work stock" />
      <section className="ux-card">
        <HeadTools>
          <div className="min-w-[260px]"><SearchSelect label="Job worker" value={vendorId} options={vendorOptions} onChange={setVendorId} /></div>
          {vendorId && <Button size="sm" variant="ghost" onClick={() => setVendorId('')}>All job workers</Button>}
          <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!rows.length}><HiOutlineDownload aria-hidden="true" /></button>
        </HeadTools>
        {plans.isLoading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : (
          <div className="overflow-x-auto">
            <table className="ux-table st-table">
              <thead><tr><th>J.O. no.</th><th>Prod. no.</th><th>Job worker</th><th>Item</th><th className="r">Allocated</th><th className="r">Issued</th><th className="r">Excess</th><th className="r">Consumed</th><th className="r">Returned</th><th className="r">Balance (J.W. stock)</th><th>Last updated</th></tr></thead>
              <tbody>
                {rows.map(({ plan, line }) => { const item = byId.get(line.itemId); return (
                  <tr key={`${plan.id}-${line.itemId}`}>
                    <td className="num"><b>{plan.data.jobOrder!.code}</b></td>
                    <td className="num">{plan.code}</td>
                    <td>{vendors.name(plan.data.jobOrder!.vendorId)}</td>
                    <td><span className="st-item"><b>{nameOf(item)}</b><small>{item?.code} · {item ? uomOf(item) : ''}</small></span></td>
                    <td className="r num">{fmt(line.required)}</td>
                    <td className="r num">{fmt(line.issued)}</td>
                    <td className={`r num ${line.excess ? 'st-held' : 'st-zero'}`}>{line.excess ? fmt(line.excess) : '—'}</td>
                    <td className="r num">{fmt(line.consumed)}</td>
                    <td className="r num">{fmt(line.returned)}</td>
                    <td className={`r num ${line.balance > 0 ? 'st-pos' : 'st-zero'}`}><b>{fmt(line.balance)}</b></td>
                    <td className="st-dim">{line.lastIssued ? when(line.lastIssued) : '—'}</td>
                  </tr>
                ); })}
              </tbody>
            </table>
            {rows.length === 0 && <p className="st-empty">No job work orders yet. Create a plan's job order as Job work to see its material here.</p>}
          </div>
        )}
      </section>
    </div>
  );
}
