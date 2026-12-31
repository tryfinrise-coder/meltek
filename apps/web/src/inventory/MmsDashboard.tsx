import { useMemo, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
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
import { nameOf, text, today, useItems, when } from './common';

/** ₹63.41 Cr, ₹62.34 L, ₹8,500: short enough for a card. */
export const short = (value: number) => (value >= 1e7 ? `₹${(value / 1e7).toFixed(2)} Cr` : value >= 1e5 ? `₹${(value / 1e5).toFixed(2)} L` : `₹${Math.round(value).toLocaleString('en-IN')}`);
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
const MONTHS = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
const SERIES: Record<CpoType, string> = { single: 'var(--series-1)', scatter: 'var(--series-2)', rc: 'var(--series-3)' };
const TONE = { blue: '#2563eb', green: '#16a34a', amber: '#d97706', red: '#dc2626', violet: '#7c3aed', teal: '#0d9488' };
const plain = (n: number) => n.toLocaleString('en-IN');

/** A card leans towards the pointer. */
const tilt = {
  onMouseMove: (event: MouseEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty('--ry', `${((event.clientX - box.left) / box.width - 0.5) * 12}deg`);
    event.currentTarget.style.setProperty('--rx', `${(0.5 - (event.clientY - box.top) / box.height) * 12}deg`);
  },
  onMouseLeave: (event: MouseEvent<HTMLElement>) => { event.currentTarget.style.removeProperty('--rx'); event.currentTarget.style.removeProperty('--ry'); },
};


function Panel({ icon: Icon, title, note, to, children }: { icon: IconType; title: string; note?: string; to?: string; children: ReactNode }) {
  return (
    <section className="d3-panel">
      <header><span className="d3-orb small"><Icon aria-hidden="true" /></span><h2>{title}</h2>{note && <small>{note}</small>}{to && <Link to={to} className="d3-more">View all</Link>}</header>
      {children}
    </section>
  );
}
/** A raised tile: glossy icon, figure and what it counts; it opens the page behind the figure. */
function Tile({ label, value, foot, icon: Icon, tone, to, share }: { label: string; value: string; foot: string; icon: IconType; tone: string; to: string; share?: number }) {
  return (
    <Link to={to} className="d3-tile" style={{ '--tone': tone } as CSSProperties} title={`Open ${label}`} {...tilt}>
      <span className="d3-orb"><Icon aria-hidden="true" /></span>
      <span className="d3-tile-label">{label}</span>
      <b className="num">{value}</b>
      {share !== undefined && <span className="d3-meter" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, share))}%` }} /></span>}
      <small>{foot}</small>
    </Link>
  );
}
/** A bar with a top and a side, so it stands on the chart floor. */
const DEPTH = 7;
function Bar3D({ x = 0, y = 0, width = 0, height = 0, fill }: { x?: number; y?: number; width?: number; height?: number; fill?: string }) {
  if (height <= 0) return null;
  const top = `${x},${y} ${x + DEPTH},${y - DEPTH} ${x + width + DEPTH},${y - DEPTH} ${x + width},${y}`;
  const side = `${x + width},${y} ${x + width + DEPTH},${y - DEPTH} ${x + width + DEPTH},${y + height - DEPTH} ${x + width},${y + height}`;
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} fill={fill} /><rect x={x} y={y} width={width} height={height} fill="url(#d3-gloss)" />
      <polygon points={top} fill={fill} /><polygon points={top} fill="#fff" opacity=".38" />
      <polygon points={side} fill={fill} /><polygon points={side} fill="#000" opacity=".3" />
    </g>
  );
}
/** A pie lying on the table: the same ring drawn in layers, the lower ones darker, with the total in the hole. */
function Pie3D({ parts, format, middle }: { parts: { label: string; value: number; color: string }[]; format: (n: number) => string; middle: [string, string] }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  let at = 0;
  const cone = total ? `conic-gradient(from -40deg, ${parts.map(part => { const from = at; at += (part.value / total) * 100; return `${part.color} ${from}% ${at}%`; }).join(', ')})` : 'var(--surface-3)';
  return (
    <div className="d3-pie-wrap">
      <div className="d3-pie" style={{ '--pie': cone } as CSSProperties} role="img" aria-label={parts.map(part => `${part.label} ${format(part.value)}`).join(', ')}>
        {Array.from({ length: 10 }, (_, layer) => <i key={layer} style={{ '--lift': `${(9 - layer) * 1.8}px` } as CSSProperties} data-top={layer === 9 || undefined} />)}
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
          {can.cpo && <div {...tilt}><span>Orders this year</span><b className="num">{short(total)}</b><small>{count(orders.length, 'order')}</small></div>}
          {can.stock && <div {...tilt}><span>Stock value</span><b className="num">{short(stockTotal)}</b><small>RM + SFG + FG</small></div>}
          {can.plan && <div {...tilt}><span>In production</span><b className="num">{plain(openPlans.length)}</b><small>Open plans</small></div>}
        </div>
        <div className="d3-cube" aria-hidden="true"><i /><i /><i /><i /><i /><i /></div>
      </header>

      <div className="d3-grid groups">
        {can.cpo && <Panel icon={HiOutlineClipboardList} title="Order Statistics" note={count(orders.length, 'order')}>
          <div className="d3-tiles">
            <Tile to="/customer-order" label="Total orders" value={short(total)} foot={count(orders.length, 'order')} icon={HiOutlineCurrencyRupee} tone={TONE.red} />
            {CPO_TYPES.map(type => <Tile key={type} to="/customer-order" label={CPO_TYPE_LABEL[type]} value={short(valueOf(byType(type)))} foot={count(byType(type).length, 'order')} icon={HiOutlineClipboardList}
              tone={type === 'rc' ? TONE.teal : type === 'scatter' ? TONE.amber : TONE.blue} share={total ? (valueOf(byType(type)) / total) * 100 : 0} />)}
          </div>
        </Panel>}
        {can.stock && <Panel icon={HiOutlineArchive} title="Stock Statistics" note={`Total value ${short(stockTotal)}`}>
          <div className="d3-tiles">
            <Tile to="/inventory/stock" label="RM stock" value={short(stockValue('rm'))} foot={count(inStock('rm'), 'item')} icon={HiOutlineCube} tone={TONE.amber} />
            <Tile to="/inventory/stock" label="SFG stock" value={short(stockValue('sfg'))} foot={count(inStock('sfg'), 'item')} icon={HiOutlineCube} tone={TONE.violet} />
            <Tile to="/inventory/stock" label="FG stock" value={short(stockValue('fg'))} foot={count(inStock('fg'), 'item')} icon={HiOutlineCube} tone={TONE.green} />
            <Tile to="/inventory/stock" label="Low stock" value={plain(counts.data?.lowItems ?? 0)} foot="At reorder level" icon={HiOutlineExclamation} tone={TONE.red} />
          </div>
        </Panel>}
        {can.po && can.stock && <Panel icon={HiOutlineShoppingCart} title="Purchase Statistics" note={count(pos.data?.length ?? 0, 'PO')}>
          <div className="d3-tiles">
            <Tile to="/purchase/pendency" label="PO pendency" value={plain(coming.length)} foot="Lines still to come" icon={HiOutlineClipboardList} tone={TONE.blue} />
            <Tile to="/purchase/pendency" label="PO delayed" value={plain(coming.filter(line => line.due && line.due < now).length)} foot="Past the delivery date" icon={HiOutlineClock} tone={TONE.red} />
            <Tile to="/purchase/draft" label="PO approval" value={plain(counts.data?.draftPos ?? 0)} foot="Awaiting approval" icon={HiOutlineBadgeCheck} tone={TONE.amber} />
            <Tile to="/purchase/pendency" label="Pending PO value" value={short(Object.values(register.data?.figures ?? {}).reduce((sum, item) => sum + item.mipValue, 0))} foot="Yet to receive" icon={HiOutlineCurrencyRupee} tone={TONE.green} />
          </div>
        </Panel>}
        <Panel icon={HiOutlineClock} title="Operations Pending">
          <div className="d3-tiles">
            {can.plan && <Tile to="/production/plans" label="Production" value={plain(openPlans.length)} foot="Plans in progress" icon={HiOutlineChip} tone={TONE.violet} />}
            {can.plan && <Tile to="/production/job-register" label="Job work" value={plain(openPlans.filter(plan => plan.data.jobOrder && plan.data.jobOrder.vendorId).length)} foot="With job workers" icon={HiOutlineUserGroup} tone={TONE.amber} />}
            {can.grn && <Tile to="/inventory/iqc" label="IQC pending" value={plain(counts.data?.iqcGrns ?? 0)} foot="Awaiting inspection" icon={HiOutlineClipboardCheck} tone={TONE.teal} />}
            {can.cpo && <Tile to="/customer-order/pendency" label="CPO pendency" value={plain(pendingLines.length)} foot="Order lines pending" icon={HiOutlineTruck} tone={TONE.red} />}
          </div>
        </Panel>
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
              <BarChart data={trend} margin={{ top: 14, right: 14, bottom: 0, left: 0 }} barGap={10} barCategoryGap="18%">
                <defs><linearGradient id="d3-gloss" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#fff" stopOpacity=".32" /><stop offset=".55" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity=".12" /></linearGradient></defs>
                <CartesianGrid vertical={false} stroke="var(--line)" />
                <XAxis dataKey="month" tickLine={false} axisLine={{ stroke: 'var(--line-strong)', strokeWidth: 3 }} tick={{ fill: 'var(--text-2)', fontSize: 11 }} />
                <YAxis width={62} tickLine={false} axisLine={false} allowDecimals={false} tick={{ fill: 'var(--text-2)', fontSize: 11 }} tickFormatter={figure} />
                <Tooltip cursor={{ fill: 'color-mix(in srgb, var(--text) 5%, transparent)' }} formatter={(value, name) => [figure(Number(value)), CPO_TYPE_LABEL[name as CpoType]]}
                  contentStyle={{ background: 'var(--surface-1)', border: '1px solid var(--line)', borderRadius: 12, fontSize: 12, color: 'var(--text)', boxShadow: '0 18px 30px -18px #000' }} itemStyle={{ color: 'var(--text)' }} labelStyle={{ color: 'var(--text-2)' }} />
                {CPO_TYPES.map(type => <Bar key={type} dataKey={type} fill={SERIES[type]} maxBarSize={20} shape={(box: unknown) => <Bar3D {...(box as object)} />} />)}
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
            <li key={kind}><Link to="/master/$kind" params={{ kind }} {...tilt}><b className="num">{plain(items.items.filter(item => item.kind === kind).length)}</b><span>{kind.toUpperCase()} items</span></Link></li>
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
