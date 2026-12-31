import { useMemo, useState, type ReactNode } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from '@tanstack/react-router';
import {
  HiOutlineArchive, HiOutlineArrowLeft, HiOutlineBadgeCheck, HiOutlineBan, HiOutlineChip, HiOutlineClipboardList, HiOutlineClock, HiOutlineCog, HiOutlineCube, HiOutlineCurrencyRupee,
  HiOutlineDocumentAdd, HiOutlineInformationCircle, HiOutlineLockClosed, HiOutlineLockOpen, HiOutlineLogout, HiOutlineReply, HiOutlineTruck,
} from 'react-icons/hi';
import type { IconType } from 'react-icons';
import { CPO_TYPE_LABEL, DISPATCH_MODE_LABEL, PLAN_STATUS_LABEL, planOutput, round, type CpoDoc, type CustomerReturnDoc, type DispatchDoc, type InventoryDoc, type MasterRecord, type PendencyRow, type PlanData } from '@meltek/schema';
import { api } from '../shared/api';
import { usePermission } from '../auth/session';
import { Callout, Skeleton } from '../shared/primitives';
import { returnQty } from './CustomerReturns';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { CancelDoc, InvHero, Kpi, NoAccess, Tag, day, errorText, fmt, mTh, money, nameOf, stamp, text } from './common';

type Plan = InventoryDoc<PlanData>;
type Tone = 'info' | 'ok' | 'hold' | 'warn';
interface Step { at: string; icon: IconType; tone: Tone; title: string; detail?: string; by: string | null }

/** Everything recorded against the order, newest first. */
function timelineOf(order: CpoDoc, plans: Plan[], dispatches: DispatchDoc[], returns: CustomerReturnDoc[], itemCode: (id: string) => string): Step[] {
  const steps: Step[] = [{ at: order.createdAt, icon: HiOutlineDocumentAdd, tone: 'info', title: 'Order registered', detail: `${CPO_TYPE_LABEL[order.data.type]} ${order.data.poNo}`, by: order.createdBy }];
  for (const set of order.data.allocations ?? []) steps.push({ at: set.at, icon: HiOutlineArchive, tone: 'info', title: `${fmt(set.qty)} set aside from stock`, detail: itemCode(set.itemId), by: set.by });
  for (const { code, data, createdAt, createdBy } of plans) {
    steps.push({ at: createdAt, icon: HiOutlineChip, tone: 'info', title: `${code} planned`, detail: `${fmt(data.qty)} of ${itemCode(data.itemId)}`, by: createdBy });
    if (data.jobOrder) steps.push({ at: data.jobOrder.at, icon: HiOutlineClipboardList, tone: 'info', title: 'Job order created', detail: `${data.jobOrder.code} · ${code}`, by: data.jobOrder.by });
    for (const issue of data.issues) steps.push({ at: issue.at, icon: HiOutlineLogout, tone: 'hold', title: 'Material issued', detail: `${issue.lines.length ? `${issue.lines.length} ${issue.lines.length === 1 ? 'item' : 'items'}` : 'Taken back later'} · ${code}`, by: issue.by });
    for (const fix of data.issues.flatMap(issue => issue.fixes ?? [])) steps.push({ at: fix.at, icon: HiOutlineLogout, tone: 'warn', title: 'Material issue corrected', detail: `${fix.reason} · ${code}`, by: fix.by });
    for (const batch of data.batches ?? []) {
      steps.push({ at: batch.at, icon: HiOutlineCog, tone: 'hold', title: `${fmt(batch.qty)} made`, detail: batch.code, by: batch.by });
      for (const check of batch.checks) {
        steps.push({ at: check.at, icon: HiOutlineBadgeCheck, tone: check.rejected || check.rework ? 'warn' : 'ok', by: check.by, detail: [batch.code, check.reason].filter(Boolean).join(' · '),
          title: [check.passed && `${fmt(check.passed)} passed`, check.rework && `${fmt(check.rework)} for rework`, check.rejected && `${fmt(check.rejected)} rejected`].filter(Boolean).join(', ') });
      }
    }
    if (data.completedAt) steps.push({ at: data.completedAt, icon: HiOutlineBadgeCheck, tone: 'ok', title: `${code} completed`, detail: `${fmt(data.produced ?? 0)} made`, by: null });
  }
  for (const { code, data, createdAt, createdBy } of dispatches) {
    steps.push({ at: createdAt, icon: HiOutlineTruck, tone: 'ok', title: `${fmt(round(data.lines.reduce((sum, line) => sum + line.qty, 0)))} dispatched`, detail: [code, data.invoiceNo && `Invoice ${data.invoiceNo}`].filter(Boolean).join(' · '), by: createdBy });
    if (data.cancelled) steps.push({ at: data.cancelled.at, icon: HiOutlineBan, tone: 'warn', title: `${code} cancelled`, detail: data.cancelled.reason, by: data.cancelled.by });
  }
  for (const entry of returns) {
    steps.push({ at: entry.createdAt, icon: HiOutlineReply, tone: 'warn', title: `${fmt(round(returnQty(entry, 'good') + returnQty(entry, 'rejected')))} came back`, by: entry.createdBy,
      detail: `${entry.code} · ${entry.data.dispatchCode} · ${entry.data.replace ? 'To replace' : 'Credit'} · ${entry.data.reason}` });
    if (entry.data.cancelled) steps.push({ at: entry.data.cancelled.at, icon: HiOutlineBan, tone: 'warn', title: `${entry.code} cancelled`, detail: entry.data.cancelled.reason, by: entry.data.cancelled.by });
  }
  for (const entry of order.data.closed ?? []) {
    steps.push({ at: entry.at, icon: HiOutlineLockClosed, tone: 'warn', title: `${fmt(entry.qty)} short closed`, detail: `${itemCode(entry.itemId)} · ${entry.reason}`, by: entry.by });
    if (entry.reopened) steps.push({ at: entry.reopened.at, icon: HiOutlineLockOpen, tone: 'info', title: `${fmt(entry.qty)} reopened`, detail: itemCode(entry.itemId), by: entry.reopened.by });
  }
  // A batch and the plan it closes share one moment; the later step is on top.
  return steps.map((step, i) => ({ step, i })).sort((a, b) => b.step.at.localeCompare(a.step.at) || b.i - a.i).map(({ step }) => step);
}

