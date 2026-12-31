import '../master/master.css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearch } from '@tanstack/react-router';
import { Modal, ModalBody } from 'flowbite-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  HiOutlineChartBar, HiOutlineCollection, HiOutlineCube, HiOutlineCurrencyRupee, HiOutlineExclamation, HiOutlineExclamationCircle, HiOutlineReply, HiOutlineShoppingCart, HiOutlineTrendingUp,
  HiOutlineArchive, HiOutlineClipboardCheck, HiOutlineDownload, HiOutlineSearch, HiOutlineFilter, HiOutlineViewBoards, HiX,
} from 'react-icons/hi';
import {
  COUNT_BUCKETS, STOCK_BUCKETS, STOCK_BUCKET_LABEL, STOCK_MOVE_LABEL, NO_FIGURES, availableOf, masterRefLabel, round,
  PLAN_STATUS_LABEL, type AllocLine, type ItemFigures, type MipLine, type CountBucket, type MasterRecord, type StockBucket, type StockKind, type StockMove, type StockRow,
} from '@meltek/schema';
import { api, ApiError } from '../shared/api';
import { DateInput } from '../shared/DateInput';
import { dayText, momentDay, todayIso } from '../shared/dates';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { usePermission } from '../auth/session';
import { DocDialog, HeadTools, InvHero, Kpi, QtyInput, ReconTabs, useSort, day, errorText, fmt, mTh, money, nameOf, stampLines, text, uomOf, useItems, when } from './common';
import { saveWorkbook } from '../shared/xlsxWriter';
import { SearchSelect } from '../master/SearchSelect';
import { Button, Callout, Skeleton } from '../shared/primitives';
import { Pager } from '../shared/Pager';
import { useKept } from '../shared/useKept';

const EMPTY: Record<StockBucket, number> = { physical: 0, inspection: 0, wip: 0, damaged: 0, lost: 0, rejected: 0 };
type Level = 'all' | 'in' | 'out';
type Flag = 'reorder' | 'short' | 'iqc' | 'allocated' | 'excess' | 'held' | 'opening';
const FLAGS: [Flag, string][] = [
  ['reorder', 'At or below reorder level'], ['short', 'Available below zero'], ['iqc', 'Waiting for QC'], ['allocated', 'Allocated to plans'],
  ['excess', 'With excess on the floor'], ['held', 'Damaged, lost or rejected'], ['opening', 'With opening stock'],
];

function useStock() {
  const canView = usePermission('stock.view');
  const { items, byId, loading } = useItems();
  const stock = useQuery({ queryKey: ['stock'], queryFn: api.stock, enabled: canView });
  const rows = useMemo(() => new Map((stock.data?.rows ?? []).map(row => [row.itemId, row])), [stock.data]);
  return { canView, items, byId, rows, loading: loading || stock.isLoading };
}
const noStock = <div className="p-6"><Callout tone="info" title="No access to stock">Ask an administrator to give you the Stock page under Users.</Callout></div>;

/** Inventory › Stock Register, as in the old system: All Stock (raw materials) · SFG Stock · FG Stock · Excess Qty. */
export function StockPage() {
  const { canView, items, rows, loading } = useStock();
  const [ledgerFor, setLedgerFor] = useState<MasterRecord | null>(null);
  if (!canView) return noStock;
  return (
    <div className="cpo-page flex flex-col gap-2">
      <Register items={items} rows={rows} loading={loading} onOpen={setLedgerFor} />
      {ledgerFor && <Ledger item={ledgerFor} row={rows.get(ledgerFor.id)} onClose={() => setLedgerFor(null)} />}
    </div>
  );
}

/** Inventory › Stock Recon.: count an item and fix the system figure; the history of counts. */
export function ReconPage() {
  const { canView, items, byId, rows } = useStock();
  const canAdjust = usePermission('stock.adjust');
  const search = useSearch({ strict: false }) as { item?: string };
  const [section, setSection] = useKept<'count' | 'history'>(search.item ? null : 'section', 'count');
  const [countFor, setCountFor] = useState<string>(search.item ?? '');
  const [ledgerFor, setLedgerFor] = useState<MasterRecord | null>(null);
  if (!canView) return noStock;
  return (
    <div className="flex flex-col gap-2">
      <InvHero icon={HiOutlineClipboardCheck} title="Stock Reconciliation"><ReconTabs current={section} onSection={setSection} /></InvHero>
      {section === 'count' && (canAdjust
        ? <CountForm items={items} rows={rows} itemId={countFor} onItem={setCountFor} />
        : <Callout tone="info" title="Counting needs the Edit tick on Stock">Ask an administrator to tick Edit for Stock under Users.</Callout>)}
      {section === 'history' && <History byId={byId} onOpen={setLedgerFor} />}
      {ledgerFor && <Ledger item={ledgerFor} row={rows.get(ledgerFor.id)} onClose={() => setLedgerFor(null)} />}
    </div>
  );
}

/* ─────────── register ─────────── */

type RegTab = StockKind | 'excess';
const REG_TABS: { key: RegTab; label: string; search: string }[] = [
  { key: 'rm', label: 'All Stock', search: 'Search code, name, HSN or location' }, { key: 'sfg', label: 'SFG Stock', search: 'Search SFG by SKU or Item Name' },
  { key: 'fg', label: 'FG Stock', search: 'Search FG by SKU or Item Name' }, { key: 'excess', label: 'Excess Qty', search: 'Search code, name, HSN or location' },
];
interface RegCol {
  key: string; label: string; kind?: 'text' | 'number' | 'money' | 'date'; value: (item: MasterRecord) => string | number; cell?: (item: MasterRecord) => ReactNode;
  /** Colour of a figure, as the old register colours its columns. */
  tone?: string;
  /** Not in the old register: hidden until ticked under Columns. */
  extra?: boolean;
}
const COLS_KEY = 'meltek-stock-cols-2';

