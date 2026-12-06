import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HiOutlineDownload, HiOutlinePlus, HiOutlineReply } from 'react-icons/hi';
import {
  CHALLAN_BUCKET, CHALLAN_STATUS_LABEL, CHALLAN_TYPES, CHALLAN_TYPE_LABEL, STOCK_BUCKET_LABEL, challanStatus, round,
  type ChallanData, type ChallanType, type InventoryDoc, type MasterRecord,
} from '@meltek/schema';
import { api } from '../shared/api';
import { usePermission } from '../auth/session';
import { saveWorkbook } from '../shared/xlsxWriter';
import { SearchSelect } from '../master/SearchSelect';
import { Button, Callout, Skeleton } from '../shared/primitives';
import { DocDialog, InvHero, NoAccess, QtyInput, Tag, errorText, fmt, nameOf, text, today, uomOf, useItems, useVendors, when } from './common';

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
      if (grn.data.type === 'replacement' && grn.data.challanId) sums.set(grn.data.challanId, (sums.get(grn.data.challanId) ?? 0) + grn.data.lines.reduce((sum, line) => sum + line.stockQty, 0));
    }
    return sums;
  }, [grns.data]);
  if (!canView) return <NoAccess page="Return challan" />;
  const list = challans.data ?? [];
  const vendorsOf = (challan: Challan) => [...new Set(challan.data.lines.map(line => vendors.name(line.vendorId)))].join(', ');
  const statusOf = (challan: Challan) => challanStatus(challan.data, replaced.get(challan.id) ?? 0);
  const exportExcel = () => saveWorkbook(`Meltek_return_challans_${today()}.xlsx`, [{
    name: 'Return challans',
    columns: [{ header: 'Created at', width: 20 }, { header: 'Challan no.', width: 14 }, { header: 'Type', width: 24 }, { header: 'Vendor', width: 30 },
      { header: 'Item code', width: 12 }, { header: 'Item', width: 36 }, { header: 'Qty', kind: 'number', width: 10 }, { header: 'Status', width: 18 }],
    rows: list.flatMap(challan => challan.data.lines.map(line => [when(challan.createdAt), challan.code, CHALLAN_TYPE_LABEL[challan.data.type], vendors.name(line.vendorId),
      byId.get(line.itemId)?.code ?? '', nameOf(byId.get(line.itemId)), line.qty, CHALLAN_STATUS_LABEL[statusOf(challan)]])),
  }]);

  return (
    <div className="flex flex-col gap-3.5">
      <InvHero icon={HiOutlineReply} title="Return challan" sub="Send rejected stock back to the vendor, or damaged stock to a scrap dealer. Replacements come in as a GRN against the challan." />
      <section className="ux-card">
        <div className="ux-toolbar">
          <b className="st-title">Challans <span className="num">{list.length}</span></b>
          <button type="button" className="ux-tool ux-add" onClick={exportExcel} disabled={!list.length}><HiOutlineDownload aria-hidden="true" />Export</button>
          {canCreate && CHALLAN_TYPES.map(type => (
            <Button key={type} variant={type === 'rejected' ? 'primary' : 'secondary'} onClick={() => setCreating(type)}>
              <HiOutlinePlus className="mr-1.5 h-4 w-4" aria-hidden="true" />{type === 'rejected' ? 'Return rejected' : 'Scrap damaged'}
            </Button>
          ))}
        </div>
        {challans.isLoading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : (
          <div className="overflow-x-auto">
            <table className="ux-table st-table">
              <thead><tr><th>Created</th><th>Challan no.</th><th>Type</th><th>Vendor</th><th className="r">Items</th><th className="r">Qty</th><th>Status</th><th>By</th></tr></thead>
              <tbody>
                {list.map(challan => {
                  const status = statusOf(challan);
                  return (
                    <tr key={challan.id} onClick={() => setOpen(challan)}>
                      <td className="st-dim">{when(challan.createdAt)}</td>
                      <td className="num"><b>{challan.code}</b></td>
                      <td>{CHALLAN_TYPE_LABEL[challan.data.type]}</td>
                      <td>{vendorsOf(challan)}</td>
                      <td className="r num">{challan.data.lines.length}</td>
                      <td className="r num">{fmt(round(challan.data.lines.reduce((sum, line) => sum + line.qty, 0)))}</td>
                      <td><Tag tone={status}>{CHALLAN_STATUS_LABEL[status]}</Tag></td>
                      <td className="st-dim">{challan.createdBy}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {list.length === 0 && <p className="st-empty">No return challans yet.</p>}
          </div>
        )}
      </section>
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
