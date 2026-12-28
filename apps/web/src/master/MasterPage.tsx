import { allowedFor, useCompany } from '../shared/company';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import {
  HiChevronDoubleLeft, HiChevronDoubleRight, HiChevronDown, HiChevronLeft, HiChevronRight, HiChevronUp, HiOutlineClipboardList,
  HiOutlineCheckCircle, HiOutlineDownload, HiOutlineDuplicate, HiOutlineEye, HiOutlineFilter, HiOutlineLightningBolt, HiOutlinePencil, HiOutlinePlus, HiOutlineRefresh, HiOutlineSearch,
  HiOutlineTrash, HiOutlineUpload, HiOutlineViewBoards, HiSelector, HiX,
} from 'react-icons/hi';
import { saveWorkbook, type SheetColumn, type SheetSpec } from '../shared/xlsxWriter';
import {
  MASTERS, MASTER_KINDS, isMasterKind, masterPermission, masterRefLabel, masterRefValue, matchesMasterFilters, matchesMasterSearch,
  type MasterDef, type MasterFilters, type MasterField, type MasterKind, type MasterRecord,
} from '@meltek/schema';
import { useCurrentUser, usePermission, useSession } from '../auth/session';
import { api } from '../shared/api';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { Callout, Skeleton } from '../shared/primitives';
import { useKept } from '../shared/useKept';
import { MASTER_BLURB, MASTER_ICON } from './icons';
import { ImportDialog, Rise } from './ImportDialog';
import { SearchSelect } from './SearchSelect';
import { RowMenu } from './RowMenu';
import { ALT, MOD, ShortcutHelp, modKey, typing } from './shortcuts';
import { FilterPanel } from './FilterPanel';
import { AttachmentPreview, FileField, FileIcons, FileList, filesOf, type Gallery } from './Attachment';
import { BomSheet } from './BomSheet';
import './master.css';

type Row = Record<string, unknown>;
type Refs = Record<string, MasterRecord[]>;
const text = (value: unknown): string => (value === undefined || value === null ? '' : Array.isArray(value) ? value.join(', ') : String(value));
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
    const label = (item: unknown) => {
      const hit = (field.ref ?? []).flatMap(kind => refs[kind] ?? []).find(record => masterRefValue(record) === item);
      return hit ? masterRefLabel(hit) : String(item);
    };
    return Array.isArray(value) ? value.map(label).join(', ') || '—' : label(value);
  }
  return String(value);
}

