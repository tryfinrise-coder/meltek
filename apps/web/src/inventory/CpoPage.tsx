import { Fragment, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { IconType } from 'react-icons';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { HiOutlinePaperClip, HiOutlineCube, HiOutlineInformationCircle, HiOutlineOfficeBuilding, HiOutlineCalendar, HiOutlineClipboardCheck, HiOutlineUserGroup, HiOutlineCurrencyRupee, HiOutlineDocumentDuplicate, HiOutlineShoppingCart, HiOutlineViewGrid, HiOutlineChevronRight, HiOutlineDocumentAdd, HiOutlineDownload, HiOutlinePencil, HiOutlinePlus, HiOutlineSearch, HiOutlineTrash, HiX } from 'react-icons/hi';
import { cpoItemKey,
  CPO_TYPES, CPO_TYPE_LABEL, SALES_CATEGORIES, masterRefLabel,
  type CpoData, type CpoDoc, type CpoDto, type CpoType, type MasterFile, type MasterRecord,
} from '@meltek/schema';
import { Tooltip } from 'flowbite-react';
import { api } from '../shared/api';
import { hue, initials } from '../shared/Avatar';
import { DateInput } from '../shared/DateInput';
import { usePermission } from '../auth/session';
import { useCompany } from '../shared/company';
import { useCompanies } from '../shared/useCompanies';
import { saveWorkbook } from '../shared/xlsxWriter';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { SearchSelect } from '../master/SearchSelect';
import { AttachmentPreview, FileField, FileIcons, type Gallery } from '../master/Attachment';
import { Button, Callout, Skeleton } from '../shared/primitives';
import { useKept } from '../shared/useKept';
import { Rise } from '../master/ImportDialog';
import { RcReport } from './RcReport';
import { HeadTools, InvHero, Kpi, NoAccess, OrderLink, Tag, day, errorText, mTh, money, stamp, text, today, stampLines } from './common';

type Line = { itemId: string; no?: number; rate: string; salesCategory: string; fiPerUnit: string; gstPercent: string; schQty: string; lastDelDate: string; batchQtyTotal: string };
type LineField = Exclude<keyof Line, 'no'>;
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
      itemId: row.itemId, no: row.no, rate: str(row.rate), salesCategory: row.salesCategory, fiPerUnit: str(row.fiPerUnit), gstPercent: str(row.gstPercent),
      schQty: str(row.schQty), lastDelDate: row.lastDelDate ?? '', batchQtyTotal: str(row.batchQtyTotal),
    })),
    releases: (data.releases ?? []).map(ro => ({
      roNo: ro.roNo, files: ro.files,
      lines: (ro.lines ?? []).map(item => ({ ...blankLine(), itemId: item.itemId, no: item.no, rate: str(item.rate), fiPerUnit: str(item.fiPerUnit), gstPercent: str(item.gstPercent), schQty: str(item.schQty), lastDelDate: item.lastDelDate, batchQtyTotal: str(item.batchQtyTotal) })),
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
      itemId: row.itemId, no: row.no, rate: Number(row.rate), salesCategory: row.salesCategory as CpoDto['lines'][number]['salesCategory'],
      ...(rc ? {} : { fiPerUnit: numOrNull(row.fiPerUnit), gstPercent: numOrNull(row.gstPercent), schQty: numOrNull(row.schQty), lastDelDate: row.lastDelDate || null, batchQtyTotal: numOrNull(row.batchQtyTotal) }),
    })),
    releases: rc ? form.releases.map(ro => ({
      roNo: ro.roNo, files: ro.files,
      lines: ro.lines.map(item => ({ itemId: item.itemId, no: item.no, rate: Number(item.rate), fiPerUnit: Number(item.fiPerUnit), gstPercent: Number(item.gstPercent), schQty: Number(item.schQty), lastDelDate: item.lastDelDate, batchQtyTotal: Number(item.batchQtyTotal) })),
    })) : [],
  };
}

/** The date with its time underneath, to keep the column narrow. */

