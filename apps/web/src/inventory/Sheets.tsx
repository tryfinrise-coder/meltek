import { useQuery } from '@tanstack/react-query';
import { HiOutlineClipboardList, HiOutlineDocumentText, HiOutlineReply, HiOutlineShoppingCart, HiOutlineTruck } from 'react-icons/hi';
import {
  GRN_TYPE_LABEL, INDENT_STATUS_LABEL, IQC_STATUS_LABEL, indentStatus, planLines, poReceived, poStatus, round,
  type ChallanData, type GrnData, type IndentData, type InventoryDoc, type MasterRecord, type PlanData, type PoData,
} from '@meltek/schema';
import { api } from '../shared/api';
import { useCompany } from '../shared/company';
import type { Table, Unit } from '../master/BomSheet';
import { Address, amount, joined, registeredText } from './ChallanSheet';
import { PaperSheet, infoRow, letterhead } from './PaperSheet';
import { day, fmt, nameOf, text, uomOf, useItems, useVendors, when } from './common';

/* The printed forms of purchase and stores. Each is a preview that prints or saves as PDF. */

/** The company a form prints under: the one saved on the document, else (older documents) the one chosen in the top bar, else the only one there is. */
function useSeller(data: object, id?: string | null) {
  const chosen = useCompany();
  const name = text((data as { company?: string | null }).company);
  const companies = useQuery({ queryKey: ['master', 'vertical'], queryFn: () => api.listMaster('vertical') });
  const list = companies.data ?? [];
  const company = id ? list.find(record => record.id === id)
    : list.find(record => record.data.name === (name || chosen)) ?? (list.length === 1 && !name ? list[0] : undefined);
  return {
    company, seller: text(company?.data.name) || name || 'Meltek',
    warning: company || companies.isLoading ? undefined : 'No company is known for this form, so it prints without your address and GSTIN. Choose your company in the top bar and open it again.',
  };
}
const title = (words: string, cancelled = false): Unit => ({ key: 'title', render: () => <h1 className="chal-title">{cancelled ? `${words} - CANCELLED` : words}</h1> });
const info = (rows: Parameters<typeof infoRow>[]): Unit => ({ key: 'info', render: () => <table className="chal-info"><tbody>{rows.map(row => infoRow(...row))}</tbody></table> });
const notes = (entries: [string, string | null | undefined][]): Unit[] => {
  const kept = entries.filter(([, value]) => value);
  return kept.length ? [{ key: 'notes', render: () => <div className="chal-notes">{kept.map(([label, value]) => <div key={label}><b>{label}: </b>{value}</div>)}</div> }] : [];
};
const sign = (...boxes: [string, string][]): Unit => ({ key: 'sign', render: () => (
  <table className="chal-info chal-sign"><tbody><tr>{boxes.map(([head, foot]) => <td key={head}><b>{head}</b><div className="chal-gap" /><div>{foot}</div></td>)}</tr></tbody></table>) });
const buyUom = (item: MasterRecord | undefined) => text(item?.data.purchaseUom ?? item?.data.uom) || '-';
const stockUom = (item: MasterRecord | undefined) => (item && uomOf(item)) || '-';