function FieldInput({ field, value, onChange, refs, id, label, exclude }: {
  field: MasterField; value: unknown; onChange: (value: unknown) => void; refs: Refs; id?: string; label?: string; exclude?: unknown[];
}) {
  if (field.type === 'file') return <FileField id={id} value={value} onChange={onChange} />;
  if (field.type === 'checkbox') {
    return <span className="m-check"><input id={id} aria-label={label} type="checkbox" checked={value === true} onChange={event => onChange(event.target.checked)} /> Yes</span>;
  }
  if (field.type === 'textarea') {
    return <textarea id={id} aria-label={label} rows={3} className="m-input" value={text(value)} onChange={event => onChange(event.target.value)} />;
  }
  if (field.multiple) {
    // Few companies: tick boxes beat a dropdown. Nothing ticked = allowed for all of them.
    const picked = Array.isArray(value) ? value.map(String) : [];
    const options = (field.ref ?? []).flatMap(kind => (refs[kind] ?? []).filter(record => record.status === 'active').map(masterRefValue));
    const all = [...picked.filter(item => !options.includes(item)), ...options];
    return (
      <div id={id} role="group" aria-label={label ?? field.label} className="m-picks">
        {all.map(item => (
          <label key={item} className="m-pick">
            <input type="checkbox" checked={picked.includes(item)}
              onChange={event => onChange(event.target.checked ? [...picked, item] : picked.filter(other => other !== item))} />
            {item}
          </label>
        ))}
        {all.length === 0 && <span className="m-muted">Add companies in Vertical Master first.</span>}
        <span className="m-picks-hint">{picked.length ? `Allowed for ${picked.length} of ${all.length}.` : 'None ticked = shows only when All companies is chosen in the top bar.'}</span>
      </div>
    );
  }
  if (field.type === 'select' || field.type === 'ref') {
    const options = field.type === 'select'
      ? (field.options ?? []).map(option => ({ value: option, label: option }))
      : (field.ref ?? []).flatMap(kind => (refs[kind] ?? []).filter(record => record.status === 'active' && !exclude?.includes(masterRefValue(record)))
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
  const company = useCompany();
  // A new record starts ticked for the company chosen in the top bar.
  const fresh = (): Row => (company && def.fields.some(field => field.key === 'companies') ? { companies: [company] } : {});
  const [data, setData] = useState<Row>(() => structuredClone(existing?.data ?? (copyOf ? { ...copyOf.data } : fresh())));
  const [status, setStatus] = useState<'active' | 'inactive'>(existing?.status ?? 'active');
  const [asking, setAsking] = useState(false);
  // Closing with unsaved changes asks first; the baseline moves after each "save and add another".
  const [base, setBase] = useState(() => JSON.stringify({ data, status }));
  const [leaving, setLeaving] = useState(false);
  // Save and row removal ask first.
  const [confirm, setConfirm] = useState<{ title: string; body: string; label: string; run: () => void } | null>(null);
  const tryClose = () => { if (busy) return; if (JSON.stringify({ data, status }) !== base) setLeaving(true); else onClose(); };
  const closeRef = useRef(tryClose); closeRef.current = tryClose;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const reduce = useReducedMotion();
  const Icon = MASTER_ICON[def.kind];
  const title = existing ? `Edit ${def.singular}` : copyOf ? `Copy ${def.singular}` : `Add ${def.singular}`;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (asking || leaving || confirm) return; // the confirm window handles its own keys
      if (event.key === 'Escape') closeRef.current();
      else if (modKey(event) && (event.key.toLowerCase() === 's' || event.key === 'Enter')) {
        event.preventDefault();
        if (!busy) void submitRef.current(event.shiftKey && !existing && Boolean(onAdded));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, existing, onAdded, asking, leaving, confirm]);
  const submitRef = useRef<(another?: boolean) => Promise<void>>(async () => {});
  // The picked item's stock unit, shown beside its quantity.
  const unitOf = (fields: readonly MasterField[], row: Row) => {
    const pick = fields.find(field => field.type === 'ref');
    const hit = pick && (pick.ref ?? []).flatMap(kind => refs[kind] ?? []).find(record => masterRefValue(record) === row[pick.key]);
    return hit ? text(hit.data.stockUom ?? hit.data.uom) : '';
  };
  const rowsOf = (key: string): Row[] => (Array.isArray(data[key]) ? data[key] as Row[] : []);
  const setRows = (key: string, rows: Row[]) => setData(previous => ({ ...previous, [key]: rows }));

  const submit = async (another = false) => {
    // Point at the empty required boxes here; the server checks everything again on save.
    const empty = def.fields.filter(field => field.required && field.type !== 'checkbox' && text(data[field.key]).trim() === '');
    setMissing(empty.map(field => field.key)); setSaved(null);
    if (empty.length) { setError(`Fill in: ${empty.map(field => field.label).join(', ')}.`); return; }
    const name = existing?.code ?? (text(data[def.nameKey]) || `this ${def.singular}`);
    setConfirm({
      title: existing ? `Save changes to ${name}?` : `Save this new ${def.singular}?`,
      body: existing ? `Your changes to ${name} will be saved and recorded in its history.` : `${text(data[def.nameKey]) || `The new ${def.singular}`} will be added to ${def.title}.`,
      label: existing ? 'Save changes' : 'Save', run: () => void save(another),
    });
  };
  const save = async (another: boolean) => {
    setBusy(true); setError(null);
    try {
      const body = def.hasStatus ? { data, status } : { data };
      const record = existing ? await api.updateMaster(def.kind, existing.id, body) : await api.createMaster(def.kind, body);
      if (another) {
        // Keep the window open for the next one: clear the boxes, keep the status, say what was saved.
        setSaved(`${record.code ?? text(record.data[def.nameKey])} saved.`); setData(fresh()); setBase(JSON.stringify({ data: fresh(), status })); setRound(count => count + 1); onAdded?.();
      } else onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That did not save.');
    } finally { setBusy(false); }
  };
  submitRef.current = submit;

  return (
    <motion.div className="m-import-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
      onMouseDown={event => { if (event.target === event.currentTarget) tryClose(); }}>
      <motion.div className="m-record" role="dialog" aria-modal="true" aria-label={title}
        initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: 26 }} animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 14 }} transition={{ type: 'spring', stiffness: 320, damping: 28 }}>
        <header>
          <span className="master-icon"><Icon aria-hidden="true" /></span>
          <div className="m-record-title">
            <h2><Rise by="letter" text={title} /></h2>
            {def.code && <p>{existing?.code ? <><span>{def.code.label}</span><span className="m-code">{existing.code}</span></> : `${def.code.label} is assigned automatically when you save.`}</p>}
            {copyOf && <p className="m-copy-note">Copied from {copyOf.code ?? text(copyOf.data[def.nameKey])}. Change the {(def.fields.find(f => f.key === def.nameKey)?.label ?? 'name').toLowerCase()} before saving: two {def.title.toLowerCase()} can't share one.</p>}
          </div>
          {def.hasStatus && (
            <button type="button" role="switch" aria-checked={status === 'active'} className="m-switch" title="Active records can be chosen in other forms; inactive ones are kept but hidden from choices."
              onClick={() => setAsking(true)}>
              <span className="m-switch-track"><motion.span layout className="m-switch-knob" transition={{ type: 'spring', stiffness: 500, damping: 32 }} /></span>
              {status === 'active' ? 'Active' : 'Inactive'}
            </button>
          )}
          <button type="button" className="m-icon-btn" aria-label="Close" disabled={busy} onClick={tryClose}><HiX aria-hidden="true" /></button>
        </header>
        <ConfirmDialog open={Boolean(confirm)} onClose={() => setConfirm(null)} title={confirm?.title ?? ''} confirmLabel={confirm?.label}
          onConfirm={() => { const next = confirm; setConfirm(null); next?.run(); }}>
          <p>{confirm?.body}</p>
        </ConfirmDialog>
        <ConfirmDialog open={leaving} onClose={() => setLeaving(false)} title="Discard your changes?" confirmLabel="Discard changes"
          onConfirm={() => { setLeaving(false); onClose(); }}>
          <p>You have changes in this {def.singular} that are not saved. Choose <strong>Cancel</strong> to go back and save them, or discard them and close.</p>
        </ConfirmDialog>
        <ConfirmDialog open={asking} onClose={() => setAsking(false)} title={`Make this ${def.singular} ${status === 'active' ? 'inactive' : 'active'}?`} confirmLabel={status === 'active' ? 'Make inactive' : 'Make active'}
          onConfirm={() => { setStatus(status === 'active' ? 'inactive' : 'active'); setAsking(false); }}>
          <p><strong>{existing?.code ?? (text(data[def.nameKey]) || `This ${def.singular}`)}</strong> {status === 'active' ? 'will stop appearing in the choices on other forms once you save. It is kept, with its history, and you can make it Active again at any time.' : 'will appear again in the choices on other forms once you save.'}</p>
        </ConfirmDialog>
        <form key={round} className="m-form m-record-body" noValidate onSubmit={event => { event.preventDefault(); void submit(); }}>
          {sectionsOf(def).map((section, at) => (
            <motion.section key={section.title} className="m-form-section" initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.08 + at * 0.06, duration: 0.3, ease: 'easeOut' }}>
              <h4 className="m-section-title">{section.title}</h4>
              <div className="m-form-grid">
                {section.fields.map(field => (
                  <div key={field.key} className={`m-field ${field.key === def.nameKey || field.type === 'textarea' || field.type === 'file' || field.multiple ? 'wide' : ''}`} data-invalid={missing.includes(field.key) && text(data[field.key]).trim() === ''}>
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
                            <div className="m-qty">
                              <FieldInput field={field} value={row[field.key]} refs={refs} label={`${field.label}, row ${index + 1}`}
                                exclude={field.type === 'ref' ? rowsOf(group.key).filter((_, i) => i !== index).map(other => other[field.key]) : undefined}
                                onChange={value => setRows(group.key, rowsOf(group.key).map((r, i) => (i === index ? { ...r, [field.key]: value } : r)))} />
                              {field.type === 'number' && unitOf(group.fields, row) && <span className="m-chip">{unitOf(group.fields, row)}</span>}
                            </div>
                          </td>
                        ))}
                        <td><button type="button" className="m-icon-btn danger" title="Remove this row" aria-label={`Remove row ${index + 1}`}
                          onClick={() => setConfirm({ title: `Remove row ${index + 1}?`, body: `${text(row[group.fields[0].key]) || 'This empty row'} will be taken out of the ${group.label.toLowerCase()}. Nothing is saved until you save the record.`, label: 'Remove row',
                            run: () => setRows(group.key, rowsOf(group.key).filter((_, i) => i !== index)) })}><HiOutlineTrash aria-hidden="true" /></button></td>
                      </tr>
                    ))}</tbody>
                  </table>
                  <button type="button" className="m-btn" style={{ marginTop: 8 }} onClick={() => setRows(group.key, [...rowsOf(group.key), {}])}><HiOutlinePlus aria-hidden="true" />{group.addLabel}</button>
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
          <button type="button" className="m-btn quiet" disabled={busy} onClick={tryClose}>{saved ? 'Close' : 'Cancel'}</button>
          {!existing && onAdded && <button type="button" className="m-btn" disabled={busy} onClick={() => void submit(true)}>Save and add another</button>}
          <button type="button" className="m-btn primary" onClick={() => void submit()} disabled={busy} title={`${MOD}+S`}>{busy ? 'Saving…' : existing ? 'Save changes' : `Save ${def.singular}`}</button>
        </footer>
      </motion.div>
    </motion.div>
  );
}

