import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  HiOutlineAdjustments, HiOutlineBan, HiOutlineCalculator, HiOutlineCash, HiOutlineCheckCircle, HiOutlineChartBar, HiOutlineClipboardCheck, HiOutlineClock, HiOutlineCube, HiOutlineCurrencyRupee,
  HiOutlineDocumentDuplicate, HiOutlineExclamation, HiOutlinePencil, HiOutlinePlus, HiOutlinePrinter, HiOutlineShoppingCart, HiOutlineTrash, HiOutlineUserGroup, HiOutlineUserRemove,
} from 'react-icons/hi';
import {
  PO_STATUS_LABEL, masterRefLabel, planLines, poReceived, poStatus, round, suggestedQty,
  type GrnData, type MasterRecord, type PoData, type PoStatus,
} from '@meltek/schema';
import { api } from '../shared/api';
import { DateInput } from '../shared/DateInput';
import { usePermission } from '../auth/session';
import { saveWorkbook } from '../shared/xlsxWriter';
import { SearchSelect } from '../master/SearchSelect';
import { Button, Callout } from '../shared/primitives';
import { useKept } from '../shared/useKept';
import { Excel, ListCard, PrintCell, Search, has, inner, pin, row as rowAt, usePages } from './List';
import { PoSheet } from './Sheets';
import {
  CancelDoc, DocDialog, HeadTools, InvHero, Kpi, NoAccess, useSort, QtyInput, Tag, day, errorText, factorOf, fmt, mTh, money, nameOf, num, stampLines, text, today, uomOf, useItems, useVendors, when,
} from './common';

const STATUS_TONE: Record<PoStatus, string> = { pending: 'pending', approved: 'approved', partial: 'partial', rejected: 'rejected', delivered: 'completed', closed: 'scrap', cancelled: 'cancelled' };
const poValue = (po: PoData, onlyApproved = false) => po.lines
  .filter(line => onlyApproved ? line.status === 'approved' : line.status !== 'rejected' || po.status === 'rejected')
  .reduce((sum, line) => sum + line.qty * line.rate * (1 + (line.gstPercent ?? 0) / 100), 0);
const purUom = (item: MasterRecord | undefined) => text(item?.data.purchaseUom ?? item?.data.uom);

/** POs with their worked-out status and what has been received against each line. */
function usePos() {
  const canView = usePermission('purchase.view');
  const canGrn = usePermission('inward.view');
  const pos = useQuery({ queryKey: ['inventory', 'po'], queryFn: api.pos, enabled: canView });
  const grns = useQuery({ queryKey: ['inventory', 'grn'], queryFn: api.grns, enabled: canView && canGrn });
  const list = useMemo(() => (pos.data ?? []).map(po => {
    const received = poReceived(po.id, (grns.data ?? []) as { data: GrnData }[]);
    return { po, received, status: poStatus(po.data, received) };
  }), [pos.data, grns.data]);
  return { list, loading: pos.isLoading, error: pos.error, canView };
}
type PoRow = ReturnType<typeof usePos>['list'][number];

/** Vendor master's "Raw Materials Supplied" rows for an item, best preference first. */
function vendorOffers(vendors: MasterRecord[], item: MasterRecord) {
  return vendors.flatMap(vendor => {
    const rows = Array.isArray(vendor.data.materials) ? (vendor.data.materials as Record<string, unknown>[]) : [];
    const row = rows.find(entry => entry.item === item.code);
    return row ? [{ vendor, rate: Number(row.rate) || null, moq: Number(row.moqQty) || 0, lead: Number(row.leadTimeDays) || null, pref: Number(row.preferenceIndex) || 99 }] : [];
  }).sort((a, b) => a.pref - b.pref);
}

function useCompanies() {
  const companies = useQuery({ queryKey: ['master', 'vertical'], queryFn: () => api.listMaster('vertical') });
  return useMemo(() => (companies.data ?? []).map(company => ({ value: company.id, label: masterRefLabel(company) })), [companies.data]);
}

/* ─────────── Compilation ─────────── */

interface Pick { qty: string; vendorId: string; rate: string; due: string; on: boolean }

