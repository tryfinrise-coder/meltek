import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { HiOutlineDownload, HiOutlinePrinter, HiX } from 'react-icons/hi';
import type { MasterRecord } from '@meltek/schema';
import seal from '../assets/meltek-seal.png';

type Line = { item?: unknown; quantity?: unknown };
const text = (value: unknown) => (value === undefined || value === null || value === '' ? '' : String(value));
const money = (n: number) => n.toFixed(2);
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

// A4 at 96 px to the inch: 5 mm margins, 8 mm kept for the page number.
const MM = 96 / 25.4;
const BODY = (297 - 10 - 8) * MM;

/** One piece of the sheet that is never split: a block, or one table row. */
type Unit = { key: string; table?: string; keepNext?: boolean; render: (key: string) => ReactNode };
type Table = { cols: number[]; head: ReactNode };

/** Units in order; consecutive rows of one table become one table, with its heading repeated on each page. */
function Flow({ units, tables }: { units: Unit[]; tables: Record<string, Table> }) {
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
export function BomSheet({ record, items, onClose, onExcel }: { record: MasterRecord; items: MasterRecord[]; onClose: () => void; onExcel: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const nodes = bomTree(record, items);
  const grand = nodes.reduce((sum, node) => sum + node.total * node.need, 0);
  const kind = record.kind.toUpperCase();
  const d = record.data;
  const facts: [string, unknown][] = [
    ['Item Name', d.itemName], ['Description', d.description], ['HSN/SAC', d.hsn], ['Type', kind],
    ['UOM', d.uom], ['Quality Inspection', d.qualityInspection], ['Location', d.location], ['Status', record.status === 'active' ? 'Active' : 'Inactive'],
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
      render: key => <tr key={key} data-k={key}><td>L{node.level}</td><td>{node.record.code}</td><td>{text(node.record.data.itemName)}</td><td className="right num">{node.need.toFixed(4)}</td></tr> })),
    { key: 'grand', render: () => <div className="bom-grand"><span>Grand Total</span><small>Total Cost of All Components</small><strong className="num">₹{money(grand)}</strong></div> },
  ];
  for (const node of nodes) {
    const id = `c-${node.record.id}`;
    tables[id] = { cols: [4, 9, 22, 25, 5, 9, 9, 6, 11], head: <tr><th>#</th><th>SKU Code</th><th>Item Name</th><th>Description</th><th>Type</th><th className="right">Qty</th><th className="right">Base rate</th><th>UOM</th><th className="right">Cost</th></tr> };
    units.push({ key: `${id}-title`, keepNext: true, render: () => <h2>Components for {node.record.code} (Level {node.level}){node.need !== 1 ? ` × ${node.need.toFixed(4).replace(/\.?0+$/, '')}` : ''}</h2> });
    if (!node.rows.length) units.push({ key: `${id}-none`, table: id, render: key => <tr key={key} data-k={key}><td colSpan={9} className="bom-empty">No components.</td></tr> });
    node.rows.forEach((row, index) => units.push({ key: `${id}-${index}`, table: id, render: key => (
      <tr key={key} data-k={key} className={row.item?.kind === 'sfg' || row.item?.kind === 'fg' ? 'bom-sub' : undefined}>
        <td className="num">{index + 1}</td><td>{row.code}</td><td>{text(row.item?.data.itemName) || '(not found)'}</td>
        <td>{text(row.item?.data.description) || '-'}</td><td>{row.item?.kind.toUpperCase() ?? '-'}</td>
        <td className="right num">{row.qty.toFixed(4)}</td><td className="right num">{row.rate < 1 && row.rate > 0 ? row.rate.toFixed(4) : money(row.rate)}</td>
        <td>{text(row.item?.data.stockUom ?? row.item?.data.uom) || '-'}</td><td className="right num">{money(row.cost)}</td>
      </tr>
    ) }));
    units.push({ key: `${id}-total`, table: id, render: key => <tr key={key} data-k={key} className="bom-total"><td colSpan={8} className="right">Total Cost:</td><td className="right num">{money(node.total)}</td></tr> });
    if (node.need !== 1) units.push({ key: `${id}-need`, table: id, render: key => <tr key={key} data-k={key} className="bom-total"><td colSpan={8} className="right">Total Cost for {node.need.toFixed(4).replace(/\.?0+$/, '')} needed:</td><td className="right num">{money(node.total * node.need)}</td></tr> });
  }

  // Lay everything out once off-screen at the A4 text width, measure each piece, then cut into pages.
  const measure = useRef<HTMLDivElement>(null);
  const [sizes, setSizes] = useState<{ height: Record<string, number>; head: Record<string, number> } | null>(null);
  const signature = units.map(unit => unit.key).join('|');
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
      <div className="bom-actions">
        <button type="button" className="m-btn" onClick={() => window.print()}><HiOutlinePrinter aria-hidden="true" />Print / Save PDF</button>
        <button type="button" className="m-btn" onClick={onExcel}><HiOutlineDownload aria-hidden="true" />Excel</button>
        <button type="button" className="m-icon-btn" aria-label="Close" onClick={onClose}><HiX aria-hidden="true" /></button>
      </div>
      <div ref={measure} className="bom-sheet bom-measure" aria-hidden="true"><Flow units={units} tables={tables} /></div>
      <div className="bom-pages">
        {pages.map((page, n) => (
          <article key={n} className="bom-sheet bom-page" aria-label={`Page ${n + 1} of ${pages.length}`}>
            <img className="bom-mark" src={seal} alt="" aria-hidden="true" />
            <Flow units={page} tables={tables} />
            <footer className="bom-foot"><span>Bill of Materials - {record.code}</span><span>Page {n + 1} of {pages.length}</span></footer>
          </article>
        ))}
      </div>
    </div>,
    document.body,
  );
}