/** Read-only view of one record: every field, its sub-lists and who created it. */
/** Page numbers to show: the first, the last, and two either side of the current one; null marks a gap. */
function pageList(current: number, pages: number): (number | null)[] {
  const out: (number | null)[] = [];
  for (let page = 0; page < pages; page++) {
    if (page === 0 || page === pages - 1 || Math.abs(page - current) <= 1) out.push(page);
    else if (out[out.length - 1] !== null) out.push(null);
  }
  return out;
}

/** The figures worth seeing first, when the master has them; the unit field shown beside each. */
/** A unit of measure as a soft coloured pill. The same unit always gets the same colour, so Nos and Kgs tell apart at a glance. */
function UnitChip({ unit }: { unit: string }) {
  let hue = 0;
  for (const char of unit.toLowerCase()) hue = (hue * 31 + char.charCodeAt(0)) % 360;
  return <span className="m-unit" style={{ '--h': hue } as React.CSSProperties}>{unit}</span>;
}

const VERB: Record<string, string> = { create: 'Created', update: 'Edited', import: 'Updated by import', delete: 'Deleted' };

/** Who changed what and when, newest first, ending with who created the record. */
function History({ kind, record }: { kind: MasterKind; record: MasterRecord }) {
  const history = useQuery({ queryKey: ['master', kind, record.id, 'history', record.updatedAt], queryFn: () => api.masterHistory(kind, record.id) });
  if (history.isPending) return <p className="m-unset">Loading history…</p>;
  if (history.isError) return <p className="m-unset">History could not be loaded.</p>;
  const { entries, createdAt, createdBy, createdByName } = history.data;
  // The create entry repeats what the record already says; edits and imports are what people look for.
  const changes = entries.filter(entry => entry.action !== 'create');
  const who = (name: string | null, email: string) => name || email || 'Someone';
  // Grouped by who made the change, in order of their latest change; created-by goes last as before.
  const people = [...new Set(changes.map(entry => who(entry.actorName, entry.actor)))];
  return (
    <div className="m-history-groups">
      {people.map(person => {
        const theirs = changes.filter(entry => who(entry.actorName, entry.actor) === person);
        return (
          <details key={person} className="m-history-group">
            <summary><strong>{person}</strong><span>{theirs.length} {theirs.length === 1 ? 'change' : 'changes'}</span><time dateTime={theirs[0].at}>last {when(theirs[0].at)}</time></summary>
            <ol className="m-timeline m-history">
              {theirs.map(entry => (
                <li key={entry.id}>
                  <div className="m-history-head">
                    <span>{VERB[entry.action] ?? entry.action}</span>
                    <time dateTime={entry.at} title={entry.actor}>{when(entry.at)}</time>
                  </div>
                  {entry.changes.length > 0 ? (
                    <ul className="m-history-changes">
                      {entry.changes.map(change => (
                        <li key={change.key}>
                          <span className="m-history-field">{change.label}</span>
                          <span className="m-history-from">{change.from || 'empty'}</span>
                          <span aria-label="changed to">→</span>
                          <span className="m-history-to">{change.to || 'empty'}</span>
                        </li>
                      ))}
                    </ul>
                  ) : <small className="m-unset">Saved with no changes.</small>}
                </li>
              ))}
            </ol>
          </details>
        );
      })}
      <p className="m-history-created"><strong>{who(createdByName, createdBy)}</strong> created this record · <time dateTime={createdAt} title={createdBy}>{when(createdAt)}</time></p>
    </div>
  );
}

const HIGHLIGHTS: { key: string; label?: string; unit?: string; suffix?: string }[] = [
  { key: 'basePrice' }, { key: 'stockQty', label: 'In stock', unit: 'stockUom' }, { key: 'moq', label: 'MOQ', unit: 'purchaseUom' }, { key: 'gstPercent', label: 'GST', suffix: '%' },
];

