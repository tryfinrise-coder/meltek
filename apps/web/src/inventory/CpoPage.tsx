import { Fragment, useMemo, useState } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { HiOutlineCurrencyRupee, HiOutlineDocumentDuplicate, HiOutlineShoppingCart, HiOutlineViewGrid, HiOutlineChevronDown, HiOutlineChevronRight, HiOutlineDocumentAdd, HiOutlineDownload, HiOutlinePencil, HiOutlinePlus, HiOutlineSearch, HiOutlineTrash } from 'react-icons/hi';
import {
  CPO_TYPES, CPO_TYPE_LABEL, SALES_CATEGORIES, masterRefLabel,
  type CpoData, type CpoDoc, type CpoDto, type CpoType, type MasterFile,
} from '@meltek/schema';
import { api } from '../shared/api';
import { usePermission } from '../auth/session';
import { saveWorkbook } from '../shared/xlsxWriter';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { SearchSelect } from '../master/SearchSelect';
import { AttachmentPreview, FileField, FileIcons, type Gallery } from '../master/Attachment';
import { Button, Callout, Skeleton } from '../shared/primitives';
import { DocDialog, HeadTools, InvHero, Kpi, NoAccess, Tag, day, errorText, money, text, today, when } from './common';

type Line = { itemId: string; rate: string; salesCategory: string; fiPerUnit: string; gstPercent: string; schQty: string; lastDelDate: string; batchQtyTotal: string };
type Release = { roNo: string; files?: MasterFile[]; lines: Line[] };
type Form = {
  type: CpoType; customerId: string; enquiryNo: string; poNo: string; value: string; poDate: string; rcValidity: string;
  pbgNo: string; pbgAmount: string; warrantyMonths: string; ldConditions: string; poFiles?: MasterFile[]; tsFiles?: MasterFile[];
  remarks: string; lines: Line[]; releases: Release[];
};

const blankLine = (): Line => ({ itemId: '', rate: '', salesCategory: 'LT', fiPerUnit: '', gstPercent: '', schQty: '', lastDelDate: '', batchQtyTotal: '' });
const str = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value));
const numOrNull = (value: string) => (value.trim() === '' ? null : Number(value));

function formOf(data: CpoData | null, type: CpoType = 'single'): Form {
  if (!data) {
    return { type, customerId: '', enquiryNo: '', poNo: '', value: '', poDate: '', rcValidity: '', pbgNo: '', pbgAmount: '', warrantyMonths: '', ldConditions: '', remarks: '', lines: [blankLine()], releases: [] };
  }
  return {
    type: data.type, customerId: data.customerId, enquiryNo: data.enquiryNo, poNo: data.poNo, value: str(data.value), poDate: data.poDate,
    rcValidity: data.rcValidity ?? '', pbgNo: data.pbgNo, pbgAmount: data.pbgAmount, warrantyMonths: str(data.warrantyMonths),
    ldConditions: data.ldConditions ?? '', poFiles: data.poFiles, tsFiles: data.tsFiles, remarks: data.remarks ?? '',
    lines: data.lines.map(row => ({
      itemId: row.itemId, rate: str(row.rate), salesCategory: row.salesCategory, fiPerUnit: str(row.fiPerUnit), gstPercent: str(row.gstPercent),
      schQty: str(row.schQty), lastDelDate: row.lastDelDate ?? '', batchQtyTotal: str(row.batchQtyTotal),
    })),
    releases: (data.releases ?? []).map(ro => ({
      roNo: ro.roNo, files: ro.files,
      lines: (ro.lines ?? []).map(item => ({ ...blankLine(), itemId: item.itemId, rate: str(item.rate), fiPerUnit: str(item.fiPerUnit), gstPercent: str(item.gstPercent), schQty: str(item.schQty), lastDelDate: item.lastDelDate, batchQtyTotal: str(item.batchQtyTotal) })),
    })),
  };
}

