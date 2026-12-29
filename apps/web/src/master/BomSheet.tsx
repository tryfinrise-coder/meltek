import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { HiChevronDown, HiChevronUp, HiOutlineClipboardList, HiOutlineCollection, HiOutlineDocumentDownload, HiOutlineDownload, HiOutlineExclamation, HiOutlinePrinter, HiOutlineSearch, HiOutlineTrendingUp, HiOutlineViewList, HiX, HiZoomIn, HiZoomOut } from 'react-icons/hi';
import type { MasterRecord } from '@meltek/schema';
import { savePagesPdf } from './pagesPdf';
import { RowMenu } from './RowMenu';
import seal from '../assets/meltek-seal.png';

type Line = { item?: unknown; quantity?: unknown };
const text = (value: unknown) => (value === undefined || value === null || value === '' ? '' : String(value));
const money = (n: number) => n.toFixed(2);
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const short = (n: number) => n.toFixed(4).replace(/\.?0+$/, '');
/** Four decimals, or two from 1,000 up so the figure still fits its column. */
const amount = (n: number) => n.toFixed(n >= 1000 ? 2 : 4);
const linesOf = (record: MasterRecord) => (Array.isArray(record.data.components) ? record.data.components as Line[] : []);

/** Price of one stock unit: when purchase and stock units differ it is Base Qty × (Base Price / Stock Qty); an empty Base Qty counts as 1. */
export function stockRate(item: MasterRecord) {
  const price = Number(item.data.basePrice) || 0;
  const per = Number(item.data.stockQty);
  const base = Number(item.data.baseQty) || 1;
  return item.data.purchaseUom && item.data.purchaseUom !== item.data.stockUom && per > 0 ? base * (price / per) : price;
}

/** The item and every SFG under it, depth first, each once: the order the hierarchy table and the component tables follow. */
export function bomTree(root: MasterRecord, items: MasterRecord[]) {
  const byCode = new Map(items.map(item => [item.code, item]));
  const nodes: { record: MasterRecord; level: number }[] = [];
  const seen = new Set<string>();
  const walk = (record: MasterRecord, level: number) => {
    if (seen.has(record.id)) return; // once per item, and safe against an SFG that (wrongly) contains itself
    seen.add(record.id);
    nodes.push({ record, level });
    for (const line of linesOf(record)) {
      const child = byCode.get(text(line.item));
      if (child?.kind === 'sfg' || child?.kind === 'fg') walk(child, level + 1);
    }
  };
  walk(root, 0);
  // How many of each item one root needs: quantities multiply down every path (3 × SFG-113 counts its parts 3 times).
  const need = new Map<string, number>();
  const count = (record: MasterRecord, times: number, path: Set<string>) => {
    if (path.has(record.id)) return; // an item inside itself would never end
    need.set(record.id, (need.get(record.id) ?? 0) + times);
    for (const line of linesOf(record)) {
      const child = byCode.get(text(line.item));
      if (child?.kind === 'sfg' || child?.kind === 'fg') count(child, times * (Number(line.quantity) || 0), new Set(path).add(record.id));
    }
  };
  count(root, 1, new Set());
  return nodes.map(({ record, level }) => {
    const rows = linesOf(record).map(line => {
      const item = byCode.get(text(line.item));
      const qty = Number(line.quantity) || 0;
      // An SFG line costs nothing here: its cost is in its own table below.
      const rate = item?.kind === 'rm' ? stockRate(item) : 0;
      return { code: text(line.item), item, qty, rate, cost: qty * rate };
    });
    return { record, level, rows, total: rows.reduce((sum, row) => sum + row.cost, 0), need: need.get(record.id) ?? 0 };
  });
}

