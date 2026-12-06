import { Modal, ModalBody, ModalFooter, ModalHeader } from 'flowbite-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import {
  HiChevronDown, HiChevronLeft, HiChevronRight, HiChevronUp, HiOutlineClipboardList, HiOutlineDocumentText,
  HiOutlineDownload, HiOutlineDuplicate, HiOutlineEye, HiOutlinePencil, HiOutlinePlus, HiOutlineSearch,
  HiOutlineTrash, HiOutlineUpload, HiOutlineViewBoards, HiSelector, HiX,
} from 'react-icons/hi';
import * as XLSX from 'xlsx';
import {
  MASTERS, MASTER_KINDS, isMasterKind, masterRefLabel, masterRefValue,
  type MasterDef, type MasterField, type MasterKind, type MasterRecord,
} from '@meltek/schema';
import { usePermission } from '../auth/session';
import { api } from '../shared/api';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { Callout, Skeleton } from '../shared/primitives';
import { MASTER_BLURB, MASTER_ICON } from './icons';
import './master.css';

type Row = Record<string, unknown>;
type Refs = Record<string, MasterRecord[]>;
const text = (value: unknown): string => (value === undefined || value === null ? '' : String(value));
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const plain = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 4 });
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const WEEK = 7 * 24 * 3600 * 1000;

/** Every master a definition points at, so its dropdowns can be filled. */
function refKinds(def: MasterDef): MasterKind[] {
  const fields = [...def.fields, ...(def.groups ?? []).flatMap(group => group.fields)];
  return [...new Set(fields.flatMap(field => field.ref ?? []))];
}

/** The form and the detail panel show the same blocks: a field with `section` starts one. */
function sectionsOf(def: MasterDef): { title: string; fields: MasterField[] }[] {
  const out: { title: string; fields: MasterField[] }[] = [];
  for (const field of def.fields) {
    if (field.section || out.length === 0) out.push({ title: field.section ?? 'Details', fields: [] });
    out[out.length - 1]!.fields.push(field);
  }
  return out;
}

/** A stored value as the user should read it. */
function show(field: MasterField, value: unknown, refs: Refs): string {
  if (field.type === 'checkbox') return value ? 'Yes' : 'No';
  if (value === undefined || value === null || value === '') return '—';
  if (field.type === 'number' && typeof value === 'number') return field.money ? rupees.format(value) : plain.format(value);
  if (field.type === 'ref') {
    const hit = (field.ref ?? []).flatMap(kind => refs[kind] ?? []).find(record => masterRefValue(record) === value);
    return hit ? masterRefLabel(hit) : String(value);
  }
  return String(value);
}

function FieldInput({ field, value, onChange, refs, id, label }: {
  field: MasterField; value: unknown; onChange: (value: unknown) => void; refs: Refs; id?: string; label?: string;
}) {
  if (field.type === 'checkbox') {
    return <span className="m-check"><input id={id} aria-label={label} type="checkbox" checked={value === true} onChange={event => onChange(event.target.checked)} /> Yes</span>;
  }
  if (field.type === 'textarea') {
    return <textarea id={id} aria-label={label} rows={2} className="m-input" value={text(value)} onChange={event => onChange(event.target.value)} />;
  }
  if (field.type === 'select' || field.type === 'ref') {
    const options = field.type === 'select'
      ? (field.options ?? []).map(option => ({ value: option, label: option }))
      : (field.ref ?? []).flatMap(kind => (refs[kind] ?? []).filter(record => record.status === 'active')
        .map(record => ({ value: masterRefValue(record), label: masterRefLabel(record) })));
    const current = text(value);
    return (
      <select id={id} aria-label={label} className="m-input" value={current} onChange={event => onChange(event.target.value)}>
        <option value="">Select</option>
        {/* An imported value that is not in the master yet is kept visible instead of being silently cleared. */}
        {current && !options.some(option => option.value === current) && <option value={current}>{current}</option>}
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    );
  }
  return (
    <input id={id} aria-label={label} className={`m-input ${field.type === 'number' ? 'num' : ''}`} type={field.type === 'number' ? 'number' : 'text'}
      min={field.type === 'number' ? 0 : undefined} step="any" value={text(value)} onChange={event => onChange(event.target.value)} />
  );
}

