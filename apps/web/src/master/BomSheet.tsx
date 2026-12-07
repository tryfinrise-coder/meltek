import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { HiOutlineDownload, HiOutlinePrinter, HiX } from 'react-icons/hi';
import type { MasterRecord } from '@meltek/schema';

type Line = { item?: unknown; quantity?: unknown };
const text = (value: unknown) => (value === undefined || value === null || value === '' ? '' : String(value));
const money = (n: number) => n.toFixed(2);
const linesOf = (record: MasterRecord) => (Array.isArray(record.data.components) ? record.data.components as Line[] : []);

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
  return nodes.map(({ record, level }) => {
    const rows = linesOf(record).map(line => {
      const item = byCode.get(text(line.item));
      const qty = Number(line.quantity) || 0;
      // An SFG line costs nothing here: its cost is in its own table below.
      const rate = item?.kind === 'rm' ? Number(item.data.basePrice) || 0 : 0;
      return { code: text(line.item), item, qty, rate, cost: qty * rate };
    });
    return { record, level, rows, total: rows.reduce((sum, row) => sum + row.cost, 0) };
  });
}

/** Bill of materials laid out like the old system's BOM PDF: item details, hierarchy, grand total, then one table per level. */
export function BomSheet({ record, items, onClose, onExcel }: { record: MasterRecord; items: MasterRecord[]; onClose: () => void; onExcel: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const nodes = bomTree(record, items);
  const grand = nodes.reduce((sum, node) => sum + node.total, 0);
  const kind = record.kind.toUpperCase();
  const d = record.data;
  const facts: [string, unknown][] = [
    ['Item Name', d.itemName], ['Description', d.description], ['HSN/SAC', d.hsn], ['Type', kind],
    ['UOM', d.uom], ['Quality Inspection', d.qualityInspection], ['Location', d.location], ['Status', record.status === 'active' ? 'Active' : 'Inactive'],
  ];
  return createPortal(
    <div className="bom-overlay" role="dialog" aria-modal="true" aria-label={`Bill of Materials ${record.code ?? ''}`}>
      <div className="bom-actions">
        <button type="button" className="m-btn" onClick={() => window.print()}><HiOutlinePrinter aria-hidden="true" />Print / Save PDF</button>
        <button type="button" className="m-btn" onClick={onExcel}><HiOutlineDownload aria-hidden="true" />Excel</button>
        <button type="button" className="m-icon-btn" aria-label="Close" onClick={onClose}><HiX aria-hidden="true" /></button>
      </div>
      <article className="bom-sheet">
        <img className="bom-mark" src="/meltek-seal.png" alt="" aria-hidden="true" />
        <header className="bom-head">
          <div>
            <h1>Bill of Materials - {record.code}</h1>
            <dl className="bom-facts">
              {facts.map(([label, value]) => <div key={label}><dt>{label}:</dt><dd>{text(value) || '-'}</dd></div>)}
            </dl>
          </div>
          <img className="bom-seal" src="/meltek-seal.png" alt="Meltek" width={96} height={96} />
        </header>

        <h2>{kind} Hierarchy</h2>
        <table className="bom-table">
          <thead><tr><th>Level</th><th>SKU Code</th><th>Item Name</th></tr></thead>
          <tbody>
            {nodes.map(node => (
              <tr key={node.record.id}><td>L{node.level}</td><td>{node.record.code}</td><td>{text(node.record.data.itemName)}</td></tr>
            ))}
          </tbody>
        </table>

        <div className="bom-grand"><span>Grand Total</span><small>Total Cost of All Components</small><strong className="num">₹{money(grand)}</strong></div>

        {nodes.map(node => (
          <section key={node.record.id}>
            <h2>Components for {node.record.code} (Level {node.level})</h2>
            <table className="bom-table">
              <thead><tr><th>#</th><th>SKU Code</th><th>Item Name</th><th>Description</th><th>Type</th><th className="right">Qty</th><th className="right">Base rate</th><th>UOM</th><th className="right">Cost</th></tr></thead>
              <tbody>
                {node.rows.length === 0 && <tr><td colSpan={9} className="bom-empty">No components.</td></tr>}
                {node.rows.map((row, index) => (
                  <tr key={index} className={row.item?.kind === 'sfg' || row.item?.kind === 'fg' ? 'bom-sub' : undefined}>
                    <td>{index + 1}</td><td>{row.code}</td><td>{text(row.item?.data.itemName) || '(not found)'}</td>
                    <td>{text(row.item?.data.description) || '-'}</td><td>{row.item?.kind.toUpperCase() ?? '-'}</td>
                    <td className="right num">{row.qty.toFixed(4)}</td><td className="right num">{money(row.rate)}</td>
                    <td>{text(row.item?.data.stockUom ?? row.item?.data.uom) || '-'}</td><td className="right num">{money(row.cost)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={8} className="right">Total Cost:</td><td className="right num">{money(node.total)}</td></tr></tfoot>
            </table>
          </section>
        ))}
      </article>
    </div>,
    document.body,
  );
}