/** One material of an item: how many one piece needs (`direct` from its own BOM, `need` counting every level) and which items use it. */
export interface Material { code: string; item?: MasterRecord; direct: number; need: number; usedIn: { record: MasterRecord; level: number; per: number; need: number }[] }
/** Every material under an item, at any level, each listed once. */
export function materials(root: MasterRecord, items: MasterRecord[]): Material[] {
  const found = new Map<string, Material>();
  for (const { record, level, need, rows } of bomTree(root, items)) {
    for (const { code, item, qty } of rows) {
      const entry = found.get(code) ?? { code, item, direct: 0, need: 0, usedIn: [] };
      found.set(code, entry);
      entry.need += need * qty;
      if (level === 0) entry.direct += qty;
      const use = entry.usedIn.find(other => other.record.id === record.id);
      if (use) { use.per += qty; use.need += need * qty; } else entry.usedIn.push({ record, level, per: qty, need: need * qty });
    }
  }
  return [...found.values()];
}

// A4 at 96 px to the inch: 5 mm margins, 8 mm kept for the page number.
export const MM = 96 / 25.4;
const BODY = (297 - 10 - 8) * MM;

/** One piece of the sheet that is never split: a block, or one table row. */
export type Unit = { key: string; table?: string; keepNext?: boolean; render: (key: string) => ReactNode };
export type Table = { cols: number[]; head: ReactNode };

/** Units in order; consecutive rows of one table become one table, with its heading repeated on each page. */
export function Flow({ units, tables }: { units: Unit[]; tables: Record<string, Table> }) {
  const out: ReactNode[] = [];
  for (let i = 0; i < units.length;) {
    const unit = units[i];
    if (!unit.table) { out.push(<div key={unit.key} className="bom-unit" data-k={unit.key}>{unit.render(unit.key)}</div>); i += 1; continue; }
    const run: Unit[] = [];
    while (i < units.length && units[i].table === unit.table) run.push(units[i++]);
    const table = tables[unit.table];
    out.push(
      <table key={`t-${run[0].key}`} className="bom-table">
        <colgroup>{table.cols.map((width, j) => <col key={j} style={{ width: `${width}%` }} />)}</colgroup>
        <thead data-head={unit.table}>{table.head}</thead>
        <tbody>{run.map(row => row.render(row.key))}</tbody>
      </table>,
    );
  }
  return <>{out}</>;
}

/** Fill pages in order; a title moves with the first row after it, and a table carried over gets its heading again. */
export function paginate(units: Unit[], height: Record<string, number>, head: Record<string, number>, limit = BODY) {
  const cost = (unit: Unit, before?: Unit) => (height[unit.key] ?? 0) + (unit.table && before?.table !== unit.table ? head[unit.table] ?? 0 : 0);
  const pages: Unit[][] = [[]];
  let used = 0;
  units.forEach((unit, i) => {
    const page = pages[pages.length - 1];
    const before = page[page.length - 1];
    const next = units[i + 1];
    const need = cost(unit, before) + (unit.keepNext && next ? cost(next, unit) : 0);
    if (page.length && used + need > limit) { pages.push([unit]); used = cost(unit); }
    else { page.push(unit); used += cost(unit, before); }
  });
  return pages;
}

