import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { HiChevronDown, HiOutlineDocumentDownload, HiOutlineExclamation, HiOutlinePrinter, HiOutlineTruck, HiX, HiZoomIn, HiZoomOut } from 'react-icons/hi';
import { DISPATCH_MODE_LABEL, round, type CpoDoc, type DispatchDoc, type MasterRecord } from '@meltek/schema';
import { Flow, MM, paginate, type Table, type Unit } from '../master/BomSheet';
import { savePagesPdf } from '../master/pagesPdf';
import { RowMenu } from '../master/RowMenu';
import seal from '../assets/meltek-seal.png';
import { day, fmt, nameOf, text, uomOf } from './common';

const amount = (value: number) => value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const joined = (parts: unknown[], by = ', ') => parts.map(text).filter(Boolean).join(by);

/** One of a customer's delivery locations, written out as it prints on the challan. */
export const locationText = (place: Record<string, unknown>) => joined([
  place.consigneeName, place.consigneeAddress, joined([joined([place.city, place.state, place.country]), place.pinCode], ' - '),
  place.gstin && `GSTIN: ${text(place.gstin)}`, joined([place.storeIncharge && `Contact: ${text(place.storeIncharge)}`, place.contactNo]),
], '\n');
export const registeredText = (customer: MasterRecord | undefined) => (customer ? joined([
  customer.data.name, customer.data.address, joined([joined([customer.data.city, customer.data.state, customer.data.country]), customer.data.postalCode], ' - '),
  customer.data.gstin && `GSTIN: ${text(customer.data.gstin)}`,
], '\n') : 'Customer no longer exists');

/** Name in bold on the first line, the rest below. */
function Address({ value }: { value: string }) {
  const [name, ...rest] = value.split('\n');
  return <><b>{name}</b>{rest.map((line, i) => <div key={i}>{line}</div>)}</>;
}