function dtoOf(form: Form): CpoDto {
  const rc = form.type === 'rc';
  return {
    type: form.type, customerId: form.customerId, enquiryNo: form.enquiryNo, poNo: form.poNo, value: Number(form.value), poDate: form.poDate,
    rcValidity: rc ? form.rcValidity || null : null, pbgNo: form.pbgNo, pbgAmount: form.pbgAmount, warrantyMonths: Number(form.warrantyMonths),
    ldConditions: form.ldConditions || null, poFiles: form.poFiles, tsFiles: form.tsFiles, remarks: form.remarks || null,
    lines: form.lines.map(row => ({
      itemId: row.itemId, rate: Number(row.rate), salesCategory: row.salesCategory as CpoDto['lines'][number]['salesCategory'],
      ...(rc ? {} : { fiPerUnit: numOrNull(row.fiPerUnit), gstPercent: numOrNull(row.gstPercent), schQty: numOrNull(row.schQty), lastDelDate: row.lastDelDate || null, batchQtyTotal: numOrNull(row.batchQtyTotal) }),
    })),
    releases: rc ? form.releases.map(ro => ({
      roNo: ro.roNo, files: ro.files,
      lines: ro.lines.map(item => ({ itemId: item.itemId, rate: Number(item.rate), fiPerUnit: Number(item.fiPerUnit), gstPercent: Number(item.gstPercent), schQty: Number(item.schQty), lastDelDate: item.lastDelDate, batchQtyTotal: Number(item.batchQtyTotal) })),
    })) : [],
  };
}