export function CompilationPage() {
  const canView = usePermission('purchase.view');
  const canCreate = usePermission('purchase.create');
  const qc = useQueryClient();
  const { items, byId, loading } = useItems();
  const vendors = useVendors();
  const pos = usePos();
  const stock = useQuery({ queryKey: ['stock'], queryFn: api.stock, enabled: usePermission('stock.view') });
  const plans = useQuery({ queryKey: ['production', 'plans'], queryFn: api.plans, enabled: usePermission('production.view') });
  const [search, setSearch] = useKept('search', '');
  const [picks, setPicks] = useState<Record<string, Partial<Pick>>>({});
  const [done, setDone] = useState<string[]>([]);

  const rows = useMemo(() => {
    const physical = new Map((stock.data?.rows ?? []).map(row => [row.itemId, row.qty.physical]));
    // On order: what open POs still have to bring, in stock units.
    const onOrder = new Map<string, number>();
    const lastRate = new Map<string, number>();
    for (const { po, received, status } of [...pos.list].reverse()) {
      for (const line of po.data.lines) {
        if (line.status !== 'rejected' && status !== 'cancelled') lastRate.set(line.itemId, line.rate);
        if (!['pending', 'approved', 'partial'].includes(status) || line.status === 'rejected') continue;
        const item = byId.get(line.itemId);
        const left = Math.max(0, line.qty - (received.get(line.itemId) ?? 0)) * (item ? factorOf(item) : 1);
        onOrder.set(line.itemId, round((onOrder.get(line.itemId) ?? 0) + left));
      }
    }
    // Allocated: what open production plans still need.
    const allocated = new Map<string, number>();
    for (const plan of plans.data ?? []) {
      if (['cancelled', 'completed'].includes(plan.data.status)) continue;
      for (const line of planLines(plan.data)) allocated.set(line.itemId, round((allocated.get(line.itemId) ?? 0) + line.pending));
    }
    return items.filter(item => item.kind === 'rm').flatMap(item => {
      const available = round((physical.get(item.id) ?? 0) + (onOrder.get(item.id) ?? 0) - (allocated.get(item.id) ?? 0));
      if (available >= 0) return [];
      const factor = factorOf(item);
      const offers = vendorOffers(vendors.list, item);
      const qty = suggestedQty(-available, factor, Math.max(Number(item.data.moq) || 0, offers[0]?.moq ?? 0), Number(item.data.pkgQty) > 1 ? Number(item.data.pkgQty) : 0);
      return [{
        item, available, factor, physical: physical.get(item.id) ?? 0, onOrder: onOrder.get(item.id) ?? 0, allocated: allocated.get(item.id) ?? 0, offers, qty,
        rate: offers[0]?.rate ?? lastRate.get(item.id) ?? (Number(item.data.basePrice) || 0), lastRate: lastRate.get(item.id) ?? null,
      }];
    });
  }, [items, byId, vendors.list, pos.list, stock.data, plans.data]);

  const pickOf = (row: (typeof rows)[number]): Pick => ({
    qty: String(row.qty), vendorId: row.offers[0]?.vendor.id ?? '', rate: String(row.rate), due: row.offers[0]?.lead ? new Date(Date.now() + row.offers[0].lead * 864e5).toISOString().slice(0, 10) : '', on: false,
    ...picks[row.item.id],
  });
  const set = (id: string, patch: Partial<Pick>) => setPicks({ ...picks, [id]: { ...picks[id], ...patch } });
  const found = rows.filter(row => has(search, row.item.code, nameOf(row.item), row.item.data.description));
  const { sorted, th } = useSort(found, { code: row => row.item.code ?? '', item: row => nameOf(row.item), short: row => row.available, mip: row => row.onOrder, alloc: row => row.allocated, physical: row => row.physical, qty: row => row.qty, total: row => row.qty * row.rate });
  const { shown, first, foot } = usePages(sorted);
  const vendorOptions = useMemo(() => vendors.list.map(vendor => ({ value: vendor.id, label: `${vendor.code ?? ''} — ${text(vendor.data.name)}` })), [vendors.list]);
  const chosen = rows.filter(row => pickOf(row).on);
  const unready = chosen.filter(row => { const pick = pickOf(row); return !pick.vendorId || !(Number(pick.qty) > 0); });
  const ready = chosen.length > 0 && !unready.length;
  const value = chosen.reduce((sum, row) => { const pick = pickOf(row); return sum + (Number(pick.qty) || 0) * (Number(pick.rate) || 0); }, 0);

  const raise = useMutation({
    mutationFn: () => {
      const byVendor = new Map<string, typeof chosen>();
      for (const row of chosen) { const vendorId = pickOf(row).vendorId; byVendor.set(vendorId, [...(byVendor.get(vendorId) ?? []), row]); }
      return api.createPoBatch({
        orders: [...byVendor.entries()].map(([vendorId, list]) => ({
          vendorId, dueDate: list.map(row => pickOf(row).due).filter(Boolean).sort()[0] || null,
          lines: list.map(row => ({ itemId: row.item.id, qty: Number(pickOf(row).qty), rate: Number(pickOf(row).rate) || 0, gstPercent: num(text(row.item.data.gstPercent)) })),
        })),
      });
    },
    onSuccess: made => { setDone(made.map(po => po.code)); setPicks({}); void qc.invalidateQueries({ queryKey: ['inventory'] }); },
  });
  if (!canView) return <NoAccess page="Compilation" />;

  const exportExcel = () => saveWorkbook(`Meltek_compilation_${today()}.xlsx`, [{
    name: 'Compilation', freezeColumns: 2,
    columns: [{ header: 'SKU', width: 12 }, { header: 'Item', width: 36 }, { header: 'Physical', kind: 'number', width: 11 }, { header: 'On order (MIP)', kind: 'number', width: 12 },
      { header: 'Allocated', kind: 'number', width: 11 }, { header: 'Short stock', kind: 'number', width: 11 }, { header: 'Stock UOM', width: 9 }, { header: 'Sugg. qty', kind: 'number', width: 11 },
      { header: 'Pur. UOM', width: 9 }, { header: 'MOQ', kind: 'number', width: 8 }, { header: 'Vendors', width: 40 }, { header: 'Rate', kind: 'money', width: 11 }, { header: 'Total', kind: 'money', width: 12 }],
    rows: sorted.map(row => [row.item.code ?? '', nameOf(row.item), row.physical, row.onOrder, row.allocated, row.available, uomOf(row.item), row.qty, purUom(row.item),
      Number(row.item.data.moq) || 0, row.offers.map(offer => text(offer.vendor.data.name)).join(', '), row.rate, row.qty * row.rate]),
  }]);

  const lead = canCreate ? 36 : 0;
  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineCalculator} title="Material Compilation Sheet" count={rows.length}>
        {canCreate && <button type="button" className="m-btn primary" disabled={!ready || raise.isPending} title={chosen.length ? undefined : 'Tick at least one item first'} onClick={() => raise.mutate()}><HiOutlineShoppingCart aria-hidden="true" />{raise.isPending ? 'Raising…' : `Raise Enquiry / PO${chosen.length ? ` (${chosen.length})` : ''}`}</button>}
      </InvHero>
      <HeadTools>
        <Search value={search} onChange={setSearch} hint="Search by SKU Code, Item Name, or Description" />
        <Excel onClick={exportExcel} disabled={!sorted.length} />
      </HeadTools>
      <dl className="st-cards kpis">
        <Kpi label="Short stock items" tone="warn" value={rows.length} foot="Requiring purchase" icon={HiOutlineExclamation} />
        <Kpi label="With vendor" tone="ok" value={rows.filter(row => row.offers.length).length} foot="From the master" icon={HiOutlineUserGroup} />
        <Kpi label="Without vendor" tone="hold" value={rows.filter(row => !row.offers.length).length} foot="Not in the master" icon={HiOutlineUserRemove} />
        <Kpi label="Ticked" value={chosen.length} foot={`${new Set(chosen.map(row => pickOf(row).vendorId).filter(Boolean)).size} vendors`} icon={HiOutlineCheckCircle} />
        <Kpi label="Est. PO value" tone="ok" value={value} format={money} foot="Before GST" icon={HiOutlineCurrencyRupee} />
      </dl>
      {done.length > 0 && <Callout tone="ok" title={`Raised ${done.join(', ')}`}>They are waiting for approval under <Link to="/purchase/draft" className="underline">Draft PO</Link>.</Callout>}
      {raise.error && <Callout tone="warn" title="That did not save">{errorText(raise.error)}</Callout>}
      {unready.length > 0 && <Callout tone="info" title="Almost ready">Choose a vendor and a quantity for {unready.map(row => row.item.code).join(', ')}.</Callout>}
      <ListCard loading={loading || pos.loading} error={pos.error} icon={HiOutlineCalculator} count={sorted.length} total={rows.length} empty="Nothing is short" hint="Every raw material covers its open plans." onClear={() => setSearch('')} foot={foot}>
        <thead><tr>
          {canCreate && <th {...pin(0, 0, 36)} aria-label="Tick" />}<th {...pin(1, lead, 44)} className="right"><span className="m-th">#</span></th>{th('code', 'SKU Code', undefined, pin(2, lead + 44, 90))}{th('item', 'Item Name', undefined, pin(3, lead + 134, 230, true))}{mTh('Description')}
          {th('short', 'Short Stk.', 'right rg-red')}{mTh('Stk. UOM')}{th('physical', 'Phy. Qty', 'right rg-green')}{th('mip', 'MIP Stock', 'right rg-green')}{th('alloc', 'Alloc. Qty', 'right rg-indigo')}{mTh('Pur. UOM')}{mTh('Pack Qty', 'right')}{mTh('MOQ', 'right')}
          {th('qty', 'Sugg. Qty (≥ MOQ)', 'rg-blue')}{mTh('Vendor')}{mTh('Last Pur. Rate', 'right')}{mTh('Rate (₹)')}{mTh('Last Del. Date')}{th('total', 'Total Price', 'right rg-green')}
        </tr></thead>
        <tbody>{shown.map((row, i) => {
          const pick = pickOf(row); const id = row.item.id;
          return (
            <tr key={id} style={rowAt(i)} className={`${canCreate ? 'cursor-pointer ' : ''}${pick.on ? 'cpo-open' : ''}`} onClick={event => { if (canCreate && !inner(event)) set(id, { on: !pick.on }); }}>
              {canCreate && <td {...pin(0, 0, 36)}><input type="checkbox" className="st-check" aria-label={`Tick ${row.item.code}`} checked={pick.on} onChange={event => set(id, { on: event.target.checked })} /></td>}
              <td {...pin(1, lead, 44)} className="right num">{first + i + 1}</td><td {...pin(2, lead + 44, 90)} className="num"><b>{row.item.code}</b></td><td {...pin(3, lead + 134, 230, true)} className="wrap">{nameOf(row.item)}</td><td className="wrap rg-desc">{text(row.item.data.description) || '—'}</td>
              <td className="right num rg-red"><b>{fmt(row.available)}</b></td><td>{uomOf(row.item)}</td><td className="right num rg-green">{fmt(row.physical)}</td><td className="right num rg-green">{fmt(row.onOrder)}</td><td className="right num rg-indigo">{fmt(row.allocated)}</td>
              <td className="whitespace-nowrap">{purUom(row.item)}{row.factor !== 1 && <small className="st-dim block">1 = {fmt(row.factor)} {uomOf(row.item)}</small>}</td><td className="right num">{fmt(Number(row.item.data.pkgQty) || 0)}</td><td className="right num">{fmt(Number(row.item.data.moq) || 0)}</td>
              <td><QtyInput label={`Quantity of ${row.item.code}`} value={pick.qty} disabled={!canCreate} onChange={value => set(id, { qty: value, on: true })} /></td>
              <td className="cl-vendor">{row.offers.length ? (
                <select className="st-in" value={pick.vendorId} disabled={!canCreate} aria-label={`Vendor of ${row.item.code}`} onChange={event => {
                  const offer = row.offers.find(o => o.vendor.id === event.target.value);
                  set(id, { vendorId: event.target.value, ...(offer?.rate ? { rate: String(offer.rate) } : {}) });
                }}>
                  {row.offers.map(offer => <option key={offer.vendor.id} value={offer.vendor.id}>{text(offer.vendor.data.name)}{offer.rate ? ` · ₹${offer.rate}` : ''}</option>)}
                </select>
              ) : canCreate ? <SearchSelect label={`Vendor of ${row.item.code}`} value={pick.vendorId} options={vendorOptions} onChange={vendorId => set(id, { vendorId })} /> : '—'}</td>
              <td className="right num">{row.lastRate === null ? '—' : `₹${fmt(row.lastRate)}`}</td><td><QtyInput label={`Rate of ${row.item.code}`} value={pick.rate} disabled={!canCreate} onChange={value => set(id, { rate: value })} /></td>
              <td className="cl-date"><DateInput label="Delivery by" value={pick.due} min={today()} onChange={next => set(id, { due: next })} /></td><td className="right num rg-green"><b>{money((Number(pick.qty) || 0) * (Number(pick.rate) || 0))}</b></td>
            </tr>
          );
        })}</tbody>
      </ListCard>
    </div>
  );
}