function Register({ items, rows, loading, onOpen }: {
  items: MasterRecord[]; rows: Map<string, StockRow>; loading: boolean;
  onOpen: (item: MasterRecord) => void;
}) {
  const [tab, setTab] = useKept<RegTab>('kind', 'rm');
  const [level, setLevel] = useKept<Level>('level', 'all');
  const [search, setSearch] = useKept('search', '');
  const [from, setFrom] = useKept('from', '');
  const [to, setTo] = useKept('to', '');
  const [size, setSize] = useKept('size', 50);
  const [paged, setPaged] = useKept('page', { of: '', page: 0 });
  const scroller = useRef<HTMLDivElement>(null);
  const [location, setLocation] = useKept('location', '');
  const [uomFilter, setUomFilter] = useKept('uomFilter', '');
  const [flags, setFlags] = useKept<Flag[]>('flags', []);
  const [behindFor, setBehindFor] = useState<Omit<Peek, 'at'> | null>(null);
  const [peek, setPeek] = useState<Peek | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const [returning, setReturning] = useState<MasterRecord | null>(null);
  // Columns switched away from their default, per tab.
  const [flipped, setFlipped] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(COLS_KEY) ?? '[]') as string[]; } catch { return []; }
  });
  const saveFlipped = (next: string[]) => { setFlipped(next); try { localStorage.setItem(COLS_KEY, JSON.stringify(next)); } catch { /* private mode */ } };
  const canReturn = usePermission('production.issue');
  const register = useQuery({ queryKey: ['stock', 'register'], queryFn: api.stockRegister });
  const toggleFlag = (flag: Flag) => setFlags(previous => previous.includes(flag) ? previous.filter(f => f !== flag) : [...previous, flag]);
  const reset = () => { setSearch(''); setUomFilter(''); setFrom(''); setTo(''); setLocation(''); setFlags([]); setLevel('all'); };

  const kind: StockKind = tab === 'excess' ? 'rm' : tab;
  const raw = kind === 'rm';
  const qtyOf = (item: MasterRecord) => rows.get(item.id)?.qty ?? EMPTY;
  const more = (item: MasterRecord): ItemFigures => register.data?.figures[item.id] ?? NO_FIGURES;
  const availOf = (item: MasterRecord) => availableOf(qtyOf(item).physical, more(item));
  const priceOf = (item: MasterRecord) => Number(item.data.basePrice) || 0;
  const valueOf = (item: MasterRecord) => round(Math.max(0, qtyOf(item).physical) * priceOf(item));
  // shortcut: nothing says which pieces were used first, so made-to-stock is what such plans made, up to what is in stock.
  const madeOf = (item: MasterRecord) => Math.min(more(item).made, Math.max(0, qtyOf(item).physical));
  const lastOf = (item: MasterRecord) => rows.get(item.id)?.lastAt ?? '';

  const inTab = (key: RegTab) => items.filter(item => (key === 'excess' ? item.kind === 'rm' && more(item).excess > 0 : item.kind === key));
  const ofTab = inTab(tab);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = ofTab.filter(item => {
    const q = qtyOf(item); const last = lastOf(item) && dayText(momentDay(lastOf(item)));
    if (level === 'in' ? q.physical <= 0 : level === 'out' && q.physical > 0) return false;
    if ((location && text(item.data.location) !== location) || (uomFilter && uomOf(item) !== uomFilter)) return false;
    if ((from && (!last || last < from)) || (to && (!last || last > to))) return false;
    if (flags.length) {
      const test: Record<Flag, boolean> = {
        reorder: Number(item.data.reorderLevel) > 0 && q.physical <= Number(item.data.reorderLevel),
        short: availOf(item) < 0, iqc: q.inspection > 0, allocated: more(item).allocated > 0,
        excess: more(item).excess > 0, held: q.damaged + q.lost + q.rejected > 0, opening: more(item).opening !== null,
      };
      if (!flags.every(flag => test[flag])) return false;
    }
    const hay = `${item.code ?? ''} ${nameOf(item)} ${text(item.data.description)} ${text(item.data.hsn)} ${text(item.data.location)}`.toLowerCase();
    return words.every(word => hay.includes(word));
  }).sort((a, b) => lastOf(b).localeCompare(lastOf(a)) || (a.code ?? '').localeCompare(b.code ?? '', 'en', { numeric: true }));

  const n = (item: MasterRecord, field: string) => Number(item.data[field]) || 0;
  const pill = (value: number, tone: string) => (value ? <span className={`rg-pill ${tone}`}>{fmt(value)}</span> : '0');
  // Resting on the number opens the details beside it; a click opens the full window (and is the way in on a phone).
  const show = (next: Peek | null, wait: number) => { clearTimeout(timer.current); timer.current = setTimeout(() => setPeek(next), wait); };
  const behind = (figure: Figure, item: MasterRecord, value: number) => (value ? (
    <button type="button" className={`rg-link ${figure}`} aria-haspopup="dialog" aria-describedby={peek?.item.id === item.id && peek.figure === figure ? 'rg-peek' : undefined}
      aria-label={`${figure === 'mip' ? 'MIP' : 'Allocated'} of ${item.code}: ${fmt(value)}. See ${figure === 'mip' ? 'its purchase orders' : 'the plans holding it'}`}
      onMouseEnter={event => show({ figure, item, at: event.currentTarget.getBoundingClientRect() }, peek ? 60 : 180)} onMouseLeave={() => show(null, 220)}
      onFocus={event => { if (event.currentTarget.matches(':focus-visible')) show({ figure, item, at: event.currentTarget.getBoundingClientRect() }, 0); }} onBlur={() => show(null, 0)}
      onKeyDown={event => { if (event.key === 'Escape') show(null, 0); }}
      onClick={event => { event.stopPropagation(); clearTimeout(timer.current); setPeek(null); setBehindFor({ figure, item }); }}>{fmt(value)}</button>) : '0');
  const col = {
    hsn: { key: 'hsn', label: 'HSN/SAC', value: item => text(item.data.hsn) },
    type: { key: 'type', label: 'Type', value: item => item.kind.toUpperCase(), cell: item => <span className="m-chip">{item.kind.toUpperCase()}</span> },
    uom: { key: 'uom', label: raw ? 'Stk. UOM' : 'UOM', value: uomOf },
    last: { key: 'last', label: 'Last Updated', kind: 'date', value: lastOf },
    location: { key: 'location', label: 'Location', value: item => text(item.data.location), extra: true },
    inspection: { key: 'inspection', label: 'In QC', kind: 'number', value: item => qtyOf(item).inspection, tone: 'orange', extra: true },
    alloc: { key: 'alloc', label: 'Alloc. Qty', kind: 'number', value: item => more(item).allocated, tone: 'indigo', cell: item => behind('alloc', item, more(item).allocated) },
    wip: { key: 'wip', label: 'WIP Qty', kind: 'number', value: item => qtyOf(item).wip, tone: 'orange' },
    rejected: { key: 'rejected', label: 'Rej. Qty', kind: 'number', value: item => qtyOf(item).rejected, tone: 'red' },
    damaged: { key: 'damaged', label: 'Damaged Qty', kind: 'number', value: item => qtyOf(item).damaged, tone: 'red' },
    lost: { key: 'lost', label: 'Lost Qty', kind: 'number', value: item => qtyOf(item).lost, tone: 'red' },
  } satisfies Record<string, RegCol>;
  const rmCols: RegCol[] = [
    col.hsn, col.type, { key: 'pur', label: 'Pur. UOM', value: item => text(item.data.purchaseUom) },
    { key: 'reorder', label: 'Reorder Level', kind: 'number', value: item => n(item, 'reorderLevel'), tone: 'blue' },
    { key: 'moq', label: 'MOQ', kind: 'number', value: item => n(item, 'moq'), tone: 'purple' },
    { key: 'pack', label: 'Pack. Qty', kind: 'number', value: item => n(item, 'pkgQty'), tone: 'amber' },
    { key: 'physical', label: 'Phy. Qty', kind: 'number', value: item => qtyOf(item).physical, tone: 'green' },
    { key: 'mip', label: 'MIP Qty', kind: 'number', value: item => more(item).mip, cell: item => behind('mip', item, more(item).mip) },
    col.alloc, col.uom,
    { key: 'avail', label: 'Avail. Stock', kind: 'number', value: availOf, cell: item => pill(availOf(item), availOf(item) < 0 ? 'red' : 'green') },
    col.wip,
    { key: 'excess', label: 'Excess Qty', kind: 'number', value: item => more(item).excess, cell: item => pill(more(item).excess, 'amber') },
  ];
  const productCols: RegCol[] = [
    col.hsn, col.type, col.uom,
    ...(tab === 'sfg' ? [{ key: 'price', label: 'Price', kind: 'money', value: priceOf } as const] : []),
    { key: 'physical', label: `${kind.toUpperCase()} Stock Qty`, kind: 'number', value: item => round(qtyOf(item).physical - madeOf(item)), tone: 'green' },
    { key: 'made', label: 'Made to Stock Qty', kind: 'number', value: madeOf, tone: 'blue' },
    { key: 'total', label: 'Total Stock', kind: 'number', value: item => qtyOf(item).physical, cell: item => <b>{fmt(qtyOf(item).physical)}</b>, extra: tab === 'fg' },
    ...(tab === 'sfg' ? [{ key: 'value', label: 'Stock Value', kind: 'money', value: valueOf, cell: (item: MasterRecord) => <b>{money(valueOf(item))}</b> } as const] : []),
    col.last, col.location, col.inspection, ...[col.alloc, col.wip, col.rejected, col.damaged, col.lost].map(entry => ({ ...entry, extra: true })),
  ];
  const cols: RegCol[] = tab === 'excess' ? [...rmCols, col.last, col.location, col.inspection] : raw ? [
    ...rmCols, col.rejected, col.damaged, col.lost,
    { key: 'open', label: 'Opening Qty', kind: 'number', value: item => more(item).opening?.qty ?? 0, tone: 'purple' },
    { key: 'openAt', label: 'Opening Date', kind: 'date', value: item => more(item).opening?.at ?? '', cell: item => day(more(item).opening?.at ?? null) },
    { key: 'jw', label: 'JW Stock', kind: 'number', value: item => more(item).jobwork, tone: 'indigo' },
    col.last, col.location, col.inspection,
  ] : productCols;
  const shows = (entry: RegCol) => Boolean(entry.extra) === flipped.includes(`${tab}:${entry.key}`);
  const visible = cols.filter(shows);
  const flippedHere = flipped.some(key => key.startsWith(`${tab}:`));
  const { sorted, th, sort } = useSort(shown, { code: item => item.code ?? '', item: nameOf, desc: item => text(item.data.description), ...Object.fromEntries(cols.map(entry => [entry.key, entry.value])) });
  // Another tab, search, filter, sort or page size starts again at page 1.
  const of = JSON.stringify([tab, search, uomFilter, from, to, location, level, flags, sort, size]);
  const pages = Math.max(1, Math.ceil(sorted.length / size));
  const page = paged.of === of ? Math.min(paged.page, pages - 1) : 0;
  const start = page * size;
  useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [of, page]);
  const isRight = (entry: RegCol) => entry.kind === 'number' || entry.kind === 'money';
  const cellOf = (entry: RegCol, item: MasterRecord): ReactNode => {
    if (entry.cell) return entry.cell(item);
    const value = entry.value(item);
    if (entry.kind === 'number') return fmt(value as number);
    if (entry.kind === 'money') return money(value as number);
    if (entry.kind !== 'date') return value || '—';
    return value ? stampLines(value as string) : '—';
  };

  const locations = [...new Set(ofTab.map(item => text(item.data.location)).filter(Boolean))].sort();
  const uoms = [...new Set(ofTab.map(uomOf).filter(Boolean))].sort();
  const filterCount = (location ? 1 : 0) + (level === 'all' ? 0 : 1) + flags.length;
  const filtered = Boolean(search || uomFilter || from || to || filterCount);
  const sum = (get: (item: MasterRecord) => number) => round(ofTab.reduce((total, item) => total + get(item), 0));
  const positive = ofTab.filter(item => qtyOf(item).physical > 0).length;
  const label = REG_TABS.find(entry => entry.key === tab)!;

  const exportExcel = () => saveWorkbook(`Meltek_stock_${tab}_${todayIso()}.xlsx`, [{
    name: label.label, freezeColumns: 3,
    intro: [`Stock Register: ${label.label}`, `Exported ${when(new Date().toISOString())}`],
    columns: [{ header: 'S. No.', kind: 'number', width: 7 }, { header: raw ? 'Item Code' : 'SKU Code', width: 12 }, { header: raw ? 'Name' : 'Item Name', width: 44 }, { header: 'Description', width: 40 },
      ...visible.map(entry => ({ header: entry.label, kind: isRight(entry) ? entry.kind as 'number' | 'money' : 'text' as const, width: entry.kind === 'date' ? 20 : 13 }))],
    rows: sorted.map((item, i) => [i + 1, item.code ?? '', nameOf(item), text(item.data.description),
      ...visible.map(entry => { const value = entry.value(item); return entry.kind === 'date' ? (value ? (entry.key === 'openAt' ? day(value as string) : when(value as string)) : '') : value; })]),
  }]);

  // The first columns stay in view while the rest scrolls, as in the old register.
  const pin = (index: number, left: number, width: number) => ({ 'data-fi': index, ...(index === 2 ? { 'data-last': '' } : {}), style: { left, width, minWidth: width, maxWidth: width } });
  const pins = [pin(0, 0, 46), pin(1, 46, 96), pin(2, 142, 250)] as const;
  return (
    <>
      <InvHero icon={HiOutlineArchive} title="Stock Register" />
      <HeadTools>
        <div className="uz-section" role="tablist" aria-label="Stock">
          {REG_TABS.map(entry => <button key={entry.key} type="button" role="tab" aria-selected={tab === entry.key} onClick={() => { setTab(entry.key); }}>{entry.label}<span>{inTab(entry.key).length.toLocaleString('en-IN')}</span></button>)}
        </div>
        <label className="ux-search">
          <HiOutlineSearch aria-hidden="true" />
          <input type="search" placeholder={label.search} value={search} aria-label="Search stock"
            onChange={event => { setSearch(event.target.value); }} onKeyDown={event => { if (event.key === 'Escape') setSearch(''); }} />
        </label>
        <select className="st-in" style={{ width: 'auto' }} aria-label="Stock UOM" value={uomFilter} onChange={event => setUomFilter(event.target.value)}>
          <option value="">All UOMs</option>{uoms.map(name => <option key={name}>{name}</option>)}
        </select>
        <DateInput style={{ width: 138 }} label="Last updated from" value={from} max={to || undefined} onChange={setFrom} />
        <DateInput style={{ width: 138 }} label="Last updated to" value={to} min={from || undefined} onChange={setTo} />
        {filtered && <button type="button" className="m-btn" onClick={reset}>Reset</button>}
        <details className="m-menu ux-add">
          <summary className="ux-tool ux-icon" title="Customise columns" aria-label="Customise columns"><HiOutlineViewBoards aria-hidden="true" />{flippedHere && <span className="st-dot" />}</summary>
          <div className="m-menu-panel st-menu">
            <div className="st-menu-head"><b>Columns</b>{flippedHere && <button type="button" onClick={() => saveFlipped(flipped.filter(key => !key.startsWith(`${tab}:`)))}>Default</button>}</div>
            {cols.map(entry => { const key = `${tab}:${entry.key}`; return (
              <label key={key} className="m-check"><input type="checkbox" checked={shows(entry)} onChange={() => saveFlipped(flipped.includes(key) ? flipped.filter(other => other !== key) : [...flipped, key])} />{entry.label}</label>
            ); })}
          </div>
        </details>
        <details className="m-menu">
          <summary className="ux-tool ux-icon" data-on={filterCount > 0 || undefined} title="Filters" aria-label={`Filters${filterCount ? `, ${filterCount} applied` : ''}`}>
            <HiOutlineFilter aria-hidden="true" />{filterCount > 0 && <span className="st-badge">{filterCount}</span>}
          </summary>
          <div className="m-menu-panel st-menu st-filters">
            <div className="st-menu-head"><b>Filters</b>{filterCount > 0 && <button type="button" onClick={() => { setLocation(''); setLevel('all'); setFlags([]); }}>Clear all</button>}</div>
            <label className="ux-field"><span>Physical stock</span>
              <select className="m-input" value={level} onChange={event => setLevel(event.target.value as Level)}>
                <option value="all">All items</option><option value="in">In stock</option><option value="out">Zero or below</option>
              </select>
            </label>
            <label className="ux-field"><span>Location</span>
              <select className="m-input" value={location} onChange={event => setLocation(event.target.value)}>
                <option value="">All locations</option>{locations.map(name => <option key={name}>{name}</option>)}
              </select>
            </label>
            <span className="st-menu-sub">Show only items</span>
            {FLAGS.map(([flag, name]) => (
              <label key={flag} className="m-check"><input type="checkbox" checked={flags.includes(flag)} onChange={() => toggleFlag(flag)} />{name}</label>
            ))}
          </div>
        </details>
        <button type="button" className="ux-tool ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!shown.length}><HiOutlineDownload aria-hidden="true" /></button>
      </HeadTools>
      <dl className="st-cards kpis prod-kpis" key={tab}>
        {tab === 'rm' ? <>
          <Kpi label="Total RM items" value={ofTab.length} foot="In stock register" icon={HiOutlineCube} />
          <Kpi label="Positive stock" tone="ok" value={positive} foot="Items in stock" icon={HiOutlineCollection} />
          <Kpi label="Excess stock" tone="hold" value={inTab('excess').length} foot="Spare on the shop floor" icon={HiOutlineExclamation} />
          <Kpi label="Est. stock value" value={sum(valueOf)} format={money} foot="Based on item price" icon={HiOutlineChartBar} />
          <Kpi label="Pending amt" tone="hold" value={sum(item => more(item).mipValue)} format={money} foot="Still to come on POs" icon={HiOutlineCurrencyRupee} />
          <Kpi label="Zero/neg stock" tone="warn" value={ofTab.length - positive} foot="Needs replenishment" icon={HiOutlineExclamationCircle} />
        </> : tab === 'excess' ? <>
          <Kpi label="Items with excess" tone="hold" value={ofTab.length} foot="Spare on the shop floor" icon={HiOutlineExclamation} />
          <Kpi label="Total excess qty" tone="warn" value={sum(item => more(item).excess)} format={fmt} foot="Total quantity" icon={HiOutlineCollection} />
          <Kpi label="Excess value" value={sum(item => more(item).excess * priceOf(item))} format={money} foot="Est. value of excess" icon={HiOutlineChartBar} />
          <Kpi label="Physical qty" tone="ok" value={sum(item => qtyOf(item).physical)} format={fmt} foot="For excess items" icon={HiOutlineCube} />
          <Kpi label="WIP qty" value={sum(item => qtyOf(item).wip)} format={fmt} foot="For excess items" icon={HiOutlineTrendingUp} />
        </> : <>
          <Kpi label="Unique products" value={ofTab.length} foot={`Total ${kind.toUpperCase()} items`} icon={HiOutlineCube} />
          <Kpi label={`${kind.toUpperCase()} stock qty`} tone="ok" value={sum(item => qtyOf(item).physical - madeOf(item))} format={fmt} foot="For orders or counted in" icon={HiOutlineCollection} />
          <Kpi label="Made to stock" value={sum(madeOf)} format={fmt} foot="Made without an order" icon={HiOutlineTrendingUp} />
          <Kpi label="Total stock" tone="hold" value={sum(item => qtyOf(item).physical)} format={fmt} foot="Both together" icon={HiOutlineChartBar} />
          {tab === 'sfg' && <Kpi label="Stock value" value={sum(valueOf)} format={money} foot="Based on item price" icon={HiOutlineCurrencyRupee} />}
        </>}
      </dl>
      {register.error && <Callout tone="warn" title="Some figures did not load">MIP, allocated, excess and available may be wrong. {errorText(register.error)}</Callout>}

      <section className="master-card cpo-card">
        {loading || register.isLoading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : <>
          <div className="master-scroll m-grid" data-left="true" ref={scroller} onScroll={() => { if (peek) show(null, 0); }}>
            {shown.length > 0 && <table className="m-table cpo-dense rg-table" key={tab}>
              <thead><tr>
                <th className="right" {...pins[0]}><span className="m-th">#</span></th>
                {th('code', raw ? 'Item Code' : 'SKU Code', undefined, pins[1])}{th('item', raw ? 'Name' : 'Item Name', undefined, pins[2])}{th('desc', 'Description')}
                {visible.map(entry => th(entry.key, entry.label, isRight(entry) ? 'right' : undefined))}
                {tab === 'excess' && canReturn && mTh('Return to Physical', 'm-actions')}
              </tr></thead>
              <tbody>
                {sorted.slice(start, start + size).map((item, i) => (
                  <tr key={item.id} className="cursor-pointer" style={{ '--i': Math.min(i, 14) } as React.CSSProperties} onClick={() => onOpen(item)} title="Open this item's stock movements">
                    <td className="right num" {...pins[0]}>{start + i + 1}</td>
                    <td {...pins[1]}><span className="m-code">{item.code}</span></td>
                    <td className="wrap" {...pins[2]}>{nameOf(item)}</td>
                    <td className="wrap rg-desc">{text(item.data.description) || '—'}</td>
                    {visible.map(entry => {
                      const value = entry.value(item);
                      return <td key={entry.key} className={`${isRight(entry) ? 'right ' : ''}num ${typeof value === 'number' && value < 0 ? 'rg-red' : value && entry.tone ? `rg-${entry.tone}` : ''} ${value ? '' : 'st-zero'}`}>{cellOf(entry, item)}</td>;
                    })}
                    {tab === 'excess' && canReturn && <td className="m-actions"><button type="button" className="ux-tool cpo-plan" aria-label={`Return the excess of ${item.code}`} onClick={event => { event.stopPropagation(); setReturning(item); }}><HiOutlineReply aria-hidden="true" />Return</button></td>}
                  </tr>
                ))}
              </tbody>
            </table>}
            {shown.length === 0 && (
              <div className="master-empty cpo-empty">
                <span className="master-icon"><HiOutlineArchive aria-hidden="true" /></span>
                <strong>{ofTab.length ? 'Nothing matches these filters' : tab === 'excess' ? 'No excess on the shop floor' : 'No items in this master yet'}</strong>
                <span>{ofTab.length ? 'Clear the search and filters to see every item.' : tab === 'excess' ? 'Material issued beyond what a plan needs shows here, ready to go back to the store.' : 'Items appear here once they are in the master.'}</span>
                {ofTab.length > 0 && <button type="button" className="m-btn" onClick={reset}>Clear filters</button>}
              </div>
            )}
          </div>
          {shown.length > 0 && <div className="master-foot">
            <span>Showing <strong className="num">{(start + 1).toLocaleString('en-IN')}–{Math.min(start + size, shown.length).toLocaleString('en-IN')}</strong> of <strong className="num">{shown.length.toLocaleString('en-IN')}</strong>{shown.length < ofTab.length && ` (filtered from ${ofTab.length.toLocaleString('en-IN')})`}{raw && ' · Available = Physical + MIP + Excess − Allocated'}</span>
            <Pager current={page} pages={pages} size={size} onPage={next => setPaged({ of, page: next })} onSize={setSize} />
          </div>}
        </>}
      </section>
      {peek && register.data && <PeekCard peek={peek} data={register.data} onStay={() => clearTimeout(timer.current)} onLeave={() => show(null, 150)} />}
      {behindFor && register.data && <DocDialog icon={behindFor.figure === 'mip' ? HiOutlineShoppingCart : HiOutlineCollection} title={BEHIND_TITLE[behindFor.figure]} sub={`${behindFor.item.code} · ${nameOf(behindFor.item)}`} onClose={() => setBehindFor(null)}>
        <Behind figure={behindFor.figure} item={behindFor.item} data={register.data} /></DocDialog>}
      {returning && <ReturnExcess item={returning} excess={more(returning).excess} onClose={() => setReturning(null)} />}
    </>
  );
}

