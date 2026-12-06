import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { HiOutlineFilter, HiOutlineSearch, HiX } from 'react-icons/hi';
import { filterValuesOf, type MasterDef, type MasterFilters, type MasterRecord } from '@meltek/schema';

const BLANK = '(blank)';

/** Right-hand panel: one collapsible block per column; every change applies to the list at once. */
export function FilterPanel({ def, records, filters, shown, open, onChange, onClose }: {
  def: MasterDef; records: MasterRecord[]; filters: MasterFilters; shown: number; open: boolean;
  onChange: (filters: MasterFilters) => void; onClose: () => void;
}) {
  const reduce = useReducedMotion();
  const fields = def.fields.filter(field => field.type !== 'textarea');
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const set = (key: string, next: MasterFilters[string] | undefined) => {
    const copy = { ...filters };
    if (next) copy[key] = next; else delete copy[key];
    onChange(copy);
  };
  const used = Object.keys(filters).length;

  return (
    <AnimatePresence>
      {open && <>
        <motion.div key="shade" className="m-drawer-backdrop m-filter-shade" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} aria-hidden="true" />
        <motion.aside key="panel" className="m-drawer m-filter" role="dialog" aria-modal="true" aria-label={`Filter ${def.title}`}
          initial={reduce ? { opacity: 0 } : { x: '100%' }} animate={{ x: 0, opacity: 1 }} exit={reduce ? { opacity: 0 } : { x: '100%' }}
          transition={{ type: 'spring', stiffness: 380, damping: 36 }}>
          <header>
            <div className="m-filter-title"><HiOutlineFilter aria-hidden="true" /><h2>Filters</h2>{used > 0 && <span className="m-count">{used}</span>}</div>
            <button type="button" className="m-icon-btn" aria-label="Close filters" autoFocus onClick={onClose}><HiX aria-hidden="true" /></button>
          </header>
          <div className="m-drawer-body m-filter-body">
            {fields.map(field => (
              <details key={field.key} className="m-filter-block" open={Boolean(filters[field.key]) || undefined}>
                <summary>{field.label}{filters[field.key] && <span className="dot" aria-label="filtered" />}</summary>
                <FieldFilter fieldKey={field.key} type={field.type} records={records} def={def} value={filters[field.key]} onChange={next => set(field.key, next)} />
              </details>
            ))}
          </div>
          <footer>
            <button type="button" className="m-btn quiet" disabled={!used} onClick={() => onChange({})}>Clear all</button>
            <button type="button" className="m-btn primary" onClick={onClose}>Show {shown} {shown === 1 ? 'row' : 'rows'}</button>
          </footer>
        </motion.aside>
      </>}
    </AnimatePresence>
  );
}

function FieldFilter({ fieldKey, type, records, def, value, onChange }: {
  fieldKey: string; type: string; records: MasterRecord[]; def: MasterDef; value: MasterFilters[string] | undefined;
  onChange: (next: MasterFilters[string] | undefined) => void;
}) {
  const [find, setFind] = useState('');
  const field = def.fields.find(item => item.key === fieldKey)!;
  // The choices are the values actually present, with how many records hold each.
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const record of records) for (const key of filterValuesOf(field, record.data[fieldKey])) map.set(key, (map.get(key) ?? 0) + 1);
    return [...map.entries()].sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : a[0].localeCompare(b[0], 'en', { numeric: true })));
  }, [records, field, fieldKey]);

  if (type === 'number') {
    const range = value?.kind === 'range' ? value : { kind: 'range' as const };
    const put = (side: 'min' | 'max', raw: string) => {
      const next = { ...range, [side]: raw === '' ? undefined : Number(raw) };
      onChange(next.min === undefined && next.max === undefined ? undefined : next);
    };
    return (
      <div className="m-filter-range">
        <input className="m-input num" type="number" placeholder="From" aria-label={`${field.label} from`} value={range.min ?? ''} onChange={event => put('min', event.target.value)} />
        <span>to</span>
        <input className="m-input num" type="number" placeholder="To" aria-label={`${field.label} to`} value={range.max ?? ''} onChange={event => put('max', event.target.value)} />
      </div>
    );
  }
  if (type === 'text' && counts.length > 12) {
    return <input className="m-input" placeholder="Contains…" aria-label={`${field.label} contains`} value={value?.kind === 'text' ? value.text : ''}
      onChange={event => onChange(event.target.value.trim() ? { kind: 'text', text: event.target.value } : undefined)} />;
  }
  const picked = value?.kind === 'values' ? value.values : [];
  const toggle = (key: string) => {
    const next = picked.includes(key) ? picked.filter(item => item !== key) : [...picked, key];
    onChange(next.length ? { kind: 'values', values: next } : undefined);
  };
  const needle = find.trim().toLowerCase();
  const list = needle ? counts.filter(([key]) => (key || BLANK).toLowerCase().includes(needle)) : counts;
  return (
    <div className="m-filter-values">
      {counts.length > 8 && (
        <div className="m-search m-filter-find"><HiOutlineSearch aria-hidden="true" /><input type="search" placeholder="Find a value…" aria-label={`Find a ${field.label} value`} value={find} onChange={event => setFind(event.target.value)} /></div>
      )}
      {list.map(([key, count]) => (
        <label key={key} className="m-filter-option" data-checked={picked.includes(key)}>
          <input type="checkbox" checked={picked.includes(key)} onChange={() => toggle(key)} />
          <span>{key || BLANK}</span><small>{count}</small>
        </label>
      ))}
      {list.length === 0 && <p className="m-muted">No values match.</p>}
    </div>
  );
}