/* ─────────── PO list (Draft PO and PO management) ─────────── */

function PoTable({ rows, filters, draft, loading, error, onOpen }: { rows: PoRow[]; filters: (PoStatus | 'all')[]; draft?: boolean; loading: boolean; error: unknown; onOpen: (row: PoRow) => void }) {
  const vendors = useVendors();
  const [status, setStatus] = useKept<PoStatus | 'all'>('status', 'all');
  const [search, setSearch] = useKept('search', '');
  const [printing, setPrinting] = useState<PoRow['po'] | null>(null);
  const found = rows.filter(row => (status === 'all' || row.status === status) && has(search, row.po.code, row.po.data.enquiryNo, vendors.name(row.po.data.vendorId)));
  const count = (s: PoStatus) => rows.filter(row => row.status === s).length;
  const late = (row: PoRow) => ['approved', 'partial'].includes(row.status) && !!row.po.data.dueDate && row.po.data.dueDate < today();
  const { sorted, th } = useSort(found, {
    created: row => row.po.createdAt, enquiry: row => row.po.data.enquiryNo, po: row => row.po.code, vendor: row => vendors.name(row.po.data.vendorId),
    due: row => row.po.data.dueDate ?? '', items: row => row.po.data.lines.length, total: row => poValue(row.po.data), status: row => PO_STATUS_LABEL[row.status],
  });
  const { shown, first, foot } = usePages(sorted);
  const exportExcel = () => saveWorkbook(`Meltek_purchase_orders_${today()}.xlsx`, [{
    name: 'Purchase orders',
    columns: [{ header: 'Created at', width: 20 }, { header: 'Enquiry', width: 11 }, { header: 'PO no.', width: 13 }, { header: 'Vendor', width: 32 }, { header: 'Delivery by', width: 13 },
      { header: 'Items', kind: 'number', width: 7 }, { header: 'Total (₹)', kind: 'money', width: 14 }, { header: 'Status', width: 18 }],
    rows: sorted.map(row => [when(row.po.createdAt), row.po.data.enquiryNo, row.po.code, vendors.name(row.po.data.vendorId), day(row.po.data.dueDate), row.po.data.lines.length, poValue(row.po.data), PO_STATUS_LABEL[row.status]]),
  }]);
  return <>
    <HeadTools>
      <Search value={search} onChange={setSearch} hint="Search by PO Number, Enquiry Number, or Vendor Name" />
      <div className="ux-segments" role="group" aria-label="Status">
        {filters.map(key => <button key={key} type="button" aria-pressed={status === key} onClick={() => setStatus(key)}>{key === 'all' ? 'All' : PO_STATUS_LABEL[key]}</button>)}
      </div>
      <Excel onClick={exportExcel} disabled={!sorted.length} />
    </HeadTools>
    {draft && (
      <dl className="st-cards kpis">
        <Kpi label="Total POs" value={rows.length} foot="Draft purchase orders" icon={HiOutlineDocumentDuplicate} />
        <Kpi label="Pending" tone="hold" value={count('pending')} foot="Awaiting approval" icon={HiOutlineClock} />
        <Kpi label="Approved" tone="ok" value={count('approved') + count('delivered')} foot="Fully approved" icon={HiOutlineCheckCircle} />
        <Kpi label="Partial approved" value={count('partial')} foot="Some items approved" icon={HiOutlineAdjustments} />
        <Kpi label="Rejected" tone="warn" value={count('rejected')} foot="Declined orders" icon={HiOutlineBan} />
      </dl>
    )}
    <ListCard loading={loading} error={error} icon={HiOutlineShoppingCart} count={sorted.length} total={rows.length} empty="No purchase orders yet" hint="Raise them from Compilation, or with New PO in PO management." foot={foot} onClear={() => { setSearch(''); setStatus('all'); }}>
      <thead><tr>{mTh('#', 'right m-fit')}{th('created', 'Created At')}{th('enquiry', 'Enquiry')}{th('po', 'Purchase Order No.')}{th('vendor', 'Vendor Name')}{th('due', 'Last Delivery Date')}{th('items', 'Items', 'right rg-blue')}{th('total', 'Total Amount', 'right rg-green')}{th('status', draft ? 'Enquiry Status' : 'Status')}{mTh('PDF', 'm-actions')}</tr></thead>
      <tbody>{shown.map((row, i) => (
        <tr key={row.po.id} style={rowAt(i)} className="cursor-pointer" data-tint={STATUS_TONE[row.status]} title={`Open ${row.po.code}`} onClick={event => { if (!inner(event)) onOpen(row); }}>
          <td className="right num">{first + i + 1}</td><td className="st-dim whitespace-nowrap">{stampLines(row.po.createdAt)}</td><td className="num whitespace-nowrap">{row.po.data.enquiryNo}</td><td className="whitespace-nowrap"><button type="button" className="m-code" onClick={() => onOpen(row)}>{row.po.code}</button></td>
          <td className="wrap">{vendors.name(row.po.data.vendorId)}</td><td className="whitespace-nowrap">{day(row.po.data.dueDate)}{late(row) && <small className="cpo-due late">Overdue</small>}</td><td className="right num rg-blue">{row.po.data.lines.length}</td><td className="right num rg-green"><b>{money(poValue(row.po.data))}</b></td>
          <td className="whitespace-nowrap"><Tag tone={STATUS_TONE[row.status]}>{PO_STATUS_LABEL[row.status]}</Tag></td><PrintCell code={row.po.code} onClick={() => setPrinting(row.po)} />
        </tr>
      ))}</tbody>
    </ListCard>
    {printing && <PoSheet po={printing} onClose={() => setPrinting(null)} />}
  </>;
}