type Figure = 'mip' | 'alloc';
interface Peek { figure: Figure; item: MasterRecord; at: DOMRect }

/** What is behind an item's MIP (purchase orders) or Allocated (production plans): the same in the hover window and the full one. */
function Behind({ figure, item, data }: { figure: Figure; item: MasterRecord; data: { mip: MipLine[]; alloc: AllocLine[] } }) {
  const byDue = <T extends { itemId: string; due: string | null; pending: number }>(lines: T[]) =>
    lines.filter(line => line.itemId === item.id).sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  const mip = byDue(data.mip), alloc = byDue(data.alloc);
  const list: { due: string | null; pending: number }[] = figure === 'mip' ? mip : alloc;
  const due = (value: string | null) => <td className="num">{day(value)}{value && value < todayIso() && <small className="cpo-due late">Overdue</small>}</td>;
  return <>
    <dl className="st-cards st-cards-sm">
      <div className={figure === 'mip' ? 'ok' : undefined}><dt>{figure === 'mip' ? 'Current MIP Qty' : 'Allocated Qty'}</dt><dd className="num">{fmt(round(list.reduce((sum, line) => sum + line.pending, 0)))} <small>{uomOf(item)}</small></dd></div>
      <div><dt>{figure === 'mip' ? 'Open POs' : 'Open Plans'}</dt><dd className="num">{list.length}</dd></div>
      <div className="hold"><dt>{figure === 'mip' ? 'Next Expected Delivery' : 'Next Due'}</dt><dd className="num">{day(list[0]?.due ?? null)}</dd></div>
    </dl>
    <div className="ux-card overflow-x-auto"><table className="m-table cpo-inner">
      {figure === 'mip' ? <>
        <thead><tr>{mTh('PO Number')}{mTh('Vendor')}{mTh('Expected')}{mTh('Planned', 'right')}{mTh('Received', 'right')}{mTh('Still to come', 'right')}{mTh('Created')}</tr></thead>
        <tbody>{mip.map((line, i) => (
          <tr key={i}><td><span className="m-code">{line.po}</span></td><td className="wrap">{line.vendor || '—'}</td>{due(line.due)}
            <td className="right num">{fmt(line.planned)}</td><td className="right num">{fmt(line.received)}</td><td className="right num rg-green"><b>{fmt(line.pending)}</b></td><td className="num">{day(line.createdAt)}</td></tr>
        ))}</tbody>
      </> : <>
        <thead><tr>{mTh('Plan')}{mTh('Making')}{mTh('For Order')}{mTh('Due')}{mTh('Needed', 'right')}{mTh('Issued', 'right')}{mTh('Still to issue', 'right')}</tr></thead>
        <tbody>{alloc.map((line, i) => (
          <tr key={i}><td><span className="m-code">{line.plan}</span><small className="st-dim block">{PLAN_STATUS_LABEL[line.status]}</small></td>
            <td className="wrap"><b>{fmt(line.qty)} × {line.makes}</b><small className="st-dim block">{line.makesName}</small></td><td>{line.order || 'For stock'}</td>{due(line.due)}
            <td className="right num">{fmt(line.required)}</td><td className="right num">{fmt(line.issued)}</td><td className="right num rg-indigo"><b>{fmt(line.pending)}</b></td></tr>
        ))}</tbody>
      </>}
    </table></div>
  </>;
}
const BEHIND_TITLE: Record<Figure, string> = { mip: 'MIP: still to come from purchase', alloc: 'Allocated: held for production plans' };

