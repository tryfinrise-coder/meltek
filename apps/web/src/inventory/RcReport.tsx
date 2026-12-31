import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { HiOutlineCalendar, HiOutlineCheckCircle, HiOutlineChevronRight, HiOutlineClipboardCheck, HiOutlineClock, HiOutlineCube, HiOutlineCurrencyRupee, HiOutlineDocumentDuplicate, HiOutlineDownload, HiOutlineExclamation, HiOutlinePencil, HiOutlineSearch, HiOutlineTruck, HiOutlineUserGroup } from 'react-icons/hi';
import { cpoItemKey, cpoSchedule, rcProgress, round, type CpoDoc } from '@meltek/schema';
import { api } from '../shared/api';
import { Pager } from '../shared/Pager';
import { useKept } from '../shared/useKept';
import { saveWorkbook } from '../shared/xlsxWriter';
import { HeadTools, Kpi, OrderLink, Tag, day, fmt, mTh, money, today, useSort } from './common';

const exact = (value: number) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const SOON = 60;
const STATES = { running: 'Running', soon: 'Ending Soon', expired: 'Expired', full: 'Fully Received' } as const;
type State = keyof typeof STATES;
const TONE: Record<State, string> = { running: 'approved', soon: 'pending', expired: 'cancelled', full: 'completed' };