/** The purchase order for the vendor: the items that are not rejected, with rates, GST and totals. */
export function PoSheet({ po, onClose }: { po: InventoryDoc<PoData>; onClose: () => void }) {
  const { byId } = useItems();
  const vendors = useVendors();
  const { data } = po;
  const { company, seller, warning } = useSeller(data, data.companyId);
  const vendor = vendors.list.find(record => record.id === data.vendorId);
  const status = poStatus(data, poReceived(po.id, []));
  const lines = status === 'rejected' ? data.lines : data.lines.filter(line => line.status !== 'rejected');
  const net = (line: PoData['lines'][number]) => line.qty * line.rate;
  const value = lines.reduce((sum, line) => sum + net(line), 0);
  const gst = lines.reduce((sum, line) => sum + net(line) * (line.gstPercent ?? 0) / 100, 0);
  const contact = (Array.isArray(vendor?.data.contacts) ? vendor.data.contacts as Record<string, unknown>[] : [])[0];
  const vendorText = vendor ? joined([registeredText(vendor), contact && joined(['Contact:', contact.person, contact.phone], ' ')], '\n') : 'Vendor no longer exists';
  const tables: Record<string, Table> = {
    items: { cols: [6, 11, 33, 10, 9, 7, 9, 5, 10], head: <tr><th className="right">S.No</th><th>Item Code</th><th>Item Name</th><th>HSN/SAC</th><th className="right">Qty</th><th>UOM</th><th className="right">Rate</th><th className="right">GST %</th><th className="right">Amount</th></tr> },
  };
  const total = (key: string, label: string, sum: number): Unit => ({ key, table: 'items', render: id => <tr key={id} data-k={id} className="bom-total"><td colSpan={7} className="right">{label}</td><td colSpan={2} className="right num">{amount(sum)}</td></tr> });
  const units: Unit[] = [
    letterhead(seller, company),
    title(status === 'pending' ? 'PURCHASE ORDER - DRAFT, NOT APPROVED' : status === 'rejected' ? 'PURCHASE ORDER - REJECTED' : 'PURCHASE ORDER', status === 'cancelled'),
    info([
      ['PO No.', <b>{po.code}</b>, 'PO Date', day(po.createdAt)],
      ['Enquiry No.', data.enquiryNo, 'Delivery By', day(data.dueDate)],
      ['Payment Terms', text(vendor?.data.paymentTerms), 'Price Terms', text(vendor?.data.priceTerms)],
    ]),
    { key: 'parties', render: () => (
      <table className="chal-info chal-parties"><tbody>
        <tr><th>Vendor</th><th>Deliver And Bill To</th></tr>
        <tr><td><Address value={vendorText} /></td><td><Address value={joined([seller, company?.data.address, company?.data.gstNumber && `GSTIN: ${text(company.data.gstNumber)}`], '\n')} /></td></tr>
      </tbody></table>) },
    ...lines.map((line, i): Unit => {
      const item = byId.get(line.itemId);
      return { key: `r-${i}`, table: 'items', render: key => (
        <tr key={key} data-k={key}><td className="right num">{i + 1}</td><td>{item?.code ?? '-'}</td><td>{nameOf(item)}{text(item?.data.description) && <small className="chal-desc">{text(item?.data.description)}</small>}</td><td>{text(item?.data.hsn) || '-'}</td>
          <td className="right num">{fmt(line.qty)}</td><td>{buyUom(item)}</td><td className="right num">{amount(line.rate)}</td><td className="right num">{line.gstPercent ?? '-'}</td><td className="right num">{amount(net(line))}</td></tr>) };
    }),
    total('net', 'Value before GST', value), total('gst', 'GST', gst), total('total', 'Total (₹)', value + gst),
    ...notes([['Remarks', data.note], ['Cancelled', data.cancelled?.reason]]),
    sign(['Accepted by the vendor', 'Name, signature, date and stamp'], [`For ${seller}`, 'Authorised Signatory']),
  ];
  return <PaperSheet icon={HiOutlineShoppingCart} title="Purchase Order" code={po.code} sub={vendors.name(data.vendorId)} units={units} tables={tables} onClose={onClose}
    warning={status === 'pending' ? 'This PO is not approved yet, so it prints as a draft.' : warning} />;
}

/** The goods receipt note: what came in, and what the inspection passed. */
export function GrnSheet({ grn, onClose }: { grn: InventoryDoc<GrnData>; onClose: () => void }) {
  const { byId } = useItems();
  const vendors = useVendors();
  const { data } = grn;
  const { company, seller, warning } = useSeller(data);
  const vendor = vendors.list.find(record => record.id === data.vendorId);
  const tables: Record<string, Table> = {
    items: { cols: [6, 11, 32, 9, 9, 7, 9, 8, 9], head: <tr><th className="right">S.No</th><th>Item Code</th><th>Item Name</th><th className="right">Ordered</th><th className="right">Received</th><th>UOM</th><th className="right">Stock Qty</th><th className="right">Passed</th><th className="right">Rejected</th></tr> },
  };
  const units: Unit[] = [
    letterhead(seller, company), title('GOODS RECEIPT NOTE', !!data.cancelled),
    info([
      ['GRN No.', <b>{grn.code}</b>, 'Received At', when(grn.createdAt)],
      ['Supplier', vendors.name(data.vendorId), 'Supplier GSTIN', text(vendor?.data.gstin)],
      ['Invoice No.', data.invoiceNo, 'Invoice Date', day(data.invoiceDate)],
      ['PO No.', data.poNo, 'GRN Type', GRN_TYPE_LABEL[data.type]],
      ['Transport', data.transport, 'Quality Check', joined([IQC_STATUS_LABEL[data.iqc], data.iqcAt && day(data.iqcAt)])],
    ]),
    ...data.lines.map((line, i): Unit => {
      const item = byId.get(line.itemId);
      return { key: `r-${i}`, table: 'items', render: key => (
        <tr key={key} data-k={key}><td className="right num">{i + 1}</td><td>{item?.code ?? '-'}</td><td>{nameOf(item)}{line.reason && <small className="chal-desc">Rejected: {line.reason}</small>}</td>
          <td className="right num">{line.orderedQty === null ? '-' : fmt(line.orderedQty)}</td><td className="right num"><b>{fmt(line.receivedQty)}</b></td><td>{buyUom(item)}</td><td className="right num">{fmt(line.stockQty)} {item ? uomOf(item) : ''}</td>
          <td className="right num">{!line.inspect ? 'No check' : line.accepted === null ? 'Waiting' : fmt(line.accepted)}</td><td className="right num">{line.rejected ? fmt(line.rejected) : '-'}</td></tr>) };
    }),
    ...notes([['Remarks', data.note], ['Inspection', data.iqcReason], ['Cancelled', data.cancelled?.reason]]),
    sign(['Received by', 'Name, signature and date'], ['Checked by (quality)', 'Name, signature and date'], [`For ${seller}`, 'Authorised Signatory']),
  ];
  return <PaperSheet icon={HiOutlineTruck} title="GRN" code={grn.code} sub={vendors.name(data.vendorId)} units={units} tables={tables} warning={warning} onClose={onClose} />;
}

