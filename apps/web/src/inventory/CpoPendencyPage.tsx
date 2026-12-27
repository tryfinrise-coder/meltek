import { useMemo, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { HiOutlineCube, HiOutlineDocumentAdd, HiOutlineDocumentDuplicate, HiOutlineFilter, HiOutlineViewGrid, HiOutlineClipboardList, HiOutlineChip, HiOutlineDownload, HiOutlineSearch } from 'react-icons/hi';
import { CPO_TYPES, CPO_TYPE_LABEL, type CpoType } from '@meltek/schema';
import { api } from '../shared/api';
import { usePermission } from '../auth/session';
import { saveWorkbook } from '../shared/xlsxWriter';
import { Skeleton } from '../shared/primitives';
import { HeadTools, InvHero, Kpi, NoAccess, Tag, day, fmt, text, today } from './common';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const TYPE_TAG: Record<CpoType, [string, string]> = { single: ['approved', 'Single PO'], scatter: ['partial', 'Scatter PO'], rc: ['pending', 'RC PO'] };

/** Customer Order → CPO Pendency, as in the old system: what each order still needs, and a way to plan its production. */
export function CpoPendencyPage() {
  const canView = usePermission('cpo.view');
  const canPlan = usePermission('production.create');
  const rows = useQuery({ queryKey: ['cpo', 'pendency'], queryFn: api.cpoPendency, enabled: canView });
  const masters = useQueries({ queries: (['fg', 'sfg', 'customer'] as const).map(kind => ({ queryKey: ['master', kind], queryFn: () => api.listMaster(kind), enabled: canView })) });
  const byId = useMemo(() => new Map(masters.flatMap(query => query.data ?? []).map(record => [record.id, record])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    masters.map(query => query.data));
  const [search, setSearch] = useState('');
  const [type, setType] = useState<CpoType | ''>('');
  const [month, setMonth] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [pendingOnly, setPendingOnly] = useState(false);
  if (!canView) return <NoAccess page="CPO Pendency" />;

  const needle = search.trim().toLowerCase();
  const shown = (rows.data ?? []).filter(row => {
    const item = byId.get(row.itemId);
    const date = row.lastDelDate ?? '';
    return (!type || row.type === type) && (!pendingOnly || row.pending > 0)
      && (!month || (date && Number(date.slice(5, 7)) === Number(month)))
      && (!from || (date && date >= from)) && (!to || (date && date <= to))
      && (!needle || `${row.code} ${text(byId.get(row.customerId)?.data.name)} ${item?.code ?? ''} ${text(item?.data.itemName)}`.toLowerCase().includes(needle));
  });
  const count = (kind: CpoType) => shown.filter(row => row.type === kind).length;

  const exportExcel = () => saveWorkbook(`Meltek_cpo_pendency_${today()}.xlsx`, [{
    name: 'CPO pendency',
    columns: [{ header: '#', kind: 'number', width: 6 }, { header: 'POR No.', width: 12 }, { header: 'PO Type', width: 12 }, { header: 'RO No.', width: 14 }, { header: 'Customer', width: 36 },
      { header: 'Item Code', width: 12 }, { header: 'Item Name', width: 50 }, { header: 'Last Del. Date', width: 14 }, { header: 'Schedule Qty', kind: 'number', width: 12 },
      { header: 'Delivered Qty', kind: 'number', width: 12 }, { header: 'In Prod.', kind: 'number', width: 10 }, { header: 'Allocated Qty', kind: 'number', width: 12 }, { header: 'Pending Qty', kind: 'number', width: 12 }],
    rows: shown.map((row, i) => [i + 1, row.code, TYPE_TAG[row.type][1], row.roNo ?? '', text(byId.get(row.customerId)?.data.name), byId.get(row.itemId)?.code ?? '',
      text(byId.get(row.itemId)?.data.itemName), day(row.lastDelDate), row.schedule, row.delivered, row.inProd, row.allocated, row.pending]),
  }]);

  return (
    <div className="flex flex-col gap-2">
      <InvHero icon={HiOutlineClipboardList} title="Customer Order Pendency Report" />
      <HeadTools>
        <label className="ux-search">
          <HiOutlineSearch aria-hidden="true" />
          <input type="search" placeholder="Search by POR No., Customer, Item Code, or Item Name" value={search} aria-label="Search pendency" onChange={event => setSearch(event.target.value)} />
        </label>
        <select className="st-in" style={{ width: 'auto' }} aria-label="PO type" value={type} onChange={event => setType(event.target.value as CpoType | '')}>
          <option value="">All Types</option>
          {CPO_TYPES.map(kind => <option key={kind} value={kind}>{TYPE_TAG[kind][1]}</option>)}
        </select>
        <select className="st-in" style={{ width: 'auto' }} aria-label="Month of last delivery date" value={month} onChange={event => setMonth(event.target.value)}>
          <option value="">Select Month</option>
          {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
        </select>
        <input className="st-in" style={{ width: 'auto' }} type="date" aria-label="Last delivery from" value={from} onChange={event => setFrom(event.target.value)} />
        <input className="st-in" style={{ width: 'auto' }} type="date" aria-label="Last delivery to" value={to} min={from || undefined} onChange={event => setTo(event.target.value)} />
        <label className="flex items-center gap-1.5 whitespace-nowrap text-[13px]"><input type="checkbox" checked={pendingOnly} onChange={event => setPendingOnly(event.target.checked)} />Pending only</label>
        <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!shown.length}><HiOutlineDownload aria-hidden="true" /></button>
      </HeadTools>
      <dl className="st-cards kpis">
        <Kpi label="Total results" value={shown.length} foot="Matching filters" icon={HiOutlineFilter} />
        <Kpi label="Pending qty" tone="warn" value={shown.reduce((sum, row) => sum + row.pending, 0)} format={fmt} foot="Items awaiting production" icon={HiOutlineCube} />
        <Kpi label="Single POs" tone="ok" value={count('single')} foot="Standard orders" icon={HiOutlineDocumentAdd} />
        <Kpi label="Scatter POs" tone="hold" value={count('scatter')} foot="Scattered deliveries" icon={HiOutlineViewGrid} />
        <Kpi label="RC POs" value={count('rc')} foot="Rate contracts" icon={HiOutlineDocumentDuplicate} />
      </dl>
      <section className="ux-card">
        {rows.isLoading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : (
          <div className="overflow-x-auto">
            <table className="ux-table st-table cpo-dense">
              <thead><tr>
                <th className="r">#</th><th>POR No.</th><th>PO Type</th><th>Customer</th><th>Item Code</th><th>Item Name</th><th>Last Del. Date</th>
                <th className="r">Schedule Qty</th><th className="r">Delivered Qty</th><th className="r">In Prod.</th><th className="r">Allocated Qty</th><th className="r">Pending Qty</th><th>Covered</th>{canPlan && <th>Plan Prod.</th>}
              </tr></thead>
              <tbody>
                {shown.map((row, i) => {
                  const item = byId.get(row.itemId);
                  const share = (qty: number) => `${row.schedule > 0 ? Math.min(100, (qty / row.schedule) * 100) : 0}%`;
                  const covered = row.schedule > 0 ? Math.round(((row.schedule - row.pending) / row.schedule) * 100) : 0;
                  const days = row.lastDelDate ? Math.round((Date.parse(row.lastDelDate) - Date.parse(today())) / 86400000) : null;
                  return (
                    <tr key={`${row.cpoId}#${row.key}`}>
                      <td className="r num">{i + 1}</td>
                      <td className="num whitespace-nowrap"><b>{row.code}</b>{row.roNo && <small className="st-dim block">{row.roNo}</small>}</td>
                      <td className="whitespace-nowrap"><Tag tone={TYPE_TAG[row.type][0]}>{CPO_TYPE_LABEL[row.type].replace('Rate Contract PO', 'RC PO')}</Tag></td>
                      <td>{text(byId.get(row.customerId)?.data.name) || '—'}</td>
                      <td className="num whitespace-nowrap">{item?.code ?? '—'}</td>
                      <td className="wrap">{item ? text(item.data.itemName) : 'Item no longer exists'}</td>
                      <td className="whitespace-nowrap">{day(row.lastDelDate)}
                        {row.pending > 0 && days !== null && days <= 7 && <small className={`cpo-due ${days < 0 ? 'late' : ''}`}>{days < 0 ? `Overdue by ${-days} day${days === -1 ? '' : 's'}` : days === 0 ? 'Due today' : `Due in ${days} day${days === 1 ? '' : 's'}`}</small>}</td>
                      <td className="r num">{fmt(row.schedule)}</td>
                      <td className="r num st-pos">{fmt(row.delivered)}</td>
                      <td className="r num">{fmt(row.inProd)}</td>
                      <td className="r num">{fmt(row.allocated)}</td>
                      <td className={`r num ${row.pending ? 'st-neg' : 'st-zero'}`}><b>{fmt(row.pending)}</b></td>
                      <td><span className="cpo-cover" title={`Delivered ${fmt(row.delivered)} · Allocated ${fmt(row.allocated)} · In production ${fmt(row.inProd)} · Pending ${fmt(row.pending)}`}>
                        <span className="cpo-bar" role="img" aria-label={`${covered}% covered`}><i className="d" style={{ width: share(row.delivered) }} /><i className="a" style={{ width: share(row.allocated) }} /><i className="p" style={{ width: share(row.inProd) }} /></span>
                        <small className="num">{covered}%</small></span></td>
                      {canPlan && (
                        <td>{row.pending > 0 && (
                          <Link to="/customer-order/plan" search={{ cpo: row.cpoId, key: row.key }} className="ux-tool cpo-plan" aria-label={`Plan production for ${row.code}, ${item?.code ?? ''}`} title="Plan production">
                            <HiOutlineChip aria-hidden="true" />Plan
                          </Link>
                        )}</td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {shown.length > 0 && <p className="cpo-legend"><i className="d" />Delivered<i className="a" />Allocated from stock<i className="p" />In production</p>}
            {shown.length === 0 && <p className="st-empty">{rows.data?.length ? 'Nothing matches these filters.' : 'No customer order items yet.'}</p>}
          </div>
        )}
      </section>
    </div>
  );
}