/** CPO Registration → RC-PO Report, as in the old system: how much of each rate contract has been called off by release orders. */
export function RcReport({ orders, toggle, customerName, itemLabel, onEdit }: {
  orders: CpoDoc[]; toggle: ReactNode; customerName: (id: string) => string; itemLabel: (id: string) => string; onEdit?: (cpo: CpoDoc) => void;
}) {
  const pendency = useQuery({ queryKey: ['cpo', 'pendency'], queryFn: api.cpoPendency });
  const [search, setSearch] = useKept('search', '');
  const [state, setState] = useKept<State | ''>('rcState', '');
  const [size, setSize] = useKept('rcRows', 50);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);

  const delivered = useMemo(() => new Map((pendency.data ?? []).map(row => [`${row.cpoId}#${row.key}`, row.delivered])), [pendency.data]);
  const all = useMemo(() => orders.filter(cpo => cpo.data.type === 'rc').map(cpo => {
    const { received, pending, share } = rcProgress(cpo.data);
    const days = cpo.data.rcValidity ? Math.round((Date.parse(cpo.data.rcValidity) - Date.parse(today())) / 86400000) : null;
    const status: State = pending <= 0 ? 'full' : days !== null && days < 0 ? 'expired' : days !== null && days <= SOON ? 'soon' : 'running';
    const sent = round(cpoSchedule(cpo.data).reduce((sum, line) => sum + (delivered.get(`${cpo.id}#${line.key}`) ?? 0) * line.rate, 0));
    return { cpo, customer: customerName(cpo.data.customerId), received, pending, share, days, status, sent };
  }), [orders, customerName, delivered]);
  const needle = search.trim().toLowerCase();
  const found = all.filter(({ cpo, customer }) => !needle || `${cpo.code} ${cpo.data.poNo} ${customer} ${(cpo.data.releases ?? []).map(ro => ro.roNo).join(' ')}`.toLowerCase().includes(needle));
  const shown = useMemo(() => found.filter(row => !state || row.status === state),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, needle, state]);
  const { sorted, th } = useSort(shown, {
    code: row => row.cpo.code, customer: row => row.customer, poNo: row => row.cpo.data.poNo, valid: row => row.cpo.data.rcValidity ?? '', ros: row => (row.cpo.data.releases ?? []).length,
    value: row => row.cpo.data.value, received: row => row.received, pending: row => row.pending, share: row => row.share, sent: row => row.sent,
  });
  const pages = Math.max(1, Math.ceil(sorted.length / size));
  const current = Math.min(page, pages - 1);
  const sum = (rows: typeof all, key: 'received' | 'pending' | 'sent') => round(rows.reduce((total, row) => total + row[key], 0));
  const value = (rows: typeof all) => round(rows.reduce((total, row) => total + row.cpo.data.value, 0));
  const soon = shown.filter(row => row.status === 'soon');
  const lapsed = shown.filter(row => row.status === 'expired');

  const exportExcel = () => saveWorkbook(`Meltek_rc_po_report_${today()}.xlsx`, [{
    name: 'RC-PO report',
    columns: [{ header: 'S. No.', kind: 'number', width: 7 }, { header: 'POR No.', width: 12 }, { header: 'Customer Name', width: 40 }, { header: 'PO/RC No.', width: 30 }, { header: 'RC Validity', width: 14 }, { header: 'Status', width: 16 }, { header: 'Release Orders', kind: 'number', width: 14 },
      { header: 'PO RC Value', kind: 'number', width: 18 }, { header: 'RO Received Value', kind: 'number', width: 18 }, { header: 'Pending', kind: 'number', width: 18 }, { header: 'Received %', kind: 'number', width: 12 }, { header: 'Dispatched Value', kind: 'number', width: 18 }],
    rows: sorted.map(({ cpo, customer, received, pending, share, status, sent }, i) => [i + 1, cpo.code, customer, cpo.data.poNo, day(cpo.data.rcValidity ?? null), STATES[status], (cpo.data.releases ?? []).length, cpo.data.value, received, pending, share, sent]),
  }, {
    name: 'Release orders',
    columns: [{ header: 'POR No.', width: 12 }, { header: 'Customer Name', width: 40 }, { header: 'PO/RC No.', width: 30 }, { header: 'RO No.', width: 18 }, { header: 'Item', width: 60 }, { header: 'Last Del. Date', width: 14 }, { header: 'Sch. Qty', kind: 'number', width: 12 }, { header: 'Rate/Unit', kind: 'number', width: 14 }, { header: 'RO Value', kind: 'number', width: 18 }, { header: 'Dispatched Qty', kind: 'number', width: 14 }],
    rows: sorted.flatMap(({ cpo, customer }) => cpoSchedule(cpo.data).map(line => [cpo.code, customer, cpo.data.poNo, line.roNo ?? '', itemLabel(line.itemId), day(line.lastDelDate), line.schedule, line.rate, round(line.schedule * line.rate), delivered.get(`${cpo.id}#${line.key}`) ?? 0])),
  }]);

  return (
    <>
      <dl className="st-cards kpis">
        <Kpi label="Rate contracts" value={shown.length} foot="Matching filters" icon={HiOutlineDocumentDuplicate} />
        <Kpi label="PO RC value" value={value(shown)} format={money} foot="Total contract value" icon={HiOutlineCurrencyRupee} />
        <Kpi label="RO received" tone="ok" value={sum(shown, 'received')} format={money} foot={`${value(shown) > 0 ? Math.round((sum(shown, 'received') / value(shown)) * 100) : 0}% of the contracts`} icon={HiOutlineClipboardCheck} />
        <Kpi label="Pending" tone="warn" value={sum(shown, 'pending')} format={money} foot="Orders still to come" icon={HiOutlineClock} />
        <Kpi label="Dispatched" tone="ok" value={sum(shown, 'sent')} format={money} foot="Sent on release orders" icon={HiOutlineTruck} />
        <Kpi label="Ending soon" tone="hold" value={soon.length} foot={`${money(sum(soon, 'pending'))} at stake`} icon={HiOutlineCalendar} />
        <Kpi label="Expired" tone="warn" value={lapsed.length} foot={`${money(sum(lapsed, 'pending'))} not ordered`} icon={HiOutlineExclamation} />
        <Kpi label="Customers" value={new Set(shown.map(row => row.cpo.data.customerId)).size} foot="With a contract" icon={HiOutlineUserGroup} />
      </dl>
      <section className="master-card cpo-card">
        <HeadTools>
          {toggle}
          <label className="ux-search">
            <HiOutlineSearch aria-hidden="true" />
            <input type="search" placeholder="Search by POR No., PO/RC No., RO No. or Customer Name" value={search} aria-label="Search rate contracts" onChange={event => { setSearch(event.target.value); setPage(0); }} />
          </label>
          <select className="st-in" style={{ width: 'auto' }} aria-label="Contract status" value={state} onChange={event => { setState(event.target.value as State | ''); setPage(0); }}>
            <option value="">All contracts ({found.length})</option>
            {(Object.keys(STATES) as State[]).map(key => <option key={key} value={key}>{STATES[key]} ({found.filter(row => row.status === key).length})</option>)}
          </select>
          <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!shown.length}><HiOutlineDownload aria-hidden="true" /></button>
        </HeadTools>
        <div className="master-scroll m-grid">
          {shown.length > 0 && <table className="m-table cpo-dense rg-table">
            <thead><tr>
              <th aria-label="Details" className="m-fit" />{mTh('S. No.', 'right m-fit')}{th('code', 'POR No.')}{th('customer', 'Customer Name')}{th('poNo', 'PO/RC No.')}{th('valid', 'RC Validity')}{th('ros', 'ROs', 'right')}
              {th('value', 'PO RC Value', 'right rg-blue')}{th('received', 'RO Received Value', 'right rg-green')}{th('pending', 'Pending', 'right rg-red')}{th('share', 'Received', 'rg-green')}{th('sent', 'Dispatched Value', 'right rg-indigo')}{mTh('Status')}{onEdit && mTh('Actions', 'm-actions')}
            </tr></thead>
            <tbody>{sorted.slice(current * size, (current + 1) * size).map(({ cpo, customer, received, pending, share, days, status, sent }, i) => (
              <Fragment key={cpo.id}>
                <tr className={`cursor-pointer ${open === cpo.id ? 'cpo-open' : ''}`} style={{ '--i': Math.min(i, 14) } as React.CSSProperties}
                  onClick={event => { if ((event.target as Element).closest('a, button, .m-actions') || window.getSelection()?.toString()) return; setOpen(open === cpo.id ? null : cpo.id); }}>
                  <td><button type="button" className="m-icon-btn cpo-toggle" aria-expanded={open === cpo.id} aria-label={`Release orders of ${cpo.code}`} title="Show release orders" onClick={() => setOpen(open === cpo.id ? null : cpo.id)}><HiOutlineChevronRight aria-hidden="true" /></button></td>
                  <td className="right num">{current * size + i + 1}</td>
                  <td className="num whitespace-nowrap"><OrderLink id={cpo.id} code={cpo.code} /></td>
                  <td className="wrap">{customer}</td><td className="wrap">{cpo.data.poNo}</td>
                  <td className="whitespace-nowrap">{day(cpo.data.rcValidity ?? null)}
                    {status !== 'full' && days !== null && days <= SOON && <small className={`cpo-due ${days < 0 ? 'late' : ''}`}>{days < 0 ? `Ended ${-days} day${days === -1 ? '' : 's'} ago` : days === 0 ? 'Ends today' : `${days} day${days === 1 ? '' : 's'} left`}</small>}</td>
                  <td className="right num">{(cpo.data.releases ?? []).length}</td>
                  <td className="right num whitespace-nowrap rg-blue">{exact(cpo.data.value)}</td><td className="right num whitespace-nowrap rg-green">{exact(received)}</td>
                  <td className={`right num whitespace-nowrap ${pending > 0 ? 'rg-red' : ''}`}><b>{pending < 0 ? `Over by ${exact(-pending)}` : exact(pending)}</b></td>
                  <td><span className="cpo-cover rc-cover" title={`${exact(received)} of ${exact(cpo.data.value)} received on release orders`}><span className="cpo-bar" role="img" aria-label={`${share}% received`}><i className="d" style={{ width: `${Math.min(100, share)}%` }} /></span><small className="num">{share}%</small></span></td>
                  <td className="right num whitespace-nowrap rg-indigo">{exact(sent)}</td>
                  <td className="whitespace-nowrap"><Tag tone={TONE[status]}>{STATES[status]}</Tag></td>
                  {onEdit && <td className="m-actions"><button type="button" className="m-icon-btn" aria-label={`Edit ${cpo.code}`} title="Edit, or add a release order" onClick={() => onEdit(cpo)}><HiOutlinePencil aria-hidden="true" /></button></td>}
                </tr>
                {open === cpo.id && <tr className="cpo-detail"><td colSpan={14}><RcDetail cpo={cpo} delivered={delivered} itemLabel={itemLabel} /></td></tr>}
              </Fragment>
            ))}</tbody>
          </table>}
          {shown.length === 0 && (
            <div className="master-empty cpo-empty">
              <span className="master-icon"><HiOutlineCheckCircle aria-hidden="true" /></span>
              <strong>{all.length ? 'Nothing matches that search or status' : 'No rate contracts yet'}</strong>
              <span>{all.length ? 'Clear the filters to see every contract.' : 'Register a customer order as Rate Contract PO and it appears here.'}</span>
              {all.length > 0 && <button type="button" className="m-btn" onClick={() => { setSearch(''); setState(''); }}>Clear filters</button>}
            </div>
          )}
        </div>
        {shown.length > 0 && <div className="master-foot"><span>Showing <strong className="num">{current * size + 1}–{Math.min((current + 1) * size, sorted.length)}</strong> of <strong className="num">{sorted.length}</strong> · Pending = PO RC value − RO received value (basic amounts)</span>
          <Pager current={current} pages={pages} size={size} onPage={setPage} onSize={next => { setSize(next); setPage(0); }} /></div>}
      </section>
    </>
  );
}

