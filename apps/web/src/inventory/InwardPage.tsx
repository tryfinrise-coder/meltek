import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  HiOutlineBadgeCheck, HiOutlineBan, HiOutlineDownload, HiOutlinePencil, HiOutlinePlus, HiOutlineSearch, HiOutlineTrash, HiOutlineTrendingUp, HiOutlineTruck,
} from 'react-icons/hi';
import {
  GRN_TYPES, GRN_TYPE_LABEL, IQC_STATUS_LABEL, excessOf, masterRefLabel, poReceived, poStatus, round,
  type GrnData, type GrnType, type InventoryDoc, type MasterRecord,
} from '@meltek/schema';
import { api } from '../shared/api';
import { DateInput } from '../shared/DateInput';
import { usePermission } from '../auth/session';
import { saveWorkbook } from '../shared/xlsxWriter';
import { SearchSelect } from '../master/SearchSelect';
import { Button, Callout, Skeleton } from '../shared/primitives';
import { useKept } from '../shared/useKept';
import {
  CancelDoc, DocDialog, HeadTools, InvHero, ReasonField, NoAccess, useSort, QtyInput, Tag, day, errorText, factorOf, fmt, money, nameOf, num, text, today, uomOf, useItems, useVendors, when,
} from './common';

type Grn = InventoryDoc<GrnData>;
const lineValue = (line: GrnData['lines'][number]) => line.receivedQty * (line.rate ?? 0) * (1 + (line.gstPercent ?? 0) / 100);
const iqcLabel = (grn: Grn) => (grn.data.cancelled ? 'Cancelled' : IQC_STATUS_LABEL[grn.data.iqc]);
const grnValue = (grn: Grn) => grn.data.lines.reduce((sum, line) => sum + lineValue(line), 0);

function useGrns(enabled = true) {
  return useQuery({ queryKey: ['inventory', 'grn'], queryFn: api.grns, enabled });
}

/* ─────────── Material inward (GRN) ─────────── */

