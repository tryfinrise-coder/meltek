import { useMemo, type ReactNode } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import type { IconType } from 'react-icons';
import {
  HiOutlineArchive, HiOutlineBadgeCheck, HiOutlineBell, HiOutlineChartBar, HiOutlineChip, HiOutlineClipboardCheck, HiOutlineClipboardList, HiOutlineClock,
  HiOutlineCube, HiOutlineCurrencyRupee, HiOutlineDatabase, HiOutlineExclamation, HiOutlineShoppingCart, HiOutlineTruck, HiOutlineUserGroup, HiOutlineUsers,
} from 'react-icons/hi';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CPO_TYPES, CPO_TYPE_LABEL, type CpoType } from '@meltek/schema';
import { api } from '../shared/api';
import { useCurrentUser, usePermission } from '../auth/session';
import { useKept } from '../shared/useKept';
import { openAlert, useWorkAlerts } from '../shared/useWorkAlerts';
import { Kpi, nameOf, stampLines, text, today, useItems } from './common';

/** ₹63.41 Cr, ₹62.34 L, ₹8,500: short enough for a card. */
export const short = (value: number) => (value >= 1e7 ? `₹${(value / 1e7).toFixed(2)} Cr` : value >= 1e5 ? `₹${(value / 1e5).toFixed(2)} L` : `₹${Math.round(value).toLocaleString('en-IN')}`);
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
const MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
const SERIES: Record<CpoType, string> = { single: 'var(--series-1)', scatter: 'var(--series-2)', rc: 'var(--series-3)' };

function Panel({ icon: Icon, title, note, to, children }: { icon: IconType; title: string; note?: string; to?: string; children: ReactNode }) {
  return (
    <section className="master-card dash-panel">
      <header><Icon aria-hidden="true" /><h2>{title}</h2>{note && <small>{note}</small>}{to && <Link to={to} className="dash-more">View all</Link>}</header>
      {children}
    </section>
  );
}
/** A part-of-the-whole list: coloured dot, name, value and share, over one split bar. */
function Split({ parts, format }: { parts: { label: string; value: number; color: string }[]; format: (n: number) => string }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  return (
    <div className="dash-split">
      <div className="dash-split-bar" role="img" aria-label={parts.map(part => `${part.label} ${format(part.value)}`).join(', ')}>
        {parts.filter(part => part.value > 0).map(part => <i key={part.label} style={{ flexGrow: part.value, background: part.color }} title={`${part.label}: ${format(part.value)}`} />)}
      </div>
      <ul>{parts.map(part => (
        <li key={part.label}><i style={{ background: part.color }} aria-hidden="true" /><span>{part.label}</span><b className="num">{format(part.value)}</b>
          <em className="num">{total ? `${((part.value / total) * 100).toFixed(1)}%` : '—'}</em></li>
      ))}</ul>
    </div>
  );
}