/** The hover window. In the top layer, so the scrolling table cannot cut it off. */
function PeekCard({ peek, data, onStay, onLeave }: { peek: Peek; data: { mip: MipLine[]; alloc: AllocLine[] }; onStay: () => void; onLeave: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const card = box.current!;
    if (!card.matches(':popover-open')) card.showPopover();
    const { at } = peek;
    const { offsetWidth: width, offsetHeight: height } = card;
    // Left of the number, so the mouse can run down the column; under or over it where there is no room.
    const beside = at.left - width - 14 >= 8;
    const below = at.bottom + 6 + height <= window.innerHeight - 8;
    card.style.left = `${beside ? at.left - width - 14 : Math.max(8, Math.min(at.right - width / 2, window.innerWidth - width - 8))}px`;
    card.style.top = `${beside ? Math.max(8, Math.min(at.top - 40, window.innerHeight - height - 8)) : below ? at.bottom + 6 : Math.max(8, at.top - 6 - height)}px`;
  }, [peek]);
  return (
    <div ref={box} id="rg-peek" popover="manual" className="rg-peek st-form" role="tooltip" onMouseEnter={onStay} onMouseLeave={onLeave}>
      <header><strong>{BEHIND_TITLE[peek.figure]}</strong><span><span className="m-code">{peek.item.code}</span> {nameOf(peek.item)}</span></header>
      <Behind figure={peek.figure} item={peek.item} data={data} />
    </div>
  );
}

