import { useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import type { IconType } from 'react-icons';
import { HiOutlineDocumentText, HiOutlineDownload, HiOutlineSearch } from 'react-icons/hi';
import { Pager } from '../shared/Pager';
import { Callout, Skeleton } from '../shared/primitives';
import { useKept } from '../shared/useKept';
import { errorText, text } from './common';

/* The parts every inventory list page is made of. */

export const has = (needle: string, ...parts: unknown[]) => { const all = parts.map(text).join(' ').toLowerCase(); return needle.toLowerCase().split(/\s+/).filter(Boolean).every(word => all.includes(word)); };
/** A row's place in the list, so rows rise in one after the other. */
export const row = (i: number) => ({ '--i': Math.min(i, 14) }) as CSSProperties;
/** True when a click on a row was meant for something inside it (or a list or calendar it opened, which React reports here too), or was selecting text. */
export const inner = ({ target, currentTarget }: MouseEvent) => !currentTarget.contains(target as Node) || !!(target as Element).closest('a, button, input, select') || !!window.getSelection()?.toString();

export function usePages<T>(rows: T[]) {
  const [size, setSize] = useKept('rows', 50);
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(page, pages - 1);
  const first = current * size;
  const foot = rows.length > 0 && (
    <div className="master-foot"><span>Showing <strong className="num">{first + 1}–{Math.min(first + size, rows.length)}</strong> of <strong className="num">{rows.length}</strong></span>
      <Pager current={current} pages={pages} size={size} onPage={setPage} onSize={next => { setSize(next); setPage(0); }} /></div>
  );
  return { shown: rows.slice(first, first + size), first, foot };
}

export const Search = ({ value, hint, onChange }: { value: string; hint: string; onChange: (value: string) => void }) => (
  <label className="ux-search"><HiOutlineSearch aria-hidden="true" /><input type="search" placeholder={hint} aria-label={hint} value={value} onChange={event => onChange(event.target.value)} /></label>
);
export const Excel = ({ onClick, disabled }: { onClick: () => void; disabled: boolean }) => (
  <button type="button" className="ux-tool ux-add ux-export ux-icon" title="Export to Excel" aria-label="Export to Excel" onClick={onClick} disabled={disabled}><HiOutlineDownload aria-hidden="true" /></button>
);

/** The table's card: loading, failed and empty states, then the table and its page numbers. */
export function ListCard({ loading, error, icon: Icon, count, total, empty, hint, onClear, foot, children }: {
  loading: boolean; error: unknown; icon: IconType; count: number; total: number; empty: string; hint: string; onClear: () => void; foot: ReactNode; children: ReactNode;
}) {
  return (
    <section className="master-card cpo-card">
      {loading ? <div className="p-5"><Skeleton className="h-24 w-full" /></div> : error ? <div className="p-5"><Callout tone="warn" title="The list did not load">{errorText(error)}</Callout></div> : <>
        <div className="master-scroll m-grid">
          {count > 0 ? <table className="m-table cpo-dense rg-table">{children}</table> : (
            <div className="master-empty cpo-empty">
              <span className="master-icon"><Icon aria-hidden="true" /></span>
              <strong>{total ? 'Nothing matches these filters' : empty}</strong><span>{total ? 'Clear the search and filters to see everything.' : hint}</span>
              {total > 0 && <button type="button" className="m-btn" onClick={onClear}>Clear filters</button>}
            </div>
          )}
        </div>
        {foot}
      </>}
    </section>
  );
}

/** Opens the printed form of a row. */
export const PrintCell = ({ code, onClick }: { code: string; onClick: () => void }) => (
  <td className="m-actions"><button type="button" className="m-icon-btn" title="Print or save as PDF" aria-label={`Print ${code}`} onClick={onClick}><HiOutlineDocumentText aria-hidden="true" /></button></td>
);

/** Keeps the first columns in view while the rest scrolls sideways; `last` marks the edge. */
export const pin = (index: number, left: number, width: number, last = false) => ({ 'data-fi': index, ...(last ? { 'data-last': '' } : {}), style: { left, width, minWidth: width, maxWidth: width } });