function RecordDialog({ def, existing, copyOf, refs, onClose, onSaved }: {
  def: MasterDef; existing: MasterRecord | null; copyOf?: MasterRecord | null; refs: Refs; onClose: () => void; onSaved: () => void;
}) {
  const [data, setData] = useState<Row>(() => structuredClone(existing?.data ?? (copyOf ? { ...copyOf.data, [def.nameKey]: `${text(copyOf.data[def.nameKey])} (copy)` } : {})));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rowsOf = (key: string): Row[] => (Array.isArray(data[key]) ? data[key] as Row[] : []);
  const setRows = (key: string, rows: Row[]) => setData(previous => ({ ...previous, [key]: rows }));

  const submit = async () => {
    setBusy(true); setError(null);
    try {
      if (existing) await api.updateMaster(def.kind, existing.id, { data });
      else await api.createMaster(def.kind, { data });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That did not save.');
    } finally { setBusy(false); }
  };

  return (
    <Modal show onClose={onClose} size="6xl">
      <ModalHeader className="border-[var(--line)] [&>h3]:text-[16px] [&>h3]:font-semibold">
        {existing ? `Edit ${def.singular}` : copyOf ? `Copy ${def.singular}` : `Add ${def.singular}`}
      </ModalHeader>
      <ModalBody className="bg-[var(--surface-2)]">
        <form className="m-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
          {def.code && (
            <p className="m-readonly">
              {def.code.label}
              {existing?.code ? <span className="m-code">{existing.code}</span> : <span>is assigned automatically when you save.</span>}
            </p>
          )}
          {sectionsOf(def).map(section => (
            <section key={section.title} className="m-form-section">
              <h4 className="m-section-title">{section.title}</h4>
              <div className="m-form-grid">
                {section.fields.map(field => (
                  <div key={field.key} className={`m-field ${field.type === 'textarea' ? 'wide' : ''}`}>
                    <label htmlFor={`f-${field.key}`}>{field.label}{field.money && ' (₹)'}{field.required && <span className="req"> *</span>}</label>
                    <FieldInput id={`f-${field.key}`} field={field} value={data[field.key]} refs={refs}
                      onChange={value => setData(previous => ({ ...previous, [field.key]: value }))} />
                  </div>
                ))}
              </div>
            </section>
          ))}
          {(def.groups ?? []).map(group => (
            <section key={group.key} className="m-form-section">
              <div className="m-group-head">
                <h4 className="m-section-title">{group.label} ({rowsOf(group.key).length})</h4>
                <button type="button" className="m-btn" onClick={() => setRows(group.key, [...rowsOf(group.key), {}])}><HiOutlinePlus aria-hidden="true" />{group.addLabel}</button>
              </div>
              {rowsOf(group.key).length === 0 && <p className="m-muted text-[13px]">None added yet.</p>}
              {rowsOf(group.key).length > 0 && (
                <div className="master-scroll">
                  <table className="m-sub">
                    <thead><tr>
                      <th>#</th>
                      {group.fields.map(field => <th key={field.key}>{field.label}{field.money && ' (₹)'}{field.required && ' *'}</th>)}
                      <th />
                    </tr></thead>
                    <tbody>{rowsOf(group.key).map((row, index) => (
                      <tr key={index}>
                        <td className="num m-muted">{index + 1}</td>
                        {group.fields.map(field => (
                          <td key={field.key} style={{ minWidth: field.type === 'ref' ? 260 : 140 }}>
                            <FieldInput field={field} value={row[field.key]} refs={refs} label={`${field.label}, row ${index + 1}`}
                              onChange={value => setRows(group.key, rowsOf(group.key).map((r, i) => (i === index ? { ...r, [field.key]: value } : r)))} />
                          </td>
                        ))}
                        <td><button type="button" className="m-icon-btn danger" title="Remove this row" aria-label={`Remove row ${index + 1}`}
                          onClick={() => setRows(group.key, rowsOf(group.key).filter((_, i) => i !== index))}><HiOutlineTrash aria-hidden="true" /></button></td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </section>
          ))}
          {error && <Callout tone="warn" title="That did not save">{error}</Callout>}
          <button type="submit" hidden />
        </form>
      </ModalBody>
      <ModalFooter className="justify-end border-[var(--line)] bg-[var(--surface-1)]">
        <button type="button" className="m-btn quiet" onClick={onClose}>Cancel</button>
        <button type="button" className="m-btn primary" onClick={() => void submit()} disabled={busy}>{busy ? 'Saving…' : existing ? 'Save changes' : `Save ${def.singular}`}</button>
      </ModalFooter>
    </Modal>
  );
}

/** Read-only view of one record: every field, its sub-lists and who created it. */
function RecordDrawer({ def, record, refs, canEdit, onClose, onEdit, onCopy, onBom }: {
  def: MasterDef; record: MasterRecord; refs: Refs; canEdit: boolean; onClose: () => void;
  onEdit: () => void; onCopy?: () => void; onBom?: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      <div className="m-drawer-backdrop" onClick={onClose} aria-hidden="true" />
      <aside className="m-drawer" role="dialog" aria-modal="true" aria-label={`${def.singular} details`}>
        <header>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              {record.code && <span className="m-code">{record.code}</span>}
              {def.hasStatus && <span className={`m-status ${record.status}`}>{record.status === 'active' ? 'Active' : 'Inactive'}</span>}
            </div>
            <h2>{text(record.data[def.nameKey]) || def.singular}</h2>
          </div>
          <button type="button" className="m-icon-btn" aria-label="Close details" autoFocus onClick={onClose}><HiX aria-hidden="true" /></button>
        </header>
        <div className="m-drawer-body">
          {sectionsOf(def).map(section => (
            <section key={section.title}>
              <h3 className="m-section-title">{section.title}</h3>
              <dl className="m-dl">
                {section.fields.map(field => (
                  <div key={field.key}>
                    <dt>{field.label}</dt>
                    <dd className={field.type === 'number' ? 'num' : ''}>{show(field, record.data[field.key], refs)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
          {(def.groups ?? []).map(group => {
            const rows = Array.isArray(record.data[group.key]) ? record.data[group.key] as Row[] : [];
            return (
              <section key={group.key}>
                <h3 className="m-section-title">{group.label} ({rows.length})</h3>
                {rows.length === 0 ? <p className="m-muted text-[13px]">None added.</p> : (
                  <div className="master-scroll">
                    <table className="m-sub">
                      <thead><tr>{group.fields.map(field => <th key={field.key}>{field.label}</th>)}</tr></thead>
                      <tbody>{rows.map((row, index) => (
                        <tr key={index}>{group.fields.map(field => <td key={field.key} className={field.type === 'number' ? 'num' : ''}>{show(field, row[field.key], refs)}</td>)}</tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
          <section>
            <h3 className="m-section-title">Record history</h3>
            <dl className="m-dl">
              <div><dt>Created</dt><dd>{when(record.createdAt)}</dd></div>
              <div><dt>Last updated</dt><dd>{when(record.updatedAt)}</dd></div>
              <div><dt>Created by</dt><dd>{record.createdBy ?? '—'}</dd></div>
            </dl>
          </section>
        </div>
        <footer>
          {onBom && <button type="button" className="m-btn" onClick={onBom}><HiOutlineClipboardList aria-hidden="true" />Download BOM</button>}
          {canEdit && onCopy && <button type="button" className="m-btn" onClick={onCopy}><HiOutlineDuplicate aria-hidden="true" />Copy</button>}
          {canEdit && <button type="button" className="m-btn primary" onClick={onEdit}><HiOutlinePencil aria-hidden="true" />Edit</button>}
        </footer>
      </aside>
    </>
  );
}

/** Excel columns: the code, every main field, then status. Sub-lists are not in the sheet. */
function sheetColumns(def: MasterDef): { header: string; key: string }[] {
  return [
    ...(def.code ? [{ header: def.code.label, key: '__code' }] : []),
    ...def.fields.map(field => ({ header: field.label, key: field.key })),
    ...(def.hasStatus ? [{ header: 'Status', key: '__status' }] : []),
  ];
}

const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');

export function MasterPage() {
  const { kind: rawKind } = useParams({ strict: false }) as { kind?: string };
  if (!isMasterKind(rawKind)) {
    return <div className="master-card"><div className="master-empty"><strong>That master does not exist</strong>Choose a master from the menu.</div></div>;
  }
  return <MasterList key={rawKind} kind={rawKind} />;
}

/** One card per master with its record count: the way in to the whole section. */
export function MasterHome() {
  const queries = useQueries({ queries: MASTER_KINDS.map(kind => ({ queryKey: ['master', kind], queryFn: () => api.listMaster(kind) })) });
  const total = queries.reduce((sum, query) => sum + (query.data?.length ?? 0), 0);
  return (
    <div className="master-page">
      <div className="master-head">
        <div>
          <h1>Master data</h1>
          <p>{plain.format(total)} records across {MASTER_KINDS.length} masters. Everything else in material management is built from these.</p>
        </div>
      </div>
      <div className="master-grid">
        {MASTER_KINDS.map((kind, index) => {
          const def = MASTERS[kind];
          const Icon = MASTER_ICON[kind];
          const query = queries[index]!;
          const rows = query.data ?? [];
          const inactive = rows.filter(record => record.status === 'inactive').length;
          return (
            <Link key={kind} to="/master/$kind" params={{ kind }} className="m-tile">
              <div className="m-tile-top">
                <span className="master-icon"><Icon aria-hidden="true" /></span>
                <span className="m-tile-count">{query.isLoading ? '…' : query.isError ? '—' : plain.format(rows.length)}</span>
              </div>
              <div><h3>{def.title}</h3><p>{MASTER_BLURB[kind]}</p></div>
              <div className="m-tile-foot">
                <span>{query.isError ? 'Could not be loaded' : def.hasStatus ? `${rows.length - inactive} active · ${inactive} inactive` : `${rows.length} records`}</span>
                <span>Open →</span>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function MasterList({ kind }: { kind: MasterKind }) {
  const def = MASTERS[kind];
  const Icon = MASTER_ICON[kind];
  const canEdit = usePermission('master.edit');
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ['master', kind], queryFn: () => api.listMaster(kind) });
  const kinds = refKinds(def);
  const refQueries = useQueries({ queries: kinds.map(k => ({ queryKey: ['master', k], queryFn: () => api.listMaster(k) })) });
  const refs: Refs = Object.fromEntries(kinds.map((k, i) => [k, refQueries[i]?.data ?? []]));

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 }>({ key: '', dir: 1 });
  const [size, setSize] = useState(25);
  const [page, setPage] = useState(0);
  const [viewing, setViewing] = useState<string | null>(null);
  const [editing, setEditing] = useState<MasterRecord | 'new' | null>(null);
  const [copying, setCopying] = useState<MasterRecord | null>(null);
  const [deleting, setDeleting] = useState<MasterRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const hasBom = Boolean(def.groups?.some(group => group.key === 'components'));

  const records = list.data ?? [];
  // Which columns are hidden is remembered per master on this computer.
  const [hidden, setHidden] = useState<string[]>(() => {
    try { const saved: unknown = JSON.parse(localStorage.getItem(`meltek-master-cols-${kind}`) ?? '[]'); return Array.isArray(saved) ? saved.map(String) : []; } catch { return []; }
  });
  const toggleColumn = (key: string) => setHidden(previous => {
    const next = previous.includes(key) ? previous.filter(k => k !== key) : [...previous, key];
    try { localStorage.setItem(`meltek-master-cols-${kind}`, JSON.stringify(next)); } catch { /* private window: the choice lasts until reload */ }
    return next;
  });
  const listable = def.fields.filter(field => field.list);
  const columns = listable.filter((field, index) => index === 0 || !hidden.includes(field.key));
  const counts = useMemo(() => ({
    active: records.filter(record => record.status === 'active').length,
    recent: records.filter(record => Date.now() - new Date(record.updatedAt).getTime() < WEEK).length,
    noBom: records.filter(record => !Array.isArray(record.data.components) || record.data.components.length === 0).length,
  }), [records]);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const rows = records.filter(record => (status === 'all' || record.status === status)
      && (!needle || text(record.code).toLowerCase().includes(needle)
        || def.fields.some(field => text(record.data[field.key]).toLowerCase().includes(needle))));
    if (!sort.key) return rows;
    const valueOf = (record: MasterRecord): unknown => (sort.key === '__code' ? record.code : sort.key === '__status' ? record.status
      : sort.key === '__updated' ? record.updatedAt : sort.key === '__created' ? record.createdAt : record.data[sort.key]);
    return [...rows].sort((a, b) => {
      const x = valueOf(a); const y = valueOf(b);
      // Blank values go last whichever way the column is sorted.
      if (text(x) === '' || text(y) === '') return text(x) === '' ? (text(y) === '' ? 0 : 1) : -1;
      const order = typeof x === 'number' && typeof y === 'number' ? x - y : text(x).localeCompare(text(y), 'en', { numeric: true, sensitivity: 'base' });
      return order * sort.dir;
    });
  }, [records, search, status, sort, def]);

  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.min(page, pages - 1);
  const visible = filtered.slice(current * size, current * size + size);
  const viewed = viewing ? records.find(record => record.id === viewing) ?? null : null;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['master', kind] });

  const run = async (work: () => Promise<string | void>) => {
    setBusy(true); setNotice(null);
    try { const done = await work(); await refresh(); if (done) setNotice({ tone: 'ok', text: done }); }
    catch (cause) { setNotice({ tone: 'warn', text: cause instanceof Error ? cause.message : 'That did not work.' }); }
    finally { setBusy(false); }
  };

  const download = (rows: MasterRecord[], name: string) => {
    const cols = sheetColumns(def);
    const sheet = XLSX.utils.aoa_to_sheet([
      cols.map(col => col.header),
      ...rows.map(record => cols.map(col => (col.key === '__code' ? text(record.code) : col.key === '__status' ? record.status
        : typeof record.data[col.key] === 'boolean' ? (record.data[col.key] ? 'Yes' : 'No') : (record.data[col.key] as string | number | undefined) ?? ''))),
    ]);
    sheet['!cols'] = cols.map(() => ({ wch: 22 }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, def.title.slice(0, 30).replace(/[\\/?*[\]:]/g, ' '));
    XLSX.writeFile(book, name);
  };

  const downloadBom = (record: MasterRecord) => {
    const items = [...(refs.rm ?? []), ...(refs.sfg ?? [])];
    const lines = Array.isArray(record.data.components) ? record.data.components as Row[] : [];
    const sheet = XLSX.utils.aoa_to_sheet([
      [`${record.code ?? ''} — ${text(record.data[def.nameKey])}`], [],
      ['#', 'Item Code', 'Item Name', 'UOM', 'Quantity'],
      ...lines.map((line, index) => {
        const item = items.find(candidate => candidate.code === line.item);
        return [index + 1, text(line.item), text(item?.data.itemName), text(item?.data.stockUom ?? item?.data.uom), line.quantity as number];
      }),
    ]);
    sheet['!cols'] = [{ wch: 5 }, { wch: 14 }, { wch: 50 }, { wch: 10 }, { wch: 12 }];
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'BOM');
    XLSX.writeFile(book, `BOM_${text(record.code).replace(/[^a-zA-Z0-9-]+/g, '_')}.xlsx`);
  };

  const importFile = (file: File) => run(async () => {
    const book = XLSX.read(await file.arrayBuffer());
    const first = book.SheetNames[0];
    const raw = first ? XLSX.utils.sheet_to_json<Row>(book.Sheets[first]!, { defval: '' }) : [];
    // Headers are matched loosely so the previous system's sheets ("Pur. Uom", "Cust. Name") load as they are.
    const lookup = new Map<string, string>();
    if (def.code) for (const alias of [def.code.label, 'Code', 'SKU', 'SKU Code']) lookup.set(norm(alias), '__code');
    lookup.set('status', '__status');
    for (const field of def.fields) for (const alias of [field.label, field.short ?? field.label, field.key]) lookup.set(norm(alias), field.key);
    // Headings the previous system used that no longer match a label here.
    for (const [alias, key] of [['BP', 'basePrice'], ['Cust. Name', 'name'], ['Qual. Insp.', 'qualityInspection']] as const) {
      if (def.fields.some(field => field.key === key) && !lookup.has(norm(alias))) lookup.set(norm(alias), key);
    }
    const rows = raw.map(source => {
      const row: { code?: string; status?: string; data: Row } = { data: {} };
      for (const [header, value] of Object.entries(source)) {
        const key = lookup.get(norm(header));
        if (!key || value === '' || value === '-') continue;
        if (key === '__code') row.code = text(value).trim();
        else if (key === '__status') row.status = text(value).trim();
        else row.data[key] = value;
      }
      return row;
    }).filter(row => Object.keys(row.data).length > 0);
    if (!rows.length) throw new Error('No rows with recognised column headings were found. Download the format and use its headings.');
    let added = 0; let updated = 0;
    for (let start = 0; start < rows.length; start += 500) {
      const result = await api.importMaster(kind, rows.slice(start, start + 500));
      added += result.added; updated += result.updated;
    }
    return `Imported ${file.name}: ${added} added, ${updated} updated.`;
  });

  const heading = (id: string, label: string, right = false) => (
    <th key={id} className={right ? 'right' : ''} aria-sort={sort.key === id ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className="m-th-btn" data-sorted={sort.key === id}
        onClick={() => { setSort(previous => ({ key: id, dir: previous.key === id && previous.dir === 1 ? -1 : 1 })); setPage(0); }}>
        {label}{sort.key === id ? (sort.dir === 1 ? <HiChevronUp aria-hidden="true" /> : <HiChevronDown aria-hidden="true" />) : <HiSelector aria-hidden="true" />}
      </button>
    </th>
  );
  const pickStatus = (next: typeof status) => { setStatus(next); setPage(0); };
  const fileName = (value: string) => value.replace(/[^a-zA-Z0-9]+/g, '_');

  return (
    <div className="master-page">
      <div className="master-head">
        <div className="master-head-title">
          <span className="master-icon"><Icon aria-hidden="true" /></span>
          <div>
            <h1>{def.title}</h1>
            <p>{MASTER_BLURB[kind]}</p>
          </div>
        </div>
        <div className="master-actions">
          <button type="button" className="m-btn" disabled={!records.length} title="Download the rows shown below as an Excel file"
            onClick={() => download(filtered, `${fileName(def.title)}.xlsx`)}><HiOutlineDownload aria-hidden="true" />Export</button>
          {canEdit && <>
            <button type="button" className="m-btn" title="Download an empty Excel sheet with the right column headings"
              onClick={() => download([], `${fileName(def.singular)}_format.xlsx`)}><HiOutlineDocumentText aria-hidden="true" />Format</button>
            <button type="button" className="m-btn" disabled={busy} onClick={() => fileRef.current?.click()}><HiOutlineUpload aria-hidden="true" />Import Excel</button>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden
              onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importFile(file); }} />
            <button type="button" className="m-btn primary" onClick={() => setEditing('new')}><HiOutlinePlus aria-hidden="true" />Add {def.singular}</button>
          </>}
        </div>
      </div>

      <div className="master-stats">
        <div className="m-stat" style={{ '--tone': 'var(--brand)' } as React.CSSProperties}>
          <span className="m-stat-label">Total</span>
          <span className="m-stat-value">{plain.format(records.length)}</span>
          <span className="m-stat-note">records in this master</span>
        </div>
        {def.hasStatus && <>
          <button type="button" className="m-stat" aria-pressed={status === 'active'} style={{ '--tone': 'var(--ok)' } as React.CSSProperties}
            onClick={() => pickStatus(status === 'active' ? 'all' : 'active')}>
            <span className="m-stat-label">Active</span>
            <span className="m-stat-value">{plain.format(counts.active)}</span>
            <span className="m-stat-note">available to use</span>
          </button>
          <button type="button" className="m-stat" aria-pressed={status === 'inactive'} style={{ '--tone': 'var(--text-3)' } as React.CSSProperties}
            onClick={() => pickStatus(status === 'inactive' ? 'all' : 'inactive')}>
            <span className="m-stat-label">Inactive</span>
            <span className="m-stat-value">{plain.format(records.length - counts.active)}</span>
            <span className="m-stat-note">kept but not offered</span>
          </button>
        </>}
        {hasBom && (
          <div className="m-stat" style={{ '--tone': 'var(--warn)' } as React.CSSProperties}>
            <span className="m-stat-label">Without components</span>
            <span className="m-stat-value">{plain.format(counts.noBom)}</span>
            <span className="m-stat-note">bill of materials still empty</span>
          </div>
        )}
        <div className="m-stat" style={{ '--tone': 'var(--info)' } as React.CSSProperties}>
          <span className="m-stat-label">Changed this week</span>
          <span className="m-stat-value">{plain.format(counts.recent)}</span>
          <span className="m-stat-note">added or edited in 7 days</span>
        </div>
      </div>

      {notice && <Callout tone={notice.tone === 'ok' ? 'info' : 'warn'} title={notice.tone === 'ok' ? 'Done' : 'That did not work'}>{notice.text}</Callout>}

      <div className="master-card">
        <div className="master-toolbar">
          <div className="m-search">
            <HiOutlineSearch aria-hidden="true" />
            <input type="search" placeholder={`Search ${def.title.toLowerCase()} by code, name or any field`} aria-label={`Search ${def.title}`}
              value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} />
          </div>
          {def.hasStatus && (
            <div className="m-seg" role="group" aria-label="Filter by status">
              {(['all', 'active', 'inactive'] as const).map(option => (
                <button key={option} type="button" aria-pressed={status === option} onClick={() => pickStatus(option)}>
                  {option[0]!.toUpperCase() + option.slice(1)}
                  <span className="n">{option === 'all' ? records.length : option === 'active' ? counts.active : records.length - counts.active}</span>
                </button>
              ))}
            </div>
          )}
          <span className="spacer" />
          {listable.length > 2 && (
            <details className="m-menu">
              <summary className="m-btn"><HiOutlineViewBoards aria-hidden="true" />Columns{hidden.length > 0 && <span className="n">{listable.length - hidden.filter(key => listable.some(f => f.key === key)).length}/{listable.length}</span>}</summary>
              <div className="m-menu-panel">
                {listable.slice(1).map(field => (
                  <label key={field.key} className="m-check"><input type="checkbox" checked={!hidden.includes(field.key)} onChange={() => toggleColumn(field.key)} />{field.label}</label>
                ))}
              </div>
            </details>
          )}
          <label className="flex items-center gap-2 text-[12.5px] text-[var(--text-2)]">Rows
            <select className="m-select" value={size} onChange={event => { setSize(Number(event.target.value)); setPage(0); }}>
              {[25, 50, 100].map(option => <option key={option} value={option}>{option}</option>)}
            </select>
          </label>
        </div>

        {list.isLoading && <div className="flex flex-col gap-3 p-5" role="status" aria-label="Loading"><Skeleton className="h-6 w-full" /><Skeleton className="h-6 w-full" /><Skeleton className="h-6 w-2/3" /></div>}
        {list.isError && <div className="p-5"><Callout tone="warn" title="The list could not be loaded">{list.error.message}</Callout></div>}
        {list.isSuccess && filtered.length === 0 && (
          <div className="master-empty">
            <span className="master-icon"><Icon aria-hidden="true" /></span>
            <strong>{records.length ? 'Nothing matches that search' : `No ${def.title.toLowerCase()} yet`}</strong>
            <span>{records.length ? 'Clear the search or the status filter.' : canEdit ? 'Add the first one, or import an Excel sheet.' : 'An approver or administrator can add records.'}</span>
            {records.length > 0 && <button type="button" className="m-btn" onClick={() => { setSearch(''); pickStatus('all'); }}>Clear filters</button>}
            {records.length === 0 && canEdit && <button type="button" className="m-btn primary" onClick={() => setEditing('new')}><HiOutlinePlus aria-hidden="true" />Add {def.singular}</button>}
          </div>
        )}
        {filtered.length > 0 && (
          <div className="master-scroll">
            <table className="m-table">
              <thead><tr>
                {def.code && heading('__code', def.code.label)}
                {columns.map(field => heading(field.key, field.short ?? field.label, field.type === 'number'))}
                {hasBom && <th className="right"><span className="m-th">Components</span></th>}
                {def.showAudit && <>{heading('__created', 'Created')}{heading('__updated', 'Updated')}<th><span className="m-th">Created by</span></th></>}
                {def.hasStatus && heading('__status', 'Status')}
                <th className="right"><span className="m-th">Actions</span></th>
              </tr></thead>
              <tbody>{visible.map(record => {
                const name = text(record.data[def.nameKey]);
                return (
                  <tr key={record.id}>
                    {def.code && <td><span className="m-code">{record.code ?? '—'}</span></td>}
                    {columns.map((field, index) => {
                      const shown = show(field, record.data[field.key], refs);
                      const blank = shown === '—';
                      return (
                        <td key={field.key} className={field.type === 'number' ? 'right num' : ''}>
                          {index === 0 ? (
                            <button type="button" className="m-row-main" title={`${shown} — open details`} onClick={() => setViewing(record.id)}>{shown}</button>
                          ) : blank ? <span className="m-muted">—</span>
                            : field.type === 'ref' || field.type === 'select' || field.type === 'checkbox' ? <span className="m-chip">{text(record.data[field.key]) === '' || field.type === 'checkbox' ? shown : text(record.data[field.key])}</span>
                              : field.type === 'number' ? shown
                                : <span className="m-clip" title={shown}>{shown}</span>}
                        </td>
                      );
                    })}
                    {hasBom && <td className="right num">{Array.isArray(record.data.components) ? record.data.components.length : 0}</td>}
                    {def.showAudit && <>
                      <td className="whitespace-nowrap text-[var(--text-2)]">{when(record.createdAt)}</td>
                      <td className="whitespace-nowrap text-[var(--text-2)]">{when(record.updatedAt)}</td>
                      <td className="text-[var(--text-2)]"><span className="m-clip" title={record.createdBy ?? ''}>{record.createdBy ?? '—'}</span></td>
                    </>}
                    {def.hasStatus && (
                      <td>{canEdit ? (
                        <button type="button" className={`m-status ${record.status}`} disabled={busy}
                          title={record.status === 'active' ? 'Click to make inactive' : 'Click to make active'}
                          aria-label={`${name} is ${record.status}. Change to ${record.status === 'active' ? 'inactive' : 'active'}.`}
                          onClick={() => void run(async () => { await api.updateMaster(kind, record.id, { status: record.status === 'active' ? 'inactive' : 'active' }); })}>
                          {record.status === 'active' ? 'Active' : 'Inactive'}
                        </button>
                      ) : <span className={`m-status ${record.status}`}>{record.status === 'active' ? 'Active' : 'Inactive'}</span>}</td>
                    )}
                    <td>
                      <div className="m-row-actions">
                        <button type="button" className="m-icon-btn" title="View details" aria-label={`View ${name}`} onClick={() => setViewing(record.id)}><HiOutlineEye aria-hidden="true" /></button>
                        {hasBom && <button type="button" className="m-icon-btn" title="Download BOM (Excel)" aria-label={`Download BOM of ${name}`} onClick={() => downloadBom(record)}><HiOutlineClipboardList aria-hidden="true" /></button>}
                        {canEdit && hasBom && <button type="button" className="m-icon-btn" title="Copy to a new record" aria-label={`Copy ${name}`} onClick={() => setCopying(record)}><HiOutlineDuplicate aria-hidden="true" /></button>}
                        {canEdit && <>
                          <button type="button" className="m-icon-btn" title="Edit" aria-label={`Edit ${name}`} onClick={() => setEditing(record)}><HiOutlinePencil aria-hidden="true" /></button>
                          <button type="button" className="m-icon-btn danger" title="Delete" aria-label={`Delete ${name}`} onClick={() => setDeleting(record)}><HiOutlineTrash aria-hidden="true" /></button>
                        </>}
                      </div>
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
        {filtered.length > 0 && (
          <div className="master-foot">
            <span>Showing <strong className="num">{current * size + 1}–{Math.min(filtered.length, current * size + size)}</strong> of <strong className="num">{filtered.length}</strong>{filtered.length !== records.length && ` (filtered from ${records.length})`}</span>
            <span className="pager">
              <button type="button" className="m-icon-btn" aria-label="Previous page" disabled={current === 0} onClick={() => setPage(current - 1)}><HiChevronLeft aria-hidden="true" /></button>
              <span className="num">Page {current + 1} of {pages}</span>
              <button type="button" className="m-icon-btn" aria-label="Next page" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}><HiChevronRight aria-hidden="true" /></button>
            </span>
          </div>
        )}
      </div>

      {viewed && !editing && !copying && (
        <RecordDrawer def={def} record={viewed} refs={refs} canEdit={canEdit} onClose={() => setViewing(null)}
          onEdit={() => setEditing(viewed)}
          {...(hasBom ? { onCopy: () => { setViewing(null); setCopying(viewed); }, onBom: () => downloadBom(viewed) } : {})} />
      )}
      {copying && <RecordDialog def={def} existing={null} copyOf={copying} refs={refs}
        onClose={() => setCopying(null)} onSaved={() => { setCopying(null); void refresh(); }} />}
      {editing && <RecordDialog def={def} existing={editing === 'new' ? null : editing} refs={refs}
        onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void refresh(); }} />}
      <ConfirmDialog open={Boolean(deleting)} onClose={() => setDeleting(null)} busy={busy}
        title={`Delete this ${def.singular}?`}
        onConfirm={() => { const target = deleting; setDeleting(null); if (target) void run(async () => { await api.deleteMaster(kind, target.id); }); }}>
        {deleting && <p><strong>{deleting.code ? `${deleting.code} — ` : ''}{text(deleting.data[def.nameKey])}</strong> will be removed. Records that already mention it keep the name they have. To stop it being used without losing it, set it to Inactive instead.</p>}
      </ConfirmDialog>
    </div>
  );
}
