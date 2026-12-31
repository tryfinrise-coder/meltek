import { Fragment, useEffect, useRef, useState, useMemo, type CSSProperties, type ReactNode } from 'react';
import { Link, useNavigate } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import type { IconType } from 'react-icons';
import {
  HiOutlineArchive, HiOutlineBadgeCheck, HiOutlineBell, HiOutlineChartBar, HiOutlineChip, HiOutlineClipboardCheck, HiOutlineClipboardList, HiOutlineClock,
  HiOutlineCube, HiOutlineCurrencyRupee, HiOutlineDatabase, HiOutlineExclamation, HiOutlineShoppingCart, HiOutlineTruck, HiOutlineUserGroup, HiOutlineUsers,
} from 'react-icons/hi';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CPO_TYPES, CPO_TYPE_LABEL, PLAN_STATUSES, PLAN_STATUS_LABEL, PO_STATUS_LABEL, type CpoType } from '@meltek/schema';
import { api } from '../shared/api';
import { useCurrentUser, usePermission } from '../auth/session';
import { useKept } from '../shared/useKept';
import { openAlert, useWorkAlerts } from '../shared/useWorkAlerts';
import { OrderLink, day, fmt, nameOf, text, today, useItems, useVendors, when } from './common';

/** ₹63.41 Cr, ₹62.34 L, ₹8,500: short enough for a card. */
export const short = (value: number) => (value >= 1e7 ? `₹${(value / 1e7).toFixed(2)} Cr` : value >= 1e5 ? `₹${(value / 1e5).toFixed(2)} L` : `₹${Math.round(value).toLocaleString('en-IN')}`);
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
const MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
const SERIES: Record<CpoType, string> = { single: 'var(--series-1)', scatter: 'var(--series-2)', rc: 'var(--series-3)' };
const TONE = { blue: '#2563eb', green: '#16a34a', amber: '#d97706', red: '#dc2626', violet: '#7c3aed', teal: '#0d9488' };
const plain = (n: number) => n.toLocaleString('en-IN');