/** Short close: tick the items the customer will not take the rest of, and say why. */
function CloseLines({ order, rows, label, onClose }: { order: CpoDoc; rows: PendencyRow[]; label: (row: PendencyRow) => string; onClose: () => void }) {
  const [keys, setKeys] = useState(() => rows.map(row => row.key));
  const making = round(rows.filter(row => keys.includes(row.key)).reduce((sum, row) => sum + row.inProd, 0));
  return (
    <CancelDoc title={`Short close ${order.code}?`} confirmLabel="Short close" save={reason => api.closeCpo(order.id, { keys, reason })} onClose={onClose}>
      <p>What is left of the ticked items will not be sent. It is no longer pending, and stock held for it is free again. You can reopen an item later.</p>
      <div className="close-lines">{rows.map(row => (
        <label key={row.key}><input type="checkbox" checked={keys.includes(row.key)} onChange={event => setKeys(event.target.checked ? [...keys, row.key] : keys.filter(key => key !== row.key))} />
          <span>{label(row)}</span><b className="num">{fmt(round(row.schedule - row.delivered))} left</b></label>
      ))}</div>
      {making > 0 && <p className="disp-short"><HiOutlineCog aria-hidden="true" /><span><b>{fmt(making)}</b> is still in production for these items. Its plans go on; cancel them in Production Details if they are not needed.</span></p>}
    </CancelDoc>
  );
}

