import '../master/master.css';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useSearch } from '@tanstack/react-router';
import { Modal, ModalBody } from 'flowbite-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  HiOutlineArchive, HiOutlineClipboardCheck, HiOutlineDownload, HiOutlineSearch, HiOutlineFilter, HiOutlineViewBoards, HiX,
} from 'react-icons/hi';
import {
  COUNT_BUCKETS, STOCK_BUCKETS, STOCK_BUCKET_LABEL, STOCK_MOVE_LABEL, excessOf, masterRefLabel, planLines, round,
  type CountBucket, type MasterRecord, type StockBucket, type StockKind, type StockMove, type StockRow,
} from '@meltek/schema';
import { api, ApiError } from '../shared/api';
import { DateInput } from '../shared/DateInput';
import { todayIso } from '../shared/dates';
import { usePermission } from '../auth/session';
import { HeadTools, InvHero, Kpi, ReconTabs, KINDS, useSort, day, fmt, money, nameOf, text, uomOf, useItems, when } from './common';
import { saveWorkbook } from '../shared/xlsxWriter';
import { SearchSelect } from '../master/SearchSelect';
import { Button, Callout, Skeleton } from '../shared/primitives';
import { useKept } from '../shared/useKept';

const EMPTY: Record<StockBucket, number> = { physical: 0, inspection: 0, wip: 0, damaged: 0, lost: 0, rejected: 0 };
type Level = 'all' | 'in' | 'out';
type Flag = 'reorder' | 'short' | 'iqc' | 'allocated' | 'excess' | 'held' | 'opening';
const FLAGS: [Flag, string][] = [
  ['reorder', 'At or below reorder level'], ['short', 'Available below zero'], ['iqc', 'Waiting for QC'], ['allocated', 'Allocated to plans'],
  ['excess', 'With vendor excess'], ['held', 'Damaged, lost or rejected'], ['opening', 'With opening stock'],
];

function useStock() {
  const canView = usePermission('stock.view');
  const { items, byId, loading } = useItems();
  const stock = useQuery({ queryKey: ['stock'], queryFn: api.stock, enabled: canView });
  const rows = useMemo(() => new Map((stock.data?.rows ?? []).map(row => [row.itemId, row])), [stock.data]);
  return { canView, items, byId, rows, loading: loading || stock.isLoading };
}
const noStock = <div className="p-6"><Callout tone="info" title="No access to stock">Ask an administrator to give you the Stock page under Users.</Callout></div>;