function Panel({ icon: Icon, title, note, to, children }: { icon: IconType; title: string; note?: string; to?: string; children: ReactNode }) {
  return (
    <section className="d3-panel">
      <header><span className="d3-orb small"><Icon aria-hidden="true" /></span><h2>{title}</h2>{note && <small>{note}</small>}{to && <Link to={to} className="d3-more">View all</Link>}</header>
      {children}
    </section>
  );
}
/** A figure that counts up to its value (and on from the last one when it changes). */
function Count({ value, format = plain }: { value: number; format?: (n: number) => string }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(value); return; }
    const start = performance.now(); const first = from.current;
    let frame = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - start) / 900);
      const at = first + (value - first) * (1 - (1 - t) ** 3);
      from.current = at;
      setShown(t === 1 ? value : Number.isInteger(value) ? Math.round(at) : at);
      if (t < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{format(shown)}</>;
}
/** A tile: icon, figure and what it counts; it opens the page behind the figure. */
function Tile({ label, value, format, foot, icon: Icon, tone, to, share }: { label: string; value: number; format?: (n: number) => string; foot: string; icon: IconType; tone: string; to: string; share?: number }) {
  return (
    <Link to={to} className="d3-tile" style={{ '--tone': tone } as CSSProperties} title={`Open ${label}`}>
      <span className="d3-orb"><Icon aria-hidden="true" /></span>
      <span className="d3-tile-label">{label}</span>
      <b className="num"><Count value={value} format={format} /></b>
      {share !== undefined && <span className="d3-meter" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, share))}%` }} /></span>}
      <small>{foot}</small>
    </Link>
  );
}
/** A due date; a missed one is red with a warning mark. */
function Due({ date, late, word }: { date: string | null; late: boolean; word: string }) {
  return <td className={`r num${late ? ' d3-low' : ''}`} title={late ? word : undefined}>{late && <HiOutlineExclamation aria-label={word} />}{day(date)}</td>;
}
/** Counts side by side: name, figure and a bar against the largest (or `of`). */
function Bars({ rows, of, format = plain }: { rows: { label: string; value: number; tone: string }[]; of?: number; format?: (n: number) => string }) {
  const top = of ?? Math.max(1, ...rows.map(row => row.value));
  return (
    <ul className="d3-bars">{rows.map(row => (
      <li key={row.label} style={{ '--tone': row.tone } as CSSProperties}><span>{row.label}</span><b className="num">{format(row.value)}</b>
        <i className="d3-meter" aria-hidden="true"><i style={{ width: `${top ? Math.min(100, (row.value / top) * 100) : 0}%` }} /></i></li>
    ))}</ul>
  );
}
/** A ring split by share, with the total in the hole. */
function Pie3D({ parts, format, middle }: { parts: { label: string; value: number; color: string }[]; format: (n: number) => string; middle: [string, string] }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  let at = 0;
  const cone = total ? `conic-gradient(from -40deg, ${parts.map(part => { const from = at; at += (part.value / total) * 100; return `${part.color} ${from}% ${at}%`; }).join(', ')})` : 'var(--surface-3)';
  return (
    <div className="d3-pie-wrap">
      <div className="d3-pie" style={{ '--pie': cone } as CSSProperties} role="img" aria-label={parts.map(part => `${part.label} ${format(part.value)}`).join(', ')}>
        <i />
        <div className="d3-pie-mid"><b className="num">{middle[0]}</b><span>{middle[1]}</span></div>
      </div>
      <ul className="d3-legend">{parts.map(part => (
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
  const dispatches = useQuery({ queryKey: ['cpo', 'dispatch'], queryFn: api.dispatches, enabled: can.cpo });
  const vendors = useVendors();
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

  const onHand = useMemo(() => new Map((stock.data?.rows ?? []).map(row => [row.itemId, row.qty.physical])), [stock.data]);
  // A negative balance is worth nothing.
  const physical = useMemo(() => new Map([...onHand].map(([id, qty]) => [id, Math.max(0, qty)])), [onHand]);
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

  const month = now.slice(0, 7);
  const ordersMonth = (cpos.data ?? []).filter(order => order.data.poDate.startsWith(month));
  const sentMonth = (dispatches.data ?? []).filter(sent => !sent.data.cancelled && sent.data.date.startsWith(month));
  const grnMonth = (grns.data ?? []).filter(grn => !grn.data.cancelled && grn.createdAt.startsWith(month));
  const madeMonth = (plans.data ?? []).filter(plan => plan.data.completedAt?.startsWith(month));
  const lines = pendency.data ?? [];
  const add = (key: 'schedule' | 'delivered' | 'allocated' | 'inProd' | 'pending') => lines.reduce((sum, row) => sum + row[key], 0);
  const rm = items.items.filter(item => item.kind === 'rm');
  const reorder = rm.filter(item => Number(item.data.reorderLevel) > 0 && (onHand.get(item.id) ?? 0) <= Number(item.data.reorderLevel))
    .sort((a, b) => (onHand.get(a.id) ?? 0) / Number(a.data.reorderLevel) - (onHand.get(b.id) ?? 0) / Number(b.data.reorderLevel));
  const due = [...pendingLines].sort((a, b) => (a.lastDelDate ?? '9').localeCompare(b.lastDelDate ?? '9')).slice(0, 8);
  const running = [...openPlans].sort((a, b) => (a.data.dueDate ?? '9').localeCompare(b.data.dueDate ?? '9')).slice(0, 8);
  const expected = [...coming].sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9')).slice(0, 8);
  const topVendors = useMemo(() => {
    const sum = new Map<string, { pos: number; value: number }>();
    for (const po of pos.data ?? []) {
      if (po.data.cancelled || po.createdAt < `${fy}-04-01`) continue;
      const at = sum.get(po.data.vendorId) ?? { pos: 0, value: 0 };
      sum.set(po.data.vendorId, { pos: at.pos + 1, value: at.value + po.data.lines.reduce((total, line) => total + (line.status === 'rejected' ? 0 : line.qty * line.rate), 0) });
    }
    return [...sum].sort((a, b) => b[1].value - a[1].value).slice(0, 8);
  }, [pos.data, fy]);
  const poCount = (status: string) => (pos.data ?? []).filter(po => (po.data.cancelled ? 'cancelled' : po.data.status) === status).length;
  const itemOf = (id: string) => items.byId.get(id);
  const late = (date: string | null) => Boolean(date && date < now);

  const hour = new Date().getHours();
  const figure = (n: number) => (measure === 'value' ? short(n) : plain(n));
  const total = valueOf(orders);
  const stockTotal = stockValue('rm') + stockValue('sfg') + stockValue('fg');
  const ACTIVITY: Record<string, [IconType, string]> = { 'Customer order': [HiOutlineClipboardList, TONE.blue], 'Production plan': [HiOutlineChip, TONE.violet], 'Purchase order': [HiOutlineShoppingCart, TONE.amber], 'Material inward': [HiOutlineTruck, TONE.green] };
  return (
    <div className="d3 flex flex-col">
      <header className="d3-hero">
        <div className="d3-hero-text">
          <span className="d3-kicker">MMS · FY {fy}-{String(fy + 1).slice(2)}</span>
          <h1>Good {hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}{user?.name ? `, ${user.name}` : ''}</h1>
          <p>{new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
          {alerts.length > 0 && <div className="d3-alerts" aria-label="Needs attention">
            {alerts.map(alert => (
              <button key={alert.id} type="button" className={`d3-alert ${alert.tone}`} title={alert.detail} onClick={() => openAlert(alert, to => void navigate({ to }))}>
                {alert.tone === 'warn' ? <HiOutlineExclamation aria-hidden="true" /> : <HiOutlineBell aria-hidden="true" />}<span>{alert.title}</span>
              </button>
            ))}
          </div>}
        </div>
        <div className="d3-hero-stats">
          {can.cpo && <div><span>Orders this year</span><b className="num"><Count value={total} format={short} /></b><small>{count(orders.length, 'order')}</small></div>}
          {can.stock && <div><span>Stock value</span><b className="num"><Count value={stockTotal} format={short} /></b><small>RM + SFG + FG</small></div>}
          {can.plan && <div><span>In production</span><b className="num"><Count value={openPlans.length} /></b><small>Open plans</small></div>}
        </div>
        <div className="d3-cube" aria-hidden="true"><i /><i /><i /><i /><i /><i /></div>
      </header>

      <div className="d3-grid groups">
        {can.cpo && <Panel icon={HiOutlineClipboardList} title="Order Statistics" note={count(orders.length, 'order')}>
          <div className="d3-tiles">
            <Tile to="/customer-order" label="Total orders" value={total} format={short} foot={count(orders.length, 'order')} icon={HiOutlineCurrencyRupee} tone={TONE.red} />
            {CPO_TYPES.map(type => <Tile key={type} to="/customer-order" label={CPO_TYPE_LABEL[type]} value={valueOf(byType(type))} format={short} foot={count(byType(type).length, 'order')} icon={HiOutlineClipboardList}
              tone={type === 'rc' ? TONE.teal : type === 'scatter' ? TONE.amber : TONE.blue} share={total ? (valueOf(byType(type)) / total) * 100 : 0} />)}
          </div>
        </Panel>}
        {can.stock && <Panel icon={HiOutlineArchive} title="Stock Statistics" note={`Total value ${short(stockTotal)}`}>
          <div className="d3-tiles">
            <Tile to="/inventory/stock" label="RM stock" value={stockValue('rm')} format={short} foot={count(inStock('rm'), 'item')} icon={HiOutlineCube} tone={TONE.amber} />
            <Tile to="/inventory/stock" label="SFG stock" value={stockValue('sfg')} format={short} foot={count(inStock('sfg'), 'item')} icon={HiOutlineCube} tone={TONE.violet} />
            <Tile to="/inventory/stock" label="FG stock" value={stockValue('fg')} format={short} foot={count(inStock('fg'), 'item')} icon={HiOutlineCube} tone={TONE.green} />
            <Tile to="/inventory/stock" label="Low stock" value={counts.data?.lowItems ?? 0} foot="At reorder level" icon={HiOutlineExclamation} tone={TONE.red} />
          </div>
        </Panel>}
        {can.po && can.stock && <Panel icon={HiOutlineShoppingCart} title="Purchase Statistics" note={count(pos.data?.length ?? 0, 'PO')}>
          <div className="d3-tiles">
            <Tile to="/purchase/pendency" label="PO pendency" value={coming.length} foot="Lines still to come" icon={HiOutlineClipboardList} tone={TONE.blue} />
            <Tile to="/purchase/pendency" label="PO delayed" value={coming.filter(line => line.due && line.due < now).length} foot="Past the delivery date" icon={HiOutlineClock} tone={TONE.red} />
            <Tile to="/purchase/draft" label="PO approval" value={counts.data?.draftPos ?? 0} foot="Awaiting approval" icon={HiOutlineBadgeCheck} tone={TONE.amber} />
            <Tile to="/purchase/pendency" label="Pending PO value" value={Object.values(register.data?.figures ?? {}).reduce((sum, item) => sum + item.mipValue, 0)} format={short} foot="Yet to receive" icon={HiOutlineCurrencyRupee} tone={TONE.green} />
          </div>
        </Panel>}
        <Panel icon={HiOutlineClock} title="Operations Pending">
          <div className="d3-tiles">
            {can.plan && <Tile to="/production/plans" label="Production" value={openPlans.length} foot="Plans in progress" icon={HiOutlineChip} tone={TONE.violet} />}
            {can.plan && <Tile to="/production/job-register" label="Job work" value={openPlans.filter(plan => plan.data.jobOrder && plan.data.jobOrder.vendorId).length} foot="With job workers" icon={HiOutlineUserGroup} tone={TONE.amber} />}
            {can.grn && <Tile to="/inventory/iqc" label="IQC pending" value={counts.data?.iqcGrns ?? 0} foot="Awaiting inspection" icon={HiOutlineClipboardCheck} tone={TONE.teal} />}
            {can.cpo && <Tile to="/customer-order/pendency" label="CPO pendency" value={pendingLines.length} foot="Order lines pending" icon={HiOutlineTruck} tone={TONE.red} />}
          </div>
        </Panel>
      </div>

      <div className="d3-grid lists">
        {can.cpo && <Panel icon={HiOutlineTruck} title="Order Fulfilment" note="Quantity, all open orders">
          <Bars of={add('schedule')} format={fmt} rows={[{ label: 'Ordered', value: add('schedule'), tone: TONE.blue }, { label: 'Delivered', value: add('delivered'), tone: TONE.green }, { label: 'Ready in stock', value: add('allocated'), tone: TONE.teal },
            { label: 'In production', value: add('inProd'), tone: TONE.violet }, { label: 'Pending', value: add('pending'), tone: TONE.red }]} />
        </Panel>}
        {can.plan && <Panel icon={HiOutlineChip} title="Production Status" note={count(plans.data?.length ?? 0, 'plan')} to="/production/plans">
          <Bars rows={PLAN_STATUSES.map((status, i) => ({ label: PLAN_STATUS_LABEL[status], value: (plans.data ?? []).filter(plan => plan.data.status === status).length, tone: [TONE.amber, TONE.blue, TONE.violet, TONE.red, TONE.green][i]! }))} />
        </Panel>}
        {can.po && <Panel icon={HiOutlineShoppingCart} title="Purchase Order Status" note={count(pos.data?.length ?? 0, 'PO')} to="/purchase/orders">
          <Bars rows={([['pending', TONE.amber], ['partial', TONE.blue], ['approved', TONE.green], ['rejected', TONE.red], ['closed', TONE.violet]] as const).map(([status, tone]) => ({ label: PO_STATUS_LABEL[status], value: poCount(status), tone }))
            .concat({ label: 'Cancelled', value: poCount('cancelled'), tone: TONE.red })} />
        </Panel>}
        {can.stock && <Panel icon={HiOutlineArchive} title="Raw Material Health" note={count(rm.length, 'item')} to="/inventory/stock">
          <Bars of={rm.length} rows={[{ label: 'In stock', value: rm.filter(item => (onHand.get(item.id) ?? 0) > 0).length, tone: TONE.green }, { label: 'Zero stock', value: rm.filter(item => (onHand.get(item.id) ?? 0) === 0).length, tone: TONE.amber },
            { label: 'Negative stock', value: rm.filter(item => (onHand.get(item.id) ?? 0) < 0).length, tone: TONE.red }, { label: 'At reorder level', value: reorder.length, tone: TONE.violet },
            { label: 'On order (MIP)', value: rm.filter(item => (register.data?.figures[item.id]?.mip ?? 0) > 0).length, tone: TONE.blue }]} />
        </Panel>}
      </div>

      {can.cpo && <div className="d3-grid trend">
        <Panel icon={HiOutlineChartBar} title="Orders Trend" note="By PO date">
          <div className="d3-chart-tools">
            <ul className="d3-key">{CPO_TYPES.map(type => <li key={type}><i style={{ background: SERIES[type] }} aria-hidden="true" />{CPO_TYPE_LABEL[type]}</li>)}</ul>
            <div className="uz-section" role="tablist" aria-label="Measure">
              <button type="button" role="tab" aria-selected={measure === 'value'} onClick={() => setMeasure('value')}>Value (₹)</button>
              <button type="button" role="tab" aria-selected={measure === 'orders'} onClick={() => setMeasure('orders')}>No. of orders</button>
            </div>
          </div>
          <div className="d3-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={trend} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barGap={2} barCategoryGap="22%">
                <CartesianGrid vertical={false} stroke="var(--line)" />
                <XAxis dataKey="month" tickLine={false} axisLine={{ stroke: 'var(--line-strong)' }} tick={{ fill: 'var(--text-2)', fontSize: 11 }} />
                <YAxis width={62} tickLine={false} axisLine={false} allowDecimals={false} tick={{ fill: 'var(--text-2)', fontSize: 11 }} tickFormatter={figure} />
                <Tooltip cursor={{ fill: 'color-mix(in srgb, var(--text) 5%, transparent)' }} formatter={(value, name) => [figure(Number(value)), CPO_TYPE_LABEL[name as CpoType]]}
                  contentStyle={{ background: 'var(--surface-1)', border: '1px solid var(--line)', borderRadius: 12, fontSize: 12, color: 'var(--text)' }} itemStyle={{ color: 'var(--text)' }} labelStyle={{ color: 'var(--text-2)' }} />
                {CPO_TYPES.map(type => <Bar key={type} dataKey={type} fill={SERIES[type]} maxBarSize={18} radius={[4, 4, 0, 0]} />)}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel icon={HiOutlineCurrencyRupee} title="Value Distribution">
          <Pie3D format={short} middle={[short(total), 'Total value']} parts={CPO_TYPES.map(type => ({ label: CPO_TYPE_LABEL[type], value: valueOf(byType(type)), color: SERIES[type] }))} />
        </Panel>
        <Panel icon={HiOutlineClipboardCheck} title="Order Summary">
          <Pie3D format={plain} middle={[listed.size ? `${Math.round((done / listed.size) * 100)}%` : '—', 'Completed']} parts={[{ label: 'Completed', value: done, color: 'var(--series-3)' }, { label: 'Pending', value: open.size, color: 'var(--series-2)' }]} />
        </Panel>
      </div>}

      <div className="d3-grid lists">
        {can.cpo && <Panel icon={HiOutlineTruck} title="Deliveries Due" note={`${plain(pendingLines.length)} pending`} to="/customer-order/pendency">
          <table className="d3-table"><thead><tr><th>Item</th><th className="r w-qty">To send</th><th className="r w-due">Due</th></tr></thead>
            <tbody>{due.map((row, at) => <Fragment key={row.cpoId + row.key}>
              {row.cpoId !== due[at - 1]?.cpoId && <tr className="d3-group"><td colSpan={3}><div><OrderLink id={row.cpoId} code={row.code} /><span title={customerName(row.customerId)}>{customerName(row.customerId)}</span></div></td></tr>}
              <tr><td className="d3-clip" title={nameOf(itemOf(row.itemId))}>{nameOf(itemOf(row.itemId))}</td><td className="r num">{fmt(row.schedule - row.delivered)}</td><Due date={row.lastDelDate} late={late(row.lastDelDate)} word="Overdue" /></tr>
            </Fragment>)}
              {!due.length && <tr><td colSpan={3} className="d3-none">Nothing is waiting to be delivered.</td></tr>}</tbody></table>
        </Panel>}
        {can.plan && <Panel icon={HiOutlineChip} title="Production In Progress" note={`${plain(openPlans.length)} open`} to="/production/plans">
          <table className="d3-table"><thead><tr><th>Progress</th><th className="r w-made">Made</th><th className="r w-due">Due</th></tr></thead>
            <tbody>{running.map(plan => <Fragment key={plan.id}>
              <tr className="d3-group"><td colSpan={3}><div><Link to="/production/plans" className="m-code">{plan.code}</Link><span title={nameOf(itemOf(plan.data.itemId))}>{nameOf(itemOf(plan.data.itemId))}</span></div></td></tr>
              <tr><td><i className="d3-meter"><i style={{ width: `${Math.min(100, ((plan.data.produced ?? 0) / (plan.data.qty || 1)) * 100)}%` }} /></i></td>
                <td className="r num">{fmt(plan.data.produced ?? 0)} / {fmt(plan.data.qty)}</td><Due date={plan.data.dueDate} late={late(plan.data.dueDate)} word="Late" /></tr>
            </Fragment>)}
              {!running.length && <tr><td colSpan={3} className="d3-none">No plan is open.</td></tr>}</tbody></table>
        </Panel>}
        {can.po && can.stock && <Panel icon={HiOutlineShoppingCart} title="Material Expected" note={`${plain(coming.length)} lines`} to="/purchase/pendency">
          <table className="d3-table"><thead><tr><th>Item</th><th className="r w-qty">To come</th><th className="r w-due">Due</th></tr></thead>
            <tbody>{expected.map((line, at) => <Fragment key={line.po + line.itemId}>
              {line.po !== expected[at - 1]?.po && <tr className="d3-group"><td colSpan={3}><div><Link to="/purchase/pendency" className="m-code">{line.po}</Link><span title={line.vendor}>{line.vendor}</span></div></td></tr>}
              <tr><td className="d3-clip" title={nameOf(itemOf(line.itemId))}>{nameOf(itemOf(line.itemId))}</td><td className="r num">{fmt(line.pending)}</td><Due date={line.due} late={late(line.due)} word="Delayed" /></tr>
            </Fragment>)}
              {!expected.length && <tr><td colSpan={3} className="d3-none">Nothing is on order.</td></tr>}</tbody></table>
        </Panel>}
        {can.stock && <Panel icon={HiOutlineExclamation} title="Reorder Now" note={`${plain(reorder.length)} items`} to="/inventory/stock">
          <table className="d3-table"><thead><tr><th className="w-code">Code</th><th>Raw material</th><th className="r w-made">In stock</th><th className="r w-made">Reorder at</th></tr></thead>
            <tbody>{reorder.slice(0, 8).map(item => <tr key={item.id}><td><b>{item.code}</b></td><td className="d3-clip" title={nameOf(item)}>{nameOf(item)}</td>
              <td className="r num d3-low">{fmt(onHand.get(item.id) ?? 0)}</td><td className="r num">{fmt(Number(item.data.reorderLevel))}</td></tr>)}
              {!reorder.length && <tr><td colSpan={4} className="d3-none">Every raw material is above its reorder level.</td></tr>}</tbody></table>
        </Panel>}
      </div>

      <div className="d3-grid lists six">
        <Panel icon={HiOutlineClock} title="This Month" note={new Date().toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}>
          <div className="d3-tiles two">
            {can.cpo && <Tile to="/customer-order" label="Orders received" value={valueOf(ordersMonth)} format={short} foot={count(ordersMonth.length, 'order')} icon={HiOutlineClipboardList} tone={TONE.blue} />}
            {can.cpo && <Tile to="/customer-order/dispatch" label="Dispatched" value={sentMonth.reduce((sum, sent) => sum + sent.data.lines.reduce((total, line) => total + line.qty * line.rate, 0), 0)} format={short} foot={count(sentMonth.length, 'dispatch', 'dispatches')} icon={HiOutlineTruck} tone={TONE.green} />}
            {can.grn && <Tile to="/inventory/inward" label="Goods received" value={grnMonth.length} foot="GRNs" icon={HiOutlineArchive} tone={TONE.amber} />}
            {can.plan && <Tile to="/production/plans" label="Plans completed" value={madeMonth.length} foot={`${fmt(madeMonth.reduce((sum, plan) => sum + (plan.data.produced ?? 0), 0))} pieces made`} icon={HiOutlineBadgeCheck} tone={TONE.violet} />}
          </div>
        </Panel>
        {can.po && <Panel icon={HiOutlineUserGroup} title="Top Vendors" note="PO value, this year" to="/purchase/orders">
          <ol className="d3-rank">{topVendors.map(([id, sum], i) => (
            <li key={id}><em className="num">{i + 1}</em><div><span>{vendors.name(id)}</span><i className="d3-meter"><i style={{ width: `${(sum.value / (topVendors[0]![1].value || 1)) * 100}%` }} /></i></div><small className="num">{sum.pos} PO</small><b className="num">{short(sum.value)}</b></li>
          ))}{!topVendors.length && <li className="d3-none">No purchase orders this year yet.</li>}</ol>
        </Panel>}
        {can.cpo && <Panel icon={HiOutlineUsers} title="Top 10 Customers" note="This year" to="/customer-order">
          <ol className="d3-rank">{topCustomers.map(([id, sum], i) => (
            <li key={id}><em className="num">{i + 1}</em><div><span>{customerName(id)}</span><i className="d3-meter"><i style={{ width: `${(sum.value / (topCustomers[0]![1].value || 1)) * 100}%` }} /></i></div><small className="num">{sum.orders} PO</small><b className="num">{short(sum.value)}</b></li>
          ))}{!topCustomers.length && <li className="d3-none">No orders this year yet.</li>}</ol>
        </Panel>}
        {can.stock && <Panel icon={HiOutlineCube} title="Top FG by Stock Value" to="/inventory/stock">
          <ol className="d3-rank">{topFg.map((row, i) => (
            <li key={row.item.id}><em className="num">{i + 1}</em><div><span>{nameOf(row.item)}</span><i className="d3-meter"><i style={{ width: `${(row.value / (topFg[0]!.value || 1)) * 100}%` }} /></i></div><small className="num">{plain(row.qty)}</small><b className="num">{short(row.value)}</b></li>
          ))}{!topFg.length && <li className="d3-none">No finished goods with a value in stock.</li>}</ol>
        </Panel>}
        {can.stock && <Panel icon={HiOutlineDatabase} title="Stock Value" to="/inventory/stock">
          <Pie3D format={short} middle={[short(stockTotal), 'Total']} parts={[{ label: 'RM', value: stockValue('rm'), color: 'var(--series-1)' }, { label: 'SFG', value: stockValue('sfg'), color: 'var(--series-2)' }, { label: 'FG', value: stockValue('fg'), color: 'var(--series-3)' }]} />
          <ul className="d3-masters">{(['rm', 'sfg', 'fg'] as const).map(kind => (
            <li key={kind}><Link to="/master/$kind" params={{ kind }}><b className="num">{plain(items.items.filter(item => item.kind === kind).length)}</b><span>{kind.toUpperCase()} items</span></Link></li>
          ))}</ul>
        </Panel>}
        <Panel icon={HiOutlineClock} title="Recent Activity">
          <ul className="d3-feed">{recent.map(row => { const [Icon, tone] = ACTIVITY[row.what]!; return (
            <li key={row.what + row.code}><span className="d3-orb small" style={{ '--tone': tone } as CSSProperties}><Icon aria-hidden="true" /></span>
              <div><Link to={row.to}>{row.what} <b>{row.code}</b></Link><small>{row.by ?? '—'} · {when(row.at)}</small></div></li>
          ); })}{!recent.length && <li className="d3-none">Nothing yet.</li>}</ul>
        </Panel>
      </div>
    </div>
  );
}
