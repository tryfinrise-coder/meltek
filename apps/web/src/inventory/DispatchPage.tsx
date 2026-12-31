import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { IconType } from 'react-icons';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  HiOutlineCalendar, HiOutlineCheckCircle, HiOutlineChevronRight, HiOutlineClock, HiOutlineCube, HiOutlineCurrencyRupee, HiOutlineDownload, HiOutlineExclamation,
  HiOutlineInbox, HiOutlineInformationCircle, HiOutlinePrinter, HiOutlineReply, HiOutlineSearch, HiOutlineShoppingCart, HiOutlineTruck, HiX,
} from 'react-icons/hi';
import { DISPATCH_MODES, DISPATCH_MODE_LABEL, cpoSchedule, returnedOf, round, type CpoDoc, type CustomerReturnDoc, type DispatchDoc, type DispatchDto, type MasterRecord, type PendencyRow } from '@meltek/schema';
import { api } from '../shared/api';
import { DateInput } from '../shared/DateInput';
import { usePermission } from '../auth/session';
import { saveWorkbook } from '../shared/xlsxWriter';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { SearchSelect } from '../master/SearchSelect';
import { Rise } from '../master/ImportDialog';
import { Button, Callout, Skeleton } from '../shared/primitives';
import { useKept } from '../shared/useKept';
import { ChallanSheet, locationText, registeredText } from './ChallanSheet';
import { ReturnForm, ReturnsTable, returnQty } from './CustomerReturns';
import { CancelDoc, HeadTools, InvHero, Kpi, NoAccess, OrderLink, Tag, day, errorText, fmt, mTh, money, nameOf, stamp, text, today } from './common';

const rupees = (value: number) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const valueOf = (dispatch: DispatchDoc) => dispatch.data.lines.reduce((sum, line) => sum + line.qty * line.rate, 0);
const qtyOf = (dispatch: DispatchDoc) => dispatch.data.lines.reduce((sum, line) => sum + line.qty, 0);
const left = (row: PendencyRow) => Math.max(0, round(row.schedule - row.delivered));
type Status = 'pending' | 'done';
const ready = (row: PendencyRow) => row.ready ?? 0;