export function DraftPoPage() {
  const { list, loading, error, canView } = usePos();
  const [openId, setOpenId] = useState<string | null>(null);
  if (!canView) return <NoAccess page="Draft PO" />;
  const open = list.find(row => row.po.id === openId);
  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineClipboardCheck} title="Draft PO" count={list.length} />
      <PoTable rows={list} loading={loading} error={error} draft filters={['all', 'pending', 'partial', 'approved', 'rejected']} onOpen={row => setOpenId(row.po.id)} />
      {open && <PoWindow key={open.po.id} row={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}

export function PoPage() {
  const { list, loading, error, canView } = usePos();
  const canCreate = usePermission('purchase.create');
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  if (!canView) return <NoAccess page="PO management" />;
  const open = list.find(row => row.po.id === openId);
  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineDocumentDuplicate} title="PO Management" count={list.length}>
        {canCreate && <button type="button" className="m-btn primary" onClick={() => setCreating(true)}><HiOutlinePlus aria-hidden="true" />New PO</button>}
      </InvHero>
      <PoTable rows={list} loading={loading} error={error} filters={['all', 'pending', 'partial', 'approved', 'rejected', 'delivered', 'closed', 'cancelled']} onOpen={row => setOpenId(row.po.id)} />
      {open && <PoWindow key={open.po.id} row={open} onClose={() => setOpenId(null)} />}
      {creating && <NewPoDialog onClose={() => setCreating(false)} onSaved={id => { setCreating(false); setOpenId(id); }} />}
    </div>
  );
}