/** Delivery challan of one dispatch on A4: preview, print and direct PDF, like the BOM. */
export function ChallanSheet({ dispatch, order, byId, company, onClose }: { dispatch: DispatchDoc; order: CpoDoc; byId: Map<string, MasterRecord>; company: MasterRecord | undefined; onClose: () => void }) {
  const { code, data } = dispatch;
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

  const customer = byId.get(order.data.customerId);
  const seller = text(company?.data.name ?? data.company) || 'Meltek';
  const ro = order.data.type === 'rc';
  const uoms = [...new Set(data.lines.map(line => { const item = byId.get(line.itemId); return item ? uomOf(item) : ''; }))];
  const row = (label: string, value: ReactNode, label2: string, value2: ReactNode) => <tr><th>{label}</th><td>{value || '-'}</td><th>{label2}</th><td>{value2 || '-'}</td></tr>;
  const tables: Record<string, Table> = {
    items: {
      cols: ro ? [6, 10, 11, 29, 10, 9, 7, 8, 10] : [6, 11, 38, 11, 9, 7, 8, 10],
      head: <tr><th className="right">S.No</th><th>Item Code</th>{ro && <th>RO No.</th>}<th>Item Name</th><th>HSN/SAC</th><th className="right">Qty</th><th>UOM</th><th className="right">Rate</th><th className="right">Value</th></tr>,
    },
  };
  const units: Unit[] = [
    { key: 'head', render: () => (
      <header className="bom-head">
        <div className="chal-seller">
          <strong>{seller}</strong>
          {text(company?.data.address).split('\n').filter(Boolean).map((line, i) => <div key={i}>{line}</div>)}
          {text(company?.data.gstNumber) && <div>GSTIN: {text(company?.data.gstNumber)}</div>}
        </div>
        <img className="bom-seal" src={seal} alt="Meltek" width={96} height={96} />
      </header>) },
    { key: 'title', render: () => <h1 className="chal-title">{data.cancelled ? 'DELIVERY CHALLAN - CANCELLED' : 'DELIVERY CHALLAN'}</h1> },
    { key: 'info', render: () => (
      <table className="chal-info"><tbody>
        {row('Challan No.', <b>{code}</b>, 'Challan Date', day(data.date))}
        {row(ro ? 'Customer RC No.' : 'Customer PO No.', order.data.poNo, ro ? 'RC Date' : 'PO Date', day(order.data.poDate))}
        {row('Our Order No.', order.code, 'Invoice No.', data.invoiceNo)}
        {row('Dispatch Mode', data.mode && DISPATCH_MODE_LABEL[data.mode], 'Vehicle No.', data.vehicle)}
        {row('Driver Name', data.driver, 'Driver Phone', data.phone)}
      </tbody></table>) },
    { key: 'parties', render: () => (
      <table className="chal-info chal-parties"><tbody>
        <tr><th>Bill To</th><th>Ship To</th></tr>
        <tr><td><Address value={registeredText(customer)} /></td><td><Address value={data.shipTo || registeredText(customer)} /></td></tr>
      </tbody></table>) },
    ...data.lines.map((line, i): Unit => {
      const item = byId.get(line.itemId);
      return { key: `r-${i}`, table: 'items', render: key => (
        <tr key={key} data-k={key}><td className="right num">{i + 1}</td><td>{item?.code ?? '-'}</td>{ro && <td>{line.key.slice(0, line.key.lastIndexOf('|'))}</td>}<td>{nameOf(item)}</td><td>{text(item?.data.hsn) || '-'}</td>
          <td className="right num">{fmt(line.qty)}</td><td>{item ? uomOf(item) : '-'}</td><td className="right num">{amount(line.rate)}</td><td className="right num">{amount(line.qty * line.rate)}</td></tr>) };
    }),
    { key: 'total', table: 'items', render: key => (
      <tr key={key} data-k={key} className="bom-total"><td colSpan={ro ? 5 : 4} className="right">Total</td><td className="right num">{uoms.length === 1 ? fmt(round(data.lines.reduce((sum, line) => sum + line.qty, 0))) : ''}</td><td>{uoms.length === 1 ? uoms[0] : ''}</td><td />
        <td className="right num">{amount(data.lines.reduce((sum, line) => sum + line.qty * line.rate, 0))}</td></tr>) },
    { key: 'notes', render: () => (
      <div className="chal-notes"><div>Values are before GST.</div>
        {data.remarks && <div><b>Remarks: </b>{data.remarks}</div>}
        {data.cancelled && <div><b>Cancelled: </b>{data.cancelled.reason}</div>}</div>) },
    { key: 'sign', render: () => (
      <table className="chal-info chal-sign"><tbody><tr>
        <td><b>Received in good condition</b><div className="chal-gap" /><div>Name, signature, date and stamp</div></td>
        <td><b>For {seller}</b><div className="chal-gap" /><div>Authorised Signatory</div></td>
      </tr></tbody></table>) },
  ];

  const [sizes, setSizes] = useState<{ height: Record<string, number>; head: Record<string, number> } | null>(null);
  useLayoutEffect(() => {
    const read = () => {
      const height: Record<string, number> = {}; const head: Record<string, number> = {};
      measure.current?.querySelectorAll<HTMLElement>('[data-k]').forEach(el => { height[el.dataset.k!] = el.getBoundingClientRect().height; });
      measure.current?.querySelectorAll<HTMLElement>('[data-head]').forEach(el => { head[el.dataset.head!] = el.getBoundingClientRect().height; });
      setSizes({ height, head });
    };
    read();
    void document.fonts?.ready.then(read);
  }, [dispatch, order, byId, company]);
  const pages = sizes ? paginate(units, sizes.height, sizes.head) : [];

  const savePdf = async () => {
    setSaving('busy');
    try { await savePagesPdf(`Challan_${code}.pdf`, [...stage.current!.querySelectorAll('.bom-page')]); setSaving(''); } catch { setSaving('failed'); }
  };

  return createPortal(
    <div className="bom-overlay" role="dialog" aria-modal="true" aria-label={`Delivery challan ${code}`}>
      <header className="bom-bar">
        <span className="master-icon"><HiOutlineTruck aria-hidden="true" /></span>
        <div className="bom-title"><h3>Delivery Challan <span className="m-code">{code}</span></h3><p>{text(customer?.data.name)}</p></div>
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
        {!company && <p className="bom-failed" role="alert"><HiOutlineExclamation className="mr-1 inline h-4 w-4" aria-hidden="true" />{data.company ? `"${data.company}" is not in the Vertical Master` : 'This order has no company'}, so the challan prints without your address and GSTIN.</p>}
        {saving === 'failed' && <p className="bom-failed" role="alert">The PDF could not be made. Choose Print, then "Save as PDF" as the destination.</p>}
      </header>
      <div ref={measure} className="bom-sheet bom-measure" aria-hidden="true"><Flow units={units} tables={tables} /></div>
      <div className="bom-body"><div ref={stage} className="bom-stage" tabIndex={-1}><div className="bom-pages" style={{ '--z': zoom } as React.CSSProperties}>
        {pages.map((page, n) => (
          <article key={n} className="bom-sheet bom-page" aria-label={`Page ${n + 1} of ${pages.length}`}>
            <img className="bom-mark" src={seal} alt="" aria-hidden="true" />
            <Flow units={page} tables={tables} />
            <footer className="bom-foot"><span>Delivery Challan - {code}</span><span>Page {n + 1} of {pages.length}</span></footer>
          </article>
        ))}
      </div></div></div>
    </div>,
    document.body,
  );
}