/** One customer order from start to finish: its items, production, dispatches and what happened when. */
export function OrderPage() {
  const { id } = useSearch({ from: '/customer-order/order' });
  const canView = usePermission('cpo.view');
  const canPlan = usePermission('production.create');
  const canDispatch = usePermission('cpo.dispatch');
  const seesPlans = usePermission('production.view');
  const canEdit = usePermission('cpo.edit');
  const qc = useQueryClient();
  const [closing, setClosing] = useState(false);
  const [reopening, setReopening] = useState<PendencyRow | null>(null);
  const reopen = useMutation({ mutationFn: () => api.reopenCpo(id, reopening!.key), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cpo'] }); setReopening(null); } });
  const orders = useQuery({ queryKey: ['cpo'], queryFn: api.cpos, enabled: canView });
  const pendency = useQuery({ queryKey: ['cpo', 'pendency'], queryFn: api.cpoPendency, enabled: canView });
  const dispatches = useQuery({ queryKey: ['cpo', 'dispatch'], queryFn: api.dispatches, enabled: canView });
  const returns = useQuery({ queryKey: ['cpo', 'returns'], queryFn: api.customerReturns, enabled: canView });
  const plans = useQuery({ queryKey: ['production', 'plans'], queryFn: api.plans, enabled: canView && seesPlans });
  const masters = useQueries({ queries: (['fg', 'sfg', 'customer'] as const).map(kind => ({ queryKey: ['master', kind], queryFn: () => api.listMaster(kind), enabled: canView })) });
  const byId = useMemo(() => new Map<string, MasterRecord>(masters.flatMap(query => query.data ?? []).map(record => [record.id, record])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    masters.map(query => query.data));
  if (!canView) return <NoAccess page="Customer order" />;
  const all = [orders, pendency, dispatches, returns, plans, ...masters];
  if (all.some(query => query.isLoading)) return <div className="p-5"><Skeleton className="h-40 w-full" /></div>;
  const failed = all.find(query => query.error);
  const order = orders.data?.find(entry => entry.id === id);
  if (failed || !order) return <div className="p-6"><Callout tone="warn" title={failed ? 'The order did not load' : 'That customer order was not found'}>{failed ? errorText(failed.error) : 'Open it again from CPO Registration.'}</Callout></div>;

  const { data } = order;
  const rows = (pendency.data ?? []).filter(row => row.cpoId === id);
  const ownPlans = (plans.data ?? []).filter(plan => plan.data.cpo?.id === id);
  const sent = (dispatches.data ?? []).filter(dispatch => dispatch.data.cpoId === id);
  const total = (key: 'schedule' | 'delivered' | 'inProd' | 'allocated' | 'pending' | 'ready' | 'closed') => round(rows.reduce((sum, row) => sum + (row[key] ?? 0), 0));
  const left = round(total('schedule') - total('delivered'));
  const code = (itemId: string) => byId.get(itemId)?.code ?? 'item';
  const ro = rows.some(row => row.roNo);
  const valueSent = sent.filter(entry => !entry.data.cancelled).reduce((sum, entry) => sum + entry.data.lines.reduce((part, line) => part + line.qty * line.rate, 0), 0);
  const closed = total('closed');
  const open = rows.filter(row => row.schedule > row.delivered);
  const steps = timelineOf(order, ownPlans, sent, (returns.data ?? []).filter(entry => entry.data.cpoId === id), code);
  const fact = (label: string, value: ReactNode) => <div><dt>{label}</dt><dd>{value || '—'}</dd></div>;
  const itemCell = (itemId: string) => <td className="wrap"><span className="cpo-item"><span className="m-code">{code(itemId)}</span><span>{nameOf(byId.get(itemId))}</span></span></td>;

  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineClipboardList} title={`Customer Order #${order.code}`}>
        <Tag tone={rows.length > 0 && left <= 0 ? 'completed' : 'pending'}>{!rows.length ? 'No schedule yet' : left <= 0 ? (closed > 0 ? 'Short Closed' : 'Fully Dispatched') : `${fmt(left)} to send`}</Tag>
        {canDispatch && left > 0 && <Link to="/customer-order/dispatch" search={{ order: id }} className="m-btn primary"><HiOutlineTruck aria-hidden="true" />Dispatch</Link>}
        {canEdit && open.length > 0 && <button type="button" className="m-btn" title="The customer will not take the rest" onClick={() => setClosing(true)}><HiOutlineLockClosed aria-hidden="true" />Short close</button>}
        <Link to="/customer-order" className="m-btn"><HiOutlineArrowLeft aria-hidden="true" />All orders</Link>
      </InvHero>
      <dl className="st-cards kpis">
        <Kpi label="Ordered" value={round(total('schedule') + closed)} format={fmt} foot={closed > 0 ? `${fmt(closed)} short closed` : 'Schedule quantity'} icon={HiOutlineCube} />
        <Kpi label="Delivered" tone="ok" value={total('delivered')} format={fmt} foot="Already dispatched" icon={HiOutlineTruck} />
        <Kpi label="Ready to send" tone="ok" value={total('ready')} format={fmt} foot="Stock is there today" icon={HiOutlineBadgeCheck} />
        <Kpi label="In production" tone="hold" value={total('inProd')} format={fmt} foot="On open plans" icon={HiOutlineCog} />
        <Kpi label="Allocated" value={total('allocated')} format={fmt} foot="Set aside or made" icon={HiOutlineArchive} />
        <Kpi label="Pending" tone="warn" value={total('pending')} format={fmt} foot="Still to be planned" icon={HiOutlineClock} />
        <Kpi label="Order value" value={data.value} format={money} foot="Basic amount" icon={HiOutlineCurrencyRupee} />
        <Kpi label="Value sent" tone="ok" value={valueSent} format={money} foot="Basic amount sent" icon={HiOutlineCurrencyRupee} />
      </dl>
      <div className="cpo-detail-in order-page">
        <div className="cpo-main">
          <section className="cpo-panel">
            <header><HiOutlineInformationCircle aria-hidden="true" /><h4>Order details</h4></header>
            <dl className="cpo-facts">
              {fact('Customer', text(byId.get(data.customerId)?.data.name))}{fact('PO/RC No.', data.poNo)}{fact('PO Date', day(data.poDate))}{fact('PO Type', CPO_TYPE_LABEL[data.type])}
              {data.rcValidity && fact('RC Validity', day(data.rcValidity))}{fact('Company', data.company)}{fact('Enquiry Reg. No', data.enquiryNo)}{fact('Warranty', `${data.warrantyMonths} months`)}{fact('Remarks', data.remarks)}
            </dl>
          </section>
          <section className="cpo-panel">
            <header><HiOutlineClock aria-hidden="true" /><h4>Timeline<span className="m-count">{steps.length}</span></h4></header>
            <ol className="order-line">{steps.map((step, i) => (
              <li key={i} data-tone={step.tone} style={{ '--i': Math.min(i, 14) } as React.CSSProperties}>
                <span><step.icon aria-hidden="true" /></span>
                <div><b>{step.title}</b>{step.detail && <p>{step.detail}</p>}<small>{stamp(step.at)}{step.by && <> · {step.by}</>}</small></div>
              </li>
            ))}</ol>
          </section>
        </div>
        <div className="cpo-main">
          <section className="cpo-panel">
            <header><HiOutlineCube aria-hidden="true" /><h4>Items<span className="m-count">{rows.length}</span></h4></header>
            {rows.length === 0 ? <p className="st-empty">No release order on this rate contract yet. Add it from Edit in CPO Registration.</p> : (
              <div className="master-scroll">
                <table className="m-table cpo-inner">
                  <thead><tr>{ro && mTh('RO No.')}{mTh('Item')}{mTh('Last Del. Date')}{mTh('Schedule', 'right')}{closed > 0 && mTh('Short Closed', 'right')}{mTh('Delivered', 'right')}{mTh('Ready', 'right')}{mTh('In Prod.', 'right')}{mTh('Allocated', 'right')}{mTh('Pending', 'right')}{canPlan && mTh('Action', 'm-actions')}</tr></thead>
                  <tbody>{rows.map(row => (
                    <tr key={row.key}>
                      {ro && <td className="whitespace-nowrap">{row.roNo}</td>}{itemCell(row.itemId)}<td className="whitespace-nowrap">{day(row.lastDelDate)}</td>
                      <td className="right num"><b>{fmt(round(row.schedule + row.closed))}</b></td>{closed > 0 && <td className="right num whitespace-nowrap">{fmt(row.closed)}{canEdit && row.closed > 0 && <button type="button" className="m-icon-btn" title="Reopen: make it pending again" aria-label={`Reopen ${code(row.itemId)}`} onClick={() => { reopen.reset(); setReopening(row); }}><HiOutlineLockOpen aria-hidden="true" /></button>}</td>}<td className="right num st-pos">{fmt(row.delivered)}</td><td className="right num">{fmt(row.ready ?? 0)}</td><td className="right num">{fmt(row.inProd)}</td><td className="right num">{fmt(row.allocated)}</td>
                      <td className={`right num ${row.pending ? 'st-neg' : 'st-zero'}`}><b>{fmt(row.pending)}</b></td>
                      {canPlan && <td className="m-actions">{row.pending > 0 && <Link to="/customer-order/plan" search={{ cpo: row.cpoId, key: row.key }} className="ux-tool cpo-plan" aria-label={`Plan production of ${code(row.itemId)}`}><HiOutlineChip aria-hidden="true" />Plan</Link>}</td>}
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>
          {seesPlans && <section className="cpo-panel">
            <header><HiOutlineChip aria-hidden="true" /><h4>Production<span className="m-count">{ownPlans.length}</span></h4></header>
            {ownPlans.length === 0 ? <p className="st-empty">Nothing is planned for this order yet.</p> : (
              <div className="master-scroll">
                <table className="m-table cpo-inner">
                  <thead><tr>{mTh('Prod. ID')}{mTh('Item')}{mTh('Planned', 'right')}{mTh('Made', 'right')}{mTh('In QC', 'right')}{mTh('Passed', 'right')}{mTh('Job Order')}{mTh('Material')}{mTh('Exp. Delivery')}{mTh('Status')}</tr></thead>
                  <tbody>{ownPlans.map(({ id: planId, code: planCode, data: plan }) => {
                    const output = planOutput(plan);
                    const issues = plan.issues.filter(issue => issue.lines.length).length;
                    return (
                      <tr key={planId}>
                        <td className="whitespace-nowrap"><Link to="/customer-order/production-details" search={{ id: planId }} className="m-code">{planCode}</Link></td>{itemCell(plan.itemId)}
                        <td className="right num"><b>{fmt(plan.qty)}</b></td><td className="right num">{fmt(output.made)}</td><td className="right num">{fmt(output.waiting)}</td><td className="right num st-pos">{fmt(output.passed)}</td>
                        <td className="whitespace-nowrap">{plan.jobOrder?.code ?? 'Not created'}</td><td>{issues ? `${issues} ${issues === 1 ? 'issue' : 'issues'}` : 'Not issued'}</td><td className="whitespace-nowrap">{day(plan.dueDate)}</td>
                        <td><Tag tone={{ pending: 'pending', progress: 'partial', hold: 'scrap', cancelled: 'cancelled', completed: 'completed' }[plan.status]}>{plan.status === 'pending' ? 'Planned' : PLAN_STATUS_LABEL[plan.status]}</Tag></td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
            )}
          </section>}
          <section className="cpo-panel">
            <header><HiOutlineTruck aria-hidden="true" /><h4>Dispatches<span className="m-count">{sent.length}</span></h4></header>
            {sent.length === 0 ? <p className="st-empty">Nothing has been sent yet.</p> : (
              <div className="master-scroll">
                <table className="m-table cpo-inner">
                  <thead><tr>{mTh('Dispatch No.')}{mTh('Date')}{mTh('Items')}{mTh('Qty', 'right')}{mTh('Invoice No.')}{mTh('Mode')}{mTh('Vehicle')}{mTh('Status')}</tr></thead>
                  <tbody>{sent.map(dispatch => (
                    <tr key={dispatch.id}>
                      <td className="whitespace-nowrap"><span className="m-code">{dispatch.code}</span></td><td className="whitespace-nowrap">{day(dispatch.data.date)}</td>
                      <td className="wrap">{[...new Set(dispatch.data.lines.map(line => code(line.itemId)))].join(', ')}</td><td className="right num"><b>{fmt(round(dispatch.data.lines.reduce((sum, line) => sum + line.qty, 0)))}</b></td>
                      <td>{dispatch.data.invoiceNo || '—'}</td><td>{dispatch.data.mode ? DISPATCH_MODE_LABEL[dispatch.data.mode] : '—'}</td><td>{dispatch.data.vehicle || '—'}</td>
                      <td><Tag tone={dispatch.data.cancelled ? 'cancelled' : 'completed'}>{dispatch.data.cancelled ? 'Cancelled' : 'Dispatched'}</Tag></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
      {closing && <CloseLines order={order} rows={open} label={row => `${row.roNo ? `${row.roNo} · ` : ''}${code(row.itemId)} ${nameOf(byId.get(row.itemId))}`} onClose={() => setClosing(false)} />}
      <ConfirmDialog open={Boolean(reopening)} onClose={() => setReopening(null)} tone="primary" title={`Reopen ${reopening ? code(reopening.itemId) : ''}?`} confirmLabel="Reopen" busy={reopen.isPending}
        error={reopen.error ? errorText(reopen.error) : null} onConfirm={() => reopen.mutate()}>
        <p><strong>{fmt(reopening?.closed ?? 0)}</strong> is pending on the order again.</p>
      </ConfirmDialog>
    </div>
  );
}
