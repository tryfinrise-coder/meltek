import '../master/master.css';
import { useMemo, useState } from 'react';
import { Modal, ModalBody } from 'flowbite-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  HiOutlineAdjustments, HiOutlineArchive, HiOutlineClipboardCheck, HiOutlineClock, HiOutlineDownload, HiOutlineSearch, HiX,
} from 'react-icons/hi';
import {
  COUNT_BUCKETS, STOCK_BUCKETS, STOCK_BUCKET_LABEL, STOCK_MOVE_LABEL, excessOf, masterRefLabel, planLines, round,
  type CountBucket, type MasterRecord, type StockBucket, type StockKind, type StockMove, type StockRow,
} from '@meltek/schema';
import { api, ApiError } from '../shared/api';
import { usePermission } from '../auth/session';
import { HeadTools, InvHero, KINDS, useSort, day, fmt, money, nameOf, text, uomOf, useItems, when } from './common';
import { saveWorkbook } from '../shared/xlsxWriter';
import { SearchSelect } from '../master/SearchSelect';
import { Button, Callout, Skeleton } from '../shared/primitives';

const EMPTY: Record<StockBucket, number> = { physical: 0, inspection: 0, wip: 0, damaged: 0, lost: 0, rejected: 0 };
type Section = 'register' | 'count' | 'history';
type Level = 'all' | 'in' | 'out';

/** Inventory › Stock: the register, counting stock, and the history of counts. */
export function StockPage() {
  const canView = usePermission('stock.view');
  const canAdjust = usePermission('stock.adjust');
  const [section, setSection] = useState<Section>('register');
  const [ledgerFor, setLedgerFor] = useState<MasterRecord | null>(null);
  const [countFor, setCountFor] = useState<string>('');
  const { items, byId, loading } = useItems();
  const stock = useQuery({ queryKey: ['stock'], queryFn: api.stock, enabled: canView });
  const rows = useMemo(() => new Map((stock.data?.rows ?? []).map(row => [row.itemId, row])), [stock.data]);

  if (!canView) {
    return <div className="p-6"><Callout tone="info" title="No access to stock">Ask an administrator to give you the Stock page under Users.</Callout></div>;
  }

  return (
    <div className="flex flex-col gap-3.5">
      <InvHero icon={HiOutlineArchive} title="Stock Register" count={items.length}>
        <div className="uz-section" role="tablist" aria-label="Section">
          <button type="button" role="tab" aria-selected={section === 'register'} onClick={() => setSection('register')}><HiOutlineArchive aria-hidden="true" />Register</button>
          <button type="button" role="tab" aria-selected={section === 'count'} onClick={() => setSection('count')}><HiOutlineClipboardCheck aria-hidden="true" />Count stock</button>
          <button type="button" role="tab" aria-selected={section === 'history'} onClick={() => setSection('history')}><HiOutlineClock aria-hidden="true" />History</button>
        </div>
      </InvHero>

      {section === 'register' && (
        <Register items={items} rows={rows} loading={loading || stock.isLoading} onOpen={setLedgerFor}
          onCount={canAdjust ? (item) => { setCountFor(item.id); setSection('count'); } : undefined} />
      )}
      {section === 'count' && (canAdjust
        ? <CountForm items={items} rows={rows} itemId={countFor} onItem={setCountFor} />
        : <Callout tone="info" title="Counting needs the Edit tick on Stock">Ask an administrator to tick Edit for Stock under Users.</Callout>)}
      {section === 'history' && <History byId={byId} onOpen={setLedgerFor} />}

      {ledgerFor && <Ledger item={ledgerFor} row={rows.get(ledgerFor.id)} onClose={() => setLedgerFor(null)} />}
    </div>
  );
}

/* ─────────── register ─────────── */

