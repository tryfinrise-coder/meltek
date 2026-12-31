import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HiOutlineAdjustments, HiOutlineCheckCircle, HiOutlineClock, HiOutlinePlus, HiOutlinePrinter, HiOutlineReply, HiOutlineTrash } from 'react-icons/hi';
import {
  CHALLAN_BUCKET, CHALLAN_STATUS_LABEL, CHALLAN_TYPES, CHALLAN_TYPE_LABEL, STOCK_BUCKET_LABEL, challanStatus, round,
  type ChallanData, type ChallanStatus, type ChallanType, type InventoryDoc, type MasterRecord,
} from '@meltek/schema';
import { api } from '../shared/api';
import { usePermission } from '../auth/session';
import { saveWorkbook } from '../shared/xlsxWriter';
import { SearchSelect } from '../master/SearchSelect';
import { Button, Callout } from '../shared/primitives';
import { useKept } from '../shared/useKept';
import { Excel, ListCard, PrintCell, Search, has, inner, row as rowAt, usePages } from './List';
import { ReturnChallanSheet } from './Sheets';
import { DocDialog, HeadTools, InvHero, Kpi, ReconTabs, NoAccess, QtyInput, Tag, errorText, fmt, mTh, nameOf, stampLines, text, today, uomOf, useItems, useSort, useVendors, when } from './common';

type Challan = InventoryDoc<ChallanData>;

