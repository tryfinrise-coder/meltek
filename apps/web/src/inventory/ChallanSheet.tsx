import { HiOutlineTruck } from 'react-icons/hi';
import { DISPATCH_MODE_LABEL, round, type CpoDoc, type DispatchDoc, type MasterRecord } from '@meltek/schema';
import type { Table, Unit } from '../master/BomSheet';
import { PaperSheet, infoRow, letterhead } from './PaperSheet';
import { day, fmt, nameOf, text, uomOf } from './common';

export const amount = (value: number) => value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const joined = (parts: unknown[], by = ', ') => parts.map(text).filter(Boolean).join(by);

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
export function Address({ value }: { value: string }) {
  const [name, ...rest] = value.split('\n');
  return <><b>{name}</b>{rest.map((line, i) => <div key={i}>{line}</div>)}</>;
}

/** Delivery challan of one dispatch on A4: preview, print and direct PDF, like the BOM. */
export function ChallanSheet({ dispatch, order, byId, company, onClose }: { dispatch: DispatchDoc; order: CpoDoc; byId: Map<string, MasterRecord>; company: MasterRecord | undefined; onClose: () => void }) {
  const { code, data } = dispatch;
  const customer = byId.get(order.data.customerId);
  const seller = text(company?.data.name ?? data.company) || 'Meltek';
  const ro = order.data.type === 'rc';
  const uoms = [...new Set(data.lines.map(line => { const item = byId.get(line.itemId); return item ? uomOf(item) : ''; }))];
  const tables: Record<string, Table> = {
    items: {
      cols: ro ? [6, 10, 11, 29, 10, 9, 7, 8, 10] : [6, 11, 38, 11, 9, 7, 8, 10],
      head: <tr><th className="right">S.No</th><th>Item Code</th>{ro && <th>RO No.</th>}<th>Item Name</th><th>HSN/SAC</th><th className="right">Qty</th><th>UOM</th><th className="right">Rate</th><th className="right">Value</th></tr>,
    },
  };
  const units: Unit[] = [
    letterhead(seller, company),
    { key: 'title', render: () => <h1 className="chal-title">{data.cancelled ? 'DELIVERY CHALLAN - CANCELLED' : 'DELIVERY CHALLAN'}</h1> },
    { key: 'info', render: () => (
      <table className="chal-info"><tbody>
        {infoRow('Challan No.', <b>{code}</b>, 'Challan Date', day(data.date))}
        {infoRow(ro ? 'Customer RC No.' : 'Customer PO No.', order.data.poNo, ro ? 'RC Date' : 'PO Date', day(order.data.poDate))}
        {infoRow('Our Order No.', order.code, 'Invoice No.', data.invoiceNo)}
        {infoRow('Dispatch Mode', data.mode && DISPATCH_MODE_LABEL[data.mode], 'Vehicle No.', data.vehicle)}
        {infoRow('Driver Name', data.driver, 'Driver Phone', data.phone)}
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

  return <PaperSheet icon={HiOutlineTruck} title="Delivery Challan" code={code} sub={text(customer?.data.name)} units={units} tables={tables} onClose={onClose}
    warning={company ? undefined : `${data.company ? `"${data.company}" is not in the Vertical Master` : 'This order has no company'}, so the challan prints without your address and GSTIN.`} />;
}