/** Customer Order → Dispatch Order, as in the old system: orders with goods sent, their dispatches, and the New Dispatch form. */
export function DispatchPage() {
  const canView = usePermission('cpo.view');
  const canDispatch = usePermission('cpo.dispatch');
  const { order: asked } = useSearch({ from: '/customer-order/dispatch' });
  const navigate = useNavigate();
  const dispatches = useQuery({ queryKey: ['cpo', 'dispatch'], queryFn: api.dispatches, enabled: canView });
  const returns = useQuery({ queryKey: ['cpo', 'returns'], queryFn: api.customerReturns, enabled: canView });
  const orders = useQuery({ queryKey: ['cpo'], queryFn: api.cpos, enabled: canView });
  const rows = useQuery({ queryKey: ['cpo', 'pendency'], queryFn: api.cpoPendency, enabled: canView });
  const masters = useQueries({ queries: (['fg', 'sfg', 'customer', 'vertical'] as const).map(kind => ({ queryKey: ['master', kind], queryFn: () => api.listMaster(kind), enabled: canView })) });
  const byId = useMemo(() => new Map(masters.flatMap(query => query.data ?? []).map(record => [record.id, record])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    masters.map(query => query.data));
  const [search, setSearch] = useKept('search', '');
  const [status, setStatus] = useKept<Status | 'ready' | 'returns' | ''>('status', '');
  const [open, setOpen] = useState<string | null>(null);
  // The order to start the form with; '' = none chosen yet, null = closed.
  const [creating, setCreating] = useState<string | null>(asked || null);
  const [printing, setPrinting] = useState<{ dispatch: DispatchDoc; order: CpoDoc } | null>(null);
  const [cancelling, setCancelling] = useState<DispatchDoc | null>(null);
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState<{ dispatch: DispatchDoc; order: CpoDoc } | null>(null);
  const [undoing, setUndoing] = useState<CustomerReturnDoc | null>(null);
  const qc = useQueryClient();
  const cancel = useMutation({
    mutationFn: () => api.cancelDispatch(cancelling!.id, reason),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cpo'] }); void qc.invalidateQueries({ queryKey: ['stock'] }); setCancelling(null); },
  });
  if (!canView) return <NoAccess page="Dispatch Order" />;

  const linesOf = new Map<string, PendencyRow[]>();
  for (const row of rows.data ?? []) linesOf.set(row.cpoId, [...(linesOf.get(row.cpoId) ?? []), row]);
  const sentOf = new Map<string, DispatchDoc[]>();
  for (const dispatch of dispatches.data ?? []) sentOf.set(dispatch.data.cpoId, [...(sentOf.get(dispatch.data.cpoId) ?? []), dispatch]);
  const customer = (order: CpoDoc) => text(byId.get(order.data.customerId)?.data.name) || '—';
  // The latest dispatch first, as in the old list.
  const list = (orders.data ?? []).filter(order => sentOf.has(order.id)).map(order => {
    const lines = linesOf.get(order.id) ?? [];
    const sent = sentOf.get(order.id)!;
    const live = sent.filter(dispatch => !dispatch.data.cancelled);
    return { order, sent, live, lines, status: (lines.some(row => left(row) > 0) ? 'pending' : 'done') as Status,
      items: new Set(live.flatMap(dispatch => dispatch.data.lines.map(line => line.itemId))).size,
      schedule: round(lines.reduce((sum, row) => sum + row.schedule, 0)), delivered: round(lines.reduce((sum, row) => sum + row.delivered, 0)) };
  }).sort((a, b) => b.sent[0]!.createdAt.localeCompare(a.sent[0]!.createdAt));
  const needle = search.trim().toLowerCase();
  const found = list.filter(({ order, sent }) => !needle
    || `${order.code} ${order.data.poNo} ${customer(order)} ${sent.map(({ code, data }) => `${code} ${data.vehicle ?? ''} ${data.invoiceNo ?? ''}`).join(' ')}`.toLowerCase().includes(needle));
  const shown = found.filter(entry => !status || status === 'returns' || entry.status === status);
  // Order lines whose goods are in stock today, earliest delivery first; also of orders with nothing sent yet.
  const readyRows = (rows.data ?? []).filter(row => ready(row) > 0 && (!needle || `${row.code} ${row.poNo} ${text(byId.get(row.customerId)?.data.name)} ${byId.get(row.itemId)?.code ?? ''} ${nameOf(byId.get(row.itemId))}`.toLowerCase().includes(needle)));
  const orderById = new Map((orders.data ?? []).map(order => [order.id, order]));
  const returnRows = (returns.data ?? []).filter(({ code, data }) => { const order = orderById.get(data.cpoId); return !needle
    || `${code} ${data.dispatchCode} ${data.noteNo ?? ''} ${order ? `${order.code} ${order.data.poNo} ${customer(order)}` : ''} ${data.lines.map(line => `${byId.get(line.itemId)?.code ?? ''} ${nameOf(byId.get(line.itemId))}`).join(' ')}`.toLowerCase().includes(needle); });
  const count = (which: Status) => found.filter(entry => entry.status === which).length;
  // Cancelled ones stay in the list but count nowhere.
  const all = (dispatches.data ?? []).filter(dispatch => !dispatch.data.cancelled);
  const thisMonth = all.filter(dispatch => dispatch.data.date.slice(0, 7) === today().slice(0, 7));
  const waiting = (orders.data ?? []).filter(order => !sentOf.has(order.id) && (linesOf.get(order.id) ?? []).some(row => left(row) > 0)).length;
  const loading = dispatches.isLoading || returns.isLoading || orders.isLoading || rows.isLoading;
  const error = dispatches.error ?? returns.error ?? orders.error ?? rows.error;

  const exportExcel = () => saveWorkbook(`Meltek_dispatch_orders_${today()}.xlsx`, [{
    name: 'Dispatch orders',
    columns: [{ header: '#', kind: 'number', width: 6 }, { header: 'Dispatch Order No.', width: 18 }, { header: 'Status', width: 12 }, { header: 'Dispatch Date', width: 14 }, { header: 'POR No.', width: 12 }, { header: 'RO No.', width: 14 }, { header: 'Customer Name', width: 36 },
      { header: 'Invoice No.', width: 18 }, { header: 'Mode', width: 16 }, { header: 'Vehicle', width: 16 }, { header: 'Driver', width: 18 }, { header: 'Item Code', width: 12 }, { header: 'Item Name', width: 50 },
      { header: 'Dispatch Qty', kind: 'number', width: 12 }, { header: 'Rate/Unit', kind: 'number', width: 12 }, { header: 'Total Value', kind: 'number', width: 14 }, { header: 'Remarks', width: 30 }, { header: 'Created At', width: 22 }, { header: 'Created By', width: 26 }, { header: 'Cancel Reason', width: 30 }],
    rows: shown.flatMap(({ order, sent }) => sent.flatMap(dispatch => dispatch.data.lines.map(line => ({ order, dispatch, line })))).map(({ order, dispatch: { code, data, createdAt, createdBy }, line }, i) => [
      i + 1, code, data.cancelled ? 'Cancelled' : 'Dispatched', day(data.date), order.code, line.key.slice(0, line.key.lastIndexOf('|')), customer(order), data.invoiceNo ?? '', data.mode ? DISPATCH_MODE_LABEL[data.mode] : '', data.vehicle ?? '', data.driver ?? '',
      byId.get(line.itemId)?.code ?? '', nameOf(byId.get(line.itemId)), line.qty, line.rate, round(line.qty * line.rate), data.remarks ?? '', stamp(createdAt), createdBy ?? '', data.cancelled?.reason ?? '']),
  }, {
    name: 'Customer returns',
    columns: [{ header: '#', kind: 'number', width: 6 }, { header: 'Return No.', width: 16 }, { header: 'Status', width: 12 }, { header: 'Date', width: 14 }, { header: 'POR No.', width: 12 }, { header: 'Customer Name', width: 36 }, { header: 'Dispatch Order No.', width: 18 }, { header: 'Customer Note No.', width: 18 },
      { header: 'Item Code', width: 12 }, { header: 'Item Name', width: 50 }, { header: 'To Stock', kind: 'number', width: 12 }, { header: 'Rejected', kind: 'number', width: 12 }, { header: 'Rate/Unit', kind: 'number', width: 12 }, { header: 'Customer Gets', width: 14 }, { header: 'Reason', width: 36 }, { header: 'Created By', width: 26 }],
    rows: returnRows.flatMap(entry => entry.data.lines.map(line => ({ entry, line }))).map(({ entry: { code, data, createdBy }, line }, i) => { const order = orderById.get(data.cpoId); return [
      i + 1, code, data.cancelled ? 'Cancelled' : 'Received', day(data.date), order?.code ?? '', order ? customer(order) : '', data.dispatchCode, data.noteNo ?? '', byId.get(line.itemId)?.code ?? '', nameOf(byId.get(line.itemId)), line.good, line.rejected, line.rate, data.replace ? 'Replacement' : 'Credit', data.reason, createdBy ?? '']; }),
  }]);

  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineTruck} title="Dispatch Orders" count={list.length} />
      <dl className="st-cards kpis">
        <Kpi label="Total PORs" value={list.length} foot="With a dispatch" icon={HiOutlineShoppingCart} />
        <Kpi label="Dispatches" value={all.length} foot="Deliveries sent" icon={HiOutlineTruck} />
        <Kpi label="Qty sent" tone="hold" value={round(all.reduce((sum, dispatch) => sum + qtyOf(dispatch), 0))} format={fmt} foot="Total pieces" icon={HiOutlineCube} />
        <Kpi label="Fully sent" tone="ok" value={list.filter(entry => entry.status === 'done').length} foot="Completed orders" icon={HiOutlineCheckCircle} />
        <Kpi label="Pending PORs" tone="warn" value={list.filter(entry => entry.status === 'pending').length} foot="Still to finish" icon={HiOutlineClock} />
        <Kpi label="Not started" tone="hold" value={waiting} foot="Nothing sent yet" icon={HiOutlineInbox} />
        <Kpi label="Value sent" tone="ok" value={all.reduce((sum, dispatch) => sum + valueOf(dispatch), 0)} format={money} foot="Basic amount sent" icon={HiOutlineCurrencyRupee} />
        <Kpi label="This month" value={thisMonth.length} foot={`${money(thisMonth.reduce((sum, dispatch) => sum + valueOf(dispatch), 0))} in value`} icon={HiOutlineCalendar} />
      </dl>
      <section className="master-card cpo-card">
        <HeadTools>
          <label className="ux-search">
            <HiOutlineSearch aria-hidden="true" />
            <input type="search" placeholder="Search by POR No., Customer, Dispatch Order No., Vehicle…" value={search} aria-label="Search dispatch orders" onChange={event => setSearch(event.target.value)} />
          </label>
          <div className="uz-section" role="tablist" aria-label="Status">
            <button type="button" role="tab" aria-selected={status === ''} onClick={() => setStatus('')}>All<span>{found.length}</span></button>
            <button type="button" role="tab" aria-selected={status === 'pending'} onClick={() => setStatus('pending')}>Pending<span>{count('pending')}</span></button>
            <button type="button" role="tab" aria-selected={status === 'done'} onClick={() => setStatus('done')}>Fully Dispatched<span>{count('done')}</span></button>
            <button type="button" role="tab" aria-selected={status === 'ready'} title="Order lines whose goods are in stock" onClick={() => setStatus('ready')}>Ready to send<span>{readyRows.length}</span></button>
            <button type="button" role="tab" aria-selected={status === 'returns'} title="Goods that came back from customers" onClick={() => setStatus('returns')}>Returns<span>{returnRows.length}</span></button>
          </div>
          <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={status === 'ready' || !(status === 'returns' ? returnRows : shown).length}><HiOutlineDownload aria-hidden="true" /></button>
          {canDispatch && <Button variant="primary" onClick={() => setCreating('')}><HiOutlineTruck className="mr-1.5 h-4 w-4" aria-hidden="true" />New Dispatch</Button>}
        </HeadTools>
        {loading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : error ? <div className="p-5"><Callout tone="warn" title="The dispatch orders did not load">{errorText(error)}</Callout></div> : status === 'returns' ? (
          <>
          <div className="master-scroll m-grid">
            {returnRows.length > 0 ? <ReturnsTable returns={returnRows} orders={orderById} byId={byId} onCancel={canDispatch ? setUndoing : undefined} /> : (
              <div className="master-empty cpo-empty">
                <span className="master-icon"><HiOutlineReply aria-hidden="true" /></span>
                <strong>{needle ? 'Nothing matches that search' : 'No goods have come back'}</strong>
                <span>{needle ? 'Clear the search to see every return.' : 'When a customer sends goods back, open the order under All and choose Customer return on its dispatch.'}</span>
              </div>
            )}
          </div>
          {returnRows.length > 0 && <div className="master-foot"><span>Good pieces are back in physical stock; rejected ones are in rejected stock.</span></div>}
          </>
        ) : status === 'ready' ? (
          <>
          <div className="master-scroll m-grid">
            {readyRows.length > 0 ? <table className="m-table cpo-dense">
              <thead><tr>{mTh('#', 'right m-fit')}{mTh('POR No.')}{mTh('Customer Name')}{mTh('Item Code')}{mTh('Item Name')}{mTh('Last Del. Date')}{mTh('Still to Send', 'right')}{mTh('Ready Now', 'right')}{canDispatch && mTh('Action', 'm-actions')}</tr></thead>
              <tbody>{readyRows.map((row, i) => (
                <tr key={`${row.cpoId}#${row.key}`} style={{ '--i': Math.min(i, 14) } as React.CSSProperties}>
                  <td className="right num">{i + 1}</td><td className="num whitespace-nowrap"><OrderLink id={row.cpoId} code={row.code} />{row.roNo && <small className="st-dim block">{row.roNo}</small>}</td>
                  <td className="wrap">{text(byId.get(row.customerId)?.data.name) || '—'}</td><td className="num whitespace-nowrap">{byId.get(row.itemId)?.code ?? '—'}</td><td className="wrap">{nameOf(byId.get(row.itemId))}</td>
                  <td className="whitespace-nowrap">{day(row.lastDelDate)}{row.lastDelDate && row.lastDelDate < today() && <small className="cpo-due late">Overdue</small>}</td>
                  <td className="right num">{fmt(left(row))}</td><td className="right num st-pos"><b>{fmt(ready(row))}</b></td>
                  {canDispatch && <td className="m-actions"><button type="button" className="ux-tool cpo-plan" aria-label={`Dispatch ${row.code}`} onClick={() => setCreating(row.cpoId)}><HiOutlineTruck aria-hidden="true" />Dispatch</button></td>}
                </tr>
              ))}</tbody>
            </table> : (
              <div className="master-empty cpo-empty">
                <span className="master-icon"><HiOutlineTruck aria-hidden="true" /></span>
                <strong>{needle ? 'Nothing matches that search' : 'Nothing is ready to send'}</strong>
                <span>{needle ? 'Clear the search to see every line that can go.' : 'Lines appear here once their goods are in stock and passed the quality check.'}</span>
              </div>
            )}
          </div>
          <div className="master-foot"><span>Goods made for an order are kept for it; other stock goes to the earliest delivery date.</span></div>
          </>
        ) : (
          <>
          <div className="master-scroll m-grid">
            {shown.length > 0 && <table className="m-table cpo-dense">
              <thead><tr>
                <th aria-label="Details" className="m-fit" />{mTh('#', 'right m-fit')}{mTh('POR No.')}{mTh('Customer Name')}{mTh('PO/RC No.')}{mTh('Total Dispatches', 'right')}{mTh('Total Items', 'right')}
                {mTh('Last Dispatch')}{mTh('Delivered')}{mTh('Status')}{canDispatch && mTh('Action', 'm-actions')}
              </tr></thead>
              <tbody>
                {shown.map(({ order, sent, live, lines, items, schedule, delivered, status: state }, i) => {
                  const share = schedule > 0 ? Math.min(100, Math.floor((delivered / schedule) * 100)) : 100;
                  return (
                    <Fragment key={order.id}>
                      <tr className={open === order.id ? 'cpo-open' : undefined} style={{ '--i': Math.min(i, 14) } as React.CSSProperties}>
                        <td><button type="button" className="m-icon-btn cpo-toggle" aria-expanded={open === order.id} aria-label={`Dispatches of ${order.code}`} title="Show dispatches" onClick={() => setOpen(open === order.id ? null : order.id)}>
                          <HiOutlineChevronRight aria-hidden="true" /></button></td>
                        <td className="right num">{i + 1}</td>
                        <td className="num whitespace-nowrap"><OrderLink id={order.id} code={order.code} /></td>
                        <td className="wrap">{customer(order)}</td>
                        <td className="whitespace-nowrap">{order.data.poNo}</td>
                        <td className="right num"><b>{live.length}</b></td>
                        <td className="right num">{items}</td>
                        <td className="whitespace-nowrap">{day(live.reduce((last, dispatch) => (dispatch.data.date > last ? dispatch.data.date : last), ''))}</td>
                        <td><span className="cpo-cover" title={`${fmt(delivered)} of ${fmt(schedule)} delivered`}><span className="cpo-bar" role="img" aria-label={`${share}% delivered`}><i className="d" style={{ width: `${share}%` }} /></span><small className="num">{share}%</small></span></td>
                        <td className="whitespace-nowrap"><Tag tone={state === 'done' ? 'completed' : 'pending'}>{state !== 'done' ? 'Pending' : lines.some(row => row.closed > 0) ? 'Short Closed' : 'Fully Dispatched'}</Tag></td>
                        {canDispatch && <td className="m-actions">{state === 'pending' && <button type="button" className="ux-tool cpo-plan" title="Dispatch what is left" aria-label={`Dispatch more of ${order.code}`} onClick={() => setCreating(order.id)}><HiOutlineTruck aria-hidden="true" />Dispatch</button>}</td>}
                      </tr>
                      {open === order.id && <tr className="cpo-detail"><td colSpan={11}><div className="disp-list">{sent.map(dispatch => <DispatchDetail key={dispatch.id} dispatch={dispatch} order={order} byId={byId} lines={lines} returns={returns.data ?? []} onReturn={canDispatch ? () => setReturning({ dispatch, order }) : undefined}
                        onPrint={() => setPrinting({ dispatch, order })} onCancel={canDispatch ? () => { cancel.reset(); setReason(''); setCancelling(dispatch); } : undefined} />)}</div></td></tr>}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>}
            {shown.length === 0 && (
              <div className="master-empty cpo-empty">
                <span className="master-icon"><HiOutlineTruck aria-hidden="true" /></span>
                <strong>{list.length ? 'Nothing matches that search or status' : 'Nothing has been dispatched yet'}</strong>
                <span>{list.length ? 'Clear the search and choose All to see every order.' : 'Use New Dispatch to send goods against a customer order. Stock and CPO Pendency update by themselves.'}</span>
                {list.length > 0 && <button type="button" className="m-btn" onClick={() => { setSearch(''); setStatus(''); }}>Clear filters</button>}
                {!list.length && canDispatch && <button type="button" className="m-btn primary" onClick={() => setCreating('')}><HiOutlineTruck aria-hidden="true" />New Dispatch</button>}
              </div>
            )}
          </div>
          {shown.length > 0 && <div className="master-foot"><span>Showing <strong className="num">{shown.length}</strong> of <strong className="num">{list.length}</strong> orders</span>
            <span>Value shown <strong className="num">{money(shown.flatMap(entry => entry.live).reduce((sum, dispatch) => sum + valueOf(dispatch), 0))}</strong></span></div>}
          </>
        )}
      </section>
      <AnimatePresence>{creating !== null && canDispatch && !loading && !error && !masters.some(query => query.isLoading) && (
        <DispatchForm key="form" start={creating} orders={orders.data ?? []} linesOf={linesOf} byId={byId}
          onClose={saved => { setCreating(null); if (saved) setOpen(saved); if (asked) void navigate({ to: '/customer-order/dispatch', search: {}, replace: true }); }} />
      )}</AnimatePresence>
      {printing && <ChallanSheet {...printing} byId={byId} company={masters[3]!.data?.find(record => record.data.name === printing.dispatch.data.company)} onClose={() => setPrinting(null)} />}
      {returning && <ReturnForm {...returning} returns={returns.data ?? []} byId={byId} onClose={() => setReturning(null)} />}
      {undoing && <CancelDoc title={`Cancel ${undoing.code}?`} confirmLabel="Cancel return" save={why => api.cancelCustomerReturn(undoing.id, why)} onClose={() => setUndoing(null)}>
        <p><strong>{fmt(round(returnQty(undoing, 'good') + returnQty(undoing, 'rejected')))}</strong> leaves stock again and counts as delivered again. The return stays on record as cancelled; this cannot be undone.</p>
      </CancelDoc>}
      <ConfirmDialog open={Boolean(cancelling)} onClose={() => setCancelling(null)} title={`Cancel ${cancelling?.code ?? ''}?`} confirmLabel="Cancel dispatch" dismissLabel="Keep it" busy={cancel.isPending}
        error={cancel.error && (reason.trim() ? errorText(cancel.error) : 'Enter the reason for cancelling.')} onConfirm={() => cancel.mutate()}>
        <p><strong>{fmt(round(cancelling ? qtyOf(cancelling) : 0))}</strong> goes back into stock today and is pending on the order again. The dispatch stays on record as cancelled; this cannot be undone.</p>
        <label className="ux-field text-left"><span>Reason<em className="text-[var(--brand)]"> *</em></span><input className="st-in" maxLength={400} placeholder="e.g. wrong quantity entered" value={reason} onChange={event => setReason(event.target.value)} /></label>
      </ConfirmDialog>
    </div>
  );
}

/** One dispatch: how it went, beside what was on it. */
function DispatchDetail({ dispatch, order, byId, lines, returns, onPrint, onCancel, onReturn }: { dispatch: DispatchDoc; order: CpoDoc; byId: Map<string, MasterRecord>; lines: PendencyRow[]; returns: CustomerReturnDoc[]; onPrint: () => void; onCancel?: () => void; onReturn?: () => void }) {
  const { data } = dispatch;
  const schedule = cpoSchedule(order.data);
  const fact = (label: string, value: ReactNode) => <div><dt>{label}</dt><dd>{value || '—'}</dd></div>;
  const ro = lines.some(row => row.roNo);
  const back = returnedOf(dispatch.id, returns);
  const allBack = data.lines.every(line => (back.get(line.key) ?? 0) >= line.qty);
  return (
    <div className="cpo-detail-in">
      <section className="cpo-panel cpo-side">
        <header><HiOutlineTruck aria-hidden="true" /><h4>{dispatch.code}</h4><Tag tone={data.cancelled ? 'cancelled' : 'completed'}>{data.cancelled ? 'Cancelled' : 'Dispatched'}</Tag></header>
        <dl className="cpo-facts">
          {fact('Dispatch Date', day(data.date))}{fact('Invoice No.', data.invoiceNo)}{fact('Mode', data.mode && DISPATCH_MODE_LABEL[data.mode])}{fact('Vehicle', data.vehicle)}
          {fact('Driver', data.driver)}{fact('Driver Phone', data.phone)}{fact('Remarks', data.remarks)}{fact('Created At', stamp(dispatch.createdAt))}{fact('Created By', dispatch.createdBy)}
          {data.shipTo && fact('Ship To', <span className="whitespace-pre-line">{data.shipTo}</span>)}
          {data.cancelled && <>{fact('Cancelled At', stamp(data.cancelled.at))}{fact('Cancelled By', data.cancelled.by)}{fact('Reason', data.cancelled.reason)}</>}
        </dl>
        <div className="disp-acts">
          <button type="button" className="m-btn" onClick={onPrint}><HiOutlinePrinter aria-hidden="true" />Challan</button>
          {onReturn && !data.cancelled && !allBack && <button type="button" className="m-btn" onClick={onReturn}><HiOutlineReply aria-hidden="true" />Customer return</button>}
          {onCancel && !data.cancelled && !back.size && <button type="button" className="m-btn quiet" onClick={onCancel}><HiX aria-hidden="true" />Cancel dispatch</button>}
        </div>
      </section>
      <section className="cpo-panel cpo-main">
        <header><HiOutlineCube aria-hidden="true" /><h4>Items dispatched<span className="m-count">{data.lines.length}</span></h4>
          <span className="cpo-totals"><span>Qty <b className="num">{fmt(round(qtyOf(dispatch)))}</b></span><span>Value <b className="num">{rupees(valueOf(dispatch))}</b></span></span></header>
        <div className="master-scroll">
          <table className="m-table cpo-inner">
            <thead><tr>{mTh('S. No.', 'right')}{ro && mTh('RO No.')}{mTh('Item')}{mTh('Item Type')}{mTh('Schedule Qty', 'right')}{mTh('Dispatch Qty', 'right')}{back.size > 0 && mTh('Came Back', 'right')}{mTh('Rate/Unit', 'right')}{mTh('Total Value', 'right')}{mTh('Last Delivery Date')}{mTh('Batch Qty', 'right')}</tr></thead>
            <tbody>{data.lines.map((line, i) => {
              const item = byId.get(line.itemId);
              const plan = schedule.find(row => row.key === line.key);
              return (
                <tr key={line.key}>
                  <td className="right num">{i + 1}</td>{ro && <td>{plan?.roNo ?? '—'}</td>}
                  <td className="wrap"><span className="cpo-item">{item && <span className="m-code">{item.code}</span>}<span>{nameOf(item)}</span></span></td>
                  <td><span className="m-chip">{item?.kind.toUpperCase() ?? '—'}</span></td>
                  <td className="right num">{plan ? fmt(plan.schedule) : '—'}</td><td className="right num"><b>{fmt(line.qty)}</b></td>{back.size > 0 && <td className="right num st-neg">{fmt(back.get(line.key) ?? 0)}</td>}
                  <td className="right num">{rupees(line.rate)}</td><td className="right num"><b>{rupees(line.qty * line.rate)}</b></td>
                  <td className="whitespace-nowrap">{day(plan?.lastDelDate ?? null)}</td><td className="right num">{plan?.batchQty == null ? '—' : fmt(plan.batchQty)}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

/** Create Dispatch Order, as in the old system: customer, their order, how it travels, and how much of each item. */
function DispatchForm({ start, orders, linesOf, byId, onClose }: { start: string; orders: CpoDoc[]; linesOf: Map<string, PendencyRow[]>; byId: Map<string, MasterRecord>; onClose: (savedOrder?: string) => void }) {
  const qc = useQueryClient();
  const reduce = useReducedMotion();
  // Only orders that still have something to send.
  const openOrders = orders.filter(order => (linesOf.get(order.id) ?? []).some(row => left(row) > 0));
  const [first] = useState(() => openOrders.find(order => order.id === start));
  const [customerId, setCustomerId] = useState(first?.data.customerId ?? '');
  const [cpoId, setCpoId] = useState(first?.id ?? '');
  const [form, setForm] = useState({ date: today(), invoiceNo: '', mode: '', vehicle: '', driver: '', phone: '', remarks: '' });
  const [qty, setQty] = useState<Record<string, string>>({});
  // null = not chosen yet, '' = the customer's registered address.
  const [shipTo, setShipTo] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<'save' | 'leave' | null>(null);
  const customers = [...new Set(openOrders.map(order => order.data.customerId))].map(id => ({ value: id, label: text(byId.get(id)?.data.name) || 'Customer no longer exists' })).sort((a, b) => a.label.localeCompare(b.label));
  const choices = openOrders.filter(order => order.data.customerId === customerId);
  const order = openOrders.find(entry => entry.id === cpoId);
  const stock = useQuery({ queryKey: ['cpo', cpoId, 'stock'], queryFn: () => api.cpoStock(cpoId), enabled: Boolean(cpoId) });
  const schedule = order ? cpoSchedule(order.data) : [];
  const pending = new Map((linesOf.get(cpoId) ?? []).map(row => [row.key, row]));
  const typed = (key: string) => Number(qty[key] || 0);
  const chosen = schedule.filter(line => typed(line.key) > 0);
  const wrong = schedule.some(line => typed(line.key) < 0 || typed(line.key) > left(pending.get(line.key)!));
  const total = round(chosen.reduce((sum, line) => sum + typed(line.key), 0));
  const value = chosen.reduce((sum, line) => sum + typed(line.key) * line.rate, 0);
  // Items asked for beyond what is in the store: allowed, but said out loud.
  const short = [...new Set(chosen.map(line => line.itemId))].filter(id => stock.data && round(chosen.filter(line => line.itemId === id).reduce((sum, line) => sum + typed(line.key), 0)) > (stock.data[id] ?? 0));
  const buyer = byId.get(customerId);
  const places = [...new Set((Array.isArray(buyer?.data.deliveryLocations) ? buyer.data.deliveryLocations as Record<string, unknown>[] : []).map(locationText).filter(Boolean))];
  // One location is the answer; with several, someone has to say which.
  const ship = shipTo ?? (places.length === 1 ? places[0]! : places.length ? null : '');
  const chooseOrder = (id: string) => { setCpoId(id); setQty({}); };
  const chooseCustomer = (id: string) => { setCustomerId(id); setShipTo(null); const own = openOrders.filter(entry => entry.data.customerId === id); chooseOrder(own.length === 1 ? own[0]!.id : ''); };
  const dirty = chosen.length > 0 || Object.entries(form).some(([key, entry]) => key !== 'date' && entry);

  const save = useMutation({
    mutationFn: () => api.createDispatch({
      cpoId, date: form.date, invoiceNo: form.invoiceNo || null, mode: (form.mode || null) as DispatchDto['mode'], vehicle: form.vehicle || null, driver: form.driver || null, phone: form.phone || null, shipTo: ship || null,
      remarks: form.remarks || null, lines: chosen.map(line => ({ key: line.key, qty: typed(line.key) })),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cpo'] }); void qc.invalidateQueries({ queryKey: ['stock'] }); onClose(cpoId); },
    onSettled: () => setConfirm(null),
  });
  const tryClose = () => (dirty ? setConfirm('leave') : onClose());
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !confirm && !save.isPending) tryClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  let at = 0;
  const sec = (Icon: IconType, heading: ReactNode, children: ReactNode, tools?: ReactNode) => (
    <motion.section className="m-form-section cpo-sec" initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.06 + at++ * 0.05, duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}>
      <header><Icon aria-hidden="true" /><h4>{heading}</h4>{tools}</header>
      <div className="cpo-sec-body">{children}</div>
    </motion.section>
  );
  const field = (label: string, key: keyof typeof form, max: number, placeholder: string, type = 'text') => (
    <label className="ux-field"><span>{label}</span><input className="st-in" type={type} maxLength={max} placeholder={placeholder} value={form[key]} onChange={event => setForm({ ...form, [key]: event.target.value })} /></label>
  );
  const missing = !customerId ? 'Choose the customer.' : !order ? 'Choose the purchase order.' : !form.date ? 'Enter the dispatch date.' : ship === null ? 'Choose where the goods go (Ship To).' : wrong ? 'A quantity is more than what is pending.' : !chosen.length ? 'Enter a dispatch quantity on at least one item.' : '';

  return (
    <motion.div className="m-import-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
      onMouseDown={event => { if (event.target === event.currentTarget && !save.isPending) tryClose(); }}>
      <motion.div className="m-record cpo-record" role="dialog" aria-modal="true" aria-label="Create Dispatch Order"
        initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 26 }} animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 14 }} transition={{ type: 'spring', stiffness: 320, damping: 28 }}>
        <header>
          <span className="master-icon"><HiOutlineTruck aria-hidden="true" /></span>
          <div className="m-record-title">
            <h2><Rise by="letter" text="Create Dispatch Order" /></h2>
            <p>The Dispatch Order No. is assigned automatically. Stock goes down when you save.</p>
          </div>
          <button type="button" className="m-icon-btn" aria-label="Close" disabled={save.isPending} onClick={tryClose}><HiX aria-hidden="true" /></button>
        </header>
        <div className="m-record-body st-form flex flex-col gap-3">
          {start && !first && <Callout tone="info" title="That order has nothing left to dispatch">Choose another order below.</Callout>}
          {sec(HiOutlineShoppingCart, 'Customer order', <div className="cpo-grid">
            <div className="ux-field cpo-wide"><span>Customer<em className="text-[var(--brand)]"> *</em></span>
              <SearchSelect label="Customer" value={customerId} options={customers} onChange={chooseCustomer} /></div>
            <div className="ux-field cpo-wide"><span>Purchase Order<em className="text-[var(--brand)]"> *</em></span>
              {customerId ? <SearchSelect key={customerId} label="Purchase Order" value={cpoId} options={choices.map(entry => ({ value: entry.id, label: `${entry.code} - ${entry.data.poNo}` }))} onChange={chooseOrder} />
                : <input className="st-in" disabled placeholder="Select customer first" aria-label="Purchase Order" />}</div>
            {order && <p className="disp-order"><span>POR No. <b>{order.code}</b></span><span>PO/RC No. <b>{order.data.poNo}</b></span><span>PO Date <b>{day(order.data.poDate)}</b></span><span>Items <b>{schedule.length}</b></span></p>}
          </div>)}
          {order && sec(HiOutlineInformationCircle, 'Dispatch details', <div className="cpo-grid">
            <label className="ux-field"><span>Dispatch Date<em className="text-[var(--brand)]"> *</em></span><DateInput value={form.date} onChange={next => setForm({ ...form, date: next })} /></label>
            {field('Invoice No', 'invoiceNo', 80, 'Enter invoice number')}
            <label className="ux-field"><span>Dispatch Mode</span><select className="st-in" value={form.mode} onChange={event => setForm({ ...form, mode: event.target.value })}>
              <option value="">Select Mode</option>{DISPATCH_MODES.map(mode => <option key={mode} value={mode}>{DISPATCH_MODE_LABEL[mode]}</option>)}</select></label>
            {field('Vehicle Number', 'vehicle', 40, 'Enter vehicle number')}{field('Driver Name', 'driver', 80, 'Enter driver name')}{field('Driver Phone', 'phone', 30, 'Enter driver phone', 'tel')}
            {places.length > 0 && <label className="ux-field cpo-wide"><span>Ship To<em className="text-[var(--brand)]"> *</em></span><select className="st-in" value={ship ?? '?'} onChange={event => setShipTo(event.target.value)}>
              {ship === null && <option value="?" disabled>Select delivery location</option>}
              {places.map(place => <option key={place} value={place}>{place.replace(/\n/g, ', ')}</option>)}<option value="">Registered address: {registeredText(buyer).split('\n').slice(1).join(', ')}</option></select></label>}
            <label className="ux-field cpo-wide"><span>Remarks</span><textarea className="st-in" rows={2} maxLength={1000} placeholder="Enter any remarks or special instructions" value={form.remarks} onChange={event => setForm({ ...form, remarks: event.target.value })} /></label>
          </div>)}
          {order && sec(HiOutlineCube, <>Items<span className="m-count">{schedule.length}</span></>, <div className="overflow-x-auto">
            <table className="ux-table st-table st-lines cpo-lines">
              <thead><tr><th className="r">S. No.</th>{order.data.type === 'rc' && <th>RO No.</th>}<th style={{ minWidth: 240 }}>Item</th><th className="r">Schedule Qty</th><th className="r">Dispatched Qty</th><th className="r">Pending Qty</th><th className="r">In Stock</th><th>Dispatch Qty</th><th className="r">Rate/Unit</th><th className="r">Total Value</th></tr></thead>
              <tbody>{schedule.map((line, i) => {
                const row = pending.get(line.key)!;
                const item = byId.get(line.itemId);
                const over = typed(line.key) < 0 || typed(line.key) > left(row);
                const have = stock.data?.[line.itemId] ?? 0;
                return (
                  <tr key={line.key}>
                    <td className="r num">{i + 1}</td>{order.data.type === 'rc' && <td className="whitespace-nowrap">{line.roNo}</td>}
                    <td><span className="cpo-item">{item && <span className="m-code">{item.code}</span>}<span>{nameOf(item)}{schedule.some(other => other !== line && other.itemId === line.itemId && other.roNo === line.roNo) && <small className="st-dim block">Delivery by {day(line.lastDelDate)}</small>}</span></span></td>
                    <td className="r num">{fmt(row.schedule)}</td><td className="r num">{fmt(row.delivered)}</td><td className="r num"><b>{fmt(left(row))}</b></td>
                    <td className={`r num ${stock.data && have < typed(line.key) ? 'st-neg' : ''}`}>{stock.data ? fmt(have) : '…'}</td>
                    <td><input className="st-in num" type="number" min={0} max={left(row)} step="any" placeholder="0" disabled={left(row) === 0} aria-label={`Dispatch qty, ${item?.code ?? 'item'}${line.roNo ? `, ${line.roNo}` : ''}`} aria-invalid={over || undefined}
                      value={qty[line.key] ?? ''} onChange={event => setQty({ ...qty, [line.key]: event.target.value })} />{over && <small className="st-neg block">At most {fmt(left(row))}</small>}</td>
                    <td className="r num">{rupees(line.rate)}</td><td className="r num"><b>{rupees(Math.max(0, typed(line.key)) * line.rate)}</b></td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>, <span className="cpo-tools"><span className="cpo-totals"><span>Qty <b className="num">{fmt(total)}</b></span><span>Value <b className="num">{rupees(value)}</b></span></span>
            <button type="button" className="m-btn" onClick={() => setQty(Object.fromEntries([...pending.values()].filter(row => left(row) > 0).map(row => [row.key, String(left(row))])))}>Fill all pending</button></span>)}
          {stock.error && <Callout tone="warn" title="The stock figures did not load">{errorText(stock.error)}</Callout>}
          {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}
        </div>
        <footer>
          <small className="st-dim mr-auto">{missing}</small>
          <button type="button" className="m-btn quiet" disabled={save.isPending} onClick={tryClose}>Cancel</button>
          <button type="button" className="m-btn primary" disabled={Boolean(missing) || save.isPending} onClick={() => setConfirm('save')}>{save.isPending ? 'Saving…' : 'Save & Dispatch'}</button>
        </footer>
      </motion.div>
      <ConfirmDialog open={confirm === 'save'} onClose={() => setConfirm(null)} tone="primary" confirmLabel="Save & Dispatch" busy={save.isPending} title={`Dispatch against ${order?.code ?? ''}?`} onConfirm={() => save.mutate()}>
        <p><strong>{fmt(total)}</strong> in {chosen.length} item{chosen.length === 1 ? '' : 's'}, worth <strong>{rupees(value)}</strong>, will be marked as sent and taken out of stock. A saved dispatch cannot be edited, only cancelled.</p>
        {short.length > 0 && <p className="disp-short"><HiOutlineExclamation aria-hidden="true" /><span>There is less in stock than you are sending of {short.map(id => byId.get(id)?.code).join(', ')}. Stock will go below zero.</span></p>}
      </ConfirmDialog>
      <ConfirmDialog open={confirm === 'leave'} onClose={() => setConfirm(null)} title="Discard this dispatch?" confirmLabel="Discard" onConfirm={() => { setConfirm(null); onClose(); }}>
        <p>What you entered has not been saved.</p>
      </ConfirmDialog>
    </motion.div>
  );
}