/** Inventory › Stock Register. */
export function StockPage() {
  const { canView, items, rows, loading } = useStock();
  const [ledgerFor, setLedgerFor] = useState<MasterRecord | null>(null);
  if (!canView) return noStock;
  return (
    <div className="flex flex-col gap-2">
      <InvHero icon={HiOutlineArchive} title="Stock Register" count={items.length} />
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

function Register({ items, rows, loading, onOpen }: {
  items: MasterRecord[]; rows: Map<string, StockRow>; loading: boolean;
  onOpen: (item: MasterRecord) => void;
}) {
  const [kind, setKind] = useKept<StockKind>('kind', 'rm');
  const [level, setLevel] = useKept<Level>('level', 'all');
  const [search, setSearch] = useKept('search', '');
  const [limit, setLimit] = useState(200);
  const [hidden, setHidden] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('meltek-stock-cols') ?? '[]') as string[]; } catch { return []; }
  });
  const toggleColumn = (key: string) => setHidden(previous => {
    const next = previous.includes(key) ? previous.filter(k => k !== key) : [...previous, key];
    try { localStorage.setItem('meltek-stock-cols', JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });
  const [location, setLocation] = useKept('location', '');
  const [uomFilter, setUomFilter] = useKept('uomFilter', '');
  const [flags, setFlags] = useKept<Flag[]>('flags', []);
  const toggleFlag = (flag: Flag) => setFlags(previous => previous.includes(flag) ? previous.filter(f => f !== flag) : [...previous, flag]);
  const filterCount = (location ? 1 : 0) + (uomFilter ? 1 : 0) + flags.length;

  const ofKind = items.filter(item => item.kind === kind);
  const qtyOf = (item: MasterRecord) => rows.get(item.id)?.qty ?? EMPTY;
  const plans = useQuery({ queryKey: ['production', 'plans'], queryFn: api.plans, enabled: usePermission('production.view') });
  const grns = useQuery({ queryKey: ['inventory', 'grn'], queryFn: api.grns, enabled: usePermission('inward.view') });
  // shortcut: reads the latest 5000 count moves for opening qty; switch to a server-side opening figure if counts outgrow that.
  const counts = useQuery({ queryKey: ['stock', 'moves', 'SR-', 'opening'], queryFn: () => api.stockMoves({ refPrefix: 'SR-', limit: 5000 }) });
  const extra = useMemo(() => {
    const allocated = new Map<string, number>(); const excess = new Map<string, number>(); const opening = new Map<string, { qty: number; at: string }>();
    const add = (map: Map<string, number>, id: string, qty: number) => map.set(id, round((map.get(id) ?? 0) + qty));
    for (const plan of plans.data ?? []) {
      if (['cancelled', 'completed'].includes(plan.data.status)) continue;
      for (const line of planLines(plan.data)) add(allocated, line.itemId, line.pending);
    }
    for (const grn of grns.data ?? []) if (!grn.data.cancelled) for (const line of grn.data.lines) add(excess, line.itemId, excessOf(line));
    for (const move of counts.data ?? []) if (move.type === 'opening' && move.bucket === 'physical') opening.set(move.itemId, { qty: move.qty, at: move.at });
    return { allocated, excess, opening };
  }, [plans.data, grns.data, counts.data]);
  const allocOf = (item: MasterRecord) => extra.allocated.get(item.id) ?? 0;
  const availOf = (item: MasterRecord) => round(qtyOf(item).physical - allocOf(item));
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = ofKind.filter(item => {
    const physical = qtyOf(item).physical;
    if (level === 'in' && physical <= 0) return false;
    if (level === 'out' && physical > 0) return false;
    if (location && text(item.data.location) !== location) return false;
    if (uomFilter && uomOf(item) !== uomFilter) return false;
    if (flags.length) {
      const q = qtyOf(item);
      const test: Record<Flag, boolean> = {
        reorder: Number(item.data.reorderLevel) > 0 && physical <= Number(item.data.reorderLevel),
        short: availOf(item) < 0, iqc: q.inspection > 0, allocated: allocOf(item) > 0,
        excess: (extra.excess.get(item.id) ?? 0) > 0, held: q.damaged + q.lost + q.rejected > 0, opening: extra.opening.has(item.id),
      };
      if (!flags.every(flag => test[flag])) return false;
    }
    const hay = `${item.code ?? ''} ${nameOf(item)} ${text(item.data.description)} ${text(item.data.hsn)} ${text(item.data.location)}`.toLowerCase();
    return words.every(word => hay.includes(word));
  });
  const { sorted, th } = useSort(shown, {
    item: item => nameOf(item), hsn: item => text(item.data.hsn), location: item => text(item.data.location), uom: item => uomOf(item),
    type: item => item.kind, reorder: item => Number(item.data.reorderLevel) || 0,
    pur: item => text(item.data.purchaseUom), moq: item => Number(item.data.moq) || 0, pack: item => Number(item.data.pkgQty) || 0,
    ...Object.fromEntries(STOCK_BUCKETS.map(bucket => [bucket, (item: MasterRecord) => qtyOf(item)[bucket]])),
    alloc: allocOf, avail: availOf, excess: item => extra.excess.get(item.id) ?? 0,
    open: item => extra.opening.get(item.id)?.qty ?? 0, openAt: item => extra.opening.get(item.id)?.at ?? '',
    last: item => rows.get(item.id)?.lastAt ?? '',
  });
  const num = (value: number, className = '') => <td className={`r num ${className.includes('st-alt') ? 'st-alt ' : ''}${value ? className || 'st-held' : 'st-zero'}`}>{value ? fmt(value) : '—'}</td>;
  // Last 30 days, rebuilt backwards from today's balances by undoing later movements.
  // shortcut: reads up to 5000 moves of the last 30 days; a busier month would need a server-side daily summary.
  const since = useMemo(() => new Date(Date.now() - 29 * 864e5).toISOString().slice(0, 10), []);
  const recent = useQuery({ queryKey: ['stock', 'moves', 'since', since], queryFn: () => api.stockMoves({ from: since, limit: 5000 }) });
  const trend = useMemo(() => {
    if (!recent.data) return null;
    const physical = new Map(ofKind.map(item => [item.id, qtyOf(item).physical]));
    const price = new Map(ofKind.map(item => [item.id, Number(item.data.basePrice) || 0]));
    const moves = recent.data.filter(move => move.bucket === 'physical' && physical.has(move.itemId)).sort((a, b) => b.at.localeCompare(a.at));
    const days: { inStock: number; out: number; value: number }[] = [];
    let next = 0;
    for (let d = 0; d < 30; d++) {
      const end = new Date(Date.now() - d * 864e5); end.setHours(23, 59, 59, 999);
      for (; next < moves.length && moves[next]!.at > end.toISOString(); next++) {
        const move = moves[next]!; physical.set(move.itemId, round((physical.get(move.itemId) ?? 0) - move.qty));
      }
      let inStock = 0; let value = 0;
      for (const [id, qty] of physical) { if (qty > 0) { inStock++; value += qty * (price.get(id) ?? 0); } }
      days.unshift({ inStock, out: physical.size - inStock, value });
    }
    return { inStock: days.map(day => day.inStock), out: days.map(day => day.out), value: days.map(day => day.value) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recent.data, ofKind, rows]);
  const cols: { key: string; label: string; group: string; head?: string; cell: (item: MasterRecord) => ReactNode }[] = [
    { key: 'hsn', label: 'HSN/SAC', group: 'Details', cell: item => <td className="st-dim num">{text(item.data.hsn) || '—'}</td> },
    { key: 'location', label: 'Location', group: 'Details', cell: item => <td className="st-locc">{text(item.data.location) || <span className="st-zero">—</span>}</td> },
    { key: 'type', label: 'Type', group: 'Details', cell: item => <td className="st-locc">{item.kind.toUpperCase()}</td> },
    { key: 'uom', label: 'Stk. UOM', group: 'Details', cell: item => <td className="st-dim">{uomOf(item) || '—'}</td> },
    { key: 'pur', label: 'Pur. UOM', group: 'Purchase', head: 'st-alt', cell: item => <td className="st-dim st-alt">{text(item.data.purchaseUom) || '—'}</td> },
    { key: 'reorder', label: 'Reorder', group: 'Purchase', head: 'r st-alt', cell: item => num(Number(item.data.reorderLevel) || 0, `st-alt ${qtyOf(item).physical <= (Number(item.data.reorderLevel) || 0) ? 'st-neg' : 'st-dim'}`) },
    { key: 'moq', label: 'MOQ', group: 'Purchase', head: 'r st-alt', cell: item => num(Number(item.data.moq) || 0, 'st-dim st-alt') },
    { key: 'pack', label: 'Pack', group: 'Purchase', head: 'r st-alt', cell: item => num(Number(item.data.pkgQty) || 0, 'st-dim st-alt') },
    { key: 'physical', label: 'Physical', group: 'Stock · in stock UOM', head: 'r st-key', cell: item => { const v = qtyOf(item).physical; return <td className={`r num st-key ${v > 0 ? 'st-pos' : v < 0 ? 'st-neg' : 'st-zero'}`}>{v ? fmt(v) : '0'}</td>; } },
    { key: 'inspection', label: STOCK_BUCKET_LABEL.inspection, group: 'Stock · in stock UOM', head: 'r', cell: item => num(qtyOf(item).inspection) },
    { key: 'alloc', label: 'Allocated', group: 'Stock · in stock UOM', head: 'r', cell: item => num(allocOf(item)) },
    { key: 'avail', label: 'Available', group: 'Stock · in stock UOM', head: 'r st-key', cell: item => { const v = availOf(item); return <td className={`r num st-key ${v < 0 ? 'st-neg' : v > 0 ? 'st-pos' : 'st-zero'}`}>{fmt(v)}</td>; } },
    { key: 'wip', label: STOCK_BUCKET_LABEL.wip, group: 'Stock · in stock UOM', head: 'r', cell: item => num(qtyOf(item).wip) },
    { key: 'excess', label: 'Excess', group: 'Stock · in stock UOM', head: 'r', cell: item => num(extra.excess.get(item.id) ?? 0) },
    { key: 'rejected', label: STOCK_BUCKET_LABEL.rejected, group: 'Stock · in stock UOM', head: 'r', cell: item => num(qtyOf(item).rejected) },
    { key: 'damaged', label: STOCK_BUCKET_LABEL.damaged, group: 'Stock · in stock UOM', head: 'r', cell: item => num(qtyOf(item).damaged) },
    { key: 'lost', label: STOCK_BUCKET_LABEL.lost, group: 'Stock · in stock UOM', head: 'r', cell: item => num(qtyOf(item).lost) },
    { key: 'open', label: 'Opening qty', group: 'Opening', head: 'r st-alt', cell: item => num(extra.opening.get(item.id)?.qty ?? 0, 'st-dim st-alt') },
    { key: 'openAt', label: 'Opening date', group: 'Opening', head: 'st-alt', cell: item => <td className="st-dim st-alt">{extra.opening.has(item.id) ? day(extra.opening.get(item.id)!.at) : '—'}</td> },
    { key: 'last', label: 'Last updated', group: '', cell: item => { const last = rows.get(item.id)?.lastAt; return <td className="st-dim">{last ? when(last) : <span className="st-zero">Never counted</span>}</td>; } },
  ];
  const visible = cols.filter(col => !hidden.includes(col.key));
  // Band row: one cell per run of visible columns in the same group.
  const bands = visible.reduce<{ group: string; span: number }[]>((list, col) => {
    const lastBand = list[list.length - 1];
    if (lastBand && lastBand.group === col.group) lastBand.span++; else list.push({ group: col.group, span: 1 });
    return list;
  }, []);
  const locations = [...new Set(ofKind.map(item => text(item.data.location)).filter(Boolean))].sort();
  const uoms = [...new Set(ofKind.map(item => uomOf(item)).filter(Boolean))].sort();
  const pct = (part: number, whole: number) => (whole ? (part / whole) * 100 : 0);
  const inStock = ofKind.filter(item => qtyOf(item).physical > 0).length;
  const value = ofKind.reduce((sum, item) => sum + Math.max(0, qtyOf(item).physical) * (Number(item.data.basePrice) || 0), 0);
  const held = ofKind.filter(item => { const q = qtyOf(item); return q.damaged + q.lost + q.rejected > 0; }).length;
  const inIqc = ofKind.filter(item => qtyOf(item).inspection > 0).length;

  const exportExcel = () => saveWorkbook(`Meltek_stock_${kind}_${new Date().toISOString().slice(0, 10)}.xlsx`, [{
    name: 'Stock', freezeColumns: 2,
    intro: [`Stock register — ${KINDS.find(k => k.kind === kind)!.label}`, `Exported ${new Date().toLocaleString('en-IN')}`],
    columns: [{ header: 'Code', width: 12 }, { header: 'Item', width: 40 }, { header: 'Description', width: 30 }, { header: 'HSN/SAC', width: 12 },
      { header: 'Location', width: 18 }, { header: 'Type', width: 8 }, { header: 'Pur. UOM', width: 10 }, { header: 'Reorder level', kind: 'number', width: 12 }, { header: 'MOQ', kind: 'number', width: 10 }, { header: 'Pack qty', kind: 'number', width: 10 },
      { header: 'Stock UOM', width: 10 },
      ...STOCK_BUCKETS.map(bucket => ({ header: STOCK_BUCKET_LABEL[bucket], kind: 'number' as const, width: 13 })),
      { header: 'Allocated', kind: 'number', width: 12 }, { header: 'Available', kind: 'number', width: 12 }, { header: 'Excess', kind: 'number', width: 12 },
      { header: 'Opening qty', kind: 'number', width: 12 }, { header: 'Opening date', width: 14 },
      { header: 'Value (₹)', kind: 'money', width: 14 }, { header: 'Last updated', width: 20 }],
    rows: shown.map(item => {
      const q = qtyOf(item); const last = rows.get(item.id)?.lastAt;
      const open = extra.opening.get(item.id);
      return [item.code ?? '', nameOf(item), text(item.data.description), text(item.data.hsn), text(item.data.location),
        item.kind.toUpperCase(), text(item.data.purchaseUom), Number(item.data.reorderLevel) || 0, Number(item.data.moq) || 0, Number(item.data.pkgQty) || 0, uomOf(item),
        ...STOCK_BUCKETS.map(bucket => q[bucket]), allocOf(item), availOf(item), extra.excess.get(item.id) ?? 0,
        open?.qty ?? 0, open ? day(open.at) : '',
        Math.max(0, q.physical) * (Number(item.data.basePrice) || 0), last ? when(last) : ''];
    }),
  }]);

  return (
    <section className="ux-card">
      <div className="uz-tabs" role="tablist" aria-label="Item type">
        {KINDS.map(k => (
          <button key={k.kind} type="button" role="tab" aria-selected={kind === k.kind} onClick={() => { setKind(k.kind); setLimit(200); }}>
            {k.label}<span className="num">{items.filter(item => item.kind === k.kind).length}</span>
          </button>
        ))}
      </div>
      <dl className="st-cards kpis">
        <Kpi label="Items" value={ofKind.length} share={pct(ofKind.length, items.length)} foot={`${pct(ofKind.length, items.length).toFixed(0)}% of all stock items`} />
        <Kpi label="In stock" tone="ok" value={inStock} trend={trend?.inStock} />
        <Kpi label="Zero or below" tone="warn" value={ofKind.length - inStock} trend={trend?.out} goodWhenUp={false} />
        <Kpi label="Waiting for QC" tone="hold" value={inIqc} share={pct(inIqc, ofKind.length)} foot={`${pct(inIqc, ofKind.length).toFixed(1)}% of items`} />
        <Kpi label="Damaged, lost or rejected" tone="hold" value={held} share={pct(held, ofKind.length)} foot={`${pct(held, ofKind.length).toFixed(1)}% of items`} />
        <Kpi label="Stock value" value={value} trend={trend?.value} format={money} />
      </dl>
      <HeadTools>
        <label className="ux-search">
          <HiOutlineSearch aria-hidden="true" />
          <input type="search" placeholder="Search code, name, HSN or location" value={search} aria-label="Search stock"
            onChange={event => { setSearch(event.target.value); setLimit(200); }} onKeyDown={event => { if (event.key === 'Escape') setSearch(''); }} />
        </label>
        <div className="ux-segments" role="group" aria-label="Stock level">
          {([['all', 'All'], ['in', 'In stock'], ['out', 'Zero or below']] as const).map(([key, label]) => (
            <button key={key} type="button" aria-pressed={level === key} onClick={() => setLevel(key)}>{label}</button>
          ))}
        </div>
        <details className="m-menu ux-add">
          <summary className="ux-tool ux-icon" title="Customise columns" aria-label="Customise columns"><HiOutlineViewBoards aria-hidden="true" />{hidden.length > 0 && <span className="st-dot" />}</summary>
          <div className="m-menu-panel st-menu">
            <div className="st-menu-head"><b>Columns</b>{hidden.length > 0 && <button type="button" onClick={() => { setHidden([]); try { localStorage.removeItem('meltek-stock-cols'); } catch { /* private mode */ } }}>Show all</button>}</div>
            {cols.map(col => (
              <label key={col.key} className="m-check"><input type="checkbox" checked={!hidden.includes(col.key)} onChange={() => toggleColumn(col.key)} />{col.label}</label>
            ))}
          </div>
        </details>
        <details className="m-menu">
          <summary className="ux-tool ux-icon" data-on={filterCount > 0 || undefined} title="Filters" aria-label={`Filters${filterCount ? `, ${filterCount} applied` : ''}`}>
            <HiOutlineFilter aria-hidden="true" />{filterCount > 0 && <span className="st-badge">{filterCount}</span>}
          </summary>
          <div className="m-menu-panel st-menu st-filters">
            <div className="st-menu-head"><b>Filters</b>{filterCount > 0 && <button type="button" onClick={() => { setLocation(''); setUomFilter(''); setFlags([]); }}>Clear all</button>}</div>
            <label className="ux-field"><span>Location</span>
              <select className="m-input" value={location} onChange={event => setLocation(event.target.value)}>
                <option value="">All locations</option>{locations.map(name => <option key={name}>{name}</option>)}
              </select>
            </label>
            <label className="ux-field"><span>Stock UOM</span>
              <select className="m-input" value={uomFilter} onChange={event => setUomFilter(event.target.value)}>
                <option value="">All UOMs</option>{uoms.map(name => <option key={name}>{name}</option>)}
              </select>
            </label>
            <span className="st-menu-sub">Show only items</span>
            {FLAGS.map(([flag, label]) => (
              <label key={flag} className="m-check"><input type="checkbox" checked={flags.includes(flag)} onChange={() => toggleFlag(flag)} />{label}</label>
            ))}
          </div>
        </details>
        <button type="button" className="ux-tool ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!shown.length}><HiOutlineDownload aria-hidden="true" /></button>
      </HeadTools>

      {loading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : (
        <div className="st-reg-wrap">
          <table className="ux-table st-table st-reg">
            <thead>
              <tr className="st-band">
                <th className="st-stick" />
                {bands.map((band, index) => <th key={index} colSpan={band.span} className={band.group === 'Purchase' || band.group === 'Opening' ? 'st-band-alt' : undefined}>{band.group}</th>)}
              </tr>
              <tr>
                {th('item', 'Item', 'st-stick')}{visible.map(col => th(col.key, col.group === 'Opening' ? (col.key === 'open' ? 'Qty' : 'Date') : col.label, col.head))}
              </tr>
            </thead>
            <tbody>
              {sorted.slice(0, limit).map(item => {
                return (
                  <tr key={item.id} className="cursor-pointer" onClick={() => onOpen(item)} title="Open this item's stock movements">
                    <td className="st-stick">
                      <span className="st-item">
                        <span className="st-code">{item.code}</span><b>{nameOf(item)}</b>{item.data.description ? <small>{text(item.data.description)}</small> : null}
                      </span>
                    </td>
                    {visible.map(col => <Fragment key={col.key}>{col.cell(item)}</Fragment>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {shown.length === 0 && <p className="st-empty">{ofKind.length ? 'No items match.' : 'No items in this master yet.'}</p>}
          {shown.length > limit && <div className="st-more"><Button size="sm" variant="ghost" onClick={() => setLimit(limit + 500)}>Show more ({shown.length - limit} left)</Button></div>}
        </div>
      )}
    </section>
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