/** The return challan for one vendor. A challan with several vendors prints one for each, so none sees another's goods. */
export function ReturnChallanSheet({ challan, vendorId, onClose }: { challan: InventoryDoc<ChallanData>; vendorId: string | null; onClose: () => void }) {
  const { byId } = useItems();
  const vendors = useVendors();
  const { company, seller, warning } = useSeller(challan.data);
  const vendor = vendors.list.find(record => record.id === vendorId);
  const lines = challan.data.lines.filter(line => line.vendorId === vendorId);
  const scrap = challan.data.type === 'scrap';
  const tables: Record<string, Table> = {
    items: { cols: [7, 13, 50, 12, 10, 8], head: <tr><th className="right">S.No</th><th>Item Code</th><th>Item Name</th><th>HSN/SAC</th><th className="right">Qty</th><th>UOM</th></tr> },
  };
  const units: Unit[] = [
    letterhead(seller, company), title(scrap ? 'SCRAP CHALLAN' : 'RETURN CHALLAN'),
    info([
      ['Challan No.', <b>{challan.code}</b>, 'Challan Date', day(challan.createdAt)],
      ['Reason', scrap ? 'Damaged goods sent as scrap' : 'Rejected goods returned', 'Vehicle No.', ' '],
    ]),
    { key: 'parties', render: () => (
      <table className="chal-info chal-parties"><tbody>
        <tr><th>From</th><th>To</th></tr>
        <tr><td><Address value={joined([seller, company?.data.address], '\n')} /></td><td><Address value={vendor ? registeredText(vendor) : 'Vendor no longer exists'} /></td></tr>
      </tbody></table>) },
    ...lines.map((line, i): Unit => {
      const item = byId.get(line.itemId);
      return { key: `r-${i}`, table: 'items', render: key => (
        <tr key={key} data-k={key}><td className="right num">{i + 1}</td><td>{item?.code ?? '-'}</td><td>{nameOf(item)}</td><td>{text(item?.data.hsn) || '-'}</td><td className="right num"><b>{fmt(line.qty)}</b></td><td>{stockUom(item)}</td></tr>) };
    }),
    ...notes([['Remarks', challan.data.note], ...(scrap ? [] : [['Please send', 'the replacement against this challan number.'] as [string, string]])]),
    sign(['Received by', 'Name, signature, date and stamp'], [`For ${seller}`, 'Authorised Signatory']),
  ];
  return <PaperSheet icon={HiOutlineReply} title="Return Challan" code={challan.code} sub={vendors.name(vendorId)} units={units} tables={tables} warning={warning} onClose={onClose} />;
}