/** Inside one contract: each release order with how much of it was sent, and what was called off of each item. */
function RcDetail({ cpo, delivered, itemLabel }: { cpo: CpoDoc; delivered: Map<string, number>; itemLabel: (id: string) => string }) {
  const lines = cpoSchedule(cpo.data).map(line => ({ ...line, sent: delivered.get(`${cpo.id}#${line.key}`) ?? 0, value: line.schedule * line.rate }));
  const releases = (cpo.data.releases ?? []).map(ro => {
    const own = lines.filter(line => line.roNo === ro.roNo);
    const total = (key: 'schedule' | 'sent' | 'value') => round(own.reduce((sum, line) => sum + line[key], 0));
    return { roNo: ro.roNo, items: own.length, due: own.map(line => line.lastDelDate ?? '').sort().at(-1) || null, schedule: total('schedule'), sent: total('sent'), value: total('value') };
  });
  const item = (id: string) => { const [code, ...name] = itemLabel(id).split(' — '); return <td className="wrap"><span className="cpo-item">{name.length ? <><span className="m-code">{code}</span><span>{name.join(' — ')}</span></> : code}</span></td>; };
  const bar = (sent: number, of: number) => { const part = of > 0 ? Math.min(100, Math.floor((sent / of) * 100)) : 0; return <td><span className="cpo-cover"><span className="cpo-bar" role="img" aria-label={`${part}% dispatched`}><i className="d" style={{ width: `${part}%` }} /></span><small className="num">{part}%</small></span></td>; };
  return (
    <div className="rc-detail">
      <section className="cpo-panel">
        <header><HiOutlineClipboardCheck aria-hidden="true" /><h4>Release orders<span className="m-count">{releases.length}</span></h4></header>
        {releases.length === 0 ? <p className="st-empty">No release order received yet. Add one from Edit.</p> : <div className="master-scroll"><table className="m-table cpo-inner">
          <thead><tr>{mTh('RO No.')}{mTh('Items', 'right')}{mTh('Last Del. Date')}{mTh('Sch. Qty', 'right')}{mTh('Dispatched', 'right')}{mTh('Sent')}{mTh('RO Value', 'right')}</tr></thead>
          <tbody>{releases.map(ro => <tr key={ro.roNo}><td className="whitespace-nowrap"><span className="m-code">{ro.roNo}</span></td><td className="right num">{ro.items}</td><td className="whitespace-nowrap">{day(ro.due)}</td><td className="right num">{fmt(ro.schedule)}</td><td className="right num st-pos">{fmt(ro.sent)}</td>{bar(ro.sent, ro.schedule)}<td className="right num whitespace-nowrap"><b>{exact(ro.value)}</b></td></tr>)}</tbody>
        </table></div>}
      </section>
      <section className="cpo-panel">
        <header><HiOutlineCube aria-hidden="true" /><h4>Contract items<span className="m-count">{cpo.data.lines.length}</span></h4></header>
        <div className="master-scroll"><table className="m-table cpo-inner">
          <thead><tr>{mTh('Item')}{mTh('Rate/Unit', 'right')}{mTh('RO Qty', 'right')}{mTh('Dispatched', 'right')}{mTh('RO Value', 'right')}</tr></thead>
          <tbody>{cpo.data.lines.map(row => {
            const own = lines.filter(line => line.key.slice(line.key.lastIndexOf('|') + 1) === cpoItemKey(row));
            return <tr key={cpoItemKey(row)}>{item(row.itemId)}<td className="right num whitespace-nowrap">{exact(row.rate)}</td><td className="right num">{fmt(round(own.reduce((sum, line) => sum + line.schedule, 0)))}</td><td className="right num st-pos">{fmt(round(own.reduce((sum, line) => sum + line.sent, 0)))}</td><td className="right num whitespace-nowrap"><b>{exact(own.reduce((sum, line) => sum + line.value, 0))}</b></td></tr>;
          })}</tbody>
        </table></div>
      </section>
    </div>
  );
}