export function MmsDashboard() {
  const user = useCurrentUser();
  const navigate = useNavigate();
  const can = { cpo: usePermission('cpo.view'), stock: usePermission('stock.view'), po: usePermission('purchase.view'), plan: usePermission('production.view'), grn: usePermission('inward.view') };
  const alerts = useWorkAlerts(true);
  const counts = useQuery({ queryKey: ['cpo', 'alerts'], queryFn: api.alerts, staleTime: 60_000 });
  const cpos = useQuery({ queryKey: ['cpo', 'list'], queryFn: api.cpos, enabled: can.cpo });
  const pendency = useQuery({ queryKey: ['cpo', 'pendency'], queryFn: api.cpoPendency, enabled: can.cpo });
  const customers = useQuery({ queryKey: ['master', 'customer'], queryFn: () => api.listMaster('customer'), enabled: can.cpo });
  const stock = useQuery({ queryKey: ['stock', 'rows'], queryFn: api.stock, enabled: can.stock });
  const register = useQuery({ queryKey: ['stock', 'register'], queryFn: api.stockRegister, enabled: can.stock });
  const pos = useQuery({ queryKey: ['inventory', 'po'], queryFn: api.pos, enabled: can.po });
  const plans = useQuery({ queryKey: ['inventory', 'plans'], queryFn: api.plans, enabled: can.plan });
  const grns = useQuery({ queryKey: ['inventory', 'grn'], queryFn: api.grns, enabled: can.grn });
  const items = useItems();
  const [measure, setMeasure] = useKept<'value' | 'orders'>('measure', 'value');

  const now = today();
  // The financial year runs April to March.
  const fy = Number(now.slice(0, 4)) - (Number(now.slice(5, 7)) < 4 ? 1 : 0);
  const orders = useMemo(() => (cpos.data ?? []).filter(order => order.data.poDate >= `${fy}-04-01` && order.data.poDate <= `${fy + 1}-03-31`), [cpos.data, fy]);
  const byType = (type: CpoType) => orders.filter(order => order.data.type === type);
  const valueOf = (list: typeof orders) => list.reduce((sum, order) => sum + order.data.value, 0);
  const trend = useMemo(() => MONTHS.map((month, i) => {
    const key = `${i < 9 ? fy : fy + 1}-${String(((i + 3) % 12) + 1).padStart(2, '0')}`;
    const inMonth = orders.filter(order => order.data.poDate.startsWith(key));
    return { month, ...Object.fromEntries(CPO_TYPES.map(type => { const list = inMonth.filter(order => order.data.type === type); return [type, measure === 'value' ? valueOf(list) : list.length]; })) };
  }), [orders, fy, measure]);
  const topCustomers = useMemo(() => {
    const sum = new Map<string, { orders: number; value: number }>();
    for (const order of orders) { const at = sum.get(order.data.customerId) ?? { orders: 0, value: 0 }; sum.set(order.data.customerId, { orders: at.orders + 1, value: at.value + order.data.value }); }
    return [...sum].sort((a, b) => b[1].value - a[1].value).slice(0, 10);
  }, [orders]);
  const customerName = (id: string) => text(customers.data?.find(customer => customer.id === id)?.data.name) || '—';

  const physical = useMemo(() => new Map((stock.data?.rows ?? []).map(row => [row.itemId, Math.max(0, row.qty.physical)])), [stock.data]);
  const stockValue = (kind: string) => items.items.filter(item => item.kind === kind).reduce((sum, item) => sum + (physical.get(item.id) ?? 0) * (Number(item.data.basePrice) || 0), 0);
  const inStock = (kind: string) => items.items.filter(item => item.kind === kind && (physical.get(item.id) ?? 0) > 0).length;
  const topFg = useMemo(() => items.items.filter(item => item.kind === 'fg').map(item => ({ item, qty: physical.get(item.id) ?? 0, value: (physical.get(item.id) ?? 0) * (Number(item.data.basePrice) || 0) }))
    .filter(row => row.value > 0).sort((a, b) => b.value - a.value).slice(0, 10), [items.items, physical]);

  const coming = register.data?.mip.filter(line => line.pending > 0) ?? [];
  const openPlans = (plans.data ?? []).filter(plan => !['completed', 'cancelled'].includes(plan.data.status));
  const pendingLines = (pendency.data ?? []).filter(row => row.delivered < row.schedule);
  // An order is complete when every line has been delivered in full.
  const open = new Set(pendingLines.map(row => row.cpoId));
  const listed = new Set((pendency.data ?? []).map(row => row.cpoId));
  const done = [...listed].filter(id => !open.has(id)).length;

  const recent = useMemo(() => [
    ...(cpos.data ?? []).map(doc => ({ what: 'Customer order', code: doc.code, by: doc.createdByName ?? doc.createdBy, at: doc.createdAt, to: '/customer-order' })),
    ...(plans.data ?? []).map(doc => ({ what: 'Production plan', code: doc.code, by: doc.createdBy, at: doc.createdAt, to: '/production/plans' })),
    ...(pos.data ?? []).map(doc => ({ what: 'Purchase order', code: doc.code, by: doc.createdBy, at: doc.createdAt, to: '/purchase/orders' })),
    ...(grns.data ?? []).map(doc => ({ what: 'Material inward', code: doc.code, by: doc.createdBy, at: doc.createdAt, to: '/inventory/inward' })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8), [cpos.data, plans.data, pos.data, grns.data]);

  const hour = new Date().getHours();
  const figure = (n: number) => (measure === 'value' ? short(n) : n.toLocaleString('en-IN'));
  return (
    <div className="cpo-page dash flex flex-col gap-2">
      <header className="inv-head dash-hello">
        <div><h1>Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}{user?.name ? `, ${user.name}` : ''}</h1>
          <p>{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · Showing FY {fy}-{String(fy + 1).slice(2)}</p></div>
      </header>

      {alerts.length > 0 && (
        <section className="dash-alerts" aria-label="Needs attention">
          {alerts.map(alert => (
            <button key={alert.id} type="button" className={`dash-alert ${alert.tone}`} title={alert.detail} onClick={() => openAlert(alert, to => void navigate({ to }))}>
              {alert.tone === 'warn' ? <HiOutlineExclamation aria-hidden="true" /> : <HiOutlineBell aria-hidden="true" />}<span>{alert.title}</span>
            </button>
          ))}
        </section>
      )}

      <div className="dash-grid two">
        {can.cpo && <Panel icon={HiOutlineClipboardList} title="Order Statistics" note={count(orders.length, 'order')}>
          <dl className="st-cards kpis">
            <Kpi label="Total orders" value={valueOf(orders)} format={short} foot={count(orders.length, 'order')} icon={HiOutlineCurrencyRupee} />
            {CPO_TYPES.map(type => <Kpi key={type} label={CPO_TYPE_LABEL[type]} tone={type === 'rc' ? 'ok' : type === 'scatter' ? 'hold' : 'info'} value={valueOf(byType(type))} format={short}
              foot={count(byType(type).length, 'order')} share={valueOf(orders) ? (valueOf(byType(type)) / valueOf(orders)) * 100 : 0} />)}
          </dl>
        </Panel>}
        {can.stock && <Panel icon={HiOutlineArchive} title="Stock Statistics" note={`Total value ${short(stockValue('rm') + stockValue('sfg') + stockValue('fg'))}`}>
          <dl className="st-cards kpis">
            <Kpi label="RM stock" tone="hold" value={stockValue('rm')} format={short} foot={count(inStock('rm'), 'item')} icon={HiOutlineCube} />
            <Kpi label="SFG stock" value={stockValue('sfg')} format={short} foot={count(inStock('sfg'), 'item')} icon={HiOutlineCube} />
            <Kpi label="FG stock" tone="ok" value={stockValue('fg')} format={short} foot={count(inStock('fg'), 'item')} icon={HiOutlineCube} />
            <Kpi label="Low stock" tone="warn" value={counts.data?.lowItems ?? 0} foot="At reorder level" icon={HiOutlineExclamation} />
          </dl>
        </Panel>}
        {can.po && can.stock && <Panel icon={HiOutlineShoppingCart} title="Purchase Statistics" note={count(pos.data?.length ?? 0, 'PO')}>
          <dl className="st-cards kpis">
            <Kpi label="PO pendency" value={coming.length} foot="Lines still to come" icon={HiOutlineClipboardList} />
            <Kpi label="PO delayed" tone="warn" value={coming.filter(line => line.due && line.due < now).length} foot="Past the delivery date" icon={HiOutlineClock} />
            <Kpi label="PO approval" tone="hold" value={counts.data?.draftPos ?? 0} foot="Awaiting approval" icon={HiOutlineBadgeCheck} />
            <Kpi label="Pending PO value" tone="ok" value={Object.values(register.data?.figures ?? {}).reduce((sum, item) => sum + item.mipValue, 0)} format={short} foot="Yet to receive" icon={HiOutlineCurrencyRupee} />
          </dl>
        </Panel>}
        <Panel icon={HiOutlineClock} title="Operations Pending">
          <dl className="st-cards kpis">
            {can.plan && <Kpi label="Production" value={openPlans.length} foot="Plans in progress" icon={HiOutlineChip} />}
            {can.plan && <Kpi label="Job work" tone="hold" value={openPlans.filter(plan => plan.data.jobOrder && plan.data.jobOrder.vendorId).length} foot="With job workers" icon={HiOutlineUserGroup} />}
            {can.grn && <Kpi label="IQC pending" tone="warn" value={counts.data?.iqcGrns ?? 0} foot="Awaiting inspection" icon={HiOutlineClipboardCheck} />}
            {can.cpo && <Kpi label="CPO pendency" tone="warn" value={pendingLines.length} foot="Order lines pending" icon={HiOutlineTruck} />}
          </dl>
        </Panel>
      </div>

      {can.cpo && <div className="dash-grid wide">
        <Panel icon={HiOutlineChartBar} title="Orders Trend" note="By PO date">
          <div className="dash-chart-tools">
            <ul className="dash-legend">{CPO_TYPES.map(type => <li key={type}><i style={{ background: SERIES[type] }} aria-hidden="true" />{CPO_TYPE_LABEL[type]}</li>)}</ul>
            <div className="uz-section" role="tablist" aria-label="Measure">
              <button type="button" role="tab" aria-selected={measure === 'value'} onClick={() => setMeasure('value')}>Value (₹)</button>
              <button type="button" role="tab" aria-selected={measure === 'orders'} onClick={() => setMeasure('orders')}>No. of orders</button>
            </div>
          </div>
          <div className="dash-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trend} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2} barCategoryGap="22%">
                <CartesianGrid vertical={false} stroke="var(--line)" />
                <XAxis dataKey="month" tickLine={false} axisLine={{ stroke: 'var(--line-strong)' }} tick={{ fill: 'var(--text-2)', fontSize: 11 }} />
                <YAxis width={62} tickLine={false} axisLine={false} allowDecimals={false} tick={{ fill: 'var(--text-2)', fontSize: 11 }} tickFormatter={figure} />
                <Tooltip cursor={{ fill: 'color-mix(in srgb, var(--text) 5%, transparent)' }} formatter={(value, name) => [figure(Number(value)), CPO_TYPE_LABEL[name as CpoType]]}
                  contentStyle={{ background: 'var(--surface-1)', border: '1px solid var(--line)', borderRadius: 10, fontSize: 12, color: 'var(--text)' }} itemStyle={{ color: 'var(--text)' }} labelStyle={{ color: 'var(--text-2)' }} />
                {CPO_TYPES.map(type => <Bar key={type} dataKey={type} fill={SERIES[type]} radius={[4, 4, 0, 0]} maxBarSize={18} />)}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <div className="flex flex-col gap-2">
          <Panel icon={HiOutlineCurrencyRupee} title="Value Distribution" note={short(valueOf(orders))}>
            <Split format={short} parts={CPO_TYPES.map(type => ({ label: CPO_TYPE_LABEL[type], value: valueOf(byType(type)), color: SERIES[type] }))} />
          </Panel>
          <Panel icon={HiOutlineClipboardCheck} title="Order Summary" note={listed.size ? `${Math.round((done / listed.size) * 100)}% completed` : undefined}>
            <Split format={n => n.toLocaleString('en-IN')} parts={[{ label: 'Completed', value: done, color: 'var(--series-3)' }, { label: 'Pending', value: open.size, color: 'var(--series-2)' }]} />
          </Panel>
        </div>
      </div>}

      <div className="dash-grid two">
        {can.cpo && <Panel icon={HiOutlineUsers} title="Top 10 Customers" note="Order value, this year" to="/customer-order">
          <table className="dash-table"><thead><tr><th>#</th><th>Customer</th><th className="r">PO</th><th className="r">Value</th></tr></thead>
            <tbody>{topCustomers.map(([id, sum], i) => <tr key={id}><td className="num">{i + 1}</td><td>{customerName(id)}</td><td className="r num">{sum.orders}</td><td className="r num"><b>{short(sum.value)}</b></td></tr>)}
              {!topCustomers.length && <tr><td colSpan={4} className="dash-none">No orders this year yet.</td></tr>}</tbody></table>
        </Panel>}
        {can.stock && <Panel icon={HiOutlineCube} title="Top FG by Stock Value" to="/inventory/stock">
          <table className="dash-table"><thead><tr><th>#</th><th>Item</th><th className="r">Qty</th><th className="r">Value</th></tr></thead>
            <tbody>{topFg.map((row, i) => <tr key={row.item.id}><td className="num">{i + 1}</td><td>{nameOf(row.item)}</td><td className="r num">{row.qty.toLocaleString('en-IN')}</td><td className="r num"><b>{short(row.value)}</b></td></tr>)}
              {!topFg.length && <tr><td colSpan={4} className="dash-none">No finished goods in stock.</td></tr>}</tbody></table>
        </Panel>}
        {can.stock && <Panel icon={HiOutlineDatabase} title="Stock Value" to="/inventory/stock">
          <Split format={short} parts={[{ label: 'RM', value: stockValue('rm'), color: 'var(--series-1)' }, { label: 'SFG', value: stockValue('sfg'), color: 'var(--series-2)' }, { label: 'FG', value: stockValue('fg'), color: 'var(--series-3)' }]} />
          <ul className="dash-masters">{(['rm', 'sfg', 'fg'] as const).map(kind => (
            <li key={kind}><Link to="/master/$kind" params={{ kind }}><b className="num">{items.items.filter(item => item.kind === kind).length.toLocaleString('en-IN')}</b><span>{kind.toUpperCase()} items</span></Link></li>
          ))}</ul>
        </Panel>}
        <Panel icon={HiOutlineClock} title="Recent Activity">
          <table className="dash-table"><thead><tr><th>Activity</th><th>Reference</th><th>By</th><th className="r">Time</th></tr></thead>
            <tbody>{recent.map(row => <tr key={row.what + row.code}><td>{row.what}</td><td><Link to={row.to} className="m-code">{row.code}</Link></td><td className="dash-by">{row.by ?? '—'}</td><td className="r num">{stampLines(row.at)}</td></tr>)}
              {!recent.length && <tr><td colSpan={4} className="dash-none">Nothing yet.</td></tr>}</tbody></table>
        </Panel>
      </div>
    </div>
  );
}