/** Material given to a plan: one issue (by its moment), or everything issued so far with what is still to come. */
export function IssueSlip({ plan, at, onClose }: { plan: InventoryDoc<PlanData>; at?: string; onClose: () => void }) {
  const { byId } = useItems();
  const vendors = useVendors();
  const { data } = plan;
  const { company, seller, warning } = useSeller(data);
  const index = at ? data.issues.findIndex(issue => issue.at === at) : -1;
  const issue = data.issues[index];
  const code = issue ? `${data.issueCode}-${index + 1}` : data.issueCode;
  const item = byId.get(data.itemId);
  const all = planLines(data);
  const lines = issue ? issue.lines.map(line => ({ ...all.find(entry => entry.itemId === line.itemId)!, now: line.qty })) : all.map(line => ({ ...line, now: line.issued }));
  const outside = data.jobOrder?.type === 'jobwork';
  const tables: Record<string, Table> = {
    items: { cols: [6, 12, 36, 14, 8, 8, 8, 8], head: <tr><th className="right">S.No</th><th>Item Code</th><th>Item Name</th><th>Location</th><th>UOM</th><th className="right">Needed</th><th className="right">{issue ? 'This Issue' : 'Issued'}</th><th className="right">Pending</th></tr> },
  };
  const units: Unit[] = [
    letterhead(seller, company), title('MATERIAL ISSUE SLIP', data.status === 'cancelled'),
    info([
      ['Issue No.', <b>{code}</b>, issue ? 'Issued At' : 'Last Issued', issue ? when(issue.at) : data.issues.length ? when(data.issues.at(-1)!.at) : 'Nothing issued yet'],
      ['Production ID', plan.code, 'Job Order No.', data.jobOrder?.code],
      ['To Make', joined([item?.code, nameOf(item)], ' '), 'Quantity', `${fmt(data.qty)} ${item ? uomOf(item) : ''}`],
      ['Issued To', outside ? vendors.name(data.jobOrder!.vendorId) : 'Own factory', 'Issued By', issue?.by],
    ]),
    ...lines.map((line, i): Unit => {
      const part = byId.get(line.itemId);
      return { key: `r-${i}`, table: 'items', render: key => (
        <tr key={key} data-k={key}><td className="right num">{i + 1}</td><td>{part?.code ?? '-'}</td><td>{nameOf(part)}</td><td>{text(part?.data.location) || '-'}</td><td>{stockUom(part)}</td><td className="right num">{fmt(line.required)}</td><td className="right num"><b>{fmt(line.now)}</b></td><td className="right num">{fmt(line.pending)}</td></tr>) };
    }),
    ...notes([['Remarks', issue?.note]]),
    sign(['Issued by (store)', 'Name, signature and date'], ['Received by', 'Name, signature and date']),
  ];
  return <PaperSheet icon={HiOutlineDocumentText} title="Material Issue Slip" code={code} sub={nameOf(item)} units={units} tables={tables} warning={warning} onClose={onClose} />;
}

/** The consumable indent with what the store has given so far. */
export function IndentSheet({ indent, onClose }: { indent: InventoryDoc<IndentData>; onClose: () => void }) {
  const { byId } = useItems();
  const { data } = indent;
  const { company, seller, warning } = useSeller(data);
  const status = indentStatus(data);
  const tables: Record<string, Table> = {
    items: { cols: [6, 12, 33, 8, 10, 9, 10, 12], head: <tr><th className="right">S.No</th><th>Item Code</th><th>Item Name</th><th>UOM</th><th className="right">Asked For</th><th className="right">Issued</th><th className="right">Pending</th><th>Remarks</th></tr> },
  };
  const units: Unit[] = [
    letterhead(seller, company), title('CONSUMABLE ISSUE SLIP', status === 'cancelled'),
    info([
      ['Indent No.', <b>{indent.code}</b>, 'Date', day(indent.createdAt)],
      ['Department', data.department, 'Purpose', data.purpose],
      ['Asked By', indent.createdBy, 'Status', INDENT_STATUS_LABEL[status]],
    ]),
    ...data.lines.map((line, i): Unit => {
      const item = byId.get(line.itemId);
      return { key: `r-${i}`, table: 'items', render: key => (
        <tr key={key} data-k={key}><td className="right num">{i + 1}</td><td>{item?.code ?? '-'}</td><td>{nameOf(item)}</td><td>{stockUom(item)}</td><td className="right num">{fmt(line.qty)}</td><td className="right num"><b>{fmt(line.issued)}</b></td><td className="right num">{fmt(round(line.qty - line.issued))}</td><td>{line.note ?? '-'}</td></tr>) };
    }),
    ...notes([['Remarks', data.note]]),
    sign(['Issued by (store)', 'Name, signature and date'], ['Received by', 'Name, signature and date']),
  ];
  return <PaperSheet icon={HiOutlineClipboardList} title="Consumable Issue Slip" code={indent.code} sub={`${data.department} · ${data.purpose}`} units={units} tables={tables} warning={warning} onClose={onClose} />;
}