function RecordDrawer({ def, record, refs, canEdit, canCreate, onClose, onEdit, onCopy, onBom, onFile, onStep, position }: {
  def: MasterDef; record: MasterRecord; refs: Refs; canEdit: boolean; canCreate: boolean; onClose: () => void; onFile: (gallery: Gallery) => void;
  onEdit: () => void; onCopy?: () => void; onBom?: () => void; onStep: (by: -1 | 1) => void; position: { at: number; of: number };
}) {
  const reduce = useReducedMotion();
  const Icon = MASTER_ICON[def.kind];
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Keys belong to whatever sits on top: a field being typed in, or the file preview.
      if ((event.target as HTMLElement | null)?.closest('input, textarea, select') || document.querySelector('.m-preview')) return;
      if (event.key === 'Escape') onClose();
      else if (modKey(event) && event.key.toLowerCase() === 'd') { event.preventDefault(); if (canCreate) onCopy?.(); }
      else if (event.key.toLowerCase() === 'e' && !event.ctrlKey && !event.metaKey && !event.altKey && canEdit) { event.preventDefault(); onEdit(); }
      else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') { event.preventDefault(); onStep(1); }
      else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') { event.preventDefault(); onStep(-1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onStep, onEdit, onCopy, canEdit, canCreate]);

  const fieldOf = (key: string) => def.fields.find(field => field.key === key);
  const stats = HIGHLIGHTS.flatMap(item => {
    const field = fieldOf(item.key);
    if (!field) return [];
    const value = record.data[item.key];
    const unit = item.unit ? text(record.data[item.unit]) : '';
    return [{ label: item.label ?? field.label, value: show(field, value, refs) === '—' ? '—' : `${show(field, value, refs)}${item.suffix ?? ''}`, unit: show(field, value, refs) === '—' ? '' : unit }];
  });
  const price = Number(record.data.basePrice); const stock = Number(record.data.stockQty);
  const stockValue = fieldOf('basePrice') && fieldOf('stockQty') && Number.isFinite(price) && Number.isFinite(stock) && record.data.basePrice !== undefined && record.data.stockQty !== undefined ? price * stock : null;
  const description = text(record.data.description);
  const shown = new Set(['description', def.nameKey, ...stats.length ? HIGHLIGHTS.map(item => item.key) : []]);
  const rise = (at: number) => (reduce ? {} : { initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { delay: 0.06 + at * 0.05, duration: 0.28, ease: 'easeOut' as const } });

  return (
    <>
      <motion.div className="m-drawer-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} aria-hidden="true" />
      <motion.aside className="m-drawer m-detail" role="dialog" aria-modal="true" aria-label={`${def.singular} details`}
        initial={reduce ? { opacity: 0 } : { x: '100%' }} animate={{ x: 0, opacity: 1 }} exit={reduce ? { opacity: 0 } : { x: '100%' }}
        transition={{ type: 'spring', stiffness: 360, damping: 36 }}>
        <header className="m-detail-head">
          <div className="m-detail-top">
            <span className="master-icon"><Icon aria-hidden="true" /></span>
            <div className="m-detail-meta">
              {record.code && <span className="m-detail-code">{record.code}</span>}
              {def.hasStatus && <span className={`m-status ${record.status}`}>{record.status === 'active' ? 'Active' : 'Inactive'}</span>}
            </div>
            <div className="m-detail-nav">
              <span className="num">{position.at + 1} / {position.of}</span>
              <button type="button" className="m-icon-btn" aria-label="Previous record" title="Previous (↑)" disabled={position.of < 2} onClick={() => onStep(-1)}><HiChevronUp aria-hidden="true" /></button>
              <button type="button" className="m-icon-btn" aria-label="Next record" title="Next (↓)" disabled={position.of < 2} onClick={() => onStep(1)}><HiChevronDown aria-hidden="true" /></button>
              <button type="button" className="m-icon-btn" aria-label="Close details" autoFocus onClick={onClose}><HiX aria-hidden="true" /></button>
            </div>
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={record.id} initial={reduce ? false : { opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={reduce ? {} : { opacity: 0, x: -10 }} transition={{ duration: 0.18 }}>
              <h2>{text(record.data[def.nameKey]) || def.singular}</h2>
              {description && <p className="m-detail-desc">{description}</p>}
            </motion.div>
          </AnimatePresence>
        </header>

        <div className="m-drawer-body m-detail-body" key={record.id}>
          {stats.length > 0 && (
            <motion.div className="m-stats" {...rise(0)}>
              {stats.map(stat => (
                <div key={stat.label} className="m-stat"><span>{stat.label}</span><strong className="num">{stat.value}</strong>{stat.unit && <small>{stat.unit}</small>}</div>
              ))}
              {stockValue !== null && <div className="m-stat wide"><span>Stock value</span><strong className="num">{rupees.format(stockValue)}</strong><small>at base price</small></div>}
            </motion.div>
          )}
          {sectionsOf(def).map((section, index) => {
            const fields = section.fields.filter(field => !shown.has(field.key));
            if (!fields.length) return null;
            return (
              <motion.section key={section.title} className="m-detail-card" {...rise(index + 1)}>
                <h3 className="m-section-title">{section.title}</h3>
                <dl className="m-dl">
                  {fields.map(field => {
                    const value = record.data[field.key];
                    const files = field.type === 'file' ? filesOf(value) : [];
                    const shownValue = show(field, value, refs);
                    return (
                      <div key={field.key} className={field.type === 'file' || field.type === 'textarea' ? 'span' : ''}>
                        <dt>{field.label}</dt>
                        <dd className={field.type === 'number' ? 'num' : ''}>
                          {files.length ? <FileList files={files} onOpen={onFile} />
                            : shownValue === '—' ? <span className="m-unset">{field.type === 'file' ? 'No files attached' : field.multiple ? 'All companies' : 'Not set'}</span>
                              : field.multiple ? <span className="m-chips">{shownValue.split(', ').map(item => <span key={item} className="m-chip">{item}</span>)}</span>
                              : field.ref?.includes('uom') ? <UnitChip unit={shownValue} />
                              : field.type === 'ref' || field.type === 'select' ? <span className="m-chip">{shownValue}</span>
                                : shownValue}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </motion.section>
            );
          })}
          {(def.groups ?? []).map(group => {
            const rows = Array.isArray(record.data[group.key]) ? record.data[group.key] as Row[] : [];
            return (
              <section key={group.key} className="m-detail-card">
                <h3 className="m-section-title">{group.label} ({rows.length})</h3>
                {rows.length === 0 ? <p className="m-unset">None added.</p> : (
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
          <motion.section className="m-detail-card" {...rise(sectionsOf(def).length + 1)}>
            {/* Closed by default; opens to one row per person. */}
            <details className="m-history-box">
              <summary className="m-section-title">Change history</summary>
              <History kind={def.kind} record={record} />
            </details>
          </motion.section>
        </div>
        <footer>
          <button type="button" className="m-btn quiet" onClick={onClose}>Close</button>
          <span className="spacer" />
          {onBom && <button type="button" className="m-btn" onClick={onBom}><HiOutlineClipboardList aria-hidden="true" />Bill of Materials</button>}
          {canCreate && onCopy && <button type="button" className="m-btn" onClick={onCopy} title={`${MOD}+D`}><HiOutlineDuplicate aria-hidden="true" />Copy</button>}
          {canEdit && <button type="button" className="m-btn primary" onClick={onEdit} title="E"><HiOutlinePencil aria-hidden="true" />Edit {def.singular}</button>}
        </footer>
      </motion.aside>
    </>
  );
}

/** Excel columns: the code, every main field, then status. Sub-lists are not in the sheet. */
function sheetColumns(def: MasterDef): (SheetColumn & { key: string; field?: MasterField })[] {
  return [
    ...(def.code ? [{ header: def.code.label, key: '__code', kind: 'text' as const }] : []),
    ...def.fields.filter(field => field.type !== 'file').map(field => ({
      header: field.label, key: field.key, field,
      kind: field.type !== 'number' ? 'text' as const : field.money ? 'money' as const : field.key === 'gstPercent' ? 'percent' as const : 'number' as const,
      ...(field.type === 'select' && field.options ? { choices: field.options } : field.type === 'checkbox' ? { choices: ['Yes', 'No'] } : {}),
    })),
    ...(def.hasStatus ? [{ header: 'Status', key: '__status', kind: 'status' as const }] : []),
  ];
}

const stamp = () => new Date().toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Second sheet of every export: what the file holds, and what each column accepts when it comes back in. */
function aboutSheet(def: MasterDef, lines: string[]): SheetSpec {
  return {
    name: 'About this file', intro: [`${def.title} — Meltek`, ...lines],
    columns: [{ header: 'Column', width: 26 }, { header: 'Required', width: 11 }, { header: 'What to enter', width: 70 }],
    rows: sheetColumns(def).map(col => [col.header, col.field?.required ? 'Yes' : 'No',
      col.key === '__code' ? 'Leave blank for new records; it is numbered automatically. Keep it to update an existing record.'
        : col.key === '__status' ? 'Active or Inactive (blank = Active).'
          : col.choices ? `One of: ${col.choices.join(', ')}`
            : col.field?.multiple ? `Names from ${col.field.ref?.map(kind => MASTERS[kind].title).join(' or ')}, separated by commas. Blank = all.`
            : col.field?.type === 'ref' ? `The name used in ${col.field.ref?.map(kind => MASTERS[kind].title).join(' or ')}.`
              : col.kind === 'money' ? 'Amount in rupees, numbers only.' : col.kind === 'percent' ? 'Percentage as a number, e.g. 18.'
                : col.kind === 'number' ? 'A number, zero or more.' : 'Text.']),
  };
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
  const permissions = useSession().data?.permissions ?? [];
  const kinds = MASTER_KINDS.filter(kind => permissions.includes(masterPermission(kind, 'view')));
  const queries = useQueries({ queries: kinds.map(kind => ({ queryKey: ['master', kind], queryFn: () => api.listMaster(kind) })) });
  const total = queries.reduce((sum, query) => sum + (query.data?.length ?? 0), 0);
  return (
    <div className="master-page">
      <div className="master-head">
        <div>
          <h1>Master data</h1>
          <p>{plain.format(total)} records across {kinds.length} masters. Everything else in material management is built from these.</p>
        </div>
      </div>
      <div className="master-grid">
        {kinds.map((kind, index) => {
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
  const canCreate = usePermission(masterPermission(kind, 'create'));
  const canEdit = usePermission(masterPermission(kind, 'edit'));
  const canDelete = usePermission(masterPermission(kind, 'delete'));
  const canImport = canCreate && canEdit;
  const user = useCurrentUser();
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ['master', kind], queryFn: () => api.listMaster(kind) });
  const kinds = refKinds(def);
  const company = useCompany();

  const [search, setSearch] = useKept('search', '');
  const [searchIn, setSearchIn] = useKept('searchIn', '');
  // Lists open on active records; Inactive (or clicking Active again for all) is one click away.
  const defaultStatus = def.hasStatus ? 'active' as const : 'all' as const;
  const [status, setStatus] = useKept<'all' | 'active' | 'inactive'>('status', defaultStatus);
  const [sort, setSort] = useKept<{ key: string; dir: 1 | -1 }>('sort', { key: '', dir: 1 });
  const [size, setSize] = useKept('size', 25);
  const [page, setPage] = useKept('page', 0);
  const [viewing, setViewing] = useState<string | null>(null);
  const [bomOf, setBomOf] = useState<MasterRecord | null>(null);
  const [editing, setEditing] = useState<MasterRecord | 'new' | null>(null);
  const [copying, setCopying] = useState<MasterRecord | null>(null);
  const [deleting, setDeleting] = useState<MasterRecord | null>(null);
  const [deactivating, setDeactivating] = useState<MasterRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<Gallery | null>(null);
  const [filters, setFilters] = useKept<MasterFilters>('filters', {});
  const [filtering, setFiltering] = useState(false);
  const [helping, setHelping] = useState(false);
  // Component lists (RM, SFG, FG) are big and only fill the BOM, so they load when a record, the BOM or a form is opened, not with the list.
  const componentKinds = new Set((def.groups ?? []).flatMap(group => group.fields.flatMap(field => field.ref ?? [])));
  const needComponents = Boolean(viewing || bomOf || editing || copying || importing);
  const refQueries = useQueries({ queries: kinds.map(k => ({ queryKey: ['master', k], queryFn: () => api.listMaster(k), enabled: k === kind || !componentKinds.has(k) || needComponents })) });
  const componentsReady = refQueries.every((query, i) => !componentKinds.has(kinds[i]!) || !query.isPending);
  // With a company chosen in the top bar, lists and dropdowns only offer what that company may use.
  const refs: Refs = Object.fromEntries(kinds.map((k, i) => [k, (refQueries[i]?.data ?? []).filter(record => allowedFor(record, company))]));
  const searchBox = useRef<HTMLInputElement>(null);
  const filterCount = Object.keys(filters).length;
  const hasBom = Boolean(def.groups?.some(group => group.key === 'components'));

  const records = useMemo(() => (list.data ?? []).filter(record => allowedFor(record, company)), [list.data, company]);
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
  const searchColumns = [
    ...(def.code ? [{ key: '__code', label: def.code.label }] : []),
    ...def.fields.map(field => ({ key: field.key, label: field.label })),
    ...(def.hasStatus ? [{ key: '__status', label: 'Status' }] : []),
  ];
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

  const dupKey = (record: MasterRecord) => text(record.data[def.nameKey]).toLowerCase().replace(/\(copy\)/g, '').replace(/[^a-z0-9]+/g, '');
  const duplicates = useMemo(() => {
    const seen = new Map<string, number>();
    for (const record of records) { const key = dupKey(record); if (key) seen.set(key, (seen.get(key) ?? 0) + 1); }
    return new Set(records.filter(record => (seen.get(dupKey(record)) ?? 0) > 1).map(record => record.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [records, def]);
  const [dupsOnly, setDupsOnly] = useKept('dupsOnly', false);
  const mark = (value: string): ReactNode => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length || !value) return value;
    const pattern = new RegExp(`(${words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
    return value.split(pattern).map((part, index) => (index % 2 ? <mark key={index} className="m-hit">{part}</mark> : part));
  };
  const filtered = useMemo(() => {
    const rows = records.filter(record => (!dupsOnly || duplicates.has(record.id)) && (status === 'all' || record.status === status) && matchesMasterFilters(def, record, filters)
      && matchesMasterSearch(def, record, search, searchIn));
    if (!sort.key) return dupsOnly ? [...rows].sort((a, b) => dupKey(a).localeCompare(dupKey(b))) : rows;
    const valueOf = (record: MasterRecord): unknown => (sort.key === '__code' ? record.code : sort.key === '__status' ? record.status
      : sort.key === '__updated' ? record.updatedAt : sort.key === '__created' ? record.createdAt : record.data[sort.key]);
    return [...rows].sort((a, b) => {
      const x = valueOf(a); const y = valueOf(b);
      // Blank values go last whichever way the column is sorted.
      if (text(x) === '' || text(y) === '') return text(x) === '' ? (text(y) === '' ? 0 : 1) : -1;
      const order = typeof x === 'number' && typeof y === 'number' ? x - y : text(x).localeCompare(text(y), 'en', { numeric: true, sensitivity: 'base' });
      return order * sort.dir;
    });
  }, [records, search, searchIn, status, sort, def, filters, dupsOnly, duplicates]);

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
  // Step through the rows as filtered and sorted, keeping the page in step so the row stays in view behind the panel.
  const viewedAt = viewed ? filtered.findIndex(record => record.id === viewed.id) : -1;
  const closeDetail = () => setViewing(null);
  const step = (by: -1 | 1) => {
    if (!filtered.length) return;
    const next = (Math.max(0, viewedAt) + by + filtered.length) % filtered.length;
    setViewing(filtered[next]!.id); setPage(Math.floor(next / size));
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['master', kind] });

  const run = async (work: () => Promise<string | void>) => {
    setBusy(true); setNotice(null);
    try { const done = await work(); await refresh(); if (done) setNotice({ tone: 'ok', text: done }); }
    catch (cause) { setNotice({ tone: 'warn', text: cause instanceof Error ? cause.message : 'That did not work.' }); }
    finally { setBusy(false); }
  };

  // Row 1 holds the headings so the file imports straight back; the details go on a second sheet.
  const download = (rows: MasterRecord[], name: string, template = false) => {
    const cols = sheetColumns(def);
    const shown = [
      template ? 'Import template: fill one row per record, then use Import on this page.'
        : `${plain.format(rows.length)} ${rows.length === 1 ? 'record' : 'records'}${rows.length < records.length ? ` of ${plain.format(records.length)} (as filtered on screen)` : ''}.`,
      `Made ${stamp()}${user ? ` by ${user.name}` : ''}.`,
    ];
    saveWorkbook(name, [
      {
        name: def.title, columns: cols, freezeColumns: def.code ? 2 : 1, listRows: template ? 500 : 0,
        rows: rows.map(record => cols.map(col => (col.key === '__code' ? text(record.code) : col.key === '__status' ? record.status
          : typeof record.data[col.key] === 'boolean' ? (record.data[col.key] ? 'Yes' : 'No') : Array.isArray(record.data[col.key]) ? text(record.data[col.key]) : (record.data[col.key] as string | number | undefined) ?? ''))),
      },
      aboutSheet(def, shown),
    ]);
  };

  // A BOM shows every component, whichever company is picked in the top bar.
  const bomItems = refQueries.flatMap((query, i) => (kinds[i] === 'rm' || kinds[i] === 'sfg' || kinds[i] === 'fg' ? query.data ?? [] : []));
  const downloadBom = (record: MasterRecord, pieces = 1) => {
    const items = bomItems;
    const lines = Array.isArray(record.data.components) ? record.data.components as Row[] : [];
    saveWorkbook(`BOM_${text(record.code).replace(/[^a-zA-Z0-9-]+/g, '_')}.xlsx`, [{
      name: 'BOM',
      intro: [`Bill of materials — ${record.code ?? ''} ${text(record.data[def.nameKey])}`.trim(),
        `${def.singular} · ${lines.length} ${lines.length === 1 ? 'line' : 'lines'}${pieces > 1 ? ` · quantities for ${pieces} pieces` : ''} · made ${stamp()}${user ? ` by ${user.name}` : ''}`],
      columns: [{ header: '#', kind: 'number', width: 6 }, { header: 'Item Code', width: 14 }, { header: 'Item Name', width: 50 }, { header: 'UOM', width: 10 }, { header: 'Quantity', kind: 'number', width: 12 }],
      rows: lines.map((line, index) => {
        const item = items.find(candidate => candidate.code === line.item);
        return [index + 1, text(line.item), text(item?.data.itemName), text(item?.data.stockUom ?? item?.data.uom), Number(((Number(line.quantity) || 0) * pieces).toFixed(6))];
      }),
    }]);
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
  const resetAll = () => { setSearch(''); setSearchIn(''); setSort({ key: '', dir: 1 }); setFilters({}); setDupsOnly(false); pickStatus(defaultStatus);
    // Also back to the first column and row, so the button always visibly does something.
    requestAnimationFrame(() => scroller.current?.scrollTo({ left: 0, top: 0 }));
  };

  // List shortcuts. They stand down while any window, panel or preview is open on top: those handle their own keys.
  const overlay = Boolean(bomOf || viewing || editing || copying || filtering || importing || preview || deleting || deactivating || helping);
  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = (event: KeyboardEvent) => {
    if (overlay || event.defaultPrevented) return;
    const key = event.key.toLowerCase();
    const take = (work: () => void) => { event.preventDefault(); work(); };
    const question = event.key === '?' || (event.code === 'Slash' && event.shiftKey);
    if (question && !typing(event)) return take(() => setHelping(true));
    if ((event.key === '/' && !event.shiftKey && !typing(event)) || (modKey(event) && key === 'k')) return take(() => { searchBox.current?.focus(); searchBox.current?.select(); });
    if (modKey(event) && key === 'd') {
      const id = (document.activeElement as HTMLElement | null)?.closest('tr[data-id]')?.getAttribute('data-id');
      const record = id ? records.find(item => item.id === id) : undefined;
      return take(() => { if (record && canCreate) setCopying(record); });
    }
    if (!event.altKey || event.ctrlKey || event.metaKey) return;
    // event.code, not event.key: on a Mac, ⌥ turns letters into symbols.
    const pages = Math.max(1, Math.ceil(filtered.length / size));
    if (event.code === 'KeyN' && canCreate) take(() => setEditing('new'));
    else if (event.code === 'KeyF') take(() => setFiltering(true));
    else if (event.code === 'KeyI' && canImport) take(() => setImporting(true));
    else if (event.code === 'KeyE' && records.length) take(() => download(filtered, `${fileName(def.title)}.xlsx`));
    else if (event.code === 'KeyR') take(resetAll);
    else if (event.key === 'ArrowRight') take(() => setPage(at => Math.min(pages - 1, at + 1)));
    else if (event.key === 'ArrowLeft') take(() => setPage(at => Math.max(0, at - 1)));
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keys.current(event);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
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
          <div className="m-search" data-scoped={searchIn !== '' || undefined}>
            <HiOutlineSearch aria-hidden="true" />
            <input ref={searchBox} type="search" aria-label={`Search ${def.title}`} aria-keyshortcuts="/ Control+K Meta+K"
              onKeyDown={event => { if (event.key === 'Escape' && search) { event.preventDefault(); event.nativeEvent.stopImmediatePropagation(); setSearch(''); setPage(0); } }}
              placeholder={searchIn ? `Search in ${searchColumns.find(option => option.key === searchIn)?.label ?? ''}…` : `Search ${def.title.toLowerCase()} — any column, any words…`}
              value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} />
            <SearchSelect className="m-search-in" label="Search in column" value={searchIn}
              options={[{ value: '', label: 'All columns' }, ...searchColumns.map(option => ({ value: option.key, label: option.label }))]}
              onChange={value => { setSearchIn(value); setPage(0); }} />
          </div>
          <div className="m-tabs" role="group" aria-label="Filter by status">
            {def.hasStatus && (['active', 'inactive'] as const).map(option => (
              <button key={option} type="button" className="m-tab" data-tone={option} aria-pressed={status === option}
                onClick={() => pickStatus(status === option ? 'all' : option)}>
                {option === 'active' ? 'Active' : 'Inactive'}
                <span className="m-count">{option === 'active' ? active : records.length - active}</span>
              </button>
            ))}
            <button type="button" className="m-tab reset"
              title={`Clear the search, filters and sorting (${ALT}+R)`} onClick={resetAll}>
              <HiOutlineRefresh aria-hidden="true" />Reset
            </button>
          </div>
          <span className="spacer" />
          <div className="master-actions">
            <button type="button" className="m-tool m-filter-btn" data-on={dupsOnly} disabled={!duplicates.size && !dupsOnly}
              title={duplicates.size ? `${duplicates.size} records share a name with another — click to show only them` : 'No duplicate names'}
              aria-label={`Duplicates${duplicates.size ? `, ${duplicates.size} found` : ''}`} aria-pressed={dupsOnly}
              onClick={() => setDupsOnly(on => !on)}><HiOutlineDuplicate aria-hidden="true" />{duplicates.size > 0 && <span className="m-badge m-badge-dup">{duplicates.size}</span>}</button>
            <button type="button" className="m-tool m-filter-btn" data-on={filterCount > 0} title={`Filter by columns (${ALT}+F)`} aria-label={`Filters${filterCount ? `, ${filterCount} applied` : ''}`}
              onClick={() => setFiltering(true)}><HiOutlineFilter aria-hidden="true" />{filterCount > 0 && <span className="m-badge">{filterCount}</span>}</button>
            <button type="button" className="m-tool ux-export" disabled={!records.length} title={`Export the rows shown to Excel (${ALT}+E)`} aria-label="Export to Excel"
              onClick={() => download(filtered, `${fileName(def.title)}.xlsx`)}><HiOutlineDownload aria-hidden="true" /></button>
            {canImport && <button type="button" className="m-tool" title={`Import from Excel (${ALT}+I)`} aria-label="Import from Excel"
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
            {canCreate && <button type="button" className="m-btn primary" title={`${ALT}+N`} onClick={() => setEditing('new')}><HiOutlinePlus aria-hidden="true" />Add {def.singular}</button>}
            <button type="button" className="m-tool" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onClick={() => setHelping(true)}><HiOutlineLightningBolt aria-hidden="true" /></button>
          </div>
        </div>

        {list.isLoading && <div className="flex flex-col gap-3 p-5" role="status" aria-label="Loading"><Skeleton className="h-6 w-full" /><Skeleton className="h-6 w-full" /><Skeleton className="h-6 w-2/3" /></div>}
        {list.isError && <div className="p-5"><Callout tone="warn" title="The list could not be loaded">{list.error.message}</Callout></div>}
        {list.isSuccess && filtered.length === 0 && (
          <div className="master-empty">
            <span className="master-icon"><Icon aria-hidden="true" /></span>
            <strong>{records.length ? 'Nothing matches these filters' : `No ${def.title.toLowerCase()} yet`}</strong>
            <span>{records.length ? 'Clear the search and filters to see every record.' : canCreate ? 'Add the first one, or import an Excel sheet.' : 'Ask an administrator for access to add records.'}</span>
            {records.length > 0 && <button type="button" className="m-btn" onClick={() => { setSearch(''); setFilters({}); pickStatus('all'); }}>Clear filters</button>}
            {records.length === 0 && canCreate && <button type="button" className="m-btn primary" onClick={() => setEditing('new')}><HiOutlinePlus aria-hidden="true" />Add {def.singular}</button>}
          </div>
        )}
        {filtered.length > 0 && (
          <div ref={scroller} className="master-scroll m-grid" data-left={edges.left} data-right={edges.right}>
            <table className="m-table">
              <thead><tr>
                {def.code && heading('__code', def.code.label, false, 'm-fit')}
                {columns.map((field, index) => heading(field.key, field.short ?? field.label, field.type === 'number', index === 0 ? 'm-flex m-name' : field.key === 'description' ? 'm-flex m-wide' : field.type === 'text' && field.key !== 'hsn' ? 'm-flex' : 'm-fit'))}
                {hasBom && <th className="right"><span className="m-th">Components</span></th>}
                {def.showAudit && <>{heading('__created', 'Created')}{heading('__updated', 'Updated')}<th><span className="m-th">Created by</span></th></>}
                {def.hasStatus && heading('__status', 'Status', false, 'm-fit')}
                <th className="right m-actions"><span className="m-th">Actions</span></th>
              </tr></thead>
              <tbody>{visible.map(record => {
                const name = text(record.data[def.nameKey]);
                return (
                  <tr key={record.id} data-id={record.id} className={duplicates.has(record.id) ? 'm-dup' : undefined} title={duplicates.has(record.id) ? 'Another record has the same name' : undefined}>
                    {def.code && <td {...freeze('__code')}><span className="m-code-plain">{record.code ? mark(record.code) : '—'}</span></td>}
                    {columns.map((field, index) => {
                      const shown = show(field, record.data[field.key], refs);
                      const blank = shown === '—';
                      return (
                        <td key={field.key} data-col={field.key} {...freeze(field.key)} className={field.type === 'number' ? 'right num' : index === 0 || (field.type === 'text' && field.key !== 'hsn') ? 'm-flex' : ''}>
                          {index === 0 ? (
                            <button type="button" className="m-row-main" title={`${shown} — open details`} onClick={() => setViewing(record.id)}>{mark(shown)}</button>
                          ) : field.type === 'file' && !blank ? <FileIcons files={filesOf(record.data[field.key])} max={2} onOpen={setPreview} />
                            : blank ? <span className="m-muted">{field.multiple ? 'All' : '—'}</span>
                            : field.multiple ? <span className="m-chips">{shown.split(', ').map(item => <span key={item} className="m-chip">{item}</span>)}</span>
                            : field.key === 'location' ? <span className="m-loc">{shown.replace(/\s*-\s*/g, '-')}</span>
                            : field.ref?.includes('uom') ? <UnitChip unit={shown} />
                            : field.type === 'ref' || field.type === 'select' || field.type === 'checkbox' ? <span className="m-chip">{text(record.data[field.key]) === '' || field.type === 'checkbox' ? shown : text(record.data[field.key])}</span>
                              : field.type === 'number' ? shown
                                : <span className="m-clip" title={shown}>{mark(shown)}</span>}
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
                          onClick={() => setDeactivating(record)}>
                          {record.status === 'active' ? 'Active' : 'Inactive'}
                        </button>
                      ) : <span className={`m-status ${record.status}`}>{record.status === 'active' ? 'Active' : 'Inactive'}</span>}</td>
                    )}
                    <td className="m-actions">
                      <div className="m-row-actions">
                        <button type="button" className="m-icon-btn" title="View details" aria-label={`View ${name}`} onClick={() => setViewing(record.id)}><HiOutlineEye aria-hidden="true" /></button>
                        {hasBom && <button type="button" className="m-icon-btn" title="Bill of Materials" aria-label={`Bill of Materials of ${name}`} onClick={() => setBomOf(record)}><HiOutlineClipboardList aria-hidden="true" /></button>}
                        {hasBom && (canCreate || canEdit || canDelete) && <RowMenu label={`More actions for ${name}`} items={[
                          ...(canCreate ? [{ label: 'Copy to new', icon: <HiOutlineDuplicate aria-hidden="true" />, hint: `${MOD}+D`, onClick: () => setCopying(record) }] : []),
                          ...(canEdit ? [{ label: 'Edit', icon: <HiOutlinePencil aria-hidden="true" />, onClick: () => setEditing(record) }] : []),
                          ...(canDelete ? [{ label: 'Delete', icon: <HiOutlineTrash aria-hidden="true" />, danger: true, onClick: () => setDeleting(record) }] : []),
                        ]} />}
                        {!hasBom && canEdit && <button type="button" className="m-icon-btn" title="Edit" aria-label={`Edit ${name}`} onClick={() => setEditing(record)}><HiOutlinePencil aria-hidden="true" /></button>}
                        {!hasBom && canDelete && <button type="button" className="m-icon-btn danger" title="Delete" aria-label={`Delete ${name}`} onClick={() => setDeleting(record)}><HiOutlineTrash aria-hidden="true" /></button>}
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
            <nav className="m-pager" aria-label="Pages">
              <button type="button" className="m-page arrow" aria-label="First page" disabled={current === 0} onClick={() => setPage(0)}><HiChevronDoubleLeft aria-hidden="true" /></button>
              <button type="button" className="m-page arrow" aria-label="Previous page" disabled={current === 0} onClick={() => setPage(current - 1)}><HiChevronLeft aria-hidden="true" /></button>
              {pageList(current, pages).map((item, index) => item === null
                ? <span key={`gap${index}`} className="m-page-gap" aria-hidden="true">…</span>
                : <button key={item} type="button" className="m-page num" aria-current={item === current ? 'page' : undefined} onClick={() => setPage(item)}>{item + 1}</button>)}
              <button type="button" className="m-page arrow" aria-label="Next page" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}><HiChevronRight aria-hidden="true" /></button>
              <button type="button" className="m-page arrow" aria-label="Last page" disabled={current >= pages - 1} onClick={() => setPage(pages - 1)}><HiChevronDoubleRight aria-hidden="true" /></button>
            </nav>
            <span className="m-rows" role="group" aria-label="Rows per page">
              <span>Rows</span>
              {[25, 50, 100].map(option => (
                <button key={option} type="button" className="num" aria-pressed={size === option} onClick={() => { setSize(option); setPage(0); }}>{option}</button>
              ))}
            </span>
          </div>
        )}
      </div>

      <AnimatePresence>
        {viewed && !editing && !copying && (
          <RecordDrawer key="detail" def={def} record={viewed} refs={refs} canEdit={canEdit} canCreate={canCreate} onClose={closeDetail} onFile={setPreview}
            onEdit={() => setEditing(viewed)} onStep={step} position={{ at: Math.max(0, viewedAt), of: filtered.length }}
            onCopy={() => { setViewing(null); setCopying(viewed); }} {...(hasBom ? { onBom: () => setBomOf(viewed) } : {})} />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {copying && <RecordDialog key="copy" def={def} existing={null} copyOf={copying} refs={refs}
          onClose={() => setCopying(null)} onSaved={() => { setCopying(null); void refresh(); }} />}
        {editing && <RecordDialog key="edit" def={def} existing={editing === 'new' ? null : editing} refs={refs}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void refresh(); }}
          {...(editing === 'new' ? { onAdded: () => void refresh() } : {})} />}
      </AnimatePresence>
      {bomOf && componentsReady && <BomSheet record={bomOf} items={bomItems} onClose={() => setBomOf(null)} onExcel={pieces => downloadBom(bomOf, pieces)} />}
      <FilterPanel def={def} records={records} filters={filters} shown={filtered.length} open={filtering}
        onChange={next => { setFilters(next); setPage(0); }} onClose={() => setFiltering(false)} />
      <AttachmentPreview gallery={preview} onClose={() => setPreview(null)} />
      <ShortcutHelp open={helping} onClose={() => setHelping(false)} />
      <ImportDialog def={def} open={importing} onClose={() => setImporting(false)} onImported={() => void refresh()}
        onFormat={() => download([], `${fileName(def.singular)}_import_template.xlsx`, true)} />
      <ConfirmDialog open={Boolean(deactivating)} onClose={() => setDeactivating(null)} busy={busy}
        title={`Make this ${def.singular} ${deactivating?.status === 'inactive' ? 'active' : 'inactive'}?`} confirmLabel={deactivating?.status === 'inactive' ? 'Make active' : 'Make inactive'}
        onConfirm={() => { const target = deactivating; setDeactivating(null); if (target) void run(async () => { await api.updateMaster(kind, target.id, { status: target.status === 'active' ? 'inactive' : 'active' }); }); }}>
        {deactivating && <p><strong>{deactivating.code ? `${deactivating.code} — ` : ''}{text(deactivating.data[def.nameKey])}</strong> {deactivating.status === 'active' ? 'will stop appearing in the choices on other forms. It is kept, with its history, and you can make it Active again at any time.' : 'will appear again in the choices on other forms.'}</p>}
      </ConfirmDialog>
      <ConfirmDialog open={Boolean(deleting)} onClose={() => setDeleting(null)} busy={busy}
        title={`Delete this ${def.singular}?`}
        onConfirm={() => { const target = deleting; setDeleting(null); if (target) void run(async () => { await api.deleteMaster(kind, target.id); }); }}>
        {deleting && <p><strong>{deleting.code ? `${deleting.code} — ` : ''}{text(deleting.data[def.nameKey])}</strong> will be removed. Records that already mention it keep the name they have. To stop it being used without losing it, set it to Inactive instead.</p>}
      </ConfirmDialog>
    </div>
  );
}