function ReturnExcess({ item, excess, onClose }: { item: MasterRecord; excess: number; onClose: () => void }) {
  const qc = useQueryClient();
  const [qty, setQty] = useState(String(excess));
  const value = Number(qty);
  const wrong = !(value > 0) ? 'Enter a quantity above zero.' : value > excess ? `At most ${fmt(excess)} can go back.` : null;
  const save = useMutation({
    mutationFn: () => api.returnExcess({ itemId: item.id, qty: value }),
    onSuccess: () => { for (const key of ['stock', 'production']) void qc.invalidateQueries({ queryKey: [key] }); onClose(); },
  });
  return (
    <ConfirmDialog open onClose={onClose} tone="primary" title="Return excess to physical?" confirmLabel="Return" busy={save.isPending}
      error={wrong ?? (save.error ? errorText(save.error) : null)} onConfirm={() => { if (!wrong) save.mutate(); }}>
      <p><strong>{item.code}</strong> {nameOf(item)}: <strong>{fmt(excess)} {uomOf(item)}</strong> on the shop floor is more than its plans need. It moves from WIP back to physical stock.</p>
      <label className="ux-field text-left"><span>Quantity to return ({uomOf(item) || 'stock UOM'})</span><QtyInput label="Quantity to return" value={qty} onChange={setQty} /></label>
    </ConfirmDialog>
  );
}