/** Customer Order → CPO Registration, as in the old system: the list with its totals, and the add/edit form. */
export function CpoPage() {
  const canView = usePermission('cpo.view');
  const canCreate = usePermission('cpo.create');
  const canEdit = usePermission('cpo.edit');
  const canDelete = usePermission('cpo.delete');
  const qc = useQueryClient();
  const cpos = useQuery({ queryKey: ['cpo'], queryFn: api.cpos, enabled: canView });
  const customers = useQuery({ queryKey: ['master', 'customer'], queryFn: () => api.listMaster('customer'), enabled: canView });
  const customerName = useMemo(() => {
    const byId = new Map((customers.data ?? []).map(record => [record.id, text(record.data.name)]));
    return (id: string) => byId.get(id) ?? '—';
  }, [customers.data]);
  const [search, setSearch] = useState('');
  const [type, setType] = useState<CpoType | ''>('');
  const [open, setOpen] = useState<string | null>(null);
  // Item names are needed only inside an opened order, so they load then.
  const items = useQueries({ queries: (['fg', 'sfg'] as const).map(kind => ({ queryKey: ['master', kind], queryFn: () => api.listMaster(kind), enabled: canView && Boolean(open) })) });
  const itemLabel = (id: string) => { const record = items.flatMap(query => query.data ?? []).find(found => found.id === id); return record ? masterRefLabel(record) : items.some(query => query.isLoading) ? 'Loading…' : 'Item no longer exists'; };
  const [editing, setEditing] = useState<CpoDoc | 'new' | null>(null);
  const [deleting, setDeleting] = useState<CpoDoc | null>(null);
  const [gallery, setGallery] = useState<Gallery | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteCpo(id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cpo'] }); setDeleting(null); },
  });
  if (!canView) return <NoAccess page="CPO Registration" />;

  const list = cpos.data ?? [];
  const needle = search.trim().toLowerCase();
  const shown = list.filter(cpo => (!type || cpo.data.type === type) && (!needle || `${cpo.code} ${cpo.data.poNo} ${customerName(cpo.data.customerId)}`.toLowerCase().includes(needle)));
  const count = (kind: CpoType) => list.filter(cpo => cpo.data.type === kind).length;
  const total = list.reduce((sum, cpo) => sum + cpo.data.value, 0);

  const exportExcel = () => saveWorkbook(`Meltek_customer_orders_${today()}.xlsx`, [{
    name: 'Customer orders',
    columns: [{ header: 'S. No.', kind: 'number', width: 7 }, { header: 'Created At', width: 20 }, { header: 'Updated At', width: 20 }, { header: 'POR No.', width: 12 },
      { header: 'Customer Name', width: 36 }, { header: 'PO Type', width: 16 }, { header: 'PO/RC No.', width: 22 }, { header: 'PO Date', width: 14 },
      { header: 'PO/RC Value', kind: 'number', width: 14 }, { header: 'Remarks', width: 30 }, { header: 'Created By', width: 26 }],
    rows: shown.map((cpo, i) => [i + 1, when(cpo.createdAt), when(cpo.updatedAt), cpo.code, customerName(cpo.data.customerId), CPO_TYPE_LABEL[cpo.data.type],
      cpo.data.poNo, day(cpo.data.poDate), cpo.data.value, cpo.data.remarks ?? '', cpo.createdBy ?? '']),
  }]);

  return (
    <div className="flex flex-col gap-2">
      <InvHero icon={HiOutlineDocumentAdd} title="List of Customer Orders" />
      <dl className="st-cards kpis">
        <Kpi label="Total orders" value={list.length} foot="All customer POs" icon={HiOutlineShoppingCart} />
        <Kpi label="Single PO" tone="ok" value={count('single')} foot="Individual orders" icon={HiOutlineDocumentAdd} />
        <Kpi label="RC-PO" tone="info" value={count('rc')} foot="Rate contract orders" icon={HiOutlineDocumentDuplicate} />
        <Kpi label="Scatter PO" tone="hold" value={count('scatter')} foot="Scatter orders" icon={HiOutlineViewGrid} />
        <Kpi label="Total value" tone="warn" value={total} format={money} foot="Total order value" icon={HiOutlineCurrencyRupee} />
      </dl>
      <section className="ux-card">
        <HeadTools>
          <label className="ux-search">
            <HiOutlineSearch aria-hidden="true" />
            <input type="search" placeholder="Search by POR No., PO No. or Customer Name" value={search} aria-label="Search customer orders" onChange={event => setSearch(event.target.value)} />
          </label>
          <div className="uz-section" role="tablist" aria-label="PO type">
            <button type="button" role="tab" aria-selected={type === ''} onClick={() => setType('')}>All<span>{list.length}</span></button>
            {CPO_TYPES.map(kind => <button key={kind} type="button" role="tab" aria-selected={type === kind} onClick={() => setType(kind)}>{CPO_TYPE_LABEL[kind].replace('Rate Contract PO', 'RC PO')}<span>{count(kind)}</span></button>)}
          </div>
          <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!shown.length}><HiOutlineDownload aria-hidden="true" /></button>
          {canCreate && <Button variant="primary" onClick={() => setEditing('new')}><HiOutlinePlus className="mr-1.5 h-4 w-4" aria-hidden="true" />Customer Order</Button>}
        </HeadTools>
        {cpos.isLoading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : (
          <div className="overflow-x-auto">
            <table className="ux-table st-table cpo-dense">
              <thead><tr>
                <th aria-label="Details" /><th className="r">S. No.</th><th>POR No.</th><th>Customer Name</th><th>PO Type</th><th>PO/RC No.</th>
                <th>PO Date</th><th className="r">PO/RC Value</th><th className="r">Items</th><th>PO/RC Link/File</th><th>Remarks</th><th>Created</th><th>Updated At</th><th>Action</th>
              </tr></thead>
              <tbody>
                {shown.map((cpo, i) => {
                  const files = [...(cpo.data.poFiles ?? []), ...(cpo.data.tsFiles ?? [])];
                  return (
                    <Fragment key={cpo.id}>
                    <tr className={open === cpo.id ? 'cpo-open' : undefined}>
                      <td><button type="button" className="st-icon" aria-expanded={open === cpo.id} aria-label={`Items of ${cpo.code}`} title="Show items" onClick={() => setOpen(open === cpo.id ? null : cpo.id)}>
                        {open === cpo.id ? <HiOutlineChevronDown aria-hidden="true" /> : <HiOutlineChevronRight aria-hidden="true" />}</button></td>
                      <td className="r num">{i + 1}</td>
                      <td className="num whitespace-nowrap"><b>{cpo.code}</b></td>
                      <td className="wrap">{customerName(cpo.data.customerId)}</td>
                      <td className="whitespace-nowrap"><Tag tone={cpo.data.type === 'single' ? 'approved' : cpo.data.type === 'rc' ? 'pending' : 'partial'}>{CPO_TYPE_LABEL[cpo.data.type].replace('Rate Contract PO', 'RC PO')}</Tag></td>
                      <td className="whitespace-nowrap">{cpo.data.poNo}</td>
                      <td className="st-dim whitespace-nowrap">{day(cpo.data.poDate)}</td>
                      <td className="r num whitespace-nowrap"><b>{money(cpo.data.value)}</b></td>
                      <td className="r num">{cpo.data.lines.length}{cpo.data.type === 'rc' && <small className="st-dim"> · {(cpo.data.releases ?? []).length} RO</small>}</td>
                      <td>{files.length ? <FileIcons files={files} onOpen={setGallery} /> : '—'}</td>
                      <td className="st-dim wrap">{cpo.data.remarks || '—'}</td>
                      <td className="st-dim">{when(cpo.createdAt)}<small className="block">{cpo.createdBy}</small></td>
                      <td className="st-dim">{when(cpo.updatedAt)}</td>
                      <td>
                        <span className="flex gap-1">
                          {canEdit && <button type="button" className="st-icon" aria-label={`Edit ${cpo.code}`} title="Edit" onClick={() => setEditing(cpo)}><HiOutlinePencil aria-hidden="true" /></button>}
                          {canDelete && <button type="button" className="st-icon" aria-label={`Delete ${cpo.code}`} title="Delete" onClick={() => setDeleting(cpo)}><HiOutlineTrash aria-hidden="true" /></button>}
                        </span>
                      </td>
                    </tr>
                    {open === cpo.id && <tr className="cpo-detail"><td colSpan={14}><CpoDetail data={cpo.data} itemLabel={itemLabel} /></td></tr>}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            {shown.length === 0 && (
              <div className="st-empty cpo-empty">
                <HiOutlineShoppingCart aria-hidden="true" />
                <b>{list.length ? 'No order matches that search or type.' : 'No customer orders yet'}</b>
                {!list.length && <span>Register the first customer PO to start tracking its pendency and production.</span>}
                {!list.length && canCreate && <Button variant="primary" onClick={() => setEditing('new')}><HiOutlinePlus className="mr-1.5 h-4 w-4" aria-hidden="true" />Customer Order</Button>}
              </div>
            )}
          </div>
        )}
      </section>
      {editing && <CpoForm existing={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog open={Boolean(deleting)} onClose={() => { setDeleting(null); remove.reset(); }} title={`Delete ${deleting?.code ?? ''}?`} confirmLabel="Delete order"
        busy={remove.isPending} error={remove.error ? errorText(remove.error) : undefined} onConfirm={() => deleting && remove.mutate(deleting.id)}>
        <p>The customer order <strong>{deleting?.code}</strong> ({deleting ? customerName(deleting.data.customerId) : ''}) will be deleted. This cannot be undone.</p>
      </ConfirmDialog>
      <AttachmentPreview gallery={gallery} onClose={() => setGallery(null)} />
    </div>
  );
}

/** What is inside one order, shown under its row: the order facts, its items and, for a rate contract, its release orders. */
function CpoDetail({ data, itemLabel }: { data: CpoData; itemLabel: (id: string) => string }) {
  const rc = data.type === 'rc';
  const fact = (label: string, value: string | number | null | undefined) => <div><dt>{label}</dt><dd>{value === null || value === undefined || value === '' ? '—' : value}</dd></div>;
  return (
    <div className="flex flex-col gap-3">
      <dl className="cpo-facts">
        {fact('Enquiry Reg. No', data.enquiryNo)}{rc && fact('RC Validity', day(data.rcValidity ?? null))}{fact('PBG No.', data.pbgNo)}{fact('PBG/Security Amt', data.pbgAmount)}
        {fact('Warranty', `${data.warrantyMonths} months`)}{fact('LD Conditions', data.ldConditions)}
      </dl>
      <table className="ux-table st-table cpo-dense cpo-inner">
        <thead><tr><th>Item</th><th>Sales Category</th><th className="r">Rate/Unit</th>{!rc && <><th className="r">F&amp;I/Unit</th><th className="r">GST (%)</th><th className="r">Sch. Qty</th><th>Last Del. Date</th><th className="r">Batch Qty Total</th></>}</tr></thead>
        <tbody>{data.lines.map(row => (
          <tr key={row.itemId}><td className="wrap">{itemLabel(row.itemId)}</td><td>{row.salesCategory}</td><td className="r num">{money(row.rate)}</td>
            {!rc && <><td className="r num">{row.fiPerUnit ?? '—'}</td><td className="r num">{row.gstPercent ?? '—'}</td><td className="r num"><b>{row.schQty ?? '—'}</b></td><td>{day(row.lastDelDate ?? null)}</td><td className="r num">{row.batchQtyTotal ?? '—'}</td></>}</tr>
        ))}</tbody>
      </table>
      {rc && (data.releases ?? []).length > 0 && (
        <table className="ux-table st-table cpo-dense cpo-inner">
          <thead><tr><th>RO No.</th><th>Item</th><th className="r">Rate/Unit</th><th className="r">F&amp;I/Unit</th><th className="r">GST (%)</th><th className="r">Sch. Qty</th><th>Last Del. Date</th><th className="r">Batch Qty Total</th></tr></thead>
          <tbody>{(data.releases ?? []).flatMap(ro => ro.lines.map((item, at) => (
            <tr key={`${ro.roNo}-${item.itemId}`}>{at === 0 && <td rowSpan={ro.lines.length}><b>{ro.roNo}</b></td>}<td className="wrap">{itemLabel(item.itemId)}</td><td className="r num">{money(item.rate)}</td>
              <td className="r num">{item.fiPerUnit}</td><td className="r num">{item.gstPercent}</td><td className="r num"><b>{item.schQty}</b></td><td>{day(item.lastDelDate)}</td><td className="r num">{item.batchQtyTotal}</td></tr>
          )))}</tbody>
        </table>
      )}
      {rc && !(data.releases ?? []).length && <small className="st-dim">No release orders on this rate contract yet.</small>}
    </div>
  );
}

function CpoForm({ existing, onClose }: { existing: CpoDoc | null; onClose: () => void }) {
  const qc = useQueryClient();
  const customers = useQuery({ queryKey: ['master', 'customer'], queryFn: () => api.listMaster('customer') });
  const fg = useQuery({ queryKey: ['master', 'fg'], queryFn: () => api.listMaster('fg') });
  const sfg = useQuery({ queryKey: ['master', 'sfg'], queryFn: () => api.listMaster('sfg') });
  const customerOptions = useMemo(() => (customers.data ?? []).filter(record => record.status === 'active').map(record => ({ value: record.id, label: `${text(record.data.name)} (${record.code ?? ''})` })), [customers.data]);
  const itemOptions = useMemo(() => [...(fg.data ?? []), ...(sfg.data ?? [])].filter(record => record.status === 'active').map(record => ({ value: record.id, label: masterRefLabel(record) })), [fg.data, sfg.data]);
  const itemLabel = (id: string) => itemOptions.find(option => option.value === id)?.label ?? 'Item no longer exists';

  const [start] = useState(() => formOf(existing?.data ?? null));
  const [form, setForm] = useState<Form>(start);
  const [confirm, setConfirm] = useState<'save' | 'leave' | null>(null);
  // The release order being added (index null) or changed.
  const [release, setRelease] = useState<{ index: number | null; ro: Release } | null>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(start);
  const set = (patch: Partial<Form>) => setForm(current => ({ ...current, ...patch }));
  const setLine = (index: number, patch: Partial<Line>) => set({ lines: form.lines.map((row, i) => (i === index ? { ...row, ...patch } : row)) });
  const rc = form.type === 'rc';

  const save = useMutation({
    mutationFn: () => (existing ? api.updateCpo(existing.id, dtoOf(form)) : api.createCpo(dtoOf(form))),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cpo'] }); onClose(); },
    onSettled: () => setConfirm(null),
  });
  const tryClose = () => (dirty ? setConfirm('leave') : onClose());
  const missing = [
    !form.customerId && 'Customer Name', !form.enquiryNo.trim() && 'Enquiry Registration No', !form.poNo.trim() && (rc ? 'RC No.' : 'PO No.'),
    form.value.trim() === '' && (rc ? 'RC Value' : 'PO Basic Amount'), !form.poDate && 'PO Date', rc && !form.rcValidity && 'RC Validity',
    !form.pbgNo.trim() && 'PBG No.', !form.pbgAmount.trim() && 'PBG/Security Amt', form.warrantyMonths.trim() === '' && 'Warranty Period',
    form.lines.some(row => !row.itemId || row.rate === '' || (!rc && (row.fiPerUnit === '' || row.gstPercent === '' || row.schQty === '' || !row.lastDelDate || row.batchQtyTotal === ''))) && 'every item column',
  ].filter(Boolean) as string[];
  const field = (label: string, key: keyof Form, props: { type?: string; placeholder?: string; required?: boolean } = {}) => (
    <label className="ux-field"><span>{label}{props.required !== false && <em className="text-[var(--brand)]"> *</em>}</span>
      <input className="st-in" type={props.type ?? 'text'} placeholder={props.placeholder} value={form[key] as string} maxLength={props.type ? undefined : 80}
        onChange={event => set({ [key]: event.target.value } as Partial<Form>)} /></label>
  );

  return (
    <DocDialog icon={HiOutlineDocumentAdd} title={existing ? `Edit Customer Order ${existing.code}` : 'Add Customer Order'} sub={existing ? `POR No. ${existing.code}` : undefined} onClose={tryClose}>
      <div className="uz-section" role="tablist" aria-label="Type of PO">
        {CPO_TYPES.map(type => <button key={type} type="button" role="tab" aria-selected={form.type === type} onClick={() => set({ type })}>{CPO_TYPE_LABEL[type]}</button>)}
      </div>
      <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
        <label className="ux-field"><span>POR No.</span><input className="st-in" value={existing?.code ?? 'Given on save'} disabled /></label>
        <div className="ux-field" style={{ gridColumn: 'span 2' }}><span>Customer Name<em className="text-[var(--brand)]"> *</em></span>
          <SearchSelect label="Customer Name" value={form.customerId} options={customerOptions} onChange={customerId => set({ customerId })} /></div>
        {field('Enquiry Registration No', 'enquiryNo')}
        <label className="ux-field"><span>Type of PO</span><input className="st-in" value={CPO_TYPE_LABEL[form.type]} disabled /></label>
        {field(rc ? 'RC No.' : 'PO No.', 'poNo')}
        {field(rc ? 'RC Value' : 'PO Basic Amount', 'value', { type: 'number' })}
        {field('PO Date', 'poDate', { type: 'date' })}
        {rc && field('RC Validity', 'rcValidity', { type: 'date' })}
        {field('PBG No.', 'pbgNo')}
        {field('PBG/Security Amt', 'pbgAmount')}
        {field('Warranty Period (Months)', 'warrantyMonths', { type: 'number', placeholder: 'e.g. 12' })}
        {field('LD Conditions', 'ldConditions', { required: false })}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="ux-field"><span>Link PO Copy</span><FileField value={form.poFiles} onChange={poFiles => set({ poFiles })} /></div>
        <div className="ux-field"><span>Link to TS, DRG and GTP</span><FileField value={form.tsFiles} onChange={tsFiles => set({ tsFiles })} /></div>
      </div>
      <label className="ux-field"><span>Remarks</span><textarea className="st-in" rows={2} maxLength={1000} value={form.remarks} onChange={event => set({ remarks: event.target.value })} /></label>

      <h4 className="m-section-title">{form.lines.length} Items</h4>
      <div className="ux-card overflow-x-auto">
        <table className="ux-table st-table st-lines">
          <thead><tr>
            <th style={{ minWidth: 260 }}>Item Name *</th><th>Rate/Unit *</th><th>Sales Category *</th>
            {!rc && <><th>F&amp;I/Unit *</th><th>GST (%) *</th><th>Sch. Qty *</th><th>Last Del. Date *</th><th>Batch Qty Total *</th></>}
            <th aria-label="Remove" />
          </tr></thead>
          <tbody>
            {form.lines.map((row, index) => {
              const cell = (key: keyof Line, label: string, type = 'number') => (
                <td><input className="st-in num" type={type} min={0} step="any" aria-label={`${label}, row ${index + 1}`} value={row[key]} onChange={event => setLine(index, { [key]: event.target.value })} /></td>
              );
              return (
                <tr key={index}>
                  <td><SearchSelect label={`Item, row ${index + 1}`} value={row.itemId}
                    options={itemOptions.filter(option => option.value === row.itemId || !form.lines.some(other => other.itemId === option.value))}
                    onChange={itemId => setLine(index, { itemId })} /></td>
                  {cell('rate', 'Rate per unit')}
                  <td><select className="st-in" aria-label={`Sales category, row ${index + 1}`} value={row.salesCategory} onChange={event => setLine(index, { salesCategory: event.target.value })}>
                    {SALES_CATEGORIES.map(category => <option key={category}>{category}</option>)}
                  </select></td>
                  {!rc && <>{cell('fiPerUnit', 'F&I per unit')}{cell('gstPercent', 'GST %')}{cell('schQty', 'Schedule qty')}{cell('lastDelDate', 'Last delivery date', 'date')}{cell('batchQtyTotal', 'Batch qty total')}</>}
                  <td>{form.lines.length > 1 && <button type="button" className="st-icon" aria-label={`Remove row ${index + 1}`} onClick={() => set({ lines: form.lines.filter((_, i) => i !== index) })}><HiOutlineTrash aria-hidden="true" /></button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex gap-2">
        <Button variant="secondary" onClick={() => set({ lines: [...form.lines, blankLine()] })}><HiOutlinePlus className="mr-1.5 h-4 w-4" aria-hidden="true" />Add Item</Button>
        {rc && <Button variant="secondary" onClick={() => setRelease({ index: null, ro: { roNo: '', lines: [] } })}><HiOutlinePlus className="mr-1.5 h-4 w-4" aria-hidden="true" />Release Order</Button>}
      </div>

      {rc && form.releases.length > 0 && (
        <div className="ux-card overflow-x-auto">
          <table className="ux-table st-table">
            <thead><tr><th>RO No.</th><th>RO Copy</th><th>Item</th><th className="r">Sch. Qty</th><th>Last Del. Date</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {form.releases.flatMap((ro, index) => ro.lines.map((item, at) => (
                <tr key={`${index}-${item.itemId}`}>
                  {at === 0 && <td rowSpan={ro.lines.length}><b>{ro.roNo}</b></td>}
                  {at === 0 && <td rowSpan={ro.lines.length}>{ro.files?.length ? ro.files.map(file => file.name).join(', ') : '—'}</td>}
                  <td>{itemLabel(item.itemId)}</td>
                  <td className="r num">{item.schQty}</td>
                  <td className="whitespace-nowrap">{day(item.lastDelDate || null)}</td>
                  {at === 0 && (
                    <td rowSpan={ro.lines.length}><span className="flex gap-1">
                      <button type="button" className="st-icon" aria-label={`Edit release order ${ro.roNo}`} onClick={() => setRelease({ index, ro })}><HiOutlinePencil aria-hidden="true" /></button>
                      <button type="button" className="st-icon" aria-label={`Remove release order ${ro.roNo}`} onClick={() => set({ releases: form.releases.filter((_, i) => i !== index) })}><HiOutlineTrash aria-hidden="true" /></button>
                    </span></td>
                  )}
                </tr>
              )))}
            </tbody>
          </table>
        </div>
      )}
      {release && (() => {
        const ro = release.ro;
        const setRo = (patch: Partial<Release>) => setRelease({ ...release, ro: { ...ro, ...patch } });
        const setItem = (itemId: string, patch: Partial<Line>) => setRo({ lines: ro.lines.map(item => (item.itemId === itemId ? { ...item, ...patch } : item)) });
        const toggle = (row: Line, on: boolean) => setRo({ lines: on ? [...ro.lines, { ...blankLine(), itemId: row.itemId, rate: row.rate }] : ro.lines.filter(item => item.itemId !== row.itemId) });
        const complete = ro.roNo.trim() && ro.lines.length > 0 && ro.lines.every(item => item.rate !== '' && item.fiPerUnit !== '' && item.gstPercent !== '' && item.schQty !== '' && item.lastDelDate && item.batchQtyTotal !== '');
        const taken = form.releases.some((other, i) => i !== release.index && other.roNo.trim().toLowerCase() === ro.roNo.trim().toLowerCase());
        return (
          <section className="ux-card p-4 flex flex-col gap-3" aria-label="Release Order">
            <h4 className="m-section-title">{release.index === null ? 'Add Release Order' : `Edit Release Order ${ro.roNo}`}</h4>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="ux-field"><span>RO No.<em className="text-[var(--brand)]"> *</em></span><input className="st-in" maxLength={80} value={ro.roNo} onChange={event => setRo({ roNo: event.target.value })} /></label>
              <div className="ux-field"><span>RO Copy</span><FileField value={ro.files} onChange={files => setRo({ files })} /></div>
            </div>
            <fieldset className="ux-field"><span>Select Items<em className="text-[var(--brand)]"> *</em></span>
              <span className="flex flex-wrap gap-x-5 gap-y-1">
                {form.lines.filter(row => row.itemId).map(row => (
                  <label key={row.itemId} className="flex items-center gap-2">
                    <input type="checkbox" checked={ro.lines.some(item => item.itemId === row.itemId)} onChange={event => toggle(row, event.target.checked)} />
                    {itemLabel(row.itemId)}
                  </label>
                ))}
              </span>
              {!form.lines.some(row => row.itemId) && <small className="st-dim">Choose the items of the rate contract first.</small>}
            </fieldset>
            {ro.lines.length > 0 && (
              <div className="ux-card overflow-x-auto">
                <table className="ux-table st-table st-lines">
                  <thead><tr><th style={{ minWidth: 220 }}>Item Code &amp; Name</th><th>Rate/Unit *</th><th>F&amp;I/Unit *</th><th>GST (%) *</th><th>Sch. Qty *</th><th>Last Del. Date *</th><th>Batch Qty Total *</th></tr></thead>
                  <tbody>
                    {ro.lines.map(item => {
                      const cell = (key: keyof Line, label: string, type = 'number') => (
                        <td><input className="st-in num" type={type} min={0} step="any" aria-label={`${label}, ${itemLabel(item.itemId)}`} value={item[key]} onChange={event => setItem(item.itemId, { [key]: event.target.value })} /></td>
                      );
                      return (
                        <tr key={item.itemId}>
                          <td>{itemLabel(item.itemId)}</td>
                          {cell('rate', 'RO rate per unit')}{cell('fiPerUnit', 'RO F&I per unit')}{cell('gstPercent', 'RO GST %')}{cell('schQty', 'RO schedule qty')}{cell('lastDelDate', 'RO last delivery date', 'date')}{cell('batchQtyTotal', 'RO batch qty total')}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {taken && <small className="st-dim">That RO No. is already on this rate contract.</small>}
            <div className="st-actions">
              <Button variant="ghost" onClick={() => setRelease(null)}>Cancel</Button>
              <Button variant="primary" disabled={!complete || taken} onClick={() => {
                const saved = { ...ro, roNo: ro.roNo.trim() };
                set({ releases: release.index === null ? [...form.releases, saved] : form.releases.map((other, i) => (i === release.index ? saved : other)) });
                setRelease(null);
              }}>Submit RO</Button>
            </div>
          </section>
        );
      })()}

      {missing.length > 0 && <small className="st-dim">Still to fill in: {missing.join(', ')}.</small>}
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}
      <div className="st-actions">
        <Button variant="ghost" onClick={tryClose}>Close</Button>
        <Button variant="primary" disabled={missing.length > 0 || save.isPending} onClick={() => setConfirm('save')}>{save.isPending ? 'Saving…' : 'Submit'}</Button>
      </div>
      <ConfirmDialog open={confirm === 'save'} onClose={() => setConfirm(null)} tone="primary" confirmLabel={existing ? 'Save changes' : 'Save order'} busy={save.isPending}
        title={existing ? `Save changes to ${existing.code}?` : 'Save this customer order?'} onConfirm={() => save.mutate()}>
        <p>{CPO_TYPE_LABEL[form.type]} for <strong>{customerOptions.find(option => option.value === form.customerId)?.label}</strong>, {form.lines.length} item{form.lines.length === 1 ? '' : 's'}.</p>
      </ConfirmDialog>
      <ConfirmDialog open={confirm === 'leave'} onClose={() => setConfirm(null)} title="Discard your changes?" confirmLabel="Discard" onConfirm={() => { setConfirm(null); onClose(); }}>
        <p>What you entered in this order has not been saved.</p>
      </ConfirmDialog>
    </DocDialog>
  );
}