export function InwardPage() {
  const canView = usePermission('inward.view');
  const canCreate = usePermission('inward.create');
  const grns = useGrns(canView);
  const vendors = useVendors();
  const { byId } = useItems();
  const [search, setSearch] = useKept('search', '');
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<Grn | null>(null);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (grns.data ?? []).filter(grn => {
    const hay = `${grn.code} ${vendors.name(grn.data.vendorId)} ${grn.data.invoiceNo ?? ''} ${grn.data.poNo ?? ''}`.toLowerCase();
    return words.every(word => hay.includes(word));
  });
  const { sorted, th } = useSort(shown, {
    at: grn => grn.createdAt, code: grn => grn.code, type: grn => GRN_TYPE_LABEL[grn.data.type], vendor: grn => vendors.name(grn.data.vendorId),
    invoice: grn => grn.data.invoiceNo ?? '', po: grn => grn.data.poNo ?? '', items: grn => grn.data.lines.length, value: grn => grnValue(grn), iqc: iqcLabel,
  });
  if (!canView) return <NoAccess page="Material inward" />;
  const exportExcel = () => saveWorkbook(`Meltek_GRN_${today()}.xlsx`, [{
    name: 'GRN', freezeColumns: 2,
    columns: [{ header: 'Received at', width: 20 }, { header: 'GRN no.', width: 14 }, { header: 'Type', width: 14 }, { header: 'Supplier', width: 30 },
      { header: 'Invoice no.', width: 14 }, { header: 'Invoice date', width: 14 }, { header: 'PO no.', width: 14 }, { header: 'Item code', width: 12 },
      { header: 'Item', width: 36 }, { header: 'Received (purchase UOM)', kind: 'number', width: 14 }, { header: 'Stock qty', kind: 'number', width: 12 },
      { header: 'Rate', kind: 'money', width: 12 }, { header: 'GST %', kind: 'number', width: 8 }, { header: 'IQC', width: 16 }],
    rows: shown.flatMap(grn => grn.data.lines.map(line => [when(grn.createdAt), grn.code, GRN_TYPE_LABEL[grn.data.type], vendors.name(grn.data.vendorId),
      grn.data.invoiceNo ?? '', grn.data.invoiceDate ?? '', grn.data.poNo ?? '', byId.get(line.itemId)?.code ?? '', nameOf(byId.get(line.itemId)),
      line.receivedQty, line.stockQty, line.rate ?? '', line.gstPercent ?? '', iqcLabel(grn)])),
  }]);

  return (
    <div className="flex flex-col gap-2">
      <InvHero icon={HiOutlineTruck} title="Material inward" />
      <section className="ux-card">
        <HeadTools>
          <label className="ux-search">
            <HiOutlineSearch aria-hidden="true" />
            <input type="search" placeholder="Search GRN, supplier, invoice or PO" value={search} aria-label="Search GRNs" onChange={event => setSearch(event.target.value)} />
          </label>
          <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!shown.length}><HiOutlineDownload aria-hidden="true" /></button>
          {canCreate && <Button variant="primary" onClick={() => setCreating(true)}><HiOutlinePlus className="mr-1.5 h-4 w-4" aria-hidden="true" />New GRN</Button>}
        </HeadTools>
        {grns.isLoading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : (
          <div className="overflow-x-auto">
            <table className="ux-table st-table">
              <thead><tr>{th('at', 'Received')}{th('code', 'GRN no.')}{th('type', 'Type')}{th('vendor', 'Supplier')}{th('invoice', 'Invoice')}{th('po', 'PO no.')}{th('items', 'Items', 'r')}{th('value', 'Value', 'r')}{th('iqc', 'IQC')}</tr></thead>
              <tbody>
                {sorted.map(grn => (
                  <tr key={grn.id} className="cursor-pointer" onClick={() => setOpen(grn)}>
                    <td className="st-dim">{when(grn.createdAt)}</td>
                    <td className="num"><b>{grn.code}</b></td>
                    <td>{GRN_TYPE_LABEL[grn.data.type]}</td>
                    <td>{vendors.name(grn.data.vendorId)}</td>
                    <td className="st-dim">{grn.data.invoiceNo ?? '—'}{grn.data.invoiceDate ? ` · ${day(grn.data.invoiceDate)}` : ''}</td>
                    <td className="st-dim">{grn.data.poNo ?? '—'}</td>
                    <td className="r num">{grn.data.lines.length}</td>
                    <td className="r num">{money(grnValue(grn))}</td>
                    <td><Tag tone={grn.data.cancelled ? 'cancelled' : grn.data.iqc}>{iqcLabel(grn)}</Tag></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length === 0 && <p className="st-empty">{grns.data?.length ? 'No GRNs match.' : 'No goods received yet.'}</p>}
          </div>
        )}
      </section>
      {creating && <GrnDialog onClose={() => setCreating(false)} />}
      {open && <GrnWindow grn={open} vendor={vendors.name(open.data.vendorId)} byId={byId} onClose={() => setOpen(null)} />}
    </div>
  );
}

interface Draft { itemId: string; ordered: string; received: string; factor: string; rate: string; gst: string }

/** A saved GRN, and from there its correction or cancelling. */
function GrnWindow({ grn, vendor, byId, onClose }: { grn: Grn; vendor: string; byId: Map<string, MasterRecord>; onClose: () => void }) {
  const [step, setStep] = useState<'view' | 'edit' | 'cancel'>('view');
  const d = grn.data;
  if (step === 'edit') return <GrnDialog grn={grn} onClose={onClose} />;
  if (step === 'cancel') return (
    <CancelDoc title={`Cancel ${grn.code}?`} confirmLabel="Cancel GRN" save={reason => api.cancelGrn(grn.id, reason)} onClose={onClose}>
      <p>The stock it brought in is taken out again today{d.poId ? <>, and <strong>{d.poNo}</strong> waits for these goods again</> : d.challanId ? ', and its return challan waits for the replacement again' : ''}. The GRN stays on record as cancelled; this cannot be undone.</p>
      <p className="st-dim">If you have used some of it, that item's stock goes down by the full quantity. If you counted an item after this GRN, count it again.</p>
    </CancelDoc>
  );
  return <GrnView grn={grn} vendor={vendor} byId={byId} onClose={onClose} onEdit={() => setStep('edit')} onCancel={() => setStep('cancel')} />;
}

/** A new GRN, or (with `grn`) the correction of a saved one. */
function GrnDialog({ grn, onClose }: { grn?: Grn; onClose: () => void }) {
  const was = grn?.data;
  // After IQC the quantities are settled; the rest can still be corrected.
  const locked = Boolean(was?.iqcAt);
  const [reason, setReason] = useState('');
  const qc = useQueryClient();
  const { items, byId } = useItems();
  const vendors = useVendors();
  const challans = useQuery({ queryKey: ['inventory', 'challan'], queryFn: api.challans });
  const canPo = usePermission('purchase.view');
  const pos = useQuery({ queryKey: ['inventory', 'po'], queryFn: api.pos, enabled: canPo });
  const grns = useGrns();
  const [poId, setPoId] = useState(was?.poId ?? '');
  const [type, setType] = useState<GrnType>(was?.type ?? 'purchase');
  const [vendorId, setVendorId] = useState(was?.vendorId ?? '');
  const [challanId, setChallanId] = useState(was?.challanId ?? '');
  const [invoiceNo, setInvoiceNo] = useState(was?.invoiceNo ?? '');
  const [invoiceDate, setInvoiceDate] = useState(was ? was.invoiceDate ?? '' : today());
  const [poNo, setPoNo] = useState(was?.poNo ?? '');
  const [transport, setTransport] = useState(was?.transport ?? '');
  const [note, setNote] = useState(was?.note ?? '');
  const [lines, setLines] = useState<Draft[]>(() => (was?.lines ?? []).map(line => ({
    itemId: line.itemId, ordered: text(line.orderedQty), received: String(line.receivedQty), factor: String(line.factor), rate: text(line.rate), gst: text(line.gstPercent),
  })));
  const [picker, setPicker] = useState('');

  const draftFor = (item: MasterRecord, received = ''): Draft => ({
    itemId: item.id, ordered: '', received, factor: String(factorOf(item)), rate: text(item.data.basePrice), gst: text(item.data.gstPercent),
  });
  const add = (id: string) => {
    const item = byId.get(id);
    if (item && !lines.some(line => line.itemId === id)) setLines([...lines, draftFor(item)]);
    setPicker('');
  };
  const set = (index: number, patch: Partial<Draft>) => setLines(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const pickChallan = (id: string) => {
    setChallanId(id);
    const challan = challans.data?.find(c => c.id === id);
    if (!challan) return;
    setVendorId(challan.data.lines[0]?.vendorId ?? '');
    setLines(challan.data.lines.flatMap(line => { const item = byId.get(line.itemId); return item ? [{ ...draftFor(item, String(line.qty)), factor: '1' }] : []; }));
  };

  // Approved POs of this vendor that still have something to come.
  const openPos = (pos.data ?? []).filter(po => po.data.vendorId === vendorId
    && ['approved', 'partial'].includes(poStatus(po.data, poReceived(po.id, grns.data ?? []))));
  const pickPo = (id: string) => {
    setPoId(id);
    const po = openPos.find(p => p.id === id);
    if (!po) return;
    const received = poReceived(po.id, grns.data ?? []);
    setPoNo(po.code ?? '');
    setLines(po.data.lines.filter(line => line.status === 'approved').flatMap(line => {
      const item = byId.get(line.itemId);
      const pending = Math.max(0, round(line.qty - (received.get(line.itemId) ?? 0)));
      return item && pending > 0 ? [{ ...draftFor(item, String(pending)), ordered: String(pending), rate: String(line.rate), gst: line.gstPercent === null ? '' : String(line.gstPercent) }] : [];
    }));
  };

  const save = useMutation({
    mutationFn: () => {
      const body = {
      type, vendorId, poId: type !== 'replacement' && poId ? poId : null, challanId: type === 'replacement' ? challanId : null, invoiceNo: invoiceNo.trim() || null, invoiceDate: invoiceDate || null,
      poNo: poNo.trim() || null, transport: transport.trim() || null, note: note.trim() || null,
      lines: lines.map(line => ({ itemId: line.itemId, orderedQty: num(line.ordered), receivedQty: Number(line.received), factor: Number(line.factor), rate: num(line.rate), gstPercent: num(line.gst) })),
      };
      return grn ? api.editGrn(grn.id, { ...body, reason: reason.trim() }) : api.createGrn(body);
    },
    onSuccess: () => { for (const key of ['inventory', 'stock', 'cpo']) void qc.invalidateQueries({ queryKey: [key] }); onClose(); },
  });
  const ready = (!grn || reason.trim()) && vendorId && lines.length > 0 && lines.every(line => Number(line.received) > 0 && Number(line.factor) > 0) && (type !== 'replacement' || challanId);
  const total = lines.reduce((sum, line) => sum + (Number(line.received) || 0) * (Number(line.rate) || 0) * (1 + (Number(line.gst) || 0) / 100), 0);
  const itemOptions = useMemo(() => items.map(item => ({ value: item.id, label: masterRefLabel(item) })), [items]);
  const vendorOptions = useMemo(() => vendors.list.map(vendor => ({ value: vendor.id, label: `${vendor.code ?? ''} — ${text(vendor.data.name)}` })), [vendors.list]);
  const challanOptions = (challans.data ?? []).filter(c => c.data.type === 'rejected').map(c => ({ value: c.id, label: `${c.code} — ${vendors.name(c.data.lines[0]?.vendorId)}` }));

  return (
    <DocDialog icon={HiOutlineTruck} title={grn ? `Correct ${grn.code}` : 'New material inward'} sub={!grn ? 'The GRN number is given when you save.' : locked ? 'Already inspected: only the invoice, rates and remarks can change. For a wrong quantity, cancel it and enter it again.' : 'Stock is corrected by the difference. For another supplier or PO, cancel it and enter it again.'} onClose={onClose}>
      <div className="st-grid">
        {grn ? <>
          <label className="ux-field"><span>GRN type</span><input className="st-in" disabled value={GRN_TYPE_LABEL[type]} /></label>
          <label className="ux-field"><span>Supplier</span><input className="st-in" disabled value={vendors.name(vendorId)} /></label>
          {poId && <label className="ux-field"><span>Purchase order</span><input className="st-in" disabled value={poNo} /></label>}
        </> : <>
        <label className="ux-field"><span>GRN type</span>
          <select className="st-in" value={type} onChange={event => { setType(event.target.value as GrnType); setChallanId(''); }}>
            {GRN_TYPES.map(t => <option key={t} value={t}>{GRN_TYPE_LABEL[t]}</option>)}
          </select>
        </label>
        {type === 'replacement' && <div className="ux-field"><span>Return challan</span><SearchSelect label="Return challan" value={challanId} options={challanOptions} onChange={pickChallan} /></div>}
        <div className="ux-field"><span>Supplier</span><SearchSelect label="Supplier" value={vendorId} options={vendorOptions} onChange={id => { setVendorId(id); setPoId(''); }} /></div>
        {type !== 'replacement' && canPo && vendorId && (
          <div className="ux-field"><span>Purchase order</span>
            <SearchSelect label="Purchase order" value={poId} options={openPos.map(po => ({ value: po.id, label: `${po.code} · ${po.data.enquiryNo}` }))} onChange={pickPo} />
          </div>
        )}
        </>}
        <label className="ux-field"><span>Invoice no.</span><input className="st-in" value={invoiceNo} maxLength={80} onChange={event => setInvoiceNo(event.target.value)} /></label>
        <label className="ux-field"><span>Invoice date</span><DateInput value={invoiceDate} max={today()} onChange={setInvoiceDate} /></label>
        {type !== 'replacement' && !poId && <label className="ux-field"><span>PO no.</span><input className="st-in" value={poNo} maxLength={80} placeholder="Optional, if not in the list" onChange={event => setPoNo(event.target.value)} /></label>}
        <label className="ux-field"><span>Transport</span><input className="st-in" value={transport} maxLength={120} placeholder="Vehicle / courier" onChange={event => setTransport(event.target.value)} /></label>
      </div>

      <div className="ux-card overflow-x-auto">
        <table className="ux-table st-table st-lines">
          <thead><tr><th>Item</th><th className="r">Ordered</th><th className="r">Received</th><th className="r">Stock units each</th><th className="r">Into stock</th><th className="r">Rate (₹)</th><th className="r">GST %</th><th className="r">Total</th><th aria-label="Remove" /></tr></thead>
          <tbody>
            {lines.map((line, index) => {
              const item = byId.get(line.itemId);
              const stock = round((Number(line.received) || 0) * (Number(line.factor) || 0));
              const excess = num(line.ordered) !== null && Number(line.received) > Number(line.ordered);
              return (
                <tr key={line.itemId}>
                  <td><span className="st-item"><b>{nameOf(item)}</b><small>{item?.code} · buy in {text(item?.data.purchaseUom ?? item?.data.uom) || '—'}{item?.data.qualityInspection === 'Required' ? ' · goes to IQC' : ''}</small></span></td>
                  <td className="r"><QtyInput label="Ordered quantity" value={line.ordered} onChange={value => set(index, { ordered: value })} /></td>
                  <td className="r"><QtyInput label="Received quantity" disabled={locked} value={line.received} onChange={value => set(index, { received: value })} />{excess && <small className="st-held block">Over the order</small>}</td>
                  <td className="r"><QtyInput label="Stock units in one purchase unit" disabled={locked} value={line.factor} onChange={value => set(index, { factor: value })} /></td>
                  <td className="r num"><b>{fmt(stock)}</b> <small className="st-dim">{item ? uomOf(item) : ''}</small></td>
                  <td className="r"><QtyInput label="Rate" value={line.rate} onChange={value => set(index, { rate: value })} /></td>
                  <td className="r"><QtyInput label="GST percent" value={line.gst} onChange={value => set(index, { gst: value })} /></td>
                  <td className="r num">{money((Number(line.received) || 0) * (Number(line.rate) || 0) * (1 + (Number(line.gst) || 0) / 100))}</td>
                  <td>{!locked && <button type="button" className="st-icon" aria-label="Remove line" onClick={() => setLines(lines.filter((_, i) => i !== index))}><HiOutlineTrash aria-hidden="true" /></button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="st-addline">
          {locked ? <span /> : <SearchSelect label="Add item" value={picker} options={itemOptions.filter(option => !lines.some(line => line.itemId === option.value))} onChange={add} />}
          <span className="st-dim">Total with GST <b className="num">{money(total)}</b></span>
        </div>
      </div>

      <label className="ux-field"><span>Remarks</span><input className="st-in" value={note} maxLength={500} onChange={event => setNote(event.target.value)} /></label>
      {grn && <ReasonField value={reason} onChange={setReason} />}
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}
      <div className="st-actions">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!ready || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : grn ? 'Save correction' : 'Save GRN'}</Button>
      </div>
    </DocDialog>
  );
}

function GrnView({ grn, vendor, byId, onClose, onEdit, onCancel }: { grn: Grn; vendor: string; byId: Map<string, MasterRecord>; onClose: () => void; onEdit?: () => void; onCancel?: () => void }) {
  const canEdit = usePermission('inward.edit');
  const d = grn.data;
  return (
    <DocDialog icon={HiOutlineTruck} title={grn.code} sub={`${GRN_TYPE_LABEL[d.type]} · ${vendor} · received ${when(grn.createdAt)} by ${grn.createdBy ?? '—'}`} onClose={onClose}>
      {d.cancelled && <Callout tone="warn" title={`Cancelled on ${when(d.cancelled.at)} by ${d.cancelled.by}`}>{d.cancelled.reason}</Callout>}
      {d.corrected && !d.cancelled && <Callout tone="info" title={`Corrected on ${when(d.corrected.at)} by ${d.corrected.by}`}>{d.corrected.reason}</Callout>}
      <dl className="st-facts">
        <div><dt>Invoice</dt><dd>{d.invoiceNo ?? '—'} · {day(d.invoiceDate)}</dd></div>
        <div><dt>PO no.</dt><dd>{d.poNo ?? '—'}</dd></div>
        <div><dt>Transport</dt><dd>{d.transport ?? '—'}</dd></div>
        <div><dt>IQC</dt><dd><Tag tone={d.iqc}>{IQC_STATUS_LABEL[d.iqc]}</Tag>{d.iqcBy ? ` by ${d.iqcBy}` : ''}</dd></div>
      </dl>
      <div className="ux-card overflow-x-auto">
        <table className="ux-table st-table">
          <thead><tr><th>Item</th><th className="r">Ordered</th><th className="r">Received</th><th className="r">Stock qty</th><th className="r">Approved</th><th className="r">Rejected</th><th>Reason</th><th className="r">Value</th></tr></thead>
          <tbody>
            {d.lines.map(line => {
              const item = byId.get(line.itemId);
              return (
                <tr key={line.itemId}>
                  <td><span className="st-item"><b>{nameOf(item)}</b><small>{item?.code}</small></span></td>
                  <td className="r num">{line.orderedQty === null ? '—' : fmt(line.orderedQty)}</td>
                  <td className="r num">{fmt(line.receivedQty)}</td>
                  <td className="r num">{fmt(line.stockQty)} <small className="st-dim">{item ? uomOf(item) : ''}</small></td>
                  <td className="r num st-pos">{line.inspect ? (line.accepted === null ? '…' : fmt(line.accepted)) : 'No IQC'}</td>
                  <td className={`r num ${line.rejected ? 'st-neg' : 'st-zero'}`}>{line.rejected ? fmt(line.rejected) : '—'}</td>
                  <td className="st-dim">{line.reason ?? '—'}</td>
                  <td className="r num">{money(lineValue(line))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {d.note && <p className="st-dim">Remarks: {d.note}</p>}
      {canEdit && onEdit && onCancel && !d.cancelled && (
        <div className="st-actions">
          <Button variant="ghost" onClick={onClose}>Close</Button>
          <Button variant="secondary" onClick={onCancel}><HiOutlineBan className="mr-1.5 h-4 w-4" aria-hidden="true" />Cancel GRN</Button>
          <Button variant="primary" onClick={onEdit}><HiOutlinePencil className="mr-1.5 h-4 w-4" aria-hidden="true" />Correct</Button>
        </div>
      )}
    </DocDialog>
  );
}

/* ─────────── IQC ─────────── */

export function IqcPage() {
  const canView = usePermission('inward.view');
  const canInspect = usePermission('iqc.inspect');
  const grns = useGrns(canView);
  const vendors = useVendors();
  const { byId } = useItems();
  const [tab, setTab] = useKept<'pending' | 'done'>('tab', 'pending');
  const [open, setOpen] = useState<Grn | null>(null);
  if (!canView) return <NoAccess page="IQC" />;
  const needing = (grns.data ?? []).filter(grn => grn.data.iqc !== 'not-needed' && !grn.data.cancelled);
  const pending = needing.filter(grn => grn.data.iqc === 'pending');
  const shown = tab === 'pending' ? pending : needing.filter(grn => grn.data.iqc !== 'pending');

  return (
    <div className="flex flex-col gap-2">
      <InvHero icon={HiOutlineBadgeCheck} title="IQC">
        <div className="uz-section" role="tablist" aria-label="Section">
          <button type="button" role="tab" aria-selected={tab === 'pending'} onClick={() => setTab('pending')}>Pending <span className="num">{pending.length}</span></button>
          <button type="button" role="tab" aria-selected={tab === 'done'} onClick={() => setTab('done')}>Inspected</button>
        </div>
      </InvHero>
      <section className="ux-card">
        {grns.isLoading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : (
          <div className="overflow-x-auto">
            <table className="ux-table st-table">
              <thead><tr><th>Received</th><th>GRN no.</th><th>Type</th><th>Supplier</th><th>Invoice</th><th className="r">Items to inspect</th><th>Status</th><th>Inspected</th><th aria-label="Actions" /></tr></thead>
              <tbody>
                {shown.map(grn => (
                  <tr key={grn.id} className="cursor-pointer" onClick={() => setOpen(grn)}>
                    <td className="st-dim">{when(grn.createdAt)}</td>
                    <td className="num"><b>{grn.code}</b></td>
                    <td>{GRN_TYPE_LABEL[grn.data.type]}</td>
                    <td>{vendors.name(grn.data.vendorId)}</td>
                    <td className="st-dim">{grn.data.invoiceNo ?? '—'}</td>
                    <td className="r num">{grn.data.lines.filter(line => line.inspect).length}</td>
                    <td><Tag tone={grn.data.iqc}>{IQC_STATUS_LABEL[grn.data.iqc]}</Tag></td>
                    <td className="st-dim">{grn.data.iqcAt ? `${when(grn.data.iqcAt)} · ${grn.data.iqcBy}` : '—'}</td>
                    <td>{grn.data.iqc === 'pending' && canInspect && <button type="button" className="st-count"><HiOutlineBadgeCheck aria-hidden="true" />Inspect</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {shown.length === 0 && <p className="st-empty">{tab === 'pending' ? 'Nothing waiting for inspection.' : 'No inspections yet.'}</p>}
          </div>
        )}
      </section>
      {open && (open.data.iqc === 'pending' && canInspect
        ? <InspectDialog grn={open} vendor={vendors.name(open.data.vendorId)} byId={byId} onClose={() => setOpen(null)} />
        : <GrnView grn={open} vendor={vendors.name(open.data.vendorId)} byId={byId} onClose={() => setOpen(null)} />)}
    </div>
  );
}

function InspectDialog({ grn, vendor, byId, onClose }: { grn: Grn; vendor: string; byId: Map<string, MasterRecord>; onClose: () => void }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [rows, setRows] = useState(() => grn.data.lines.map(() => ({ rejected: '', reason: '' })));
  const set = (index: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const save = useMutation({
    mutationFn: (all: boolean) => api.inspectGrn(grn.id, {
      reason: reason.trim() || null,
      lines: grn.data.lines.map((line, index) => {
        const rejected = all ? line.stockQty : Math.min(line.stockQty, Number(rows[index]!.rejected) || 0);
        return { accepted: round(line.stockQty - rejected), rejected, reason: rows[index]!.reason.trim() || null };
      }),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['inventory'] }); void qc.invalidateQueries({ queryKey: ['stock'] }); onClose(); },
  });
  const tooMuch = grn.data.lines.some((line, index) => (Number(rows[index]!.rejected) || 0) > line.stockQty);

  return (
    <DocDialog icon={HiOutlineBadgeCheck} title={`Inspect ${grn.code}`} sub={`${vendor} · invoice ${grn.data.invoiceNo ?? '—'} · quantities in each item's stock UOM`} onClose={onClose}>
      <div className="ux-card overflow-x-auto">
        <table className="ux-table st-table st-lines">
          <thead><tr><th>Item</th><th className="r">Inspection qty</th><th className="r">Rejected</th><th className="r">Approved</th><th>Rejection reason</th></tr></thead>
          <tbody>
            {grn.data.lines.map((line, index) => {
              const item = byId.get(line.itemId);
              const rejected = Number(rows[index]!.rejected) || 0;
              return (
                <tr key={line.itemId}>
                  <td><span className="st-item"><b>{nameOf(item)}</b><small>{item?.code}</small></span></td>
                  <td className="r num">{fmt(line.stockQty)} <small className="st-dim">{item ? uomOf(item) : ''}</small></td>
                  <td className="r">{line.inspect ? <QtyInput label="Rejected quantity" value={rows[index]!.rejected} onChange={value => set(index, { rejected: value })} /> : <span className="st-dim">No IQC needed</span>}</td>
                  <td className="r num st-pos">{line.inspect ? fmt(round(line.stockQty - Math.min(rejected, line.stockQty))) : '—'}</td>
                  <td>{line.inspect && rejected > 0 && <input className="st-in" aria-label="Rejection reason" value={rows[index]!.reason} maxLength={300} onChange={event => set(index, { reason: event.target.value })} />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <label className="ux-field"><span>Inward rejection reason</span><input className="st-in" value={reason} maxLength={500} placeholder="Needed to reject everything; also used for any line without its own reason" onChange={event => setReason(event.target.value)} /></label>
      {tooMuch && <Callout tone="warn" title="Rejected is more than received">Lower the rejected quantity.</Callout>}
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}
      <div className="st-actions">
        <Button variant="ghost" onClick={onClose}>Close</Button>
        <Button variant="secondary" disabled={!reason.trim() || save.isPending} onClick={() => save.mutate(true)}>Reject all</Button>
        <Button variant="primary" disabled={tooMuch || save.isPending} onClick={() => save.mutate(false)}>{save.isPending ? 'Saving…' : 'Save inspection'}</Button>
      </div>
    </DocDialog>
  );
}

/* ─────────── Vendor excess ─────────── */

export function ExcessPage() {
  const canView = usePermission('inward.view');
  const grns = useGrns(canView);
  const vendors = useVendors();
  const { byId } = useItems();
  const [vendorId, setVendorId] = useKept('vendorId', '');
  const rows = useMemo(() => {
    const sums = new Map<string, { vendorId: string; itemId: string; qty: number; last: string; refs: string[] }>();
    for (const grn of grns.data ?? []) {
      if (grn.data.cancelled) continue;
      for (const line of grn.data.lines) {
        const qty = excessOf(line);
        if (!qty) continue;
        const key = `${grn.data.vendorId}|${line.itemId}`;
        const row = sums.get(key) ?? { vendorId: grn.data.vendorId, itemId: line.itemId, qty: 0, last: grn.createdAt, refs: [] };
        row.qty = round(row.qty + qty);
        row.refs.push(grn.code);
        if (grn.createdAt > row.last) row.last = grn.createdAt;
        sums.set(key, row);
      }
    }
    return [...sums.values()].sort((a, b) => b.last.localeCompare(a.last));
  }, [grns.data]);
  if (!canView) return <NoAccess page="Vendor excess" />;
  const shown = rows.filter(row => !vendorId || row.vendorId === vendorId);
  const vendorOptions = [...new Set(rows.map(row => row.vendorId))].map(id => ({ value: id, label: vendors.name(id) }));
  const exportExcel = () => saveWorkbook(`Meltek_vendor_excess_${today()}.xlsx`, [{
    name: 'Vendor excess',
    columns: [{ header: 'Vendor', width: 30 }, { header: 'Item code', width: 12 }, { header: 'Item', width: 36 }, { header: 'Excess qty', kind: 'number', width: 12 }, { header: 'UOM', width: 8 }, { header: 'GRNs', width: 30 }, { header: 'Last updated', width: 20 }],
    rows: shown.map(row => { const item = byId.get(row.itemId); return [vendors.name(row.vendorId), item?.code ?? '', nameOf(item), row.qty, item ? uomOf(item) : '', row.refs.join(', '), when(row.last)]; }),
  }]);

  return (
    <div className="flex flex-col gap-2">
      <InvHero icon={HiOutlineTrendingUp} title="Vendor excess" />
      <section className="ux-card">
        <HeadTools>
          <div className="min-w-[260px]"><SearchSelect label="Vendor" value={vendorId} options={vendorOptions} onChange={setVendorId} /></div>
          {vendorId && <Button size="sm" variant="ghost" onClick={() => setVendorId('')}>All vendors</Button>}
          <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!shown.length}><HiOutlineDownload aria-hidden="true" /></button>
        </HeadTools>
        {grns.isLoading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : (
          <div className="overflow-x-auto">
            <table className="ux-table st-table">
              <thead><tr><th>Vendor</th><th>Item</th><th className="r">Total excess</th><th>GRNs</th><th>Last updated</th></tr></thead>
              <tbody>
                {shown.map(row => {
                  const item = byId.get(row.itemId);
                  return (
                    <tr key={`${row.vendorId}|${row.itemId}`}>
                      <td>{vendors.name(row.vendorId)}</td>
                      <td><span className="st-item"><b>{nameOf(item)}</b><small>{item?.code}</small></span></td>
                      <td className="r num st-held">{fmt(row.qty)} <small className="st-dim">{item ? uomOf(item) : ''}</small></td>
                      <td className="st-dim">{row.refs.join(', ')}</td>
                      <td className="st-dim">{when(row.last)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {shown.length === 0 && <p className="st-empty">No excess received. Enter the ordered quantity on a GRN to track it.</p>}
          </div>
        )}
      </section>
    </div>
  );
}
