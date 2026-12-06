import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import {
  HiChevronDown, HiChevronLeft, HiChevronRight, HiChevronUp, HiOutlineClipboardList,
  HiOutlineCheckCircle, HiOutlineDownload, HiOutlineDuplicate, HiOutlineEye, HiOutlineFilter, HiOutlinePencil, HiOutlinePlus, HiOutlineRefresh, HiOutlineSearch,
  HiOutlineTrash, HiOutlineUpload, HiOutlineViewBoards, HiSelector, HiX,
} from 'react-icons/hi';
import * as XLSX from 'xlsx';
import {
  MASTERS, MASTER_KINDS, isMasterKind, masterRefLabel, masterRefValue, matchesMasterFilters,
  type MasterDef, type MasterFilters, type MasterField, type MasterKind, type MasterRecord,
} from '@meltek/schema';
import { usePermission } from '../auth/session';
import { api } from '../shared/api';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { Callout, Skeleton } from '../shared/primitives';
import { MASTER_BLURB, MASTER_ICON } from './icons';
import { ImportDialog, Rise } from './ImportDialog';
import { SearchSelect } from './SearchSelect';
import { FilterPanel } from './FilterPanel';
import { AttachmentPreview, FileField, FileIcons, filesOf, type Gallery } from './Attachment';
import './master.css';

type Row = Record<string, unknown>;
type Refs = Record<string, MasterRecord[]>;
const text = (value: unknown): string => (value === undefined || value === null ? '' : String(value));
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const plain = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 4 });
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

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
  if (field.type === 'file') return filesOf(value).map(file => file.name).join(', ') || '—';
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
  if (field.type === 'file') return <FileField id={id} value={value} onChange={onChange} />;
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
    // An imported value that is not in the master yet is kept as a choice instead of being silently cleared.
    const choices = current && !options.some(option => option.value === current) ? [{ value: current, label: current }, ...options] : options;
    return <SearchSelect id={id} label={label ?? field.label} value={current} options={choices} onChange={onChange} />;
  }
  return (
    <input id={id} aria-label={label} className={`m-input ${field.type === 'number' ? 'num' : ''}`} type={field.type === 'number' ? 'number' : 'text'}
      min={field.type === 'number' ? 0 : undefined} step="any" value={text(value)} onChange={event => onChange(event.target.value)} />
  );
}

