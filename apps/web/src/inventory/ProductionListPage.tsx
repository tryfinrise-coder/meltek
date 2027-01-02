import { useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import {
  HiOutlineArrowLeft, HiOutlineBadgeCheck, HiOutlineBan, HiOutlineCalendar, HiOutlineCheckCircle, HiOutlineChip, HiOutlineClipboardList, HiOutlineClock, HiOutlineCube, HiOutlineDocumentText,
  HiOutlineDownload, HiOutlineExclamation, HiOutlineExternalLink, HiOutlineInformationCircle, HiOutlineLogout, HiOutlinePause, HiOutlinePlay, HiOutlineReply, HiOutlineSearch, HiOutlineTruck, HiOutlineUserGroup,
} from 'react-icons/hi';
import { PLAN_STATUSES, PLAN_STATUS_LABEL, planLines, planOutput, round, type InventoryDoc, type PlanData, type PlanStatus } from '@meltek/schema';
import { api } from '../shared/api';
import { DateInput } from '../shared/DateInput';
import { usePermission } from '../auth/session';
import { saveWorkbook } from '../shared/xlsxWriter';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { Callout, Skeleton } from '../shared/primitives';
import { useKept } from '../shared/useKept';
import { BatchesPanel } from './ProductionBatches';
import { HeadTools, InvHero, Kpi, NoAccess, OrderLink, Tag, day, errorText, fmt, mTh, nameOf, stamp, text, today, uomOf, useVendors } from './common';

type Plan = InventoryDoc<PlanData>;
/** The old Production List calls a plan that has not started "Planned". */
const STATUS: Record<PlanStatus, string> = { ...PLAN_STATUS_LABEL, pending: 'Planned' };
const TONE: Record<PlanStatus, string> = { pending: 'pending', progress: 'partial', hold: 'scrap', cancelled: 'cancelled', completed: 'completed' };
const isOpen = (plan: Plan) => !['completed', 'cancelled'].includes(plan.data.status);

/** The plans with the names they need: items, customers, job workers and the customer order each was made for. */
export function useProduction(enabled: boolean) {
  const canOrders = usePermission('cpo.view');
  const plans = useQuery({ queryKey: ['production', 'plans'], queryFn: api.plans, enabled });
  const orders = useQuery({ queryKey: ['cpo'], queryFn: api.cpos, enabled: enabled && canOrders });
  const masters = useQueries({ queries: (['rm', 'sfg', 'fg', 'customer'] as const).map(kind => ({ queryKey: ['master', kind], queryFn: () => api.listMaster(kind), enabled })) });
  const byId = useMemo(() => new Map(masters.flatMap(query => query.data ?? []).map(record => [record.id, record])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    masters.map(query => query.data));
  const orderCode = useMemo(() => new Map((orders.data ?? []).map(order => [order.id, order.code])), [orders.data]);
  const vendors = useVendors();
  return {
    plans, byId, loading: plans.isLoading || masters.some(query => query.isLoading),
    customer: (plan: Plan) => text(byId.get(plan.data.customerId ?? '')?.data.name) || '—',
    por: (plan: Plan) => (plan.data.cpo && orderCode.get(plan.data.cpo.id)) || '—',
    // The order line's key starts with the release order number of a rate contract.
    ro: (plan: Plan) => plan.data.cpo?.key.slice(0, plan.data.cpo.key.lastIndexOf('|')) ?? '',
    jobWork: (plan: Plan) => (!plan.data.jobOrder ? 'Not Created' : plan.data.jobOrder.type === 'inhouse' ? 'Inhouse' : vendors.name(plan.data.jobOrder.vendorId)),
  };
}

/** Customer Order → Production List, as in the old system: every production plan with its dates and status. */
export function ProductionListPage() {
  const canView = usePermission('production.view');
  const { plans, byId, loading, customer, por, ro, jobWork } = useProduction(canView);
  // A plan with passed goods whose order line is not fully delivered can go straight to dispatch.
  const canOrders = usePermission('cpo.view');
  const canDispatch = usePermission('cpo.dispatch') && canOrders;
  const pendency = useQuery({ queryKey: ['cpo', 'pendency'], queryFn: api.cpoPendency, enabled: canView && canDispatch });
  const toSend = useMemo(() => new Set((pendency.data ?? []).filter(row => row.delivered < row.schedule).map(row => `${row.cpoId}#${row.key}`)), [pendency.data]);
  const [search, setSearch] = useKept('search', '');
  const [status, setStatus] = useKept<PlanStatus | 'qc' | 'late' | ''>('status', '');
  const [from, setFrom] = useKept('from', '');
  const [to, setTo] = useKept('to', '');
  if (!canView) return <NoAccess page="Production List" />;

  const list = plans.data ?? [];
  const late = (plan: Plan) => isOpen(plan) && !!plan.data.dueDate && plan.data.dueDate < today();
  const needle = search.trim().toLowerCase();
  const shown = list.filter(plan => {
    const { data } = plan;
    const item = byId.get(data.itemId);
    const start = data.startDate ?? '';
    return (!status || (status === 'qc' ? planOutput(data).waiting > 0 : status === 'late' ? late(plan) : data.status === status)) && (!from || (start && start >= from)) && (!to || (start && start <= to))
      && (!needle || `${plan.code} ${por(plan)} ${ro(plan)} ${customer(plan)} ${data.customerPo ?? ''} ${data.jobOrder?.code ?? ''} ${item?.code ?? ''} ${text(item?.data.itemName)}`.toLowerCase().includes(needle));
  });
  const count = (...of: PlanStatus[]) => shown.filter(plan => of.includes(plan.data.status)).length;

  const exportExcel = () => saveWorkbook(`Meltek_production_list_${today()}.xlsx`, [{
    name: 'Production list',
    columns: [{ header: '#', kind: 'number', width: 6 }, { header: 'Created At', width: 22 }, { header: 'POR No.', width: 12 }, { header: 'RO No.', width: 12 }, { header: 'Customer', width: 36 }, { header: 'Item Code', width: 12 },
      { header: 'Item Name', width: 50 }, { header: 'Type', width: 7 }, { header: 'Prod. ID', width: 12 }, { header: 'Prod. Qty', kind: 'number', width: 10 }, { header: 'Made', kind: 'number', width: 9 }, { header: 'Passed QC', kind: 'number', width: 11 }, { header: 'Rejected', kind: 'number', width: 10 }, { header: 'Job Work', width: 24 },
      { header: 'Start Date', width: 13 }, { header: 'End Date', width: 13 }, { header: 'Insp. Date', width: 13 }, { header: 'Disp. Date', width: 13 }, { header: 'Exp. Del. Date', width: 14 }, { header: 'Status', width: 12 }],
    rows: shown.map((plan, i) => { const { data } = plan; const item = byId.get(data.itemId); return [i + 1, stamp(plan.createdAt), por(plan), ro(plan), customer(plan), item?.code ?? '', nameOf(item), data.itemKind.toUpperCase(),
      plan.code, data.qty, planOutput(data).made, planOutput(data).passed, planOutput(data).rejected, jobWork(plan), day(data.startDate), day(data.endDate ?? null), day(data.inspectionDate ?? null), day(data.dispatchDate ?? null), day(data.dueDate), STATUS[data.status]]; }),
  }]);

  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineChip} title="Production List" count={plans.data?.length} />
      <HeadTools>
        <label className="ux-search">
          <HiOutlineSearch aria-hidden="true" />
          <input type="search" placeholder="Search by POR No., Customer, Item Code…" value={search} aria-label="Search productions" onChange={event => setSearch(event.target.value)} />
        </label>
        <select className="st-in" style={{ width: 'auto' }} aria-label="Status" value={status} onChange={event => setStatus(event.target.value as PlanStatus | 'qc' | 'late' | '')}>
          <option value="">All Statuses</option>
          {PLAN_STATUSES.map(key => <option key={key} value={key}>{STATUS[key]}</option>)}
          <option value="qc">Waiting for QC</option>
          <option value="late">Overdue</option>
        </select>
        <DateInput style={{ width: 138 }} label="Start date from" title="Start date from" value={from} onChange={setFrom} />
        <DateInput style={{ width: 138 }} label="Start date to" title="Start date to" value={to} min={from || undefined} onChange={setTo} />
        <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!shown.length}><HiOutlineDownload aria-hidden="true" /></button>
      </HeadTools>
      <dl className="st-cards kpis">
        <Kpi label="Productions" value={shown.length} foot="Matching filters" icon={HiOutlineClipboardList} />
        <Kpi label="Planned" value={count('pending')} foot="Scheduled jobs" icon={HiOutlineCalendar} />
        <Kpi label="In progress" tone="hold" value={count('progress')} foot="Active production" icon={HiOutlineClock} />
        <Kpi label="Completed" tone="ok" value={count('completed')} foot="Finished goods" icon={HiOutlineCheckCircle} />
        <Kpi label="Hold/Cancelled" tone="warn" value={count('hold', 'cancelled')} foot="Stopped jobs" icon={HiOutlineBan} />
        <Kpi label="Open quantity" value={round(shown.reduce((sum, plan) => sum + planOutput(plan.data).left, 0))} format={fmt} foot="Still to be made" icon={HiOutlineCube} />
        <Kpi label="Waiting for QC" tone="hold" value={round(shown.reduce((sum, plan) => sum + planOutput(plan.data).waiting, 0))} format={fmt} foot="Pieces to be checked" icon={HiOutlineBadgeCheck} />
        <Kpi label="Overdue" tone="warn" value={shown.filter(late).length} foot="Past exp. del. date" icon={HiOutlineExclamation} />
      </dl>
      <section className="master-card cpo-card">
        {loading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : plans.error ? <div className="p-5"><Callout tone="warn" title="The production list did not load">{errorText(plans.error)}</Callout></div> : (
          <>
          <div className="master-scroll m-grid">
            {shown.length > 0 && <table className="m-table cpo-dense">
              <thead><tr>
                {mTh('#', 'right m-fit')}{mTh('Created At')}{mTh('POR No.')}{mTh('Customer')}{mTh('Item Code')}{mTh('Item Name')}{mTh('Type')}{mTh('Prod. ID')}{mTh('Prod. Qty', 'right')}{mTh('Job Work')}
                {mTh('Start Date')}{mTh('End Date')}{mTh('Insp. Date')}{mTh('Disp. Date')}{mTh('Exp. Del. Date')}{mTh('Status')}{mTh('Action', 'm-actions')}
              </tr></thead>
              <tbody>
                {shown.map((plan, i) => {
                  const { data } = plan;
                  const item = byId.get(data.itemId);
                  return (
                    <tr key={plan.id} style={{ '--i': Math.min(i, 14) } as React.CSSProperties}>
                      <td className="right num">{i + 1}</td>
                      <td className="st-dim whitespace-nowrap">{stamp(plan.createdAt).split(', ')[0]}<small className="block">{stamp(plan.createdAt).split(', ')[1]}</small></td>
                      <td className="num whitespace-nowrap">{data.cpo ? <OrderLink id={data.cpo.id} code={por(plan)} /> : '—'}{ro(plan) && <small className="st-dim block">{ro(plan)}</small>}</td>
                      <td className="wrap">{customer(plan)}</td>
                      <td className="num whitespace-nowrap">{item?.code ?? '—'}</td>
                      <td className="wrap">{nameOf(item)}</td>
                      <td><span className="m-chip">{data.itemKind.toUpperCase()}</span></td>
                      <td className="num whitespace-nowrap"><Link to="/customer-order/production-details" search={{ id: plan.id }} className="m-code">{plan.code}</Link></td>
                      <td className="right num"><b>{fmt(data.qty)}</b>{planOutput(data).made > 0 && <small className="st-dim block whitespace-nowrap">{fmt(planOutput(data).made)} made</small>}</td>
                      <td><Tag tone={data.jobOrder ? 'approved' : 'cancelled'}>{jobWork(plan)}</Tag></td>
                      <td className="whitespace-nowrap">{day(data.startDate)}</td>
                      <td className="whitespace-nowrap">{day(data.endDate ?? null)}</td>
                      <td className="whitespace-nowrap">{day(data.inspectionDate ?? null)}</td>
                      <td className="whitespace-nowrap">{day(data.dispatchDate ?? null)}</td>
                      <td className="whitespace-nowrap">{day(data.dueDate)}{late(plan) && <small className="cpo-due late">Overdue</small>}</td>
                      <td className="whitespace-nowrap"><Tag tone={TONE[data.status]}>{STATUS[data.status]}</Tag>{planOutput(data).waiting > 0 && <small className="cpo-due block">{fmt(planOutput(data).waiting)} in QC</small>}</td>
                      <td className="m-actions"><span className="m-row-actions">{canDispatch && planOutput(data).passed > 0 && data.cpo && toSend.has(`${data.cpo.id}#${data.cpo.key}`)
                        && <Link to="/customer-order/dispatch" search={{ order: data.cpo.id }} className="m-icon-btn" aria-label={`Dispatch ${plan.code}`} title="Dispatch to the customer"><HiOutlineTruck aria-hidden="true" /></Link>}<Link to="/customer-order/production-details" search={{ id: plan.id }} className="m-icon-btn" aria-label={`Open ${plan.code}`} title="Production details"><HiOutlineExternalLink aria-hidden="true" /></Link></span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>}
            {shown.length === 0 && (
              <div className="master-empty cpo-empty">
                <span className="master-icon"><HiOutlineChip aria-hidden="true" /></span>
                <strong>{list.length ? 'Nothing matches these filters' : 'No production plans yet'}</strong>
                <span>{list.length ? 'Clear the search and filters to see every plan.' : 'Use Plan on a line in CPO Pendency to plan its production.'}</span>
                {list.length > 0 && <button type="button" className="m-btn" onClick={() => { setSearch(''); setStatus(''); setFrom(''); setTo(''); }}>Clear filters</button>}
              </div>
            )}
          </div>
          {shown.length > 0 && <div className="master-foot"><span>Showing <strong className="num">{shown.length}</strong> of <strong className="num">{list.length}</strong> productions</span></div>}
          </>
        )}
      </section>
    </div>
  );
}

/** One production plan, as the old Production Details Report: its facts, components, material issued, and Hold / Cancel. */
export function ProductionDetailsPage() {
  const { id } = useSearch({ from: '/customer-order/production-details' });
  const canView = usePermission('production.view');
  const canCreate = usePermission('production.create');
  const qc = useQueryClient();
  const { plans, byId, loading, customer, por, ro, jobWork } = useProduction(canView);
  const canStock = usePermission('stock.view');
  // The same figures as the Stock Register's Allocated: what this plan holds for the SFGs inside it.
  const register = useQuery({ queryKey: ['stock', 'register'], queryFn: api.stockRegister, enabled: canStock && canView });
  const [asking, setAsking] = useState<'hold' | 'resume' | 'cancel' | null>(null);
  const change = useMutation({
    mutationFn: (status: PlanStatus) => api.planStatus(id, status),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['production'] }); void qc.invalidateQueries({ queryKey: ['cpo'] }); setAsking(null); },
  });
  if (!canView) return <NoAccess page="Production List" />;
  if (loading) return <div className="p-5"><Skeleton className="h-40 w-full" /></div>;
  const plan = plans.data?.find(entry => entry.id === id);
  if (!plan) return <div className="p-6"><Callout tone="warn" title="That production plan was not found">{plans.error ? errorText(plans.error) : 'Open it again from the Production List.'}</Callout></div>;

  const { data } = plan;
  const item = byId.get(data.itemId);
  const lines = planLines(data);
  const output = planOutput(data);
  const total = (key: 'issued' | 'returned') => round(lines.reduce((sum, line) => sum + line[key], 0));
  const outside = data.jobOrder?.type === 'jobwork';
  const onFloor = lines.some(line => line.balance > 0);
  const history = data.issues.flatMap(issue => issue.lines.map(line => ({ issue, line }))).reverse();
  const inside = new Map((register.data?.alloc ?? []).filter(entry => entry.plan === plan.code && entry.inside > 0).map(entry => [entry.itemId, entry.inside]));
  // Material that is only inside the SFGs gets its own row.
  const rows = [...lines, ...[...inside.keys()].filter(itemId => !lines.some(line => line.itemId === itemId)).map(itemId => ({ itemId, required: 0, issued: 0, pending: 0, balance: 0 }))];
  const issueStatus = !history.length ? 'Pending' : lines.some(line => line.pending > 0) ? 'Partial' : 'Completed';
  const fact = (label: string, value: ReactNode) => <div><dt>{label}</dt><dd>{value || '—'}</dd></div>;
  const itemCell = (itemId: string) => { const part = byId.get(itemId); return <td className="wrap"><span className="cpo-item">{part && <span className="m-code">{part.code}</span>}<span>{nameOf(part)}</span></span></td>; };
  const close = () => { setAsking(null); change.reset(); };

  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineChip} title={`Production Details #${plan.code}`}>
        <Tag tone={TONE[data.status]}>{STATUS[data.status]}</Tag>
        {canCreate && isOpen(plan) && <>
          {data.status === 'hold'
            ? <button type="button" className="m-btn" onClick={() => setAsking('resume')}><HiOutlinePlay aria-hidden="true" />Resume</button>
            : <button type="button" className="m-btn" onClick={() => setAsking('hold')}><HiOutlinePause aria-hidden="true" />Hold</button>}
          <button type="button" className="m-btn" disabled={onFloor || output.made > 0} title={output.made > 0 ? 'Some of it is already made. Record the last batch to close the plan.' : onFloor ? 'Material is still issued to this plan, so it cannot be cancelled.' : undefined} onClick={() => setAsking('cancel')}><HiOutlineBan aria-hidden="true" />Cancel</button>
        </>}
        <Link to="/customer-order/production" className="m-btn"><HiOutlineArrowLeft aria-hidden="true" />Back to List</Link>
      </InvHero>
      <dl className="st-cards kpis prod-kpis">
        <Kpi label="Target qty" value={data.qty} format={fmt} foot="Planned production" icon={HiOutlineCube} />
        <Kpi label="Material issued" tone="ok" value={outside ? 0 : total('issued')} format={fmt} foot="Issued in-house" icon={HiOutlineLogout} />
        <Kpi label="Job work issued" value={outside ? total('issued') : 0} format={fmt} foot="Sent to the job worker" icon={HiOutlineUserGroup} />
        <Kpi label="Material returned" tone="hold" value={total('returned')} format={fmt} foot="Back in the store" icon={HiOutlineReply} />
        <Kpi label="Produced qty" tone="ok" value={output.made} format={fmt} foot="Total items produced" icon={HiOutlineCheckCircle} />
        <Kpi label="Passed QC" tone="ok" value={output.passed} format={fmt} foot={output.rejected ? `${fmt(output.rejected)} rejected` : 'Into stock'} icon={HiOutlineBadgeCheck} />
        <Kpi label="Waiting for QC" tone="hold" value={output.waiting} format={fmt} foot="Still to be checked" icon={HiOutlineClock} />
      </dl>
      <div className="cpo-detail-in">
        <section className="cpo-panel cpo-side">
          <header><HiOutlineInformationCircle aria-hidden="true" /><h4>Production plan</h4></header>
          <dl className="cpo-facts">
            {fact('POR No.', data.cpo && <><OrderLink id={data.cpo.id} code={por(plan)} />{ro(plan) && ` / ${ro(plan)}`}</>)}{fact('Customer', customer(plan))}{fact('Customer PO', data.customerPo)}
            {fact('Item', item?.code)}{fact('Item name', nameOf(item))}{fact('Type', data.itemKind.toUpperCase())}
            {fact('Job order', data.jobOrder?.code)}{fact('Job work', jobWork(plan))}
            {fact('Start Date', day(data.startDate))}{fact('End Date', day(data.endDate ?? null))}{fact('Insp. Date', day(data.inspectionDate ?? null))}{fact('Disp. Date', day(data.dispatchDate ?? null))}{fact('Exp. Delivery', day(data.dueDate))}
            {data.completedAt && fact('Completed', stamp(data.completedAt))}{fact('Created', stamp(plan.createdAt))}
          </dl>
        </section>
        <div className="cpo-main">
          <BatchesPanel plan={plan} byId={byId} />
          <section className="cpo-panel">
            <header><HiOutlineCube aria-hidden="true" /><h4>Components required<span className="m-count">{rows.length}</span></h4>
              <button type="button" className="plan-i" aria-label="About Required Qty" title={'Required Qty is everything this plan needs: the parts on its own list and the material to make the SFGs inside it.\n\nThe small line under a number shows the split. SFGs that are in stock, on order or have their own plan are not counted again.'}>i</button></header>
            <div className="master-scroll prod-scroll">
              <table className="m-table cpo-inner">
                <thead><tr>{mTh('Item')}{mTh('Type')}{mTh('Required Qty', 'right')}{mTh('Issued Qty', 'right')}{mTh('Pending Qty', 'right')}{mTh('Floor Qty', 'right')}{mTh('UOM')}</tr></thead>
                <tbody>{rows.map(line => { const part = byId.get(line.itemId); const within = inside.get(line.itemId) ?? 0; return (
                  <tr key={line.itemId}>
                    {itemCell(line.itemId)}<td><span className="m-chip">{part?.kind.toUpperCase() ?? '—'}</span></td>
                    <td className="right num"><b>{round(line.required + within).toFixed(4)}</b>{within > 0 && <small className="prod-inside">{fmt(line.required)} here + {fmt(within)} in SFGs</small>}</td><td className="right num">{fmt(line.issued)}</td><td className="right num">{fmt(round(line.pending + within))}</td><td className="right num">{fmt(line.balance)}</td>
                    <td>{part ? uomOf(part) : '—'}</td>
                  </tr>
                ); })}</tbody>
              </table>
            </div>
          </section>
          <section className="cpo-panel">
            <header><HiOutlineDocumentText aria-hidden="true" /><h4>Material issue <Link to="/inventory/issue" className="m-code" title="Open Material Issue">{data.issueCode}</Link></h4>
              <Tag tone={issueStatus === 'Completed' ? 'completed' : issueStatus === 'Partial' ? 'partial' : 'pending'}>{issueStatus}</Tag></header>
            {history.length === 0 ? <p className="st-empty">No material has been issued to this plan yet.</p> : (
              <div className="master-scroll prod-scroll">
                <table className="m-table cpo-inner">
                  <thead><tr>{mTh('Item')}{mTh('Issued Qty', 'right')}{mTh('UOM')}{mTh('Issued At')}{mTh('Issued By')}{mTh('Remarks')}</tr></thead>
                  <tbody>{history.map(({ issue, line }, index) => { const part = byId.get(line.itemId); return (
                    <tr key={index}>
                      {itemCell(line.itemId)}<td className="right num"><b>{fmt(line.qty)}</b></td><td>{part ? uomOf(part) : '—'}</td>
                      <td className="whitespace-nowrap">{stamp(issue.at)}</td><td>{issue.by}</td><td className="wrap">{issue.note ?? '—'}</td>
                    </tr>
                  ); })}</tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>

      <ConfirmDialog open={asking === 'cancel'} onClose={close} title={`Cancel ${plan.code}?`} confirmLabel="Yes, cancel it" busy={change.isPending} error={change.error ? errorText(change.error) : undefined} onConfirm={() => change.mutate('cancelled')}>
        <p>The plan for <strong>{fmt(data.qty)}</strong> of {nameOf(item)} will be cancelled.{data.cpo && ' Its quantity goes back to pending in CPO Pendency.'}</p>
      </ConfirmDialog>
      <ConfirmDialog open={asking === 'hold' || asking === 'resume'} onClose={close} tone="primary" title={asking === 'resume' ? `Resume ${plan.code}?` : `Put ${plan.code} on hold?`} confirmLabel={asking === 'resume' ? 'Resume' : 'Put on hold'} busy={change.isPending} error={change.error ? errorText(change.error) : undefined}
        onConfirm={() => change.mutate(asking === 'resume' ? (history.length || output.made ? 'progress' : 'pending') : 'hold')}>
        <p>{asking === 'resume' ? 'Material can be issued to it again.' : 'No material can be issued to it until it is resumed.'}</p>
      </ConfirmDialog>
    </div>
  );
}
