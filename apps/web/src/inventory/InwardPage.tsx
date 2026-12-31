import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  HiOutlineAdjustments, HiOutlineBadgeCheck, HiOutlineBan, HiOutlineCalendar, HiOutlineCheckCircle, HiOutlineClock, HiOutlineCurrencyRupee, HiOutlinePencil, HiOutlinePlus, HiOutlinePrinter, HiOutlineTrash, HiOutlineTrendingUp, HiOutlineTruck,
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
import { Button, Callout } from '../shared/primitives';
import { useKept } from '../shared/useKept';
import { Excel, ListCard, PrintCell, Search, has, inner, row as rowAt, usePages } from './List';
import { GrnSheet } from './Sheets';
import {
  CancelDoc, DocDialog, HeadTools, InvHero, Kpi, ReasonField, NoAccess, useSort, QtyInput, Tag, day, errorText, factorOf, fmt, mTh, money, nameOf, num, stampLines, text, today, uomOf, useItems, useVendors, when,
} from './common';

type Grn = InventoryDoc<GrnData>;
const lineValue = (line: GrnData['lines'][number]) => line.receivedQty * (line.rate ?? 0) * (1 + (line.gstPercent ?? 0) / 100);
/** The day of a moment on this computer's calendar, to compare with a chosen date. */
const localDay = (at: string) => new Date(at).toLocaleDateString('en-CA');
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
  const [type, setType] = useKept<GrnType | ''>('type', '');
  const [from, setFrom] = useKept('from', '');
  const [to, setTo] = useKept('to', '');
  const [printing, setPrinting] = useState<Grn | null>(null);
  const all = grns.data ?? [];
  const found = all.filter(grn => { const on = localDay(grn.createdAt); return (!type || grn.data.type === type) && (!from || on >= from) && (!to || on <= to) && has(search, grn.code, vendors.name(grn.data.vendorId), grn.data.invoiceNo, grn.data.poNo, grn.data.transport); });
  const { sorted, th } = useSort(found, {
    at: grn => grn.createdAt, code: grn => grn.code, type: grn => GRN_TYPE_LABEL[grn.data.type], vendor: grn => vendors.name(grn.data.vendorId),
    invoice: grn => grn.data.invoiceNo ?? '', po: grn => grn.data.poNo ?? '', items: grn => grn.data.lines.length, value: grn => grnValue(grn), iqc: iqcLabel, date: grn => grn.data.invoiceDate ?? '',
  });
  const { shown, first, foot } = usePages(sorted);
  if (!canView) return <NoAccess page="Material inward" />;
  const exportExcel = () => saveWorkbook(`Meltek_GRN_${today()}.xlsx`, [{
    name: 'GRN', freezeColumns: 2,
    columns: [{ header: 'Received at', width: 20 }, { header: 'GRN no.', width: 14 }, { header: 'Type', width: 14 }, { header: 'Supplier', width: 30 },
      { header: 'Invoice no.', width: 14 }, { header: 'Invoice date', width: 14 }, { header: 'PO no.', width: 14 }, { header: 'Item code', width: 12 },
      { header: 'Item', width: 36 }, { header: 'Received (purchase UOM)', kind: 'number', width: 14 }, { header: 'Stock qty', kind: 'number', width: 12 },
      { header: 'Rate', kind: 'money', width: 12 }, { header: 'GST %', kind: 'number', width: 8 }, { header: 'IQC', width: 16 }],
    rows: sorted.flatMap(grn => grn.data.lines.map(line => [when(grn.createdAt), grn.code, GRN_TYPE_LABEL[grn.data.type], vendors.name(grn.data.vendorId),
      grn.data.invoiceNo ?? '', grn.data.invoiceDate ? day(grn.data.invoiceDate) : '', grn.data.poNo ?? '', byId.get(line.itemId)?.code ?? '', nameOf(byId.get(line.itemId)),
      line.receivedQty, line.stockQty, line.rate ?? '', line.gstPercent ?? '', iqcLabel(grn)])),
  }]);

  const counted = found.filter(grn => !grn.data.cancelled);
  const month = counted.filter(grn => localDay(grn.createdAt).slice(0, 7) === today().slice(0, 7));
  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineTruck} title="Material Inward" count={all.length}>
        {canCreate && <button type="button" className="m-btn primary" onClick={() => setCreating(true)}><HiOutlinePlus aria-hidden="true" />New GRN</button>}
      </InvHero>
      <HeadTools>
        <Search value={search} onChange={setSearch} hint="Search by GRN No., Supplier, Invoice, PO or Transport" />
        <select className="st-in" style={{ width: 'auto' }} aria-label="GRN type" value={type} onChange={event => setType(event.target.value as GrnType | '')}><option value="">All Types</option>{GRN_TYPES.map(key => <option key={key} value={key}>{GRN_TYPE_LABEL[key]}</option>)}</select>
        <DateInput style={{ width: 138 }} label="Received from" title="Received from" value={from} onChange={setFrom} />
        <DateInput style={{ width: 138 }} label="Received to" title="Received to" value={to} min={from || undefined} onChange={setTo} />
        <Excel onClick={exportExcel} disabled={!sorted.length} />
      </HeadTools>
      <dl className="st-cards kpis">
        <Kpi label="GRNs" value={counted.length} foot="Goods receipts" icon={HiOutlineTruck} />
        <Kpi label="Waiting for IQC" tone="hold" value={counted.filter(grn => grn.data.iqc === 'pending').length} foot="Not in stock yet" icon={HiOutlineBadgeCheck} />
        <Kpi label="This month" tone="ok" value={month.length} foot="GRNs received" icon={HiOutlineCalendar} />
        <Kpi label="Value this month" tone="ok" value={month.reduce((sum, grn) => sum + grnValue(grn), 0)} format={money} foot="With GST" icon={HiOutlineCurrencyRupee} />
      </dl>
      <ListCard loading={grns.isLoading} error={grns.error} icon={HiOutlineTruck} count={sorted.length} total={all.length} empty="No goods received yet" hint="Press New GRN when material comes in." foot={foot} onClear={() => { setSearch(''); setType(''); setFrom(''); setTo(''); }}>
        <thead><tr>{mTh('#', 'right m-fit')}{th('at', 'Received At')}{th('code', 'GRN No.')}{th('type', 'GRN Type')}{th('invoice', 'Invoice No.')}{th('date', 'Invoice Date')}{th('vendor', 'Supplier')}{mTh('Transport')}{th('po', 'PO No.')}{th('items', 'Items', 'right rg-blue')}{th('value', 'Value', 'right rg-green')}{th('iqc', 'IQC')}{mTh('PDF', 'm-actions')}</tr></thead>
        <tbody>{shown.map((grn, i) => (
          <tr key={grn.id} style={rowAt(i)} className="cursor-pointer" title={`Open ${grn.code}`} onClick={event => { if (!inner(event)) setOpen(grn); }}>
            <td className="right num">{first + i + 1}</td><td className="st-dim whitespace-nowrap">{stampLines(grn.createdAt)}</td><td className="whitespace-nowrap"><button type="button" className="m-code" onClick={() => setOpen(grn)}>{grn.code}</button></td><td>{GRN_TYPE_LABEL[grn.data.type]}</td>
            <td>{grn.data.invoiceNo ?? '—'}</td><td className="whitespace-nowrap">{day(grn.data.invoiceDate)}</td><td className="wrap">{vendors.name(grn.data.vendorId)}</td><td>{grn.data.transport ?? '—'}</td><td className="num whitespace-nowrap">{grn.data.poNo ?? '—'}</td>
            <td className="right num rg-blue">{grn.data.lines.length}</td><td className="right num rg-green"><b>{money(grnValue(grn))}</b></td><td className="whitespace-nowrap"><Tag tone={grn.data.cancelled ? 'cancelled' : grn.data.iqc}>{iqcLabel(grn)}</Tag></td><PrintCell code={grn.code} onClick={() => setPrinting(grn)} />
          </tr>
        ))}</tbody>
      </ListCard>
      {printing && <GrnSheet grn={printing} onClose={() => setPrinting(null)} />}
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
  const [printing, setPrinting] = useState(false);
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
      <div className="st-actions">
        <Button variant="ghost" onClick={onClose}>Close</Button>
        <Button variant="secondary" onClick={() => setPrinting(true)}><HiOutlinePrinter className="mr-1.5 h-4 w-4" aria-hidden="true" />Print / PDF</Button>
        {canEdit && onEdit && onCancel && !d.cancelled && <>
          <Button variant="secondary" onClick={onCancel}><HiOutlineBan className="mr-1.5 h-4 w-4" aria-hidden="true" />Cancel GRN</Button>
          <Button variant="primary" onClick={onEdit}><HiOutlinePencil className="mr-1.5 h-4 w-4" aria-hidden="true" />Correct</Button>
        </>}
      </div>
      {printing && <GrnSheet grn={grn} onClose={() => setPrinting(false)} />}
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
  const [printing, setPrinting] = useState<Grn | null>(null);
  const [search, setSearch] = useKept('search', '');
  const [open, setOpen] = useState<Grn | null>(null);
  const needing = (grns.data ?? []).filter(grn => grn.data.iqc !== 'not-needed' && !grn.data.cancelled);
  const pending = needing.filter(grn => grn.data.iqc === 'pending');
  const count = (status: GrnData['iqc']) => needing.filter(grn => grn.data.iqc === status).length;
  const listed = tab === 'pending' ? pending : needing.filter(grn => grn.data.iqc !== 'pending');
  const found = listed.filter(grn => has(search, grn.code, vendors.name(grn.data.vendorId), grn.data.invoiceNo, grn.data.poNo));
  const { sorted, th } = useSort(found, {
    at: grn => grn.createdAt, code: grn => grn.code, type: grn => GRN_TYPE_LABEL[grn.data.type], invoice: grn => grn.data.invoiceNo ?? '', vendor: grn => vendors.name(grn.data.vendorId), po: grn => grn.data.poNo ?? '',
    items: grn => grn.data.lines.filter(line => line.inspect).length, status: iqcLabel, done: grn => grn.data.iqcAt ?? '',
  });
  const { shown, first, foot } = usePages(sorted);
  if (!canView) return <NoAccess page="IQC" />;

  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineBadgeCheck} title="Incoming Quality Check" count={needing.length} />
      <HeadTools>
        <div className="uz-section" role="tablist" aria-label="Section">
          <button type="button" role="tab" aria-selected={tab === 'pending'} onClick={() => setTab('pending')}>Pending <span className="num">{pending.length}</span></button>
          <button type="button" role="tab" aria-selected={tab === 'done'} onClick={() => setTab('done')}>Inspected <span className="num">{needing.length - pending.length}</span></button>
        </div>
        <Search value={search} onChange={setSearch} hint="Search by GRN No., Supplier, Invoice or PO" />
      </HeadTools>
      <dl className="st-cards kpis">
        <Kpi label="Pending" tone="hold" value={pending.length} foot="Awaiting inspection" icon={HiOutlineClock} />
        <Kpi label="Approved" tone="ok" value={count('approved')} foot="Everything passed" icon={HiOutlineCheckCircle} />
        <Kpi label="Partially approved" value={count('partial')} foot="Some rejected" icon={HiOutlineAdjustments} />
        <Kpi label="Rejected" tone="warn" value={count('rejected')} foot="Nothing passed" icon={HiOutlineBan} />
      </dl>
      <ListCard loading={grns.isLoading} error={grns.error} icon={HiOutlineBadgeCheck} count={sorted.length} total={listed.length} empty={tab === 'pending' ? 'Nothing waiting for inspection' : 'No inspections yet'} hint="Goods come here from Material Inward when the item needs a quality check." foot={foot} onClear={() => setSearch('')}>
        <thead><tr>{mTh('#', 'right m-fit')}{th('at', 'Received At')}{th('code', 'GRN No.')}{th('type', 'GRN Type')}{th('invoice', 'Invoice')}{th('vendor', 'Supplier')}{th('po', 'PO No.')}{th('items', 'Items to Inspect', 'right rg-blue')}{th('status', 'Status')}{tab === 'done' && th('done', 'Inspected')}<th className="m-actions"><span className="m-th">{tab === 'pending' ? 'Action' : 'PDF'}</span></th></tr></thead>
        <tbody>{shown.map((grn, i) => (
          <tr key={grn.id} style={rowAt(i)} className="cursor-pointer" onClick={event => { if (!inner(event)) setOpen(grn); }}>
            <td className="right num">{first + i + 1}</td><td className="st-dim whitespace-nowrap">{stampLines(grn.createdAt)}</td><td className="whitespace-nowrap"><button type="button" className="m-code" onClick={() => setOpen(grn)}>{grn.code}</button></td><td>{GRN_TYPE_LABEL[grn.data.type]}</td><td>{grn.data.invoiceNo ?? '—'}</td><td className="wrap">{vendors.name(grn.data.vendorId)}</td><td className="num whitespace-nowrap">{grn.data.poNo ?? '—'}</td>
            <td className="right num rg-blue">{grn.data.lines.filter(line => line.inspect).length}</td><td className="whitespace-nowrap"><Tag tone={grn.data.iqc}>{IQC_STATUS_LABEL[grn.data.iqc]}</Tag></td>
            {tab === 'done' ? <><td className="st-dim whitespace-nowrap">{grn.data.iqcAt ? stampLines(grn.data.iqcAt) : '—'}</td><PrintCell code={grn.code} onClick={() => setPrinting(grn)} /></>
              : <td className="m-actions"><button type="button" className="ux-tool cpo-plan" aria-label={`Inspect ${grn.code}`} onClick={() => setOpen(grn)}><HiOutlineBadgeCheck aria-hidden="true" />{canInspect ? 'Inspect' : 'View'}</button></td>}
          </tr>
        ))}</tbody>
      </ListCard>
      {printing && <GrnSheet grn={printing} onClose={() => setPrinting(null)} />}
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
  const [search, setSearch] = useKept('search', '');
  const found = rows.filter(row => (!vendorId || row.vendorId === vendorId) && has(search, vendors.name(row.vendorId), byId.get(row.itemId)?.code, nameOf(byId.get(row.itemId)), row.refs.join(' ')));
  const { sorted, th } = useSort(found, { vendor: row => vendors.name(row.vendorId), code: row => byId.get(row.itemId)?.code ?? '', item: row => nameOf(byId.get(row.itemId)), qty: row => row.qty, last: row => row.last });
  const { shown, first, foot } = usePages(sorted);
  if (!canView) return <NoAccess page="Vendor excess" />;
  const vendorOptions = [...new Set(rows.map(row => row.vendorId))].map(id => ({ value: id, label: vendors.name(id) }));
  const exportExcel = () => saveWorkbook(`Meltek_vendor_excess_${today()}.xlsx`, [{
    name: 'Vendor excess',
    columns: [{ header: 'Vendor', width: 30 }, { header: 'Item code', width: 12 }, { header: 'Item', width: 36 }, { header: 'Excess qty', kind: 'number', width: 12 }, { header: 'UOM', width: 8 }, { header: 'GRNs', width: 30 }, { header: 'Last updated', width: 20 }],
    rows: sorted.map(row => { const item = byId.get(row.itemId); return [vendors.name(row.vendorId), item?.code ?? '', nameOf(item), row.qty, item ? uomOf(item) : '', row.refs.join(', '), when(row.last)]; }),
  }]);

  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineTrendingUp} title="Vendor Excess" count={rows.length} />
      <HeadTools>
        <Search value={search} onChange={setSearch} hint="Search by Vendor, Item Code, Item Name or GRN" />
        <select className="st-in" style={{ width: 'auto', maxWidth: 260 }} aria-label="Vendor" value={vendorId} onChange={event => setVendorId(event.target.value)}><option value="">All Vendors</option>{vendorOptions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
        <Excel onClick={exportExcel} disabled={!sorted.length} />
      </HeadTools>
      <ListCard loading={grns.isLoading} error={grns.error} icon={HiOutlineTrendingUp} count={sorted.length} total={rows.length} empty="No excess received" hint="When a vendor sends more than was ordered, the extra shows here." foot={foot} onClear={() => { setSearch(''); setVendorId(''); }}>
        <thead><tr>{mTh('#', 'right m-fit')}{th('vendor', 'Vendor')}{th('code', 'Item Code')}{th('item', 'Item Name')}{th('qty', 'Total Excess Qty', 'right rg-amber')}{mTh('UOM')}{mTh('GRNs')}{th('last', 'Last Updated')}</tr></thead>
        <tbody>{shown.map((row, i) => {
          const item = byId.get(row.itemId);
          return (
            <tr key={`${row.vendorId}|${row.itemId}`} style={rowAt(i)}>
              <td className="right num">{first + i + 1}</td><td className="wrap">{vendors.name(row.vendorId)}</td><td className="num whitespace-nowrap"><b>{item?.code ?? '—'}</b></td><td className="wrap">{nameOf(item)}</td><td className="right num rg-amber"><b>{fmt(row.qty)}</b></td><td>{item ? uomOf(item) : ''}</td><td className="wrap num">{row.refs.join(', ')}</td><td className="st-dim whitespace-nowrap">{stampLines(row.last)}</td>
            </tr>
          );
        })}</tbody>
      </ListCard>
    </div>
  );
}