/* ─────────── count ─────────── */

function CountForm({ items, rows, itemId, onItem }: { items: MasterRecord[]; rows: Map<string, StockRow>; itemId: string; onItem: (id: string) => void }) {
  const qc = useQueryClient();
  const item = items.find(record => record.id === itemId) ?? null;
  const current = (item && rows.get(item.id)?.qty) || EMPTY;
  const [counted, setCounted] = useState<Record<CountBucket, string>>(() => blank(current));
  const [shownFor, setShownFor] = useState(itemId);
  if (shownFor !== itemId) { setShownFor(itemId); setCounted(blank(current)); }
  const [date, setDate] = useState(todayIso);
  const [note, setNote] = useState('');
  const options = useMemo(() => items.map(record => ({ value: record.id, label: masterRefLabel(record) })), [items]);

  const save = useMutation({
    mutationFn: () => api.stockRecon({
      itemId, at: date || null, note: note.trim() || null,
      counted: Object.fromEntries(COUNT_BUCKETS.filter(bucket => counted[bucket].trim() !== '').map(bucket => [bucket, Number(counted[bucket])])),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['stock'] }); setNote(''); },
  });
  const invalid = COUNT_BUCKETS.some(bucket => counted[bucket].trim() !== '' && !(Number(counted[bucket]) >= 0));
  const changes = COUNT_BUCKETS.filter(bucket => counted[bucket].trim() !== '' && round(Number(counted[bucket]) - current[bucket]) !== 0);

  return (
    <section className="ux-card st-count-card">
      <div className="st-step"><span>1</span><div><b>Item</b><small>Type at least 2 letters of the code or name.</small></div></div>
      <div className="st-step-body">
        <SearchSelect label="Item" value={itemId} options={options} onChange={id => { onItem(id); save.reset(); }} />
        {item && <p className="st-dim mt-2">{text(item.data.description) || 'No description'} · Stock UOM <b>{uomOf(item) || '—'}</b> · {text(item.data.location) || 'No location'}</p>}
      </div>

      <div className="st-step"><span>2</span><div><b>System stock now</b><small>What the ledger says before this count.</small></div></div>
      <div className="st-step-body">
        <dl className="st-cards st-cards-sm">
          {STOCK_BUCKETS.map(bucket => <div key={bucket} className={bucket === 'physical' ? 'ok' : 'hold'}><dt>{STOCK_BUCKET_LABEL[bucket]}</dt><dd className="num">{item ? fmt(current[bucket]) : '–'}</dd></div>)}
        </dl>
      </div>

      <div className="st-step"><span>3</span><div><b>What you counted</b><small>Leave a box blank to keep that figure. The difference is booked to the ledger.</small></div></div>
      <div className="st-step-body">
        <div className="st-grid">
          {COUNT_BUCKETS.map(bucket => {
            const delta = counted[bucket].trim() === '' ? 0 : round(Number(counted[bucket]) - current[bucket]);
            return (
              <label key={bucket} className="ux-field">
                <span>{STOCK_BUCKET_LABEL[bucket]}</span>
                <input className="m-input num" type="number" min={0} step="any" disabled={!item} value={counted[bucket]}
                  onChange={event => setCounted(previous => ({ ...previous, [bucket]: event.target.value }))} />
                <small className={delta > 0 ? 'st-pos' : delta < 0 ? 'st-neg' : 'st-dim'}>{delta ? `${delta > 0 ? '+' : ''}${fmt(delta)} ${uomOf(item!)}` : 'No change'}</small>
              </label>
            );
          })}
          <label className="ux-field"><span>Counted on</span><DateInput className="m-input" value={date} max={todayIso()} onChange={setDate} /></label>
        </div>
        <label className="ux-field mt-3"><span>Remarks</span><input className="m-input" value={note} maxLength={500} placeholder="e.g. Opening stock, annual count, found damaged in store" onChange={event => setNote(event.target.value)} /></label>
        {save.error && <div className="mt-3"><Callout tone="warn" title="That did not save">{save.error instanceof ApiError ? save.error.message : 'Try again.'}</Callout></div>}
        {save.data && <div className="mt-3"><Callout tone="ok" title={`Saved as ${save.data.ref}`}>{save.data.moves.length} figure{save.data.moves.length === 1 ? '' : 's'} updated.</Callout></div>}
        <div className="st-actions">
          <Button variant="ghost" disabled={!item} onClick={() => { setCounted(blank(current)); save.reset(); }}>Reset</Button>
          <Button variant="primary" disabled={!item || invalid || !changes.length || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : changes.length ? `Save count (${changes.length} change${changes.length === 1 ? '' : 's'})` : 'Save count'}
          </Button>
        </div>
      </div>
    </section>
  );
}