/** Who did it, as a circle with their letters; hovering shows the name and email. */
const By = ({ email, name = email.split('@')[0]!.replace(/[._-]+/g, ' ') }: { email: string; name?: string }) => (
  <Tooltip placement="left" content={<span className="block text-left leading-tight"><b className="block">{name}</b><small>{email}</small></span>}>
    <span role="img" aria-label={`By ${name}, ${email}`} tabIndex={0} className="ux-avatar sm" style={{ '--h': hue(name) } as CSSProperties}>{initials(name)}</span>
  </Tooltip>
);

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
  const [search, setSearch] = useKept('search', '');
  const [type, setType] = useKept<CpoType | ''>('type', '');
  const [view, setView] = useKept<'orders' | 'rc'>('view', 'orders');
  const [open, setOpen] = useState<string | null>(null);
  // Item names are needed only inside an opened order and on the report, so they load then.
  const items = useQueries({ queries: (['fg', 'sfg'] as const).map(kind => ({ queryKey: ['master', kind], queryFn: () => api.listMaster(kind), enabled: canView && (Boolean(open) || view === 'rc') })) });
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
  const thisMonth = list.filter(cpo => cpo.data.poDate.slice(0, 7) === today().slice(0, 7));

  const exportExcel = () => saveWorkbook(`Meltek_customer_orders_${today()}.xlsx`, [{
    name: 'Customer orders',
    columns: [{ header: 'S. No.', kind: 'number', width: 7 }, { header: 'Created At', width: 20 }, { header: 'Updated At', width: 20 }, { header: 'POR No.', width: 12 },
      { header: 'Customer Name', width: 36 }, { header: 'PO Type', width: 16 }, { header: 'PO/RC No.', width: 22 }, { header: 'PO Date', width: 14 },
      { header: 'PO/RC Value', kind: 'number', width: 14 }, { header: 'Remarks', width: 30 }, { header: 'Created By', width: 26 }],
    rows: shown.map((cpo, i) => [i + 1, stamp(cpo.createdAt), stamp(cpo.updatedAt), cpo.code, customerName(cpo.data.customerId), CPO_TYPE_LABEL[cpo.data.type],
      cpo.data.poNo, day(cpo.data.poDate), cpo.data.value, cpo.data.remarks ?? '', cpo.createdBy ?? '']),
  }]);

  const toggle = (
    <div className="uz-section" role="tablist" aria-label="View">
      <button type="button" role="tab" aria-selected={view === 'orders'} onClick={() => setView('orders')}>All Orders</button>
      <button type="button" role="tab" aria-selected={view === 'rc'} onClick={() => setView('rc')}>RC-PO Report<span>{count('rc')}</span></button>
    </div>
  );

  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineDocumentAdd} title="List of Customer Orders" count={view === 'orders' ? list.length : undefined} />
      {view === 'rc' ? cpos.isLoading ? <Skeleton className="h-24 w-full" /> : <RcReport orders={list} toggle={toggle} customerName={customerName} itemLabel={itemLabel} onEdit={canEdit ? setEditing : undefined} /> : <><dl className="st-cards kpis">
        <Kpi label="Total orders" value={list.length} foot="All customer POs" icon={HiOutlineShoppingCart} />
        <Kpi label="Single PO" tone="ok" value={count('single')} foot="Individual orders" icon={HiOutlineDocumentAdd} />
        <Kpi label="RC-PO" tone="info" value={count('rc')} foot="Rate contract orders" icon={HiOutlineDocumentDuplicate} />
        <Kpi label="Scatter PO" tone="hold" value={count('scatter')} foot="Scatter orders" icon={HiOutlineViewGrid} />
        <Kpi label="Total value" tone="warn" value={total} format={money} foot="Total order value" icon={HiOutlineCurrencyRupee} />
        <Kpi label="This month" tone="ok" value={thisMonth.length} foot={`${money(thisMonth.reduce((sum, cpo) => sum + cpo.data.value, 0))} in value`} icon={HiOutlineCalendar} />
        <Kpi label="Customers" value={new Set(list.map(cpo => cpo.data.customerId)).size} foot="With an order" icon={HiOutlineUserGroup} />
        <Kpi label="Release orders" tone="hold" value={list.reduce((sum, cpo) => sum + (cpo.data.releases ?? []).length, 0)} foot="On rate contracts" icon={HiOutlineClipboardCheck} />
      </dl>
      <section className="master-card cpo-card">
        <HeadTools>
          {toggle}
          <label className="ux-search">
            <HiOutlineSearch aria-hidden="true" />
            <input type="search" placeholder="Search by POR No., PO No. or Customer Name" value={search} aria-label="Search customer orders" onChange={event => setSearch(event.target.value)} />
          </label>
          <div className="uz-section" role="tablist" aria-label="PO type">
            <button type="button" role="tab" aria-selected={type === ''} onClick={() => setType('')}>All<span>{list.length}</span></button>
            {CPO_TYPES.map(kind => <button key={kind} type="button" role="tab" aria-selected={type === kind} onClick={() => setType(kind)}>{CPO_TYPE_LABEL[kind].replace('Rate Contract PO', 'RC PO')}<span>{count(kind)}</span></button>)}
          </div>
          <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={exportExcel} disabled={!shown.length}><HiOutlineDownload aria-hidden="true" /></button>
          {canCreate && <button type="button" className="m-btn primary" onClick={() => setEditing('new')}><HiOutlinePlus aria-hidden="true" />Customer Order</button>}
        </HeadTools>
        {cpos.isLoading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : (
          <>
          <div className="master-scroll m-grid">
            {shown.length > 0 && <table className="m-table cpo-dense">
              <thead><tr>
                <th aria-label="Details" className="m-fit" />{mTh('S. No.', 'right m-fit')}{mTh('POR No.')}{mTh('Customer Name')}{mTh('PO Type')}{mTh('PO/RC No.')}
                {mTh('PO Date')}{mTh('PO/RC Value', 'right')}{mTh('Items', 'right')}{mTh('PO/RC Link/File')}{mTh('Remarks')}{mTh('Created')}{mTh('Updated At')}{mTh('Actions', 'right m-actions')}
              </tr></thead>
              <tbody>
                {shown.map((cpo, i) => {
                  const files = [...(cpo.data.poFiles ?? []), ...(cpo.data.tsFiles ?? [])];
                  return (
                    <Fragment key={cpo.id}>
                    <tr className={`cursor-pointer ${open === cpo.id ? 'cpo-open' : ''}`} style={{ '--i': Math.min(i, 14) } as React.CSSProperties}
                      onClick={event => {
                        // Links and buttons in the row do their own thing, and dragging over text to copy it is not a click.
                        if ((event.target as Element).closest('a, button, .m-actions') || window.getSelection()?.toString()) return;
                        setOpen(open === cpo.id ? null : cpo.id);
                      }}>
                      <td><button type="button" className="m-icon-btn cpo-toggle" aria-expanded={open === cpo.id} aria-label={`Items of ${cpo.code}`} title="Show items" onClick={() => setOpen(open === cpo.id ? null : cpo.id)}>
                        <HiOutlineChevronRight aria-hidden="true" /></button></td>
                      <td className="right num">{i + 1}</td>
                      <td className="num whitespace-nowrap"><OrderLink id={cpo.id} code={cpo.code} /></td>
                      <td className="wrap">{customerName(cpo.data.customerId)}</td>
                      <td className="whitespace-nowrap"><Tag tone={cpo.data.type === 'single' ? 'approved' : cpo.data.type === 'rc' ? 'pending' : 'partial'}>{CPO_TYPE_LABEL[cpo.data.type].replace('Rate Contract PO', 'RC PO')}</Tag></td>
                      <td className="whitespace-nowrap">{cpo.data.poNo}</td>
                      <td className="st-dim whitespace-nowrap">{day(cpo.data.poDate)}</td>
                      <td className="right num whitespace-nowrap"><b>{money(cpo.data.value)}</b></td>
                      <td className="right num">{cpo.data.lines.length}{cpo.data.type === 'rc' && <small className="st-dim"> · {(cpo.data.releases ?? []).length} RO</small>}</td>
                      <td>{files.length ? <FileIcons files={files} onOpen={setGallery} /> : '—'}</td>
                      <td className="st-dim wrap">{cpo.data.remarks || '—'}</td>
                      <td className="st-dim leading-tight"><span className="flex items-center gap-2">{cpo.createdBy && <By email={cpo.createdBy} name={cpo.createdByName} />}<span>{stampLines(cpo.createdAt)}</span></span></td>
                      <td className="st-dim leading-tight">{stampLines(cpo.updatedAt)}</td>
                      <td className="m-actions">
                        <span className="m-row-actions">
                          {canEdit && <button type="button" className="m-icon-btn" aria-label={`Edit ${cpo.code}`} title="Edit" onClick={() => setEditing(cpo)}><HiOutlinePencil aria-hidden="true" /></button>}
                          {canDelete && <button type="button" className="m-icon-btn danger" aria-label={`Delete ${cpo.code}`} title="Delete" onClick={() => setDeleting(cpo)}><HiOutlineTrash aria-hidden="true" /></button>}
                        </span>
                      </td>
                    </tr>
                    {open === cpo.id && <tr className="cpo-detail"><td colSpan={14}><CpoDetail data={cpo.data} itemLabel={itemLabel} onOpen={setGallery} /></td></tr>}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>}
            {shown.length === 0 && (
              <div className="master-empty cpo-empty">
                <span className="master-icon"><HiOutlineShoppingCart aria-hidden="true" /></span>
                <strong>{list.length ? 'Nothing matches that search or type' : 'No customer orders yet'}</strong>
                <span>{list.length ? 'Clear the search and choose All to see every order.' : 'Register the first customer PO to start tracking its pendency and production.'}</span>
                {list.length > 0 && <button type="button" className="m-btn" onClick={() => { setSearch(''); setType(''); }}>Clear filters</button>}
                {!list.length && canCreate && <button type="button" className="m-btn primary" onClick={() => setEditing('new')}><HiOutlinePlus aria-hidden="true" />Customer Order</button>}
              </div>
            )}
          </div>
          {shown.length > 0 && <div className="master-foot"><span>Showing <strong className="num">{shown.length}</strong> of <strong className="num">{list.length}</strong> orders</span><span>Value shown <strong className="num">{money(shown.reduce((sum, cpo) => sum + cpo.data.value, 0))}</strong></span></div>}
          </>
        )}
      </section></>}
      <AnimatePresence>{editing && <CpoForm key="form" existing={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}</AnimatePresence>
      <ConfirmDialog open={Boolean(deleting)} onClose={() => { setDeleting(null); remove.reset(); }} title={`Delete ${deleting?.code ?? ''}?`} confirmLabel="Delete order"
        busy={remove.isPending} error={remove.error ? errorText(remove.error) : undefined} onConfirm={() => deleting && remove.mutate(deleting.id)}>
        <p>The customer order <strong>{deleting?.code}</strong> ({deleting ? customerName(deleting.data.customerId) : ''}) will be deleted. This cannot be undone.</p>
      </ConfirmDialog>
      <AttachmentPreview gallery={gallery} onClose={() => setGallery(null)} />
    </div>
  );
}

type DetailLine = { itemId: string; rate: number; salesCategory?: string; fiPerUnit?: number | null; gstPercent?: number | null; schQty?: number | null; lastDelDate?: string | null; batchQtyTotal?: number | null };
const rupees = (value: number | null | undefined) => (value === null || value === undefined ? '—' : `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const qty = (value: number | null | undefined) => (value === null || value === undefined ? '—' : value.toLocaleString('en-IN'));

/** The items of an order or of one release order. Without `schedule` (a rate contract's own items) only rate and category are known. */
function DetailLines({ lines, itemLabel, schedule }: { lines: DetailLine[]; itemLabel: (id: string) => string; schedule: boolean }) {
  const category = lines.some(row => row.salesCategory);
  return (
    <div className="master-scroll">
      <table className="m-table cpo-inner">
        <thead><tr>{mTh('Item')}{category && mTh('Sales Category')}{mTh('Rate/Unit', 'right')}{schedule && <>{mTh('F&I/Unit', 'right')}{mTh('GST (%)', 'right')}{mTh('Sch. Qty', 'right')}{mTh('Batch Qty Total', 'right')}{mTh('Last Del. Date')}{mTh('Basic Amount', 'right')}</>}</tr></thead>
        <tbody>{lines.map((row, i) => {
          const [code, ...name] = itemLabel(row.itemId).split(' — ');
          return (
            <tr key={i}>
              <td className="wrap"><span className="cpo-item">{name.length ? <><span className="m-code">{code}</span><span>{name.join(' — ')}</span></> : code}</span></td>
              {category && <td><span className="m-chip">{row.salesCategory}</span></td>}
              <td className="right num">{rupees(row.rate)}</td>
              {schedule && <><td className="right num">{rupees(row.fiPerUnit)}</td><td className="right num">{row.gstPercent ?? '—'}</td><td className="right num"><b>{qty(row.schQty)}</b></td>
                <td className="right num">{qty(row.batchQtyTotal)}</td><td>{day(row.lastDelDate ?? null)}</td><td className="right num"><b>{rupees(row.rate * (row.schQty ?? 0))}</b></td></>}
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

/** What is inside one order, shown under its row: the order facts beside its items and, for a rate contract, its release orders. */
function CpoDetail({ data, itemLabel, onOpen }: { data: CpoData; itemLabel: (id: string) => string; onOpen: (gallery: Gallery) => void }) {
  const rc = data.type === 'rc';
  const releases = data.releases ?? [];
  const fact = (label: string, value: ReactNode) => <div><dt>{label}</dt><dd>{value || '—'}</dd></div>;
  const totals = (lines: DetailLine[]) => (
    <span className="cpo-totals"><span>Qty <b className="num">{qty(lines.reduce((sum, row) => sum + (row.schQty ?? 0), 0))}</b></span>
      <span>Basic <b className="num">{rupees(lines.reduce((sum, row) => sum + row.rate * (row.schQty ?? 0), 0))}</b></span></span>
  );
  return (
    <div className="cpo-detail-in">
      <section className="cpo-panel cpo-side">
        <header><HiOutlineInformationCircle aria-hidden="true" /><h4>Order details</h4></header>
        <dl className="cpo-facts">
          {fact('Company', data.company)}{fact('Enquiry Reg. No', data.enquiryNo)}{rc && fact('RC Validity', day(data.rcValidity ?? null))}{fact('PBG No.', data.pbgNo)}{fact('PBG/Security Amt', data.pbgAmount)}
          {fact('Warranty', `${data.warrantyMonths} months`)}{fact('LD Conditions', data.ldConditions)}
          {fact('PO Copy', data.poFiles?.length ? <FileIcons files={data.poFiles} onOpen={onOpen} /> : null)}
          {fact('TS, DRG and GTP', data.tsFiles?.length ? <FileIcons files={data.tsFiles} onOpen={onOpen} /> : null)}
        </dl>
      </section>
      <div className="cpo-main">
        <section className="cpo-panel">
          <header><HiOutlineCube aria-hidden="true" /><h4>{rc ? 'Contract items' : 'Items'}</h4><span className="m-count">{data.lines.length}</span>{!rc && totals(data.lines)}</header>
          <DetailLines lines={data.lines} itemLabel={itemLabel} schedule={!rc} />
        </section>
        {releases.map(ro => (
          <section key={ro.roNo} className="cpo-panel">
            <header><HiOutlineClipboardCheck aria-hidden="true" /><h4>Release order <span className="m-code">{ro.roNo}</span></h4>
              {ro.files?.length ? <FileIcons files={ro.files} onOpen={onOpen} /> : null}{totals(ro.lines)}</header>
            <DetailLines lines={ro.lines} itemLabel={itemLabel} schedule />
          </section>
        ))}
        {rc && !releases.length && <p className="cpo-none">No release orders on this rate contract yet. Add them from Edit.</p>}
      </div>
    </div>
  );
}

function CpoForm({ existing, onClose }: { existing: CpoDoc | null; onClose: () => void }) {
  const qc = useQueryClient();
  const customers = useQuery({ queryKey: ['master', 'customer'], queryFn: () => api.listMaster('customer') });
  const fg = useQuery({ queryKey: ['master', 'fg'], queryFn: () => api.listMaster('fg') });
  const sfg = useQuery({ queryKey: ['master', 'sfg'], queryFn: () => api.listMaster('sfg') });
  // A new order belongs to one company. With All companies in the top bar and more than one to choose from, this window asks first.
  const barCompany = useCompany();
  const companies = useCompanies();
  const [picked, setPicked] = useState('');
  const [picking, setPicking] = useState(false);
  const asks = !existing && !barCompany && companies.names.length > 1;
  const company = existing ? '' : barCompany || picked || (companies.names.length === 1 ? companies.names[0]! : '');
  const choosing = !existing && !barCompany && (companies.loading || (asks && (!picked || picking)));
  // A record ticked only for another company is left out; one with no company ticked can be used by any.
  const fits = (record: MasterRecord, name: string) => { const ticked = record.data.companies; return !asks || !name || !Array.isArray(ticked) || !ticked.length || ticked.includes(name); };
  const customerOptions = useMemo(() => (customers.data ?? []).filter(record => record.status === 'active' && fits(record, picked)).map(record => ({ value: record.id, label: `${text(record.data.name)} (${record.code ?? ''})` })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [customers.data, picked, asks]);
  const itemOptions = useMemo(() => [...(fg.data ?? []), ...(sfg.data ?? [])].filter(record => record.status === 'active' && fits(record, picked)).map(record => ({ value: record.id, label: masterRefLabel(record), code: record.code ?? '', name: text(record.data.itemName), tag: record.kind.toUpperCase() })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fg.data, sfg.data, picked, asks]);
  const itemLabel = (id: string) => itemOptions.find(option => option.value === id)?.label ?? 'Item no longer exists';

  const [start] = useState(() => formOf(existing?.data ?? null));
  const [form, setForm] = useState<Form>(start);
  const [confirm, setConfirm] = useState<'save' | 'leave' | null>(null);
  // The release order being added (index null) or changed.
  const [release, setRelease] = useState<{ index: number | null; ro: Release } | null>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(start);
  const set = (patch: Partial<Form>) => setForm(current => ({ ...current, ...patch }));
  // Only the customer's own items can be ordered (Customer master, Items Mapping).
  const customer = (customers.data ?? []).find(record => record.id === form.customerId);
  const linkedTo = (record: MasterRecord | undefined) => {
    const mapped = new Set((Array.isArray(record?.data.items) ? record.data.items as { item?: unknown }[] : []).map(row => text(row.item)));
    return itemOptions.filter(option => mapped.has(option.code));
  };
  const linked = linkedTo(customer);
  const itemNote = !customer ? 'Choose the customer first' : linked.length ? `Items linked to ${text(customer.data.name)}` : `No items linked to ${text(customer.data.name)}`;
  const itemEmpty = !customer ? 'The items linked to that customer will show here.' : 'Link items to this customer in Customer Master, under Items Mapping.';
  // Another customer drops only the items not linked to them.
  const setCustomer = (customerId: string) => {
    if (!customerId || customerId === form.customerId) return set({ customerId });
    const ok = new Set(linkedTo((customers.data ?? []).find(record => record.id === customerId)).map(option => option.value));
    set({
      customerId, lines: form.lines.map(row => (ok.has(row.itemId) ? row : { ...row, itemId: '', no: undefined })),
      releases: form.releases.map(ro => ({ ...ro, lines: ro.lines.filter(row => ok.has(row.itemId)) })).filter(ro => ro.lines.length > 0),
    });
    setRelease(null);
  };
  const setLine = (index: number, patch: Partial<Line>) => set({ lines: form.lines.map((row, i) => (i === index ? { ...row, ...patch } : row)) });
  // The row and item waiting for a yes to being on the order again.
  const [again, setAgain] = useState<{ index: number; itemId: string } | null>(null);
  const putItem = (index: number, itemId: string) => {
    const used = form.lines.filter((row, i) => i !== index && itemId && row.itemId === itemId).map(row => row.no ?? 1);
    let no = 1;
    while (used.includes(no)) no += 1;
    setLine(index, { itemId, no: no > 1 ? no : undefined });
  };
  const chooseItem = (index: number, itemId: string) => {
    if (itemId === form.lines[index]!.itemId) return;
    if (itemId && form.lines.some((row, i) => i !== index && row.itemId === itemId)) setAgain({ index, itemId }); else putItem(index, itemId);
  };
  const pick = (name: string) => {
    // Changing the company drops only what the new one cannot use.
    const records = new Map([...(customers.data ?? []), ...(fg.data ?? []), ...(sfg.data ?? [])].map(record => [record.id, record]));
    const ok = (id: string) => { const record = records.get(id); return !record || fits(record, name); };
    if (name !== picked) {
      set({
        customerId: ok(form.customerId) ? form.customerId : '',
        lines: form.lines.map(row => (ok(row.itemId) ? row : { ...row, itemId: '', no: undefined })),
        releases: form.releases.map(ro => ({ ...ro, lines: ro.lines.filter(row => ok(row.itemId)) })).filter(ro => ro.lines.length > 0),
      });
      setRelease(null);
    }
    setPicked(name);
    setPicking(false);
  };
  const rc = form.type === 'rc';
  const reduce = useReducedMotion();
  const title = existing ? `Edit Customer Order ${existing.code}` : 'Add Customer Order';
  let order = 0;
  const sec = (Icon: IconType, heading: ReactNode, children: ReactNode, tools?: ReactNode) => (
    <motion.section className="m-form-section cpo-sec" initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 + order++ * 0.06, duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}>
      <header><Icon aria-hidden="true" /><h4>{heading}</h4>{tools}</header>
      <div className="cpo-sec-body">{children}</div>
    </motion.section>
  );

  const save = useMutation({
    mutationFn: () => (existing ? api.updateCpo(existing.id, dtoOf(form)) : api.createCpo(dtoOf(form), company)),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cpo'] }); onClose(); },
    onSettled: () => setConfirm(null),
  });
  const tryClose = () => (dirty ? setConfirm('leave') : onClose());
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !confirm && !again) tryClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const missing = [
    !form.customerId && 'Customer Name', !form.enquiryNo.trim() && 'Enquiry Registration No', !form.poNo.trim() && (rc ? 'RC No.' : 'PO No.'),
    form.value.trim() === '' && (rc ? 'RC Value' : 'PO Basic Amount'), !form.poDate && 'PO Date', rc && !form.rcValidity && 'RC Validity',
    !form.pbgNo.trim() && 'PBG No.', !form.pbgAmount.trim() && 'PBG/Security Amt', form.warrantyMonths.trim() === '' && 'Warranty Period',
    form.lines.some(row => !row.itemId || row.rate === '' || (!rc && (row.fiPerUnit === '' || row.gstPercent === '' || row.schQty === '' || !row.lastDelDate || row.batchQtyTotal === ''))) && 'every item column',
  ].filter(Boolean) as string[];
  const field = (label: string, key: keyof Form, props: { type?: string; placeholder?: string; required?: boolean; before?: string; after?: string } = {}) => (
    <label className="ux-field"><span>{label}{props.required !== false && <em className="text-[var(--brand)]"> *</em>}</span>
      <span className="cpo-unit">{props.before && <i>{props.before}</i>}
        {props.type === 'date' ? <DateInput value={form[key] as string} onChange={next => set({ [key]: next } as Partial<Form>)} /> : <input className="st-in" type={props.type ?? 'text'} placeholder={props.placeholder} value={form[key] as string} maxLength={props.type ? undefined : 80}
          onChange={event => set({ [key]: event.target.value } as Partial<Form>)} />}{props.after && <i>{props.after}</i>}</span></label>
  );

  return (
    <motion.div className="m-import-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
      onMouseDown={event => { if (event.target === event.currentTarget) tryClose(); }}>
      <motion.div className="m-record cpo-record" role="dialog" aria-modal="true" aria-label={title}
        initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 26 }} animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 14 }} transition={{ type: 'spring', stiffness: 320, damping: 28 }}>
        <header>
          <span className="master-icon"><HiOutlineDocumentAdd aria-hidden="true" /></span>
          <div className="m-record-title">
            <h2><Rise by="letter" text={title} /></h2>
            <p>{existing ? <><span>POR No.</span><span className="m-code">{existing.code}</span></> : choosing ? 'Choose the company first.' : company ? <><span>Company</span><span className="m-code">{company}</span>{asks && <button type="button" className="cpo-change" onClick={() => setPicking(true)}>Change</button>}</> : 'The POR No. is assigned automatically when you save.'}</p>
          </div>
          {!choosing && <div className="uz-section" role="tablist" aria-label="Type of PO">
            {CPO_TYPES.map(type => <button key={type} type="button" role="tab" aria-selected={form.type === type} onClick={() => set({ type })}>{CPO_TYPE_LABEL[type]}</button>)}
          </div>}
          <button type="button" className="m-icon-btn" aria-label="Close" disabled={save.isPending} onClick={tryClose}><HiX aria-hidden="true" /></button>
        </header>
        {choosing ? (
          <div className="m-record-body cpo-choose">
            {companies.loading ? <Skeleton className="h-24 w-full" /> : <>
              <h3>Which company is this order for?</h3>
              <p>The top bar is on All companies, and every order is kept under one company.</p>
              <div className="cpo-companies" role="group" aria-label="Company">
                {companies.names.map((name, i) => (
                  <motion.button key={name} type="button" className="cpo-company" autoFocus={name === picked || (!picked && i === 0)} aria-pressed={name === picked} onClick={() => pick(name)}
                    initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.08 + i * 0.05, duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}>
                    <span className="master-icon"><HiOutlineOfficeBuilding aria-hidden="true" /></span><span>{name}</span><HiOutlineChevronRight aria-hidden="true" />
                  </motion.button>
                ))}
              </div>
            </>}
          </div>
        ) : <>
        <div className="m-record-body st-form flex flex-col gap-3">
      {sec(HiOutlineInformationCircle, 'Order details', <div className="cpo-grid">
        <div className="ux-field cpo-wide"><span>Customer Name<em className="text-[var(--brand)]"> *</em></span>
          <SearchSelect label="Customer Name" value={form.customerId} options={customerOptions} onChange={setCustomer} /></div>
        {field('Enquiry Registration No', 'enquiryNo')}
        {field(rc ? 'RC No.' : 'PO No.', 'poNo')}
        {field(rc ? 'RC Value' : 'PO Basic Amount', 'value', { type: 'number', before: '₹' })}
        {field('PO Date', 'poDate', { type: 'date' })}
        {rc && field('RC Validity', 'rcValidity', { type: 'date' })}
        {field('PBG No.', 'pbgNo')}
        {field('PBG/Security Amt', 'pbgAmount')}
        {field('Warranty Period', 'warrantyMonths', { type: 'number', placeholder: 'e.g. 12', after: 'months' })}
        {field('LD Conditions', 'ldConditions', { required: false, placeholder: 'e.g. 0.5% per week' })}
      </div>)}
      {sec(HiOutlinePaperClip, 'Documents and remarks', <div className="cpo-docs">
        <div className="ux-field"><span>Link PO Copy</span><FileField value={form.poFiles} onChange={poFiles => set({ poFiles })} /></div>
        <div className="ux-field"><span>Link to TS, DRG and GTP</span><FileField value={form.tsFiles} onChange={tsFiles => set({ tsFiles })} /></div>
        <label className="ux-field"><span>Remarks</span><textarea className="st-in" rows={2} maxLength={1000} placeholder="Anything to note about this order" value={form.remarks} onChange={event => set({ remarks: event.target.value })} /></label>
      </div>)}

      {sec(HiOutlineCube, <>{rc ? 'Contract items' : 'Items'}<span className="m-count">{form.lines.length}</span></>, <div className="overflow-x-auto">
        <table className="ux-table st-table st-lines cpo-lines">
          <thead><tr>
            <th style={{ minWidth: 260 }}>Item Name *</th><th>Rate/Unit *</th><th>Sales Category *</th>
            {!rc && <><th>F&amp;I/Unit *</th><th>GST (%) *</th><th>Sch. Qty *</th><th>Last Del. Date *</th><th>Batch Qty Total *</th></>}
            <th aria-label="Remove" />
          </tr></thead>
          <tbody>
            {form.lines.map((row, index) => {
              const cell = (key: LineField, label: string, type = 'number') => (
                <td>{type === 'date' ? <DateInput label={`${label}, row ${index + 1}`} value={row[key]} onChange={next => setLine(index, { [key]: next })} /> : <input className="st-in num" type={type} min={0} step="any" aria-label={`${label}, row ${index + 1}`} value={row[key]} onChange={event => setLine(index, { [key]: event.target.value })} />}</td>
              );
              return (
                <tr key={index}>
                  <td><SearchSelect label={`Item, row ${index + 1}`} value={row.itemId} note={itemNote} empty={itemEmpty}
                    options={itemOptions.filter(option => option.value === row.itemId || linked.includes(option)).map(option => ({ ...option, mark: form.lines.some((other, i) => i !== index && other.itemId === option.value) ? 'On this order' : undefined }))}
                    onChange={itemId => chooseItem(index, itemId)} /></td>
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
      </div>, <span className="cpo-tools">
        <button type="button" className="m-btn" onClick={() => set({ lines: [...form.lines, blankLine()] })}><HiOutlinePlus aria-hidden="true" />Add Item</button>
        {rc && <button type="button" className="m-btn" onClick={() => setRelease({ index: null, ro: { roNo: '', lines: [] } })}><HiOutlinePlus aria-hidden="true" />Release Order</button>}
      </span>)}

      {rc && form.releases.length > 0 && sec(HiOutlineClipboardCheck, <>Release orders<span className="m-count">{form.releases.length}</span></>,
        <div className="overflow-x-auto">
          <table className="ux-table st-table cpo-lines">
            <thead><tr><th>RO No.</th><th>RO Copy</th><th>Item</th><th className="r">Sch. Qty</th><th>Last Del. Date</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {form.releases.flatMap((ro, index) => ro.lines.map((item, at) => (
                <tr key={`${index}-${cpoItemKey(item)}`}>
                  {at === 0 && <td rowSpan={ro.lines.length}><b>{ro.roNo}</b></td>}
                  {at === 0 && <td rowSpan={ro.lines.length}>{ro.files?.length ? ro.files.map(file => file.name).join(', ') : '—'}</td>}
                  <td>{itemLabel(item.itemId)}{item.no && ` (line ${item.no})`}</td>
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
        const setItem = (line: Line, patch: Partial<Line>) => setRo({ lines: ro.lines.map(item => (item === line ? { ...item, ...patch } : item)) });
        const toggle = (row: Line, on: boolean) => setRo({ lines: on ? [...ro.lines, { ...blankLine(), itemId: row.itemId, no: row.no, rate: row.rate }] : ro.lines.filter(item => cpoItemKey(item) !== cpoItemKey(row)) });
        const complete = ro.roNo.trim() && ro.lines.length > 0 && ro.lines.every(item => item.rate !== '' && item.fiPerUnit !== '' && item.gstPercent !== '' && item.schQty !== '' && item.lastDelDate && item.batchQtyTotal !== '');
        const taken = form.releases.some((other, i) => i !== release.index && other.roNo.trim().toLowerCase() === ro.roNo.trim().toLowerCase());
        return (
          <motion.section className="m-form-section cpo-ro flex flex-col gap-3" aria-label="Release Order" initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
            <h4 className="m-section-title">{release.index === null ? 'Add Release Order' : `Edit Release Order ${ro.roNo}`}</h4>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="ux-field"><span>RO No.<em className="text-[var(--brand)]"> *</em></span><input className="st-in" maxLength={80} value={ro.roNo} onChange={event => setRo({ roNo: event.target.value })} /></label>
              <div className="ux-field"><span>RO Copy</span><FileField value={ro.files} onChange={files => setRo({ files })} /></div>
            </div>
            <fieldset className="ux-field"><span>Select Items<em className="text-[var(--brand)]"> *</em></span>
              <span className="flex flex-wrap gap-x-5 gap-y-1">
                {form.lines.filter(row => row.itemId).map(row => (
                  <label key={cpoItemKey(row)} className="flex items-center gap-2">
                    <input type="checkbox" checked={ro.lines.some(item => cpoItemKey(item) === cpoItemKey(row))} onChange={event => toggle(row, event.target.checked)} />
                    {itemLabel(row.itemId)}{row.no && ` (line ${row.no})`}
                  </label>
                ))}
              </span>
              {!form.lines.some(row => row.itemId) && <small className="st-dim">Choose the items of the rate contract first.</small>}
            </fieldset>
            {ro.lines.length > 0 && (
              <div className="ux-card overflow-x-auto">
                <table className="ux-table st-table st-lines cpo-lines">
                  <thead><tr><th style={{ minWidth: 220 }}>Item Code &amp; Name</th><th>Rate/Unit *</th><th>F&amp;I/Unit *</th><th>GST (%) *</th><th>Sch. Qty *</th><th>Last Del. Date *</th><th>Batch Qty Total *</th></tr></thead>
                  <tbody>
                    {ro.lines.map(item => {
                      const cell = (key: LineField, label: string, type = 'number') => (
                        <td>{type === 'date' ? <DateInput label={`${label}, ${itemLabel(item.itemId)}`} value={item[key]} onChange={next => setItem(item, { [key]: next })} /> : <input className="st-in num" type={type} min={0} step="any" aria-label={`${label}, ${itemLabel(item.itemId)}`} value={item[key]} onChange={event => setItem(item, { [key]: event.target.value })} />}</td>
                      );
                      return (
                        <tr key={cpoItemKey(item)}>
                          <td>{itemLabel(item.itemId)}{item.no && ` (line ${item.no})`}</td>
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
          </motion.section>
        );
      })()}

      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}
        </div>
        <footer>
          {missing.length > 0 && <small className="st-dim mr-auto">Still to fill in: {missing.join(', ')}.</small>}
          <button type="button" className="m-btn quiet" disabled={save.isPending} onClick={tryClose}>Cancel</button>
          <button type="button" className="m-btn primary" disabled={missing.length > 0 || save.isPending} onClick={() => setConfirm('save')}>{save.isPending ? 'Saving…' : existing ? 'Save changes' : 'Save Customer Order'}</button>
        </footer>
        </>}
      </motion.div>
      <ConfirmDialog open={confirm === 'save'} onClose={() => setConfirm(null)} tone="primary" confirmLabel={existing ? 'Save changes' : 'Save order'} busy={save.isPending}
        title={existing ? `Save changes to ${existing.code}?` : 'Save this customer order?'} onConfirm={() => save.mutate()}>
        <p>{CPO_TYPE_LABEL[form.type]} for <strong>{customerOptions.find(option => option.value === form.customerId)?.label}</strong>, {form.lines.length} item{form.lines.length === 1 ? '' : 's'}{company && <>, under <strong>{company}</strong></>}.</p>
      </ConfirmDialog>
      <ConfirmDialog open={again !== null} onClose={() => setAgain(null)} tone="primary" title="Add this item again?" confirmLabel="Yes, add again" dismissLabel="No, don't add"
        onConfirm={() => { putItem(again!.index, again!.itemId); setAgain(null); }}>
        {again && <p><strong>{itemLabel(again.itemId)}</strong> is already on row {form.lines.flatMap((row, i) => (i !== again.index && row.itemId === again.itemId ? [i + 1] : [])).join(', ')} of this order. Adding it again makes a separate line with its own rate, quantity and delivery date.</p>}
      </ConfirmDialog>
      <ConfirmDialog open={confirm === 'leave'} onClose={() => setConfirm(null)} title="Discard your changes?" confirmLabel="Discard" onConfirm={() => { setConfirm(null); onClose(); }}>
        <p>What you entered in this order has not been saved.</p>
      </ConfirmDialog>
    </motion.div>
  );
}