/** Return challan: rejected goods back to the vendor, damaged goods to a scrap dealer. */
export function ReturnsPage() {
  const canView = usePermission('returns.view');
  const canCreate = usePermission('returns.create');
  const challans = useQuery({ queryKey: ['inventory', 'challan'], queryFn: api.challans, enabled: canView });
  const canSeeGrns = usePermission('inward.view');
  const grns = useQuery({ queryKey: ['inventory', 'grn'], queryFn: api.grns, enabled: canView && canSeeGrns });
  const vendors = useVendors();
  const { byId } = useItems();
  const [creating, setCreating] = useState<ChallanType | null>(null);
  const [open, setOpen] = useState<Challan | null>(null);
  // Replacement GRNs bring goods back against a challan.
  const replaced = useMemo(() => {
    const sums = new Map<string, number>();
    for (const grn of grns.data ?? []) {
      if (grn.data.type === 'replacement' && grn.data.challanId && !grn.data.cancelled) sums.set(grn.data.challanId, (sums.get(grn.data.challanId) ?? 0) + grn.data.lines.reduce((sum, line) => sum + line.stockQty, 0));
    }
    return sums;
  }, [grns.data]);
  const [search, setSearch] = useKept('search', '');
  const [status, setStatus] = useKept<ChallanStatus | ''>('status', '');
  const [printing, setPrinting] = useState<{ challan: Challan; vendorId: string | null } | null>(null);
  const list = challans.data ?? [];
  const vendorsOf = (challan: Challan) => [...new Set(challan.data.lines.map(line => vendors.name(line.vendorId)))].join(', ');
  const statusOf = (challan: Challan) => challanStatus(challan.data, replaced.get(challan.id) ?? 0);
  const qtyOf = (challan: Challan) => round(challan.data.lines.reduce((sum, line) => sum + line.qty, 0));
  const vendorIds = (challan: Challan) => [...new Set(challan.data.lines.map(line => line.vendorId))];
  // With several vendors the challan opens first, to choose whose copy to print.
  const print = (challan: Challan) => { const ids = vendorIds(challan); if (ids.length === 1) setPrinting({ challan, vendorId: ids[0]! }); else setOpen(challan); };
  const found = list.filter(challan => (!status || statusOf(challan) === status) && has(search, challan.code, vendorsOf(challan), challan.data.lines.map(line => `${byId.get(line.itemId)?.code} ${nameOf(byId.get(line.itemId))}`).join(' ')));
  const { sorted, th } = useSort(found, { at: challan => challan.createdAt, code: challan => challan.code, type: challan => CHALLAN_TYPE_LABEL[challan.data.type], vendor: vendorsOf, items: challan => challan.data.lines.length, qty: qtyOf, status: challan => CHALLAN_STATUS_LABEL[statusOf(challan)] });
  const { shown, first, foot } = usePages(sorted);
  if (!canView) return <NoAccess page="Return challan" />;
  const count = (key: ChallanStatus) => list.filter(challan => statusOf(challan) === key).length;
  const exportExcel = () => saveWorkbook(`Meltek_return_challans_${today()}.xlsx`, [{
    name: 'Return challans',
    columns: [{ header: 'Created at', width: 20 }, { header: 'Challan no.', width: 14 }, { header: 'Type', width: 24 }, { header: 'Vendor', width: 30 },
      { header: 'Item code', width: 12 }, { header: 'Item', width: 36 }, { header: 'Qty', kind: 'number', width: 10 }, { header: 'Status', width: 18 }],
    rows: sorted.flatMap(challan => challan.data.lines.map(line => [when(challan.createdAt), challan.code, CHALLAN_TYPE_LABEL[challan.data.type], vendors.name(line.vendorId),
      byId.get(line.itemId)?.code ?? '', nameOf(byId.get(line.itemId)), line.qty, CHALLAN_STATUS_LABEL[statusOf(challan)]])),
  }]);

  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineReply} title="Return Challan" count={list.length}>
        {canCreate && [...CHALLAN_TYPES].reverse().map(type => (
          <button key={type} type="button" className={`m-btn ${type === 'rejected' ? 'primary' : ''}`} onClick={() => setCreating(type)}><HiOutlinePlus aria-hidden="true" />{type === 'rejected' ? 'Return rejected' : 'Scrap damaged'}</button>
        ))}
      </InvHero>
      <HeadTools>
        <ReconTabs current="returns" />
        <Search value={search} onChange={setSearch} hint="Search by Challan No., Vendor or Item" />
        <select className="st-in" style={{ width: 'auto' }} aria-label="Status" value={status} onChange={event => setStatus(event.target.value as ChallanStatus | '')}><option value="">All Statuses</option>{(Object.keys(CHALLAN_STATUS_LABEL) as ChallanStatus[]).map(key => <option key={key} value={key}>{CHALLAN_STATUS_LABEL[key]}</option>)}</select>
        <Excel onClick={exportExcel} disabled={!sorted.length} />
      </HeadTools>
      <dl className="st-cards kpis">
        <Kpi label="Pending" tone="hold" value={count('pending')} foot="Replacement not received" icon={HiOutlineClock} />
        <Kpi label="Partially replaced" value={count('partial')} foot="Some goods came back" icon={HiOutlineAdjustments} />
        <Kpi label="Replaced" tone="ok" value={count('replaced')} foot="Everything came back" icon={HiOutlineCheckCircle} />
        <Kpi label="Scrap" tone="warn" value={count('scrap')} foot="Sent to a scrap dealer" icon={HiOutlineTrash} />
      </dl>
      <ListCard loading={challans.isLoading} error={challans.error} icon={HiOutlineReply} count={sorted.length} total={list.length} empty="No return challans yet" hint="Goods rejected in IQC or counted as damaged can be sent out here." foot={foot} onClear={() => { setSearch(''); setStatus(''); }}>
        <thead><tr>{mTh('#', 'right m-fit')}{th('at', 'Created At')}{th('code', 'Challan No.')}{th('type', 'Type')}{th('vendor', 'Vendor')}{th('items', 'Items', 'right rg-blue')}{th('qty', 'Qty', 'right rg-red')}{th('status', 'Status')}{mTh('Created By')}{mTh('PDF', 'm-actions')}</tr></thead>
        <tbody>{shown.map((challan, i) => (
          <tr key={challan.id} style={rowAt(i)} className="cursor-pointer" title={`Open ${challan.code}`} onClick={event => { if (!inner(event)) setOpen(challan); }}>
            <td className="right num">{first + i + 1}</td><td className="st-dim whitespace-nowrap">{stampLines(challan.createdAt)}</td><td className="whitespace-nowrap"><button type="button" className="m-code" onClick={() => setOpen(challan)}>{challan.code}</button></td><td>{CHALLAN_TYPE_LABEL[challan.data.type]}</td><td className="wrap">{vendorsOf(challan)}</td>
            <td className="right num rg-blue">{challan.data.lines.length}</td><td className="right num rg-red"><b>{fmt(qtyOf(challan))}</b></td><td className="whitespace-nowrap"><Tag tone={statusOf(challan)}>{CHALLAN_STATUS_LABEL[statusOf(challan)]}</Tag></td><td className="st-dim wrap">{challan.createdBy}</td><PrintCell code={challan.code} onClick={() => print(challan)} />
          </tr>
        ))}</tbody>
      </ListCard>
      {printing && <ReturnChallanSheet {...printing} onClose={() => setPrinting(null)} />}
      {creating && <ChallanDialog type={creating} onClose={() => setCreating(null)} />}
      {open && (
        <DocDialog icon={HiOutlineReply} title={open.code} sub={`${CHALLAN_TYPE_LABEL[open.data.type]} · ${when(open.createdAt)} · ${open.createdBy ?? ''}`} onClose={() => setOpen(null)}>
          <div className="ux-card overflow-x-auto">
            <table className="ux-table st-table">
              <thead><tr><th>Item</th><th>Vendor</th><th className="r">Qty</th></tr></thead>
              <tbody>
                {open.data.lines.map(line => {
                  const item = byId.get(line.itemId);
                  return <tr key={line.itemId}><td><span className="st-item"><b>{nameOf(item)}</b><small>{item?.code}</small></span></td><td>{vendors.name(line.vendorId)}</td><td className="r num">{fmt(line.qty)} <small className="st-dim">{item ? uomOf(item) : ''}</small></td></tr>;
                })}
              </tbody>
            </table>
          </div>
          {open.data.note && <p className="st-dim">Remarks: {open.data.note}</p>}
          <div className="st-actions">
            <Button variant="ghost" onClick={() => setOpen(null)}>Close</Button>
            {vendorIds(open).map((id, _, ids) => <Button key={id ?? ''} variant="secondary" onClick={() => setPrinting({ challan: open, vendorId: id })}><HiOutlinePrinter className="mr-1.5 h-4 w-4" aria-hidden="true" />Print / PDF{ids.length > 1 && ` for ${vendors.name(id)}`}</Button>)}
          </div>
        </DocDialog>
      )}
    </div>
  );
}