function RecordDialog({ def, existing, copyOf, refs, onClose, onSaved, onAdded }: {
  def: MasterDef; existing: MasterRecord | null; copyOf?: MasterRecord | null; refs: Refs; onClose: () => void; onSaved: () => void; onAdded?: () => void;
}) {
  const [data, setData] = useState<Row>(() => structuredClone(existing?.data ?? (copyOf ? { ...copyOf.data, [def.nameKey]: `${text(copyOf.data[def.nameKey])} (copy)` } : {})));
  const [status, setStatus] = useState<'active' | 'inactive'>(existing?.status ?? 'active');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const reduce = useReducedMotion();
  const Icon = MASTER_ICON[def.kind];
  const title = existing ? `Edit ${def.singular}` : copyOf ? `Copy ${def.singular}` : `Add ${def.singular}`;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);
  const rowsOf = (key: string): Row[] => (Array.isArray(data[key]) ? data[key] as Row[] : []);
  const setRows = (key: string, rows: Row[]) => setData(previous => ({ ...previous, [key]: rows }));

  const submit = async (another = false) => {
    // Point at the empty required boxes here; the server checks everything again on save.
    const empty = def.fields.filter(field => field.required && field.type !== 'checkbox' && text(data[field.key]).trim() === '');
    setMissing(empty.map(field => field.key)); setSaved(null);
    if (empty.length) { setError(`Fill in: ${empty.map(field => field.label).join(', ')}.`); return; }
    setBusy(true); setError(null);
    try {
      const body = def.hasStatus ? { data, status } : { data };
      const record = existing ? await api.updateMaster(def.kind, existing.id, body) : await api.createMaster(def.kind, body);
      if (another) {
        // Keep the window open for the next one: clear the boxes, keep the status, say what was saved.
        setSaved(`${record.code ?? text(record.data[def.nameKey])} saved.`); setData({}); setRound(count => count + 1); onAdded?.();
      } else onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That did not save.');
    } finally { setBusy(false); }
  };

  return (
    <motion.div className="m-import-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
      onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <motion.div className="m-record" role="dialog" aria-modal="true" aria-label={title}
        initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 26 }} animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 14 }} transition={{ type: 'spring', stiffness: 320, damping: 28 }}>
        <header>
          <span className="master-icon"><Icon aria-hidden="true" /></span>
          <div className="m-record-title">
            <h2><Rise by="letter" text={title} /></h2>
            {def.code && <p>{existing?.code ? <><span>{def.code.label}</span><span className="m-code">{existing.code}</span></> : `${def.code.label} is assigned automatically when you save.`}</p>}
          </div>
          {def.hasStatus && (
            <button type="button" role="switch" aria-checked={status === 'active'} className="m-switch" title="Active records can be chosen in other forms; inactive ones are kept but hidden from choices."
              onClick={() => setStatus(status === 'active' ? 'inactive' : 'active')}>
              <span className="m-switch-track"><motion.span layout className="m-switch-knob" transition={{ type: 'spring', stiffness: 500, damping: 32 }} /></span>
              {status === 'active' ? 'Active' : 'Inactive'}
            </button>
          )}
          <button type="button" className="m-icon-btn" aria-label="Close" disabled={busy} onClick={onClose}><HiX aria-hidden="true" /></button>
        </header>
        <form key={round} className="m-form m-record-body" noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
          {sectionsOf(def).map((section, at) => (
            <motion.section key={section.title} className="m-form-section" initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.08 + at * 0.06, duration: 0.3, ease: 'easeOut' }}>
              <h4 className="m-section-title">{section.title}</h4>
              <div className="m-form-grid">
                {section.fields.map(field => (
                  <div key={field.key} className={`m-field ${field.type === 'textarea' || field.type === 'file' ? 'wide' : ''}`} data-invalid={missing.includes(field.key) && text(data[field.key]).trim() === ''}>
                    <label htmlFor={`f-${field.key}`}>{field.label}{field.money && ' (₹)'}{field.required && <span className="req"> *</span>}</label>
                    <FieldInput id={`f-${field.key}`} field={field} value={data[field.key]} refs={refs}
                      onChange={value => setData(previous => ({ ...previous, [field.key]: value }))} />
                  </div>
                ))}
              </div>
            </motion.section>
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
        <footer>
          <AnimatePresence>
            {saved && <motion.span key={saved} className="m-saved" role="status" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}><HiOutlineCheckCircle aria-hidden="true" />{saved} Add the next one.</motion.span>}
          </AnimatePresence>
          <button type="button" className="m-btn quiet" disabled={busy} onClick={onClose}>{saved ? 'Close' : 'Cancel'}</button>
          {!existing && onAdded && <button type="button" className="m-btn" disabled={busy} onClick={() => void submit(true)}>Save and add another</button>}
          <button type="button" className="m-btn primary" onClick={() => void submit()} disabled={busy}>{busy ? 'Saving…' : existing ? 'Save changes' : `Save ${def.singular}`}</button>
        </footer>
      </motion.div>
    </motion.div>
  );
}

