import { HiOutlineClipboardList } from 'react-icons/hi';
import { JOB_ORDER_TYPE_LABEL, planLines, type InventoryDoc, type MasterRecord, type PlanData } from '@meltek/schema';
import type { Table, Unit } from '../master/BomSheet';
import { PaperSheet, infoRow, letterhead } from './PaperSheet';
import { day, fmt, nameOf, text, uomOf } from './common';

/** The job order on A4: what to make, by whom and by when, and the material it needs. The customer's name is left out, as the sheet goes to job workers. */
export function JobOrderSheet({ plan, por, byId, vendor, company, onClose }: {
  plan: InventoryDoc<PlanData>; por: string; byId: Map<string, MasterRecord>; vendor: MasterRecord | undefined; company: MasterRecord | undefined; onClose: () => void;
}) {
  const { data } = plan;
  const job = data.jobOrder!;
  const item = byId.get(data.itemId);
  const seller = text(company?.data.name) || 'Meltek';
  const cancelled = data.status === 'cancelled';
  const tables: Record<string, Table> = {
    make: { cols: [12, 34, 32, 11, 11], head: <tr><th>SKU Code</th><th>Item Name</th><th>Description</th><th>HSN/SAC</th><th className="right">Qty</th></tr> },
    material: { cols: [6, 13, 45, 8, 14, 14], head: <tr><th className="right">S.No</th><th>Item Code</th><th>Material</th><th>UOM</th><th className="right">Required</th><th className="right">Issued</th></tr> },
  };
  const units: Unit[] = [
    letterhead(seller, company),
    { key: 'title', render: () => <h1 className="chal-title">{cancelled ? 'JOB ORDER - CANCELLED' : 'JOB ORDER'}</h1> },
    { key: 'info', render: () => (
      <table className="chal-info"><tbody>
        {infoRow('Job Order No.', <b>{job.code}</b>, 'Job Order Date', day(job.at))}
        {infoRow('Production ID', plan.code, 'Our Order No.', por)}
        {infoRow('Manufacturing', JOB_ORDER_TYPE_LABEL[job.type], job.type === 'jobwork' ? 'Job Worker' : 'Made At', job.type === 'jobwork' ? text(vendor?.data.name) : seller)}
        {infoRow('Start Date', day(job.startDate ?? data.startDate), 'Exp. Del. Date', day(job.dueDate ?? data.dueDate))}
      </tbody></table>) },
    { key: 'make', table: 'make', render: key => (
      <tr key={key} data-k={key}><td>{item?.code ?? '-'}</td><td>{nameOf(item)}</td><td>{text(item?.data.description) || '-'}</td><td>{text(item?.data.hsn) || '-'}</td><td className="right num"><b>{fmt(data.qty)}</b> {item ? uomOf(item) : ''}</td></tr>) },
    { key: 'material-title', keepNext: true, render: () => <div className="chal-notes"><b>Material for this job</b></div> },
    ...planLines(data).map((line, i): Unit => {
      const part = byId.get(line.itemId);
      return { key: `m-${i}`, table: 'material', render: key => (
        <tr key={key} data-k={key}><td className="right num">{i + 1}</td><td>{part?.code ?? '-'}</td><td>{nameOf(part)}</td><td>{part ? uomOf(part) : '-'}</td><td className="right num">{fmt(line.required)}</td><td className="right num">{fmt(line.issued)}</td></tr>) };
    }),
    ...(data.note ? [{ key: 'notes', render: () => <div className="chal-notes"><b>Remarks: </b>{data.note}</div> }] : []),
    { key: 'sign', render: () => (
      <table className="chal-info chal-sign"><tbody><tr>
        <td><b>Received by</b><div className="chal-gap" /><div>Name, signature and date</div></td>
        <td><b>For {seller}</b><div className="chal-gap" /><div>Authorised Signatory</div></td>
      </tr></tbody></table>) },
  ];
  return <PaperSheet icon={HiOutlineClipboardList} title="Job Order" code={job.code} sub={nameOf(item)} units={units} tables={tables} onClose={onClose}
    warning={company ? undefined : 'This plan has no company in the Vertical Master, so the job order prints without your address and GSTIN.'} />;
}
