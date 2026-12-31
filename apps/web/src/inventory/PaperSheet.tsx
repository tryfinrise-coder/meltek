import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { IconType } from 'react-icons';
import { HiChevronDown, HiOutlineDocumentDownload, HiOutlineExclamation, HiOutlinePrinter, HiX, HiZoomIn, HiZoomOut } from 'react-icons/hi';
import type { MasterRecord } from '@meltek/schema';
import { Flow, MM, paginate, type Table, type Unit } from '../master/BomSheet';
import { savePagesPdf } from '../master/pagesPdf';
import { RowMenu } from '../master/RowMenu';
import seal from '../assets/meltek-seal.png';
import { text } from './common';

/** Two label and value pairs on one line of a printed form. */
export const infoRow = (label: string, value: ReactNode, label2: string, value2: ReactNode) => <tr key={label}><th>{label}</th><td>{value || '-'}</td><th>{label2}</th><td>{value2 || '-'}</td></tr>;

/** The company's name, address and GSTIN with the Meltek seal, on top of every printed form. */
export const letterhead = (seller: string, company: MasterRecord | undefined): Unit => ({ key: 'head', render: () => (
  <header className="bom-head">
    <div className="chal-seller">
      <strong>{seller}</strong>
      {text(company?.data.address).split('\n').filter(Boolean).map((line, i) => <div key={i}>{line}</div>)}
      {text(company?.data.gstNumber) && <div>GSTIN: {text(company?.data.gstNumber)}</div>}
    </div>
    <img className="bom-seal" src={seal} alt="Meltek" width={96} height={96} />
  </header>) });

/** A form on A4 with zoom, print and direct PDF. `units` are its blocks and table rows, split over the pages they need. */
export function PaperSheet({ icon: Icon, title, code, sub, units, tables, warning, onClose }: {
  icon: IconType; title: string; code: string; sub: string; units: Unit[]; tables: Record<string, Table>; warning?: string; onClose: () => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [saving, setSaving] = useState<'' | 'busy' | 'failed'>('');
  const [zoom, setZoom] = useState(() => Math.max(0.4, Math.min(1, Math.floor(((window.innerWidth - 32) / (210 * MM)) * 20) / 20)));
  const zoomBy = (by: number) => setZoom(now => Math.min(2, Math.max(0.4, Math.round((now + by) * 10) / 10)));
  useEffect(() => { stage.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const [sizes, setSizes] = useState<{ height: Record<string, number>; head: Record<string, number> } | null>(null);
  useLayoutEffect(() => {
    const read = () => {
      const height: Record<string, number> = {}; const head: Record<string, number> = {};
      measure.current?.querySelectorAll<HTMLElement>('[data-k]').forEach(el => { height[el.dataset.k!] = el.getBoundingClientRect().height; });
      measure.current?.querySelectorAll<HTMLElement>('[data-head]').forEach(el => { head[el.dataset.head!] = el.getBoundingClientRect().height; });
      // Measured after every render, so only a real change may render again.
      setSizes(old => (JSON.stringify(old) === JSON.stringify({ height, head }) ? old : { height, head }));
    };
    read();
    void document.fonts?.ready.then(read);
  });
  const pages = sizes ? paginate(units, sizes.height, sizes.head) : [];

  const savePdf = async () => {
    setSaving('busy');
    try { await savePagesPdf(`${title.replaceAll(' ', '_')}_${code}.pdf`, [...stage.current!.querySelectorAll('.bom-page')]); setSaving(''); } catch { setSaving('failed'); }
  };

  return createPortal(
    <div className="bom-overlay" role="dialog" aria-modal="true" aria-label={`${title} ${code}`}>
      <header className="bom-bar">
        <span className="master-icon"><Icon aria-hidden="true" /></span>
        <div className="bom-title"><h3>{title} <span className="m-code">{code}</span></h3><p>{sub}</p></div>
        <div className="bom-zoom" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom out" disabled={zoom <= 0.4} onClick={() => zoomBy(-0.1)}><HiZoomOut aria-hidden="true" /></button>
          <button type="button" className="num" aria-label={`Zoom ${Math.round(zoom * 100)}%, back to 100%`} onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button type="button" aria-label="Zoom in" disabled={zoom >= 2} onClick={() => zoomBy(0.1)}><HiZoomIn aria-hidden="true" /></button>
        </div>
        <RowMenu label="Print or save as PDF" disabled={saving === 'busy'} face={<><HiOutlinePrinter aria-hidden="true" />{saving === 'busy' ? 'Saving PDF…' : 'Print / Save PDF'}<HiChevronDown aria-hidden="true" /></>} items={[
          { label: 'Print', icon: <HiOutlinePrinter aria-hidden="true" />, onClick: () => window.print() },
          { label: 'Save as PDF', icon: <HiOutlineDocumentDownload aria-hidden="true" />, onClick: () => void savePdf() },
        ]} />
        <button type="button" className="m-icon-btn" aria-label="Close" title="Close (Esc)" onClick={onClose}><HiX aria-hidden="true" /></button>
        {warning && <p className="bom-failed" role="alert"><HiOutlineExclamation className="mr-1 inline h-4 w-4" aria-hidden="true" />{warning}</p>}
        {saving === 'failed' && <p className="bom-failed" role="alert">The PDF could not be made. Choose Print, then "Save as PDF" as the destination.</p>}
      </header>
      <div ref={measure} className="bom-sheet bom-measure" aria-hidden="true"><Flow units={units} tables={tables} /></div>
      <div className="bom-body"><div ref={stage} className="bom-stage" tabIndex={-1}><div className="bom-pages" style={{ '--z': zoom } as React.CSSProperties}>
        {pages.map((page, n) => (
          <article key={n} className="bom-sheet bom-page" aria-label={`Page ${n + 1} of ${pages.length}`}>
            <img className="bom-mark" src={seal} alt="" aria-hidden="true" />
            <Flow units={page} tables={tables} />
            <footer className="bom-foot"><span>{title} - {code}</span><span>Page {n + 1} of {pages.length}</span></footer>
          </article>
        ))}
      </div></div></div>
    </div>,
    document.body,
  );
}