const blank = (current: Record<StockBucket, number>): Record<CountBucket, string> =>
  Object.fromEntries(COUNT_BUCKETS.map(bucket => [bucket, String(current[bucket])])) as Record<CountBucket, string>;

/* ─────────── history of counts ─────────── */

function History({ byId, onOpen }: { byId: Map<string, MasterRecord>; onOpen: (item: MasterRecord) => void }) {
  const moves = useQuery({ queryKey: ['stock', 'moves', 'SR-'], queryFn: () => api.stockMoves({ refPrefix: 'SR-', limit: 2000 }) });
  const counts = useMemo(() => {
    const byRef = new Map<string, StockMove[]>();
    for (const move of moves.data ?? []) byRef.set(move.ref ?? move.id, [...(byRef.get(move.ref ?? move.id) ?? []), move]);
    return [...byRef.entries()].map(([ref, list]) => ({ ref, list, first: list[0]! })).filter(count => byId.has(count.first.itemId));
  }, [moves.data, byId]);

  const exportExcel = () => saveWorkbook(`Meltek_stock_counts_${new Date().toISOString().slice(0, 10)}.xlsx`, [{
    name: 'Counts', freezeColumns: 1,
    columns: [{ header: 'Count no.', width: 12 }, { header: 'Item code', width: 12 }, { header: 'Item', width: 40 }, { header: 'Type', width: 10 },
      ...COUNT_BUCKETS.map(bucket => ({ header: `${STOCK_BUCKET_LABEL[bucket]} change`, kind: 'number' as const, width: 14 })),
      { header: 'Remarks', width: 30 }, { header: 'Date', width: 20 }, { header: 'By', width: 26 }],
    rows: counts.map(({ ref, list, first }) => {
      const item = byId.get(first.itemId)!;
      return [ref, item.code ?? '', nameOf(item), first.type === 'opening' ? 'Opening' : 'Count',
        ...COUNT_BUCKETS.map(bucket => list.find(move => move.bucket === bucket)?.qty ?? ''), first.note ?? '', when(first.at), first.actor];
    }),
  }]);

  return (
    <section className="ux-card">
      <div className="ux-toolbar">
        <b className="st-title">Stock counts <span className="num">{counts.length}</span></b>
        <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!counts.length}><HiOutlineDownload aria-hidden="true" /></button>
      </div>
      {moves.isLoading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : (
        <div className="overflow-x-auto">
          <table className="ux-table st-table">
            <thead><tr><th>Count no.</th><th>Item</th><th>Type</th>{COUNT_BUCKETS.map(bucket => <th key={bucket} className="r">{STOCK_BUCKET_LABEL[bucket]}</th>)}<th>Remarks</th><th>Date</th><th>By</th></tr></thead>
            <tbody>
              {counts.map(({ ref, list, first }) => {
                const item = byId.get(first.itemId)!;
                return (
                  <tr key={ref} className="cursor-pointer" onClick={() => onOpen(item)}>
                    <td className="num"><b>{ref}</b></td>
                    <td><span className="st-item"><b>{nameOf(item)}</b><small>{item.code}</small></span></td>
                    <td><span className={`st-tag ${first.type}`}>{first.type === 'opening' ? 'Opening' : 'Count'}</span></td>
                    {COUNT_BUCKETS.map(bucket => {
                      const qty = list.find(move => move.bucket === bucket)?.qty;
                      return <td key={bucket} className={`r num ${qty ? (qty > 0 ? 'st-pos' : 'st-neg') : 'st-zero'}`}>{qty ? `${qty > 0 ? '+' : ''}${fmt(qty)}` : '—'}</td>;
                    })}
                    <td className="st-dim">{first.note || '—'}</td>
                    <td className="st-dim">{when(first.at)}</td>
                    <td className="st-dim">{first.actor}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {counts.length === 0 && <p className="st-empty">No stock counts yet. Use Count stock to enter opening stock.</p>}
        </div>
      )}
    </section>
  );
}

/* ─────────── one item's ledger (the date-wise stock report) ─────────── */

function Ledger({ item, row, onClose }: { item: MasterRecord; row?: StockRow; onClose: () => void }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const moves = useQuery({ queryKey: ['stock', 'moves', item.id], queryFn: () => api.stockMoves({ itemId: item.id, limit: 5000 }) });
  // Running physical balance, oldest first, then shown newest first.
  const lines = useMemo(() => {
    let balance = 0;
    const list = [...(moves.data ?? [])].reverse().map(move => {
      if (move.bucket === 'physical') balance = round(balance + move.qty);
      return { move, balance };
    });
    return list.reverse().filter(({ move }) => (!from || move.at.slice(0, 10) >= from) && (!to || move.at.slice(0, 10) <= to));
  }, [moves.data, from, to]);
  const q = row?.qty ?? EMPTY;

  return (
    <Modal show onClose={onClose} size="5xl" dismissible>
      <div className="ux-dlg-head">
        <span className="uz-hero-icon"><HiOutlineArchive aria-hidden="true" /></span>
        <div className="ux-dlg-title">
          <h3>{nameOf(item)}</h3>
          <span>{item.code} · {uomOf(item) || 'no UOM'} · {text(item.data.location) || 'no location'}</span>
        </div>
        <button type="button" className="ux-dlg-close" aria-label="Close" onClick={onClose}><HiX aria-hidden="true" /></button>
      </div>
      <ModalBody className="bg-[var(--surface-1)]">
        <div className="flex flex-col gap-3">
          <dl className="st-cards st-cards-sm">
            {STOCK_BUCKETS.map(bucket => <div key={bucket} className={bucket === 'physical' ? 'ok' : 'hold'}><dt>{STOCK_BUCKET_LABEL[bucket]}</dt><dd className="num">{fmt(q[bucket])}</dd></div>)}
          </dl>
          <div className="st-ledger-dates flex flex-wrap items-end gap-3">
            <label className="ux-field"><span>From</span><DateInput className="m-input" value={from} max={to || undefined} onChange={setFrom} /></label>
            <label className="ux-field"><span>To</span><DateInput className="m-input" value={to} min={from || undefined} onChange={setTo} /></label>
            {(from || to) && <Button size="sm" variant="ghost" onClick={() => { setFrom(''); setTo(''); }}>Clear dates</Button>}
          </div>
          {moves.isLoading ? <Skeleton className="h-24 w-full" /> : (
            <div className="ux-card overflow-x-auto">
              <table className="ux-table st-table">
                <thead><tr><th>Date</th><th>Doc no.</th><th>Type</th><th>Bucket</th><th className="r">In / out</th><th className="r">Physical after</th><th>Remarks</th><th>By</th></tr></thead>
                <tbody>
                  {lines.map(({ move, balance }) => (
                    <tr key={move.id}>
                      <td className="st-dim">{when(move.at)}</td>
                      <td className="num">{move.ref ?? '—'}</td>
                      <td><span className={`st-tag ${move.type}`}>{STOCK_MOVE_LABEL[move.type]}</span></td>
                      <td>{STOCK_BUCKET_LABEL[move.bucket]}</td>
                      <td className={`r num ${move.qty > 0 ? 'st-pos' : 'st-neg'}`}>{move.qty > 0 ? '+' : ''}{fmt(move.qty)}</td>
                      <td className="r num">{fmt(balance)}</td>
                      <td className="st-dim">{move.note || '—'}</td>
                      <td className="st-dim">{move.actor}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {lines.length === 0 && <p className="st-empty">No movements{from || to ? ' in these dates' : ' yet'}.</p>}
            </div>
          )}
        </div>
      </ModalBody>
    </Modal>
  );
}