/** Read-only view of one record: every field, its sub-lists and who created it. */
function RecordDrawer({ def, record, refs, canEdit, onClose, onEdit, onCopy, onBom, onFile }: {
  def: MasterDef; record: MasterRecord; refs: Refs; canEdit: boolean; onClose: () => void; onFile: (gallery: Gallery) => void;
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
                    <dd className={field.type === 'number' ? 'num' : ''}>
                      {field.type === 'file' && filesOf(record.data[field.key]).length ? <FileIcons files={filesOf(record.data[field.key])} max={8} onOpen={onFile} /> : show(field, record.data[field.key], refs)}
                    </dd>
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
    ...def.fields.filter(field => field.type !== 'file').map(field => ({ header: field.label, key: field.key })),
    ...(def.hasStatus ? [{ header: 'Status', key: '__status' }] : []),
  ];
}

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
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<Gallery | null>(null);
  const [filters, setFilters] = useState<MasterFilters>({});
  const [filtering, setFiltering] = useState(false);
  const filterCount = Object.keys(filters).length;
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
  const active = useMemo(() => records.filter(record => record.status === 'active').length, [records]);
  // When the columns do not fit, everything up to HSN/SAC (or the name, where there is no HSN) stays pinned on the left, Actions on the right.
  const hsnAt = columns.findIndex(field => field.key === 'hsn');
  const freezeIds = [...(def.code ? ['__code'] : []), ...columns.slice(0, Math.max(hsnAt, 0) + 1).map(field => field.key)];
  const scroller = useRef<HTMLDivElement>(null);
  const [lefts, setLefts] = useState<number[]>([]);
  const [edges, setEdges] = useState({ left: false, right: false });
  const freeze = (id: string) => {
    const at = freezeIds.indexOf(id);
    return at < 0 ? {} : { 'data-fi': at, 'data-last': at === freezeIds.length - 1 || undefined, style: { left: lefts[at] ?? 0 } };
  };

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const rows = records.filter(record => (status === 'all' || record.status === status) && matchesMasterFilters(def, record, filters)
      && (!needle || text(record.code).toLowerCase().includes(needle)
        || def.fields.some(field => (field.type === 'file' ? show(field, record.data[field.key], {}) : text(record.data[field.key])).toLowerCase().includes(needle))));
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
  }, [records, search, status, sort, def, filters]);

  const columnKey = freezeIds.join() + columns.map(field => field.key).join();
  useLayoutEffect(() => {
    const box = scroller.current;
    const table = box?.querySelector('table');
    if (!box || !table) return;
    const measure = () => {
      let at = 0;
      const next = [...table.querySelectorAll<HTMLElement>('thead th[data-fi]')].map(th => { const left = at; at += th.getBoundingClientRect().width; return left; });
      setLefts(previous => (previous.length === next.length && previous.every((value, index) => Math.abs(value - next[index]!) < 0.5) ? previous : next));
      const edge = { left: box.scrollLeft > 1, right: box.scrollLeft + box.clientWidth < box.scrollWidth - 1 };
      setEdges(previous => (previous.left === edge.left && previous.right === edge.right ? previous : edge));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(table); watch.observe(box);
    box.addEventListener('scroll', measure, { passive: true });
    return () => { watch.disconnect(); box.removeEventListener('scroll', measure); };
  }, [filtered.length > 0, columnKey]);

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

  const heading = (id: string, label: string, right = false, kind = '') => (
    <th key={id} className={`${right ? 'right' : ''} ${kind}`} {...freeze(id)} aria-sort={sort.key === id ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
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
      {notice && <Callout tone={notice.tone === 'ok' ? 'info' : 'warn'} title={notice.tone === 'ok' ? 'Done' : 'That did not work'}>{notice.text}</Callout>}

      <div className="master-card">
        {/* One line: what this is, find, filter, then the actions. */}
        <div className="master-bar">
          <div className="master-bar-title">
            <span className="master-icon"><Icon aria-hidden="true" /></span>
            <h1>{def.title}</h1>
            <span className="m-count" title="Total records">{plain.format(records.length)}</span>
          </div>
          <div className="m-search">
            <HiOutlineSearch aria-hidden="true" />
            <input type="search" placeholder={`Search ${def.title.toLowerCase()}…`} aria-label={`Search ${def.title}`}
              value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} />
          </div>
          <div className="m-tabs" role="group" aria-label="Filter by status">
            {def.hasStatus && (['active', 'inactive'] as const).map(option => (
              <button key={option} type="button" className="m-tab" data-tone={option} aria-pressed={status === option}
                onClick={() => pickStatus(status === option ? 'all' : option)}>
                {option === 'active' ? 'Active' : 'Inactive'}
                <span className="m-count">{option === 'active' ? active : records.length - active}</span>
              </button>
            ))}
            <button type="button" className="m-tab reset" disabled={!search && status === 'all' && !sort.key && !filterCount} title="Clear the search, filters and sorting"
              onClick={() => { setSearch(''); setSort({ key: '', dir: 1 }); setFilters({}); pickStatus('all'); }}>
              <HiOutlineRefresh aria-hidden="true" />Reset
            </button>
          </div>
          <span className="spacer" />
          <div className="master-actions">
            <button type="button" className="m-tool m-filter-btn" data-on={filterCount > 0} title="Filter by columns" aria-label={`Filters${filterCount ? `, ${filterCount} applied` : ''}`}
              onClick={() => setFiltering(true)}><HiOutlineFilter aria-hidden="true" />{filterCount > 0 && <span className="m-badge">{filterCount}</span>}</button>
            <button type="button" className="m-tool" disabled={!records.length} title="Export the rows shown to Excel" aria-label="Export to Excel"
              onClick={() => download(filtered, `${fileName(def.title)}.xlsx`)}><HiOutlineDownload aria-hidden="true" /></button>
            {canEdit && <button type="button" className="m-tool" title="Import from Excel" aria-label="Import from Excel"
              onClick={() => setImporting(true)}><HiOutlineUpload aria-hidden="true" /></button>}
            {listable.length > 2 && (
              <details className="m-menu">
                <summary className="m-tool" title="Choose columns" aria-label="Choose columns"><HiOutlineViewBoards aria-hidden="true" />{hidden.length > 0 && <span className="dot" />}</summary>
                <div className="m-menu-panel">
                  {listable.slice(1).map(field => (
                    <label key={field.key} className="m-check"><input type="checkbox" checked={!hidden.includes(field.key)} onChange={() => toggleColumn(field.key)} />{field.label}</label>
                  ))}
                </div>
              </details>
            )}
            {canEdit && <button type="button" className="m-btn primary" onClick={() => setEditing('new')}><HiOutlinePlus aria-hidden="true" />Add {def.singular}</button>}
          </div>
        </div>

        {list.isLoading && <div className="flex flex-col gap-3 p-5" role="status" aria-label="Loading"><Skeleton className="h-6 w-full" /><Skeleton className="h-6 w-full" /><Skeleton className="h-6 w-2/3" /></div>}
        {list.isError && <div className="p-5"><Callout tone="warn" title="The list could not be loaded">{list.error.message}</Callout></div>}
        {list.isSuccess && filtered.length === 0 && (
          <div className="master-empty">
            <span className="master-icon"><Icon aria-hidden="true" /></span>
            <strong>{records.length ? 'Nothing matches these filters' : `No ${def.title.toLowerCase()} yet`}</strong>
            <span>{records.length ? 'Clear the search and filters to see every record.' : canEdit ? 'Add the first one, or import an Excel sheet.' : 'An approver or administrator can add records.'}</span>
            {records.length > 0 && <button type="button" className="m-btn" onClick={() => { setSearch(''); setFilters({}); pickStatus('all'); }}>Clear filters</button>}
            {records.length === 0 && canEdit && <button type="button" className="m-btn primary" onClick={() => setEditing('new')}><HiOutlinePlus aria-hidden="true" />Add {def.singular}</button>}
          </div>
        )}
        {filtered.length > 0 && (
          <div ref={scroller} className="master-scroll m-grid" data-left={edges.left} data-right={edges.right}>
            <table className="m-table">
              <thead><tr>
                {def.code && heading('__code', def.code.label, false, 'm-fit')}
                {columns.map((field, index) => heading(field.key, field.short ?? field.label, field.type === 'number', index === 0 ? 'm-flex m-name' : field.type === 'text' ? 'm-flex' : 'm-fit'))}
                {hasBom && <th className="right"><span className="m-th">Components</span></th>}
                {def.showAudit && <>{heading('__created', 'Created')}{heading('__updated', 'Updated')}<th><span className="m-th">Created by</span></th></>}
                {def.hasStatus && heading('__status', 'Status', false, 'm-fit')}
                <th className="right m-actions"><span className="m-th">Actions</span></th>
              </tr></thead>
              <tbody>{visible.map(record => {
                const name = text(record.data[def.nameKey]);
                return (
                  <tr key={record.id}>
                    {def.code && <td {...freeze('__code')}><span className="m-code">{record.code ?? '—'}</span></td>}
                    {columns.map((field, index) => {
                      const shown = show(field, record.data[field.key], refs);
                      const blank = shown === '—';
                      return (
                        <td key={field.key} {...freeze(field.key)} className={field.type === 'number' ? 'right num' : index === 0 || field.type === 'text' ? 'm-flex' : ''}>
                          {index === 0 ? (
                            <button type="button" className="m-row-main" title={`${shown} — open details`} onClick={() => setViewing(record.id)}>{shown}</button>
                          ) : field.type === 'file' && !blank ? <FileIcons files={filesOf(record.data[field.key])} onOpen={setPreview} />
                            : blank ? <span className="m-muted">—</span>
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
                    <td className="m-actions">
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
              <label className="flex items-center gap-1.5">Rows
                <select className="m-select" value={size} onChange={event => { setSize(Number(event.target.value)); setPage(0); }}>
                  {[25, 50, 100].map(option => <option key={option} value={option}>{option}</option>)}
                </select>
              </label>
              <button type="button" className="m-icon-btn" aria-label="Previous page" disabled={current === 0} onClick={() => setPage(current - 1)}><HiChevronLeft aria-hidden="true" /></button>
              <span className="num">Page {current + 1} of {pages}</span>
              <button type="button" className="m-icon-btn" aria-label="Next page" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}><HiChevronRight aria-hidden="true" /></button>
            </span>
          </div>
        )}
      </div>

      {viewed && !editing && !copying && (
        <RecordDrawer def={def} record={viewed} refs={refs} canEdit={canEdit} onClose={() => setViewing(null)} onFile={setPreview}
          onEdit={() => setEditing(viewed)}
          {...(hasBom ? { onCopy: () => { setViewing(null); setCopying(viewed); }, onBom: () => downloadBom(viewed) } : {})} />
      )}
      <AnimatePresence>
        {copying && <RecordDialog key="copy" def={def} existing={null} copyOf={copying} refs={refs}
          onClose={() => setCopying(null)} onSaved={() => { setCopying(null); void refresh(); }} />}
        {editing && <RecordDialog key="edit" def={def} existing={editing === 'new' ? null : editing} refs={refs}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void refresh(); }}
          {...(editing === 'new' ? { onAdded: () => void refresh() } : {})} />}
      </AnimatePresence>
      <FilterPanel def={def} records={records} filters={filters} shown={filtered.length} open={filtering}
        onChange={next => { setFilters(next); setPage(0); }} onClose={() => setFiltering(false)} />
      <AttachmentPreview gallery={preview} onClose={() => setPreview(null)} />
      <ImportDialog def={def} open={importing} onClose={() => setImporting(false)} onImported={() => void refresh()}
        onFormat={() => download([], `${fileName(def.singular)}_format.xlsx`)} />
      <ConfirmDialog open={Boolean(deleting)} onClose={() => setDeleting(null)} busy={busy}
        title={`Delete this ${def.singular}?`}
        onConfirm={() => { const target = deleting; setDeleting(null); if (target) void run(async () => { await api.deleteMaster(kind, target.id); }); }}>
        {deleting && <p><strong>{deleting.code ? `${deleting.code} — ` : ''}{text(deleting.data[def.nameKey])}</strong> will be removed. Records that already mention it keep the name they have. To stop it being used without losing it, set it to Inactive instead.</p>}
      </ConfirmDialog>
    </div>
  );
}