function Register({ items, rows, loading, onOpen, onCount }: {
  items: MasterRecord[]; rows: Map<string, StockRow>; loading: boolean;
  onOpen: (item: MasterRecord) => void; onCount?: (item: MasterRecord) => void;
}) {
  const [kind, setKind] = useState<StockKind>('rm');
  const [level, setLevel] = useState<Level>('all');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(200);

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
    for (const grn of grns.data ?? []) for (const line of grn.data.lines) add(excess, line.itemId, excessOf(line));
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
  const num = (value: number, className = '') => <td className={`r num ${value ? className || 'st-held' : 'st-zero'}`}>{value ? fmt(value) : '—'}</td>;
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
      <dl className="st-cards">
        <div><dt>Items</dt><dd className="num">{ofKind.length}</dd></div>
        <div className="ok"><dt>In stock</dt><dd className="num">{inStock}</dd></div>
        <div className="warn"><dt>Zero or below</dt><dd className="num">{ofKind.length - inStock}</dd></div>
        <div className="hold"><dt>Waiting for IQC</dt><dd className="num">{inIqc}</dd></div>
        <div className="hold"><dt>Damaged, lost or rejected</dt><dd className="num">{held}</dd></div>
        <div><dt>Stock value</dt><dd className="num">{money(value)}</dd></div>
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
        <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!shown.length}><HiOutlineDownload aria-hidden="true" /></button>
      </HeadTools>

      {loading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : (
        <div className="overflow-x-auto">
          <table className="ux-table st-table">
            <thead>
              <tr>
                {th('item', 'Item')}{th('hsn', 'HSN/SAC')}{th('location', 'Location')}{th('type', 'Type')}{th('pur', 'Pur. UOM')}{th('reorder', 'Reorder level', 'r')}{th('moq', 'MOQ', 'r')}{th('pack', 'Pack qty', 'r')}{th('uom', 'Stk. UOM')}
                {th('physical', 'Physical', 'r')}{th('inspection', STOCK_BUCKET_LABEL.inspection, 'r')}{th('alloc', 'Allocated', 'r')}{th('avail', 'Available', 'r')}
                {th('wip', STOCK_BUCKET_LABEL.wip, 'r')}{th('excess', 'Excess', 'r')}{th('rejected', STOCK_BUCKET_LABEL.rejected, 'r')}{th('damaged', STOCK_BUCKET_LABEL.damaged, 'r')}{th('lost', STOCK_BUCKET_LABEL.lost, 'r')}
                {th('open', 'Opening qty', 'r')}{th('openAt', 'Opening date')}{th('last', 'Last updated')}{onCount && <th aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {sorted.slice(0, limit).map(item => {
                const q = qtyOf(item); const last = rows.get(item.id)?.lastAt;
                return (
                  <tr key={item.id} onClick={() => onOpen(item)} title="Open this item's stock movements">
                    <td><span className="st-item"><b>{nameOf(item)}</b><small>{item.code}{item.data.description ? ` · ${text(item.data.description)}` : ''}</small></span></td>
                    <td className="st-dim">{text(item.data.hsn) || '—'}</td>
                    <td className="st-dim">{text(item.data.location) || '—'}</td>
                    <td className="st-dim">{item.kind.toUpperCase()}</td>
                    <td className="st-dim">{text(item.data.purchaseUom) || '—'}</td>
                    {num(Number(item.data.reorderLevel) || 0, q.physical <= (Number(item.data.reorderLevel) || 0) ? 'st-neg' : 'st-dim')}
                    {num(Number(item.data.moq) || 0, 'st-dim')}{num(Number(item.data.pkgQty) || 0, 'st-dim')}
                    <td className="st-dim">{uomOf(item) || '—'}</td>
                    <td className={`r num ${q.physical > 0 ? 'st-pos' : q.physical < 0 ? 'st-neg' : 'st-zero'}`}>{q.physical ? fmt(q.physical) : '0'}</td>
                    {num(q.inspection)}{num(allocOf(item))}
                    <td className={`r num ${availOf(item) < 0 ? 'st-neg' : ''}`}>{fmt(availOf(item))}</td>
                    {num(q.wip)}{num(extra.excess.get(item.id) ?? 0)}{num(q.rejected)}{num(q.damaged)}{num(q.lost)}
                    {num(extra.opening.get(item.id)?.qty ?? 0, 'st-dim')}
                    <td className="st-dim">{extra.opening.has(item.id) ? day(extra.opening.get(item.id)!.at) : '—'}</td>
                    <td className="st-dim">{last ? when(last) : 'Never counted'}</td>
                    {onCount && <td><button type="button" className="st-count" onClick={event => { event.stopPropagation(); onCount(item); }}><HiOutlineAdjustments aria-hidden="true" />Count</button></td>}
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
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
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
          <label className="ux-field"><span>Counted on</span><input className="m-input" type="date" value={date} max={new Date().toISOString().slice(0, 10)} onChange={event => setDate(event.target.value)} /></label>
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
                  <tr key={ref} onClick={() => onOpen(item)}>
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
            <label className="ux-field"><span>From</span><input className="m-input" type="date" value={from} onChange={event => setFrom(event.target.value)} /></label>
            <label className="ux-field"><span>To</span><input className="m-input" type="date" value={to} onChange={event => setTo(event.target.value)} /></label>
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