/** Bill of materials laid out like the old system's BOM PDF: item details, hierarchy, grand total, then one table per level. */
export function BomSheet({ record, items, onClose, onExcel }: { record: MasterRecord; items: MasterRecord[]; onClose: () => void; onExcel: (pieces: number) => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const finder = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const [issueAt, setIssueAt] = useState(0);
  const [pieces, setPieces] = useState('1');
  const [side, setSide] = useState(() => window.innerWidth > 1000);
  const [here, setHere] = useState('');
  const [saving, setSaving] = useState<'' | 'busy' | 'failed'>('');
  // Opens at full size, or smaller where the A4 page would not fit.
  const [zoom, setZoom] = useState(() => Math.max(0.4, Math.min(1, Math.floor(((window.innerWidth - (window.innerWidth > 1000 ? 340 : 32)) / (210 * MM)) * 20) / 20)));
  const zoomBy = (by: number) => setZoom(now => Math.min(2, Math.max(0.4, Math.round((now + by) * 10) / 10)));
  useEffect(() => { stage.current?.focus(); }, []);
  // The sheet is worked out for this many pieces; a blank or odd entry counts as one.
  const pcs = Math.min(100000, Math.max(1, Math.floor(Number(pieces)) || 1));
  // Every table is for all the pieces needed of its item: 3 × SFG-113 lists three times its parts.
  const nodes = bomTree(record, items).map(node => {
    const need = node.need * pcs;
    return { ...node, need, total: node.total * need, rows: node.rows.map(row => ({ ...row, qty: row.qty * need, cost: row.cost * need })) };
  });
  const grand = nodes.reduce((sum, node) => sum + node.total, 0);
  const kind = record.kind.toUpperCase();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const all = nodes.flatMap(node => node.rows.map((row, index) => ({ key: `c-${node.record.id}-${index}`, row, cost: row.cost })));
  const hits = words.length ? all.filter(({ row }) => words.every(word => `${row.code} ${text(row.item?.data.itemName)} ${text(row.item?.data.description)}`.toLowerCase().includes(word))).map(line => line.key) : [];
  const hitSet = new Set(hits);
  const current = hits[at];
  // Without a price (or a master record) a line adds nothing, so the Grand Total is too low.
  const unpriced = all.filter(({ row }) => !row.item || (row.item.kind === 'rm' && !row.rate)).map(line => line.key);
  const byCost = new Map<string, { code: string; name: string; key: string; cost: number }>();
  for (const { key, row, cost } of all) {
    const sum = byCost.get(row.code);
    if (sum) sum.cost += cost; else byCost.set(row.code, { code: row.code, name: text(row.item?.data.itemName), key, cost });
  }
  const top = [...byCost.values()].filter(line => line.cost > 0).sort((a, b) => b.cost - a.cost).slice(0, 6);
  const share = (cost: number) => (grand > 0 ? (cost / grand) * 100 : 0);

  const savePdf = async () => {
    setSaving('busy');
    try {
      await savePagesPdf(`BOM_${text(record.code).replace(/[^a-zA-Z0-9-]+/g, '_')}${pcs > 1 ? `_${pcs}_pieces` : ''}.pdf`, [...stage.current!.querySelectorAll('.bom-page')]);
      setSaving('');
    } catch { setSaving('failed'); }
  };

  /** Scroll to a heading or row on the pages and light it up for a moment. */
  const jump = (key: string | undefined, block: ScrollLogicalPosition = 'center') => {
    const el = key && stage.current?.querySelector<HTMLElement>(`[data-k="${key}"]`);
    if (!el) return;
    el.scrollIntoView({ block, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    for (const part of el instanceof HTMLTableRowElement ? [...el.cells] : [el]) part.animate([{ backgroundColor: '#fde68a' }, { backgroundColor: '#fde68a', offset: 0.6 }, {}], 1600);
  };
  const toTable = (id: string) => { setHere(id); jump(`c-${id}-title`, 'start'); };
  const goHit = (by: number) => { if (!hits.length) return; const next = (at + by + hits.length) % hits.length; setAt(next); jump(hits[next]); };
  // The first match comes into view as you type.
  useEffect(() => { if (words.length) jump(hits[0]); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing = event.target instanceof HTMLInputElement;
      if (event.key === 'Escape') { if (query) setQuery(''); else onClose(); }
      else if (event.key === '/' && !typing) { event.preventDefault(); finder.current?.focus(); }
      else if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
      else if (event.key === '+' || event.key === '=') zoomBy(0.1);
      else if (event.key === '-') zoomBy(-0.1);
      else if (event.key === '0') setZoom(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  // Which table is on screen, for the structure list.
  const onScroll = () => {
    const box = stage.current;
    if (!box) return;
    const line = box.getBoundingClientRect().top + 140;
    let last = '';
    for (const node of nodes) {
      const el = box.querySelector(`[data-k="c-${node.record.id}-title"]`);
      if (el && el.getBoundingClientRect().top <= line) last = node.record.id;
    }
    setHere(last);
  };
  const d = record.data;
  const facts: [string, unknown][] = [
    ['Item Name', d.itemName], ['Description', d.description], ['HSN/SAC', d.hsn], ['Type', kind],
    ['UOM', d.uom], ['Quality Inspection', d.qualityInspection], ['Location', d.location], ['Status', record.status === 'active' ? 'Active' : 'Inactive'],
    ...(pcs > 1 ? [['Quantity', `${pcs} pieces (all quantities and costs below are for ${pcs})`] as [string, unknown]] : []),
  ];
  const tables: Record<string, Table> = {
    tree: { cols: [10, 18, 58, 14], head: <tr><th>Level</th><th>SKU Code</th><th>Item Name</th><th className="right">Qty needed</th></tr> },
  };
  const units: Unit[] = [
    { key: 'head', render: () => (
      <header className="bom-head">
        <div>
          <h1>Bill of Materials - {record.code}</h1>
          <dl className="bom-facts">
            {facts.map(([label, value]) => <div key={label}><dt>{label}<span>:</span></dt><dd>{text(value) || '-'}</dd></div>)}
          </dl>
        </div>
        <img className="bom-seal" src={seal} alt="Meltek" width={96} height={96} />
      </header>
    ) },
    { key: 'tree-title', keepNext: true, render: () => <h2>{kind} Hierarchy</h2> },
    ...nodes.map((node): Unit => ({ key: `tree-${node.record.id}`, table: 'tree',
      render: key => <tr key={key} data-k={key}><td>L{node.level}</td><td><button type="button" className="bom-link" title="Go to its components" onClick={() => toTable(node.record.id)}>{node.record.code}</button></td><td>{text(node.record.data.itemName)}</td><td className="right num">{amount(node.need)}</td></tr> })),
    { key: 'grand', render: () => <div className="bom-grand"><span>Grand Total</span><small>Total Cost of All Components{pcs > 1 ? ` for ${pcs} pieces` : ''}</small><strong className="num">₹{money(grand)}</strong></div> },
  ];
  for (const node of nodes) {
    const id = `c-${node.record.id}`;
    tables[id] = { cols: [4, 9, 22, 25, 5, 9, 9, 6, 11], head: <tr><th>#</th><th>SKU Code</th><th>Item Name</th><th>Description</th><th>Type</th><th className="right">Qty</th><th className="right">Base rate</th><th>UOM</th><th className="right">Cost</th></tr> };
    units.push({ key: `${id}-title`, keepNext: true, render: () => <h2>Components for {node.record.code} (Level {node.level}){node.need !== 1 ? ` - total for ${short(node.need)} ${text(node.record.data.stockUom ?? node.record.data.uom) || 'pieces'}` : ''}</h2> });
    if (!node.rows.length) units.push({ key: `${id}-none`, table: id, render: key => <tr key={key} data-k={key}><td colSpan={9} className="bom-empty">No components.</td></tr> });
    node.rows.forEach((row, index) => units.push({ key: `${id}-${index}`, table: id, render: key => (
      <tr key={key} data-k={key} className={row.item?.kind === 'sfg' || row.item?.kind === 'fg' ? 'bom-sub' : undefined} data-hit={hitSet.has(key) || undefined} data-now={key === current || undefined}>
        <td className="num">{index + 1}</td><td>{row.item && row.item.kind !== 'rm' ? <button type="button" className="bom-link" title="Go to its components" onClick={() => toTable(row.item!.id)}>{row.code}</button> : row.code}</td><td>{text(row.item?.data.itemName) || '(not found)'}</td>
        <td>{text(row.item?.data.description) || '-'}</td><td>{row.item?.kind.toUpperCase() ?? '-'}</td>
        <td className="right num">{amount(row.qty)}</td><td className="right num">{row.rate < 1 && row.rate > 0 ? row.rate.toFixed(4) : money(row.rate)}</td>
        <td>{text(row.item?.data.stockUom ?? row.item?.data.uom) || '-'}</td><td className="right num">{money(row.cost)}</td>
      </tr>
    ) }));
    units.push({ key: `${id}-total`, table: id, render: key => <tr key={key} data-k={key} className="bom-total"><td colSpan={8} className="right">Total Cost:</td><td className="right num">{money(node.total)}</td></tr> });
  }

  // Lay everything out once off-screen at the A4 text width, measure each piece, then cut into pages.
  const measure = useRef<HTMLDivElement>(null);
  const [sizes, setSizes] = useState<{ height: Record<string, number>; head: Record<string, number> } | null>(null);
  const signature = `${pcs}|${units.map(unit => unit.key).join('|')}`;
  useLayoutEffect(() => {
    const read = () => {
      const box = measure.current;
      if (!box) return;
      const height: Record<string, number> = {}; const head: Record<string, number> = {};
      box.querySelectorAll<HTMLElement>('[data-k]').forEach(el => { height[el.dataset.k!] = el.getBoundingClientRect().height; });
      box.querySelectorAll<HTMLElement>('[data-head]').forEach(el => { head[el.dataset.head!] = el.getBoundingClientRect().height; });
      setSizes({ height, head });
    };
    read();
    void document.fonts?.ready.then(read);
  }, [signature]);
  const pages = sizes ? paginate(units, sizes.height, sizes.head) : [];

  return createPortal(
    <div className="bom-overlay" role="dialog" aria-modal="true" aria-label={`Bill of Materials ${record.code ?? ''}`}>
      <header className="bom-bar">
        <span className="master-icon"><HiOutlineClipboardList aria-hidden="true" /></span>
        <div className="bom-title">
          <h3>Bill of Materials <span className="m-code">{record.code}</span></h3>
          <p title={text(d.itemName)}>{text(d.itemName)}</p>
        </div>
        <div className="bom-find">
          <HiOutlineSearch aria-hidden="true" />
          <input ref={finder} type="search" aria-label="Find in this BOM" placeholder="Find an item  ( / )" value={query} onChange={event => { setQuery(event.target.value); setAt(0); }}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); goHit(event.shiftKey ? -1 : 1); } }} />
          {words.length > 0 && <>
            <small className="num" aria-live="polite">{hits.length ? `${at + 1} of ${hits.length}` : 'No match'}</small>
            <button type="button" aria-label="Previous match" disabled={!hits.length} onClick={() => goHit(-1)}><HiChevronUp aria-hidden="true" /></button>
            <button type="button" aria-label="Next match" disabled={!hits.length} onClick={() => goHit(1)}><HiChevronDown aria-hidden="true" /></button>
          </>}
        </div>
        <div className="bom-zoom" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom out" title="Zoom out ( - )" disabled={zoom <= 0.4} onClick={() => zoomBy(-0.1)}><HiZoomOut aria-hidden="true" /></button>
          <button type="button" className="num" aria-label={`Zoom ${Math.round(zoom * 100)}%, back to 100%`} title="Back to 100% ( 0 )" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button type="button" aria-label="Zoom in" title="Zoom in ( + )" disabled={zoom >= 2} onClick={() => zoomBy(0.1)}><HiZoomIn aria-hidden="true" /></button>
        </div>
        <button type="button" className="m-btn" aria-pressed={side} onClick={() => setSide(on => !on)}><HiOutlineViewList aria-hidden="true" />Panel</button>
        <button type="button" className="m-btn" onClick={() => onExcel(pcs)}><HiOutlineDownload aria-hidden="true" />Excel</button>
        <RowMenu label="Print or save as PDF" disabled={saving === 'busy'} face={<><HiOutlinePrinter aria-hidden="true" />{saving === 'busy' ? 'Saving PDF…' : 'Print / Save PDF'}<HiChevronDown aria-hidden="true" /></>} items={[
          { label: 'Print', icon: <HiOutlinePrinter aria-hidden="true" />, onClick: () => window.print() },
          { label: 'Save as PDF', icon: <HiOutlineDocumentDownload aria-hidden="true" />, onClick: () => void savePdf() },
        ]} />
        <button type="button" className="m-icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}><HiX aria-hidden="true" /></button>
        {saving === 'failed' && <p className="bom-failed" role="alert">The PDF could not be made. Choose Print, then "Save as PDF" as the destination.</p>}
      </header>
      <div ref={measure} className="bom-sheet bom-measure" aria-hidden="true"><Flow units={units} tables={tables} /></div>
      <div className="bom-body">
      {side && <aside className="bom-side" aria-label="BOM summary">
        <section className="bom-cost">
          <small>Grand Total{pcs > 1 ? ` for ${pcs} pieces` : ''}</small>
          <strong className="num">{inr(grand)}</strong>
          <label>For <input type="number" min={1} max={100000} step={1} aria-label="Number of pieces" value={pieces} onFocus={event => event.target.select()} onChange={event => setPieces(event.target.value)} onBlur={() => setPieces(String(pcs))} /> {pcs > 1 ? 'pieces' : 'piece'} <b className="num">{inr(grand / pcs)}/pc</b></label>
        </section>
        {unpriced.length > 0 && (
          <button type="button" className="bom-warn" onClick={() => { jump(unpriced[issueAt % unpriced.length]); setIssueAt(issueAt + 1); }}>
            <HiOutlineExclamation aria-hidden="true" /><span><b>{unpriced.length} {unpriced.length === 1 ? 'line has' : 'lines have'} no price</b>The total is too low. Click to see {unpriced.length === 1 ? 'it' : 'each one'}.</span>
          </button>
        )}
        <section>
          <h4><HiOutlineCollection aria-hidden="true" />Structure<span className="m-count">{nodes.length}</span></h4>
          {nodes.map(node => (
            <button key={node.record.id} type="button" className="bom-node" style={{ '--l': Math.min(node.level, 5) } as React.CSSProperties} aria-current={here === node.record.id || undefined} onClick={() => toTable(node.record.id)}>
              <span><b>{node.record.code}</b>{node.need !== 1 && <em className="num">× {short(node.need)}</em>}<i className="num">{inr(node.total)}</i></span>
              <small>{text(node.record.data.itemName)}</small>
              <span className="bom-share"><i style={{ width: `${share(node.total)}%` }} /></span>
            </button>
          ))}
        </section>
        {top.length > 0 && <section>
          <h4><HiOutlineTrendingUp aria-hidden="true" />Biggest costs</h4>
          {top.map(line => (
            <button key={line.code} type="button" className="bom-node" onClick={() => jump(line.key)}>
              <span><b>{line.code}</b><em className="num">{share(line.cost).toFixed(1)}%</em><i className="num">{inr(line.cost)}</i></span>
              <small>{line.name}</small>
              <span className="bom-share"><i style={{ width: `${share(line.cost)}%` }} /></span>
            </button>
          ))}
        </section>}
      </aside>}
      <div ref={stage} className="bom-stage" tabIndex={-1} onScroll={onScroll}>
      <div className="bom-pages" style={{ '--z': zoom } as React.CSSProperties}>
        {pages.map((page, n) => (
          <article key={n} className="bom-sheet bom-page" aria-label={`Page ${n + 1} of ${pages.length}`}>
            <img className="bom-mark" src={seal} alt="" aria-hidden="true" />
            <Flow units={page} tables={tables} />
            <footer className="bom-foot"><span>Bill of Materials - {record.code}</span><span>Page {n + 1} of {pages.length}</span></footer>
          </article>
        ))}
      </div>
      </div>
      </div>
    </div>,
    document.body,
  );
}