/** A saved PO, and from there editing or cancelling it. */
function PoWindow({ row, onClose }: { row: PoRow; onClose: () => void }) {
  const [step, setStep] = useState<'view' | 'edit' | 'cancel'>('view');
  if (step === 'edit') return <NewPoDialog row={row} onClose={onClose} onSaved={() => setStep('view')} />;
  if (step === 'cancel') return (
    <CancelDoc title={`Cancel ${row.po.code}?`} confirmLabel="Cancel PO" save={reason => api.cancelPo(row.po.id, reason)} onClose={onClose}>
      <p>Its items are no longer on order and nothing can be received against it. The PO stays on record as cancelled; this cannot be undone. Tell the vendor if they already have it.</p>
    </CancelDoc>
  );
  return <PoDialog row={row} onClose={onClose} onEdit={() => setStep('edit')} onCancel={() => setStep('cancel')} />;
}

/** A new PO, or (with `row`) editing a saved one. */
function NewPoDialog({ row, onClose, onSaved }: { row?: PoRow; onClose: () => void; onSaved: (id: string) => void }) {
  const was = row?.po.data;
  // Once goods came in, what is bought stays; the date and remarks can still change.
  const locked = Boolean(row?.received.size);
  const qc = useQueryClient();
  const { items, byId } = useItems();
  const vendors = useVendors();
  const companies = useCompanies();
  const [vendorId, setVendorId] = useState(was?.vendorId ?? '');
  const [companyId, setCompanyId] = useState(was?.companyId ?? '');
  const [dueDate, setDueDate] = useState(was?.dueDate ?? '');
  const [note, setNote] = useState(was?.note ?? '');
  const [lines, setLines] = useState<{ itemId: string; qty: string; rate: string; gst: string }[]>(() => (was?.lines ?? []).map(line => ({ itemId: line.itemId, qty: String(line.qty), rate: String(line.rate), gst: text(line.gstPercent) })));
  const [picker, setPicker] = useState('');
  const vendor = vendors.list.find(v => v.id === vendorId);
  const rms = useMemo(() => items.filter(item => item.kind === 'rm'), [items]);
  const supplied = new Set(Array.isArray(vendor?.data.materials) ? (vendor!.data.materials as { item?: string }[]).map(m => m.item) : []);
  // The vendor's own materials first.
  const options = rms.filter(item => !lines.some(line => line.itemId === item.id))
    .sort((a, b) => Number(supplied.has(b.code ?? '')) - Number(supplied.has(a.code ?? '')))
    .map(item => ({ value: item.id, label: `${masterRefLabel(item)}${supplied.has(item.code ?? '') ? ' ★' : ''}` }));
  const add = (id: string) => {
    const item = byId.get(id);
    if (!item) return;
    const offer = vendor ? vendorOffers([vendor], item)[0] : undefined;
    setLines([...lines, { itemId: id, qty: '', rate: String(offer?.rate ?? (Number(item.data.basePrice) || '')), gst: text(item.data.gstPercent) }]);
    setPicker('');
  };
  const set = (index: number, patch: Partial<(typeof lines)[number]>) => setLines(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const save = useMutation({
    mutationFn: () => { const body = { vendorId, companyId: companyId || null, dueDate: dueDate || null, note: note.trim() || null, lines: lines.map(line => ({ itemId: line.itemId, qty: Number(line.qty), rate: Number(line.rate) || 0, gstPercent: num(line.gst) })) }; return row ? api.editPo(row.po.id, body) : api.createPo(body); },
    onSuccess: async po => { void qc.invalidateQueries({ queryKey: ['cpo'] }); await qc.invalidateQueries({ queryKey: ['inventory'] }); onSaved(po.id); },
  });
  const total = lines.reduce((sum, line) => sum + (Number(line.qty) || 0) * (Number(line.rate) || 0) * (1 + (Number(line.gst) || 0) / 100), 0);
  return (
    <DocDialog icon={HiOutlineShoppingCart} title={row ? `Edit ${row.po.code}` : 'New purchase order'}
      sub={locked ? 'Goods were already received: only the delivery date and remarks can change.' : row && was?.status !== 'pending' ? 'Changing the vendor, company or items sends it back to Draft PO for approval. A new date or remark does not.' : 'Goes to Draft PO for approval. ★ marks items this vendor supplies in the Vendor master.'} onClose={onClose}>
      <div className="st-grid">
        {locked ? <>
          <label className="ux-field"><span>Vendor</span><input className="st-in" disabled value={vendors.name(vendorId)} /></label>
          <label className="ux-field"><span>Company</span><input className="st-in" disabled value={companies.find(company => company.value === companyId)?.label ?? '—'} /></label>
        </> : <>
        <div className="ux-field"><span>Vendor</span><SearchSelect label="Vendor" value={vendorId} options={vendors.list.map(v => ({ value: v.id, label: `${v.code ?? ''} — ${text(v.data.name)}` }))} onChange={setVendorId} /></div>
        <div className="ux-field"><span>Company</span><SearchSelect label="Company" value={companyId} options={companies} onChange={setCompanyId} /></div>
        </>}
        <label className="ux-field"><span>Delivery by</span><DateInput value={dueDate} min={row ? undefined : today()} onChange={setDueDate} /></label>
      </div>
      <div className="ux-card overflow-x-auto">
        <table className="ux-table st-table st-lines">
          <thead><tr><th>Item</th><th className="r">Qty</th><th className="r">Rate (₹)</th><th className="r">GST %</th><th className="r">Total</th><th aria-label="Remove" /></tr></thead>
          <tbody>
            {lines.map((line, index) => {
              const item = byId.get(line.itemId);
              return (
                <tr key={line.itemId}>
                  <td><span className="st-item"><b>{nameOf(item)}</b><small>{item?.code} · buy in {purUom(item) || '—'}</small></span></td>
                  <td className="r"><QtyInput label="Quantity" disabled={locked} value={line.qty} onChange={value => set(index, { qty: value })} /></td>
                  <td className="r"><QtyInput label="Rate" disabled={locked} value={line.rate} onChange={value => set(index, { rate: value })} /></td>
                  <td className="r"><QtyInput label="GST percent" disabled={locked} value={line.gst} onChange={value => set(index, { gst: value })} /></td>
                  <td className="r num">{money((Number(line.qty) || 0) * (Number(line.rate) || 0) * (1 + (Number(line.gst) || 0) / 100))}</td>
                  <td>{!locked && <button type="button" className="st-icon" aria-label="Remove line" onClick={() => setLines(lines.filter((_, i) => i !== index))}><HiOutlineTrash aria-hidden="true" /></button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="st-addline">
          {locked ? <span /> : <SearchSelect label="Add item" value={picker} options={options} onChange={add} />}
          <span className="st-dim">Total with GST <b className="num">{money(total)}</b></span>
        </div>
      </div>
      <label className="ux-field"><span>Remarks</span><input className="st-in" value={note} maxLength={500} onChange={event => setNote(event.target.value)} /></label>
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}
      <div className="st-actions">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!vendorId || !lines.length || !lines.every(line => Number(line.qty) > 0) || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : row ? 'Save changes' : 'Create PO'}</Button>
      </div>
    </DocDialog>
  );
}

/** One PO: approve it while pending, otherwise see what has been received; short-close an open one. */
function PoDialog({ row, onClose, onEdit, onCancel }: { row: PoRow; onClose: () => void; onEdit: () => void; onCancel: () => void }) {
  const canEdit = usePermission('purchase.edit');
  const qc = useQueryClient();
  const canApprove = usePermission('purchase.approve');
  const { byId } = useItems();
  const vendors = useVendors();
  const companies = useCompanies();
  const { po, received, status } = row;
  const d = po.data;
  const approving = canApprove && d.status === 'pending';
  const [reason, setReason] = useState('');
  const [entries, setEntries] = useState(() => d.lines.map(line => ({ approved: true, reason: '', rate: String(line.rate) })));
  const set = (index: number, patch: Partial<(typeof entries)[number]>) => setEntries(entries.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)));
  const done = () => { void qc.invalidateQueries({ queryKey: ['inventory'] }); onClose(); };
  const approve = useMutation({
    mutationFn: (all: 'reject' | 'save') => api.approvePo(po.id, {
      reason: reason.trim() || null,
      lines: entries.map(entry => ({ approved: all === 'reject' ? false : entry.approved, reason: entry.reason.trim() || null, rate: Number(entry.rate) || 0 })),
    }),
    onSuccess: done,
  });
  const close = useMutation({ mutationFn: () => api.closePo(po.id), onSuccess: done });
  const [printing, setPrinting] = useState(false);
  const missingReason = entries.some(entry => !entry.approved && !entry.reason.trim()) && !reason.trim();

  return (
    <DocDialog icon={HiOutlineShoppingCart} title={`${po.code} · ${d.enquiryNo}`} sub={`${vendors.name(d.vendorId)} · raised ${when(po.createdAt)} by ${po.createdBy ?? '—'}`} onClose={onClose}>
      {d.cancelled && <Callout tone="warn" title={`Cancelled on ${when(d.cancelled.at)} by ${d.cancelled.by}`}>{d.cancelled.reason}</Callout>}
      <dl className="st-facts">
        <div><dt>Status</dt><dd><Tag tone={STATUS_TONE[status]}>{PO_STATUS_LABEL[status]}</Tag></dd></div>
        <div><dt>Company</dt><dd>{companies.find(c => c.value === d.companyId)?.label || (d as { company?: string | null }).company || '—'}</dd></div>
        <div><dt>Delivery by</dt><dd>{day(d.dueDate)}</dd></div>
        <div><dt>{d.approvedBy ? 'Approved / rejected' : 'Total'}</dt><dd>{d.approvedBy ? `${when(d.approvedAt!)} · ${d.approvedBy}` : money(poValue(d))}</dd></div>
      </dl>
      <div className="ux-card overflow-x-auto">
        <table className="ux-table st-table st-lines">
          <thead><tr>{approving && <th>Approve</th>}<th>Item</th><th className="r">Qty</th><th className="r">Rate (₹)</th><th className="r">GST %</th><th className="r">Total</th>
            {approving ? <th>Rejection reason</th> : <><th className="r">Received</th><th className="r">Balance</th><th>Line</th></>}</tr></thead>
          <tbody>
            {d.lines.map((line, index) => {
              const item = byId.get(line.itemId);
              const entry = entries[index]!;
              const got = received.get(line.itemId) ?? 0;
              return (
                <tr key={line.itemId}>
                  {approving && <td><input type="checkbox" className="st-check" aria-label={`Approve ${item?.code}`} checked={entry.approved} onChange={event => set(index, { approved: event.target.checked })} /></td>}
                  <td><span className="st-item"><b>{nameOf(item)}</b><small>{item?.code} · {text(item?.data.hsn)}</small></span></td>
                  <td className="r num">{fmt(line.qty)} <small className="st-dim">{purUom(item)}</small></td>
                  <td className="r">{approving ? <QtyInput label="Rate" value={entry.rate} onChange={value => set(index, { rate: value })} /> : <span className="num">{fmt(line.rate)}</span>}</td>
                  <td className="r num">{line.gstPercent ?? '—'}</td>
                  <td className="r num">{money(line.qty * (approving ? Number(entry.rate) || 0 : line.rate) * (1 + (line.gstPercent ?? 0) / 100))}</td>
                  {approving
                    ? <td>{!entry.approved && <input className="st-in" aria-label="Rejection reason" value={entry.reason} maxLength={300} onChange={event => set(index, { reason: event.target.value })} />}</td>
                    : <>
                      <td className="r num st-pos">{line.status === 'approved' ? fmt(got) : '—'}</td>
                      <td className={`r num ${line.status === 'approved' && line.qty > got ? 'st-held' : 'st-zero'}`}>{line.status === 'approved' ? fmt(Math.max(0, round(line.qty - got))) : '—'}</td>
                      <td><Tag tone={line.status}>{line.status === 'approved' ? 'Approved' : line.status === 'rejected' ? 'Rejected' : 'Pending'}</Tag>{line.reason && <small className="st-dim block">{line.reason}</small>}</td>
                    </>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {d.reason && !approving && <p className="st-dim">Reason: {d.reason}</p>}
      {d.note && <p className="st-dim">Remarks: {d.note}</p>}
      {approving && <label className="ux-field"><span>PO rejection reason</span><input className="st-in" value={reason} maxLength={500} placeholder="Needed to reject the whole PO; also used for any rejected item without its own reason" onChange={event => setReason(event.target.value)} /></label>}
      {(approve.error || close.error) && <Callout tone="warn" title="That did not save">{errorText(approve.error ?? close.error)}</Callout>}
      <div className="st-actions">
        <Button variant="ghost" onClick={onClose}>Close</Button>
        <Button variant="secondary" onClick={() => setPrinting(true)}><HiOutlinePrinter className="mr-1.5 h-4 w-4" aria-hidden="true" />Print / PDF</Button>
        {canEdit && !['closed', 'cancelled'].includes(d.status) && <>
          {received.size === 0 && <Button variant="ghost" onClick={onCancel}><HiOutlineBan className="mr-1.5 h-4 w-4" aria-hidden="true" />Cancel PO</Button>}
          <Button variant="secondary" onClick={onEdit}><HiOutlinePencil className="mr-1.5 h-4 w-4" aria-hidden="true" />Edit</Button>
        </>}
        {approving && <Button variant="secondary" disabled={!reason.trim() || approve.isPending} onClick={() => approve.mutate('reject')}><HiOutlineBan className="mr-1.5 h-4 w-4" aria-hidden="true" />Reject all</Button>}
        {approving && <Button variant="primary" disabled={missingReason || approve.isPending} onClick={() => approve.mutate('save')}><HiOutlineCheckCircle className="mr-1.5 h-4 w-4" aria-hidden="true" />{approve.isPending ? 'Saving…' : 'Submit approval'}</Button>}
        {canApprove && (status === 'approved' || status === 'partial') && <Button variant="secondary" disabled={close.isPending} onClick={() => close.mutate()}>Short close</Button>}
      </div>
      {printing && <PoSheet po={po} onClose={() => setPrinting(false)} />}
    </DocDialog>
  );
}

/* ─────────── PO pendency ─────────── */

export function PendencyPage() {
  const { list, loading, error, canView } = usePos();
  const { byId } = useItems();
  const vendors = useVendors();
  const [search, setSearch] = useKept('search', '');
  const [timing, setTiming] = useKept<'all' | 'late' | 'ontime'>('timing', 'all');
  const [from, setFrom] = useKept('from', '');
  const [to, setTo] = useKept('to', '');
  const [openId, setOpenId] = useState<string | null>(null);
  const lines = list.filter(row => row.status === 'approved' || row.status === 'partial').flatMap(row => row.po.data.lines
    .filter(line => line.status === 'approved')
    .map(line => {
      const inward = row.received.get(line.itemId) ?? 0;
      const balance = Math.max(0, round(line.qty - inward));
      return { row, line, inward, balance, late: !!row.po.data.dueDate && row.po.data.dueDate < today() && balance > 0 };
    }))
    .filter(entry => entry.balance > 0);
  const found = lines.filter(entry => {
    const due = entry.row.po.data.dueDate ?? '';
    if (timing === 'late' && !entry.late) return false;
    if (timing === 'ontime' && entry.late) return false;
    if (from && due < from) return false;
    if (to && due > to) return false;
    const item = byId.get(entry.line.itemId);
    return has(search, entry.row.po.code, vendors.name(entry.row.po.data.vendorId), item?.code, nameOf(item));
  });
  const { sorted, th } = useSort(found, {
    po: entry => entry.row.po.code, vendor: entry => vendors.name(entry.row.po.data.vendorId), sku: entry => byId.get(entry.line.itemId)?.code ?? '', item: entry => nameOf(byId.get(entry.line.itemId)), qty: entry => entry.line.qty, inward: entry => entry.inward, balance: entry => entry.balance,
    rate: entry => entry.line.rate, got: entry => entry.inward * entry.line.rate, left: entry => entry.balance * entry.line.rate, due: entry => entry.row.po.data.dueDate ?? '',
  });
  const { shown, first, foot } = usePages(sorted);
  if (!canView) return <NoAccess page="PO pendency" />;
  const open = list.find(row => row.po.id === openId);
  const sum = (pick: (entry: (typeof found)[number]) => number) => found.reduce((total, entry) => total + pick(entry), 0);
  const exportExcel = () => saveWorkbook(`Meltek_PO_pendency_${today()}.xlsx`, [{
    name: 'PO pendency', freezeColumns: 1,
    columns: [{ header: 'PO no.', width: 13 }, { header: 'Supplier', width: 30 }, { header: 'SKU', width: 11 }, { header: 'Item', width: 36 }, { header: 'PO qty', kind: 'number', width: 10 },
      { header: 'Inward qty', kind: 'number', width: 10 }, { header: 'Bal qty', kind: 'number', width: 10 }, { header: 'Rate', kind: 'money', width: 10 }, { header: 'Received amt', kind: 'money', width: 13 },
      { header: 'Pending amt', kind: 'money', width: 13 }, { header: 'Delivery by', width: 12 }, { header: 'Delayed', width: 9 }],
    rows: sorted.map(entry => { const item = byId.get(entry.line.itemId); return [entry.row.po.code, vendors.name(entry.row.po.data.vendorId), item?.code ?? '', nameOf(item), entry.line.qty, entry.inward, entry.balance,
      entry.line.rate, entry.inward * entry.line.rate, entry.balance * entry.line.rate, day(entry.row.po.data.dueDate), entry.late ? 'Yes' : 'No']; }),
  }]);

  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineChartBar} title="PO Pendency Report" count={lines.length} />
      <HeadTools>
        <Search value={search} onChange={setSearch} hint="Search by PO No., Supplier Name, SKU Code, or Item" />
        <DateInput style={{ width: 138 }} label="Delivery from" title="Delivery from" value={from} onChange={setFrom} />
        <DateInput style={{ width: 138 }} label="Delivery to" title="Delivery to" value={to} min={from || undefined} onChange={setTo} />
        <div className="ux-segments" role="group" aria-label="Timing">
          {([['all', 'All'], ['late', 'Delayed'], ['ontime', 'On time']] as const).map(([key, label]) => <button key={key} type="button" aria-pressed={timing === key} onClick={() => setTiming(key)}>{label}</button>)}
        </div>
        <Excel onClick={exportExcel} disabled={!sorted.length} />
      </HeadTools>
      <dl className="st-cards kpis">
        <Kpi label="Total results" value={found.length} foot="Matching items" icon={HiOutlineAdjustments} />
        <Kpi label="Total PO qty" value={round(sum(entry => entry.line.qty))} format={fmt} foot="Ordered quantity" icon={HiOutlineShoppingCart} />
        <Kpi label="Bal. qty" tone="hold" value={round(sum(entry => entry.balance))} format={fmt} foot="Pending receipt" icon={HiOutlineCube} />
        <Kpi label="Delayed" tone="warn" value={found.filter(entry => entry.late).length} foot="Past the delivery date" icon={HiOutlineExclamation} />
        <Kpi label="Received amt" tone="ok" value={sum(entry => entry.inward * entry.line.rate)} format={money} foot="Inwarded value" icon={HiOutlineCash} />
        <Kpi label="Pending amt" tone="warn" value={sum(entry => entry.balance * entry.line.rate)} format={money} foot="Awaiting value" icon={HiOutlineCurrencyRupee} />
      </dl>
      <ListCard loading={loading} error={error} icon={HiOutlineChartBar} count={sorted.length} total={lines.length} empty="Nothing pending" hint="Every approved PO has been received in full." foot={foot} onClear={() => { setSearch(''); setFrom(''); setTo(''); setTiming('all'); }}>
        <thead><tr>{mTh('#', 'right m-fit')}{th('po', 'PO No.')}{th('vendor', 'Supplier Name')}{th('sku', 'SKU Code')}{th('item', 'Item')}{th('qty', 'PO Qty', 'right rg-blue')}{th('inward', 'Inward Qty', 'right rg-green')}{th('balance', 'Bal. Qty', 'right rg-red')}{th('rate', 'Rate', 'right')}{th('got', 'Received Amount', 'right rg-green')}{th('left', 'Pending Amount', 'right rg-red')}{th('due', 'Ex. Delivery Date')}</tr></thead>
        <tbody>{shown.map((entry, i) => {
          const item = byId.get(entry.line.itemId); const po = entry.row.po;
          return (
            <tr key={`${po.id}-${entry.line.itemId}`} style={rowAt(i)} className="cursor-pointer" title={`Open ${po.code}`} onClick={event => { if (!inner(event)) setOpenId(po.id); }}>
              <td className="right num">{first + i + 1}</td><td className="whitespace-nowrap"><button type="button" className="m-code" onClick={() => setOpenId(po.id)}>{po.code}</button></td><td className="wrap">{vendors.name(po.data.vendorId)}</td><td className="num whitespace-nowrap"><b>{item?.code ?? '—'}</b></td><td className="wrap">{nameOf(item)}</td>
              <td className="right num rg-blue">{fmt(entry.line.qty)} <small className="st-dim">{purUom(item)}</small></td><td className="right num rg-green">{fmt(entry.inward)}</td><td className="right num rg-red"><b>{fmt(entry.balance)}</b></td><td className="right num">₹{fmt(entry.line.rate)}</td>
              <td className="right num rg-green">{money(entry.inward * entry.line.rate)}</td><td className="right num rg-red"><b>{money(entry.balance * entry.line.rate)}</b></td><td className="whitespace-nowrap">{day(po.data.dueDate)}{entry.late && <small className="cpo-due late">Delayed</small>}</td>
            </tr>
          );
        })}</tbody>
      </ListCard>
      {open && <PoWindow key={open.po.id} row={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}