function ChallanDialog({ type, onClose }: { type: ChallanType; onClose: () => void }) {
  const qc = useQueryClient();
  const bucket = CHALLAN_BUCKET[type];
  const stock = useQuery({ queryKey: ['stock'], queryFn: api.stock });
  const { byId } = useItems();
  const vendors = useVendors();
  const [dealer, setDealer] = useState('');
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<Record<string, { qty: string; vendorId: string }>>({});
  const held = (stock.data?.rows ?? []).filter(row => row.qty[bucket] > 0 && byId.has(row.itemId));
  const rowOf = (itemId: string) => rows[itemId] ?? { qty: '', vendorId: '' };
  const set = (itemId: string, patch: Partial<{ qty: string; vendorId: string }>) => setRows({ ...rows, [itemId]: { ...rowOf(itemId), ...patch } });
  const chosen = held.filter(row => Number(rowOf(row.itemId).qty) > 0);
  const vendorOptions = useMemo(() => vendors.list.map(vendor => ({ value: vendor.id, label: `${vendor.code ?? ''} — ${text(vendor.data.name)}` })), [vendors.list]);
  const save = useMutation({
    mutationFn: () => api.createChallan({
      type, vendorId: type === 'scrap' ? dealer : null, note: note.trim() || null,
      lines: chosen.map(row => ({ itemId: row.itemId, qty: Number(rowOf(row.itemId).qty), vendorId: type === 'rejected' ? rowOf(row.itemId).vendorId : null })),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['inventory'] }); void qc.invalidateQueries({ queryKey: ['stock'] }); onClose(); },
  });
  const over = chosen.some(row => Number(rowOf(row.itemId).qty) > row.qty[bucket]);
  const ready = chosen.length > 0 && !over && (type === 'scrap' ? !!dealer : chosen.every(row => rowOf(row.itemId).vendorId));

  return (
    <DocDialog icon={HiOutlineReply} title={`New return challan — ${CHALLAN_TYPE_LABEL[type]}`} sub={`Items holding ${STOCK_BUCKET_LABEL[bucket].toLowerCase()} stock. Enter the quantity to send.`} onClose={onClose}>
      {type === 'scrap' && <div className="ux-field max-w-md"><span>Scrap dealer</span><SearchSelect label="Scrap dealer" value={dealer} options={vendorOptions} onChange={setDealer} /></div>}
      <div className="ux-card overflow-x-auto">
        <table className="ux-table st-table st-lines">
          <thead><tr><th>Item</th><th className="r">{STOCK_BUCKET_LABEL[bucket]} now</th><th className="r">Return qty</th>{type === 'rejected' && <th>Vendor</th>}</tr></thead>
          <tbody>
            {held.map(row => {
              const item = byId.get(row.itemId) as MasterRecord;
              return (
                <tr key={row.itemId}>
                  <td><span className="st-item"><b>{nameOf(item)}</b><small>{item.code}</small></span></td>
                  <td className="r num">{fmt(row.qty[bucket])} <small className="st-dim">{uomOf(item)}</small></td>
                  <td className="r">
                    <QtyInput label="Return quantity" value={rowOf(row.itemId).qty} onChange={value => set(row.itemId, { qty: value })} />
                    {!rowOf(row.itemId).qty && <button type="button" className="st-link" onClick={() => set(row.itemId, { qty: String(row.qty[bucket]) })}>All</button>}
                  </td>
                  {type === 'rejected' && <td className="min-w-[240px]"><SearchSelect label="Vendor" value={rowOf(row.itemId).vendorId} options={vendorOptions} onChange={value => set(row.itemId, { vendorId: value })} /></td>}
                </tr>
              );
            })}
          </tbody>
        </table>
        {held.length === 0 && <p className="st-empty">{stock.isLoading ? 'Loading…' : `No item has ${STOCK_BUCKET_LABEL[bucket].toLowerCase()} stock right now.`}</p>}
      </div>
      <label className="ux-field"><span>Remarks</span><input className="st-in" value={note} maxLength={500} onChange={event => setNote(event.target.value)} /></label>
      {over && <Callout tone="warn" title="More than is held">A return quantity is above the stock held for that item.</Callout>}
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}
      <div className="st-actions">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!ready || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : `Create challan (${chosen.length} item${chosen.length === 1 ? '' : 's'})`}</Button>
      </div>
    </DocDialog>
  );
}
