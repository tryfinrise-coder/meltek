import { animate, AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import {
  HiOutlineCheckCircle, HiOutlineCloudUpload, HiOutlineDocumentText, HiOutlineDownload, HiOutlineExclamation, HiX,
} from 'react-icons/hi';
import * as XLSX from 'xlsx';
import type { MasterDef } from '@meltek/schema';
import { api } from '../shared/api';

type Row = Record<string, unknown>;
interface ImportRow { code?: string; status?: string; data: Row }
interface Parsed { name: string; size: number; rows: ImportRow[]; matched: string[]; ignored: string[] }

const text = (value: unknown): string => (value === undefined || value === null ? '' : String(value));
const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const CHUNK = 500;

/** Reads the first sheet and maps its headings onto this master's fields. Sub-lists are not in the sheet. */
async function parseSheet(def: MasterDef, file: File): Promise<Parsed> {
  const book = XLSX.read(await file.arrayBuffer());
  // A workbook with one sheet per master: use the sheet named after this one ("RM", "Raw Materials"), else the first.
  const first = book.SheetNames.find(name => [def.kind, def.singular, def.title].some(label => norm(label) === norm(name))) ?? book.SheetNames[0];
  const raw = first ? XLSX.utils.sheet_to_json<Row>(book.Sheets[first]!, { defval: '' }) : [];
  // Headings are matched loosely so the previous system's sheets ("Pur. Uom", "Cust. Name") load as they are.
  const lookup = new Map<string, string>();
  if (def.code) for (const alias of [def.code.label, 'Code', 'SKU', 'SKU Code']) lookup.set(norm(alias), '__code');
  lookup.set('status', '__status');
  for (const field of def.fields.filter(f => f.type !== 'file')) for (const alias of [field.label, field.short ?? field.label, field.key]) lookup.set(norm(alias), field.key);
  for (const [alias, key] of [['BP', 'basePrice'], ['Cust. Name', 'name'], ['Qual. Insp.', 'qualityInspection']] as const) {
    if (def.fields.some(field => field.key === key) && !lookup.has(norm(alias))) lookup.set(norm(alias), key);
  }
  const headers = Object.keys(raw[0] ?? {});
  const rows = raw.map(source => {
    const row: ImportRow = { data: {} };
    for (const [header, value] of Object.entries(source)) {
      const key = lookup.get(norm(header));
      if (!key || value === '' || value === '-') continue;
      if (key === '__code') row.code = text(value).trim();
      else if (key === '__status') row.status = text(value).trim();
      else row.data[key] = value;
    }
    return row;
  }).filter(row => Object.keys(row.data).length > 0);
  return {
    name: file.name, size: file.size, rows,
    matched: headers.filter(header => lookup.has(norm(header))),
    ignored: headers.filter(header => !lookup.has(norm(header)) && !header.startsWith('__EMPTY')),
  };
}

/** Text that rises in piece by piece. Screen readers get the plain sentence. */
export function Rise({ text, by = 'word', delay = 0 }: { text: string; by?: 'word' | 'letter'; delay?: number }) {
  const reduce = useReducedMotion();
  if (reduce) return <>{text}</>;
  const parts = by === 'letter' ? [...text] : text.split(/(?<= )/);
  return (
    <span aria-label={text} role="text">
      {parts.map((part, index) => (
        <motion.span key={`${index}${part}`} aria-hidden="true" className="m-rise"
          initial={{ opacity: 0, y: 12, filter: 'blur(5px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          transition={{ delay: delay + index * (by === 'letter' ? 0.022 : 0.045), duration: 0.38, ease: [0.2, 0.8, 0.2, 1] }}>{part}</motion.span>
      ))}
    </span>
  );
}

/** A number that counts up to its value. */
function CountUp({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduce = useReducedMotion();
  useEffect(() => {
    if (reduce) return;
    const run = animate(0, value, { duration: 0.7, ease: 'easeOut', onUpdate: now => { if (ref.current) ref.current.textContent = String(Math.round(now)); } });
    return () => run.stop();
  }, [value, reduce]);
  return <span ref={ref} className="num">{value}</span>;
}

const kb = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

export function ImportDialog({ def, open, onClose, onImported, onFormat }: {
  def: MasterDef; open: boolean; onClose: () => void; onImported: () => void; onFormat: () => void;
}) {
  const reduce = useReducedMotion();
  const fileRef = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<'pick' | 'review' | 'working' | 'done'>('pick');
  const [over, setOver] = useState(false);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState({ added: 0, updated: 0 });
  const working = stage === 'working';

  // Start clean each time it opens. Kept apart from the key listener, whose `onClose` changes on every parent render.
  useEffect(() => {
    if (open) { setStage('pick'); setParsed(null); setError(null); setProgress(0); setOver(false); }
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const take = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const next = await parseSheet(def, file);
      if (!next.rows.length) throw new Error('No rows with recognised column headings were found. Download the format and use its headings.');
      setParsed(next); setStage('review');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'That file could not be read.');
    }
  };

  const start = async () => {
    if (!parsed) return;
    setStage('working'); setError(null); setProgress(0);
    let added = 0; let updated = 0;
    try {
      for (let at = 0; at < parsed.rows.length; at += CHUNK) {
        const done = await api.importMaster(def.kind, parsed.rows.slice(at, at + CHUNK));
        added += done.added; updated += done.updated;
        setProgress(Math.min(1, (at + CHUNK) / parsed.rows.length));
      }
      setResult({ added, updated }); setStage('done');
    } catch (cause) {
      // Earlier batches of a large file may already be saved; say so rather than hide it.
      setError(`${cause instanceof Error ? cause.message : 'The import failed.'}${added + updated ? ` ${added + updated} earlier rows were already saved.` : ''}`);
      setStage('review');
    } finally { onImported(); }
  };

  const step = reduce ? {} : { initial: { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -10 }, transition: { duration: 0.22 } };

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="m-import-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
          onClick={() => { if (!working) onClose(); }}>
          <motion.div className="m-import" role="dialog" aria-modal="true" aria-label={`Import ${def.title}`} onClick={event => event.stopPropagation()}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 28 }} animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 16 }} transition={{ type: 'spring', stiffness: 320, damping: 28 }}>
            <header>
              <div>
                <h2><Rise by="letter" text={`Import ${def.title}`} /></h2>
                <p><Rise delay={0.25} text={`Excel or CSV. Rows whose ${def.code ? `${def.code.label} or ` : ''}name already exists are updated; the rest are added.`} /></p>
              </div>
              <button type="button" className="m-icon-btn" aria-label="Close" disabled={working} autoFocus onClick={onClose}><HiX aria-hidden="true" /></button>
            </header>

            <ol className="m-steps" aria-hidden="true">
              {['Choose file', 'Check', 'Import'].map((label, index) => {
                const at = stage === 'pick' ? 0 : stage === 'review' ? 1 : 2;
                return <li key={label} data-state={index < at || stage === 'done' ? 'done' : index === at ? 'now' : 'next'}><span>{index + 1}</span>{label}</li>;
              })}
            </ol>

            <div className="m-import-body">
              <AnimatePresence mode="wait" initial={false}>
                {stage === 'pick' && (
                  <motion.div key="pick" {...step}>
                    <button type="button" className="m-drop" data-over={over}
                      onClick={() => fileRef.current?.click()}
                      onDragOver={event => { event.preventDefault(); setOver(true); }}
                      onDragLeave={() => setOver(false)}
                      onDrop={event => { event.preventDefault(); setOver(false); void take(event.dataTransfer.files[0]); }}>
                      <motion.span className="m-drop-icon" animate={reduce ? {} : over ? { y: -8, scale: 1.12 } : { y: [0, -5, 0] }}
                        transition={over ? { type: 'spring', stiffness: 300, damping: 16 } : { repeat: Infinity, duration: 2.4, ease: 'easeInOut' }}>
                        <HiOutlineCloudUpload aria-hidden="true" />
                      </motion.span>
                      <strong><Rise key={String(over)} delay={over ? 0 : 0.35} text={over ? 'Drop the file to load it' : 'Drag a file here, or click to choose'} /></strong>
                      <span>.xlsx, .xls or .csv — the first sheet is read</span>
                    </button>
                    <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden
                      onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void take(file); }} />
                    <button type="button" className="m-format" onClick={onFormat}><HiOutlineDownload aria-hidden="true" />Download an empty sheet with the right column headings</button>
                  </motion.div>
                )}

                {stage === 'review' && parsed && (
                  <motion.div key="review" {...step} className="m-review">
                    <div className="m-file"><HiOutlineDocumentText aria-hidden="true" /><div><strong>{parsed.name}</strong><span>{kb(parsed.size)}</span></div>
                      <button type="button" className="m-btn quiet" onClick={() => { setStage('pick'); setError(null); }}>Change file</button></div>
                    <div className="m-review-grid">
                      <div><CountUp value={parsed.rows.length} />{parsed.rows.length === 1 ? 'row' : 'rows'} to import</div>
                      <div><CountUp value={parsed.matched.length} />columns recognised</div>
                      <div data-warn={parsed.ignored.length > 0}><CountUp value={parsed.ignored.length} />columns ignored</div>
                    </div>
                    {parsed.ignored.length > 0 && <p className="m-note">Not imported: {parsed.ignored.slice(0, 8).join(', ')}{parsed.ignored.length > 8 ? '…' : ''}</p>}
                    {(def.groups?.length ?? 0) > 0 && <p className="m-note">{def.groups!.map(group => group.label).join(', ')} are not read from the sheet; add them in each record.</p>}
                  </motion.div>
                )}

                {stage === 'working' && parsed && (
                  <motion.div key="working" {...step} className="m-working" role="status">
                    <strong className="m-shine">Importing {parsed.rows.length} {parsed.rows.length === 1 ? 'row' : 'rows'}…</strong>
                    <div className="m-progress"><motion.span initial={{ width: '4%' }} animate={{ width: `${Math.max(4, progress * 100)}%` }} transition={{ ease: 'easeOut', duration: 0.4 }} /></div>
                    <span>Keep this window open.</span>
                  </motion.div>
                )}

                {stage === 'done' && (
                  <motion.div key="done" {...step} className="m-working">
                    <motion.span className="m-done-icon" initial={reduce ? false : { scale: 0, rotate: -30 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 260, damping: 14 }}>
                      <HiOutlineCheckCircle aria-hidden="true" />
                    </motion.span>
                    <strong><Rise by="letter" delay={0.15} text="Import finished" /></strong>
                    <span><CountUp value={result.added} /> added · <CountUp value={result.updated} /> updated</span>
                  </motion.div>
                )}
              </AnimatePresence>

              {error && <motion.p className="m-import-error" role="alert" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }}><HiOutlineExclamation aria-hidden="true" />{error}</motion.p>}
            </div>

            <footer>
              {stage === 'done'
                ? <button type="button" className="m-btn primary" onClick={onClose}>Done</button>
                : <>
                  <button type="button" className="m-btn quiet" disabled={working} onClick={onClose}>Cancel</button>
                  <button type="button" className="m-btn primary" disabled={stage !== 'review'} onClick={() => void start()}>
                    {working ? 'Importing…' : parsed && stage === 'review' ? `Import ${parsed.rows.length} ${parsed.rows.length === 1 ? 'row' : 'rows'}` : 'Import'}
                  </button>
                </>}
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
