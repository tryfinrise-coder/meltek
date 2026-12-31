import '../master/master.css';
import { useId, useLayoutEffect, useMemo, useState, type ReactNode, type ThHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { Modal, ModalBody } from 'flowbite-react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { HiArrowDown, HiArrowUp, HiSelector, HiX } from 'react-icons/hi';
import type { IconType } from 'react-icons';
import type { MasterRecord, StockKind } from '@meltek/schema';
import { api, ApiError } from '../shared/api';
import { allowedFor, useCompany } from '../shared/company';
import { momentDay, momentText, todayIso } from '../shared/dates';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { Callout } from '../shared/primitives';
import { useKept } from '../shared/useKept';

export const KINDS: { kind: StockKind; label: string }[] = [{ kind: 'rm', label: 'Raw materials' }, { kind: 'sfg', label: 'SFG' }, { kind: 'fg', label: 'FG' }];

export const text = (value: unknown) => (value === undefined || value === null ? '' : String(value));
export const fmt = (value: number) => value.toLocaleString('en-IN', { maximumFractionDigits: 4 });
export const money = (value: number) => value.toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
/** 27-12-2026 */
export const day = (iso: string | null) => (iso ? momentDay(iso) : '—');
/** 27-12-2026, 03:28 pm */
export const stamp = momentText;
export const when = momentText;
export const today = todayIso;
/** The date with the time on its own line, for narrow columns. */
export const stampLines = (iso: string) => { const [date, time] = stamp(iso).split(', '); return <>{date}<small className="block">{time}</small></>; };
/** A POR No. that opens the order's own page. */
export const OrderLink = ({ id, code }: { id: string; code: string }) => <Link to="/customer-order/order" search={{ id }} className="m-code" title={`Open ${code}`}>{code}</Link>;
export const uomOf = (item: MasterRecord) => text(item.data.stockUom ?? item.data.uom);
export const nameOf = (item: MasterRecord | undefined) => (item ? text(item.data.itemName) : 'Item no longer exists');
export const errorText = (error: unknown) => (error instanceof ApiError ? error.message : 'Try again.');
export { factorOf } from '@meltek/schema';

/** Items of every stock kind, by id, limited to the company chosen in the top bar. */
export function useItems() {
  const company = useCompany();
  const queries = useQueries({ queries: KINDS.map(({ kind }) => ({ queryKey: ['master', kind], queryFn: () => api.listMaster(kind) })) });
  const loading = queries.some(query => query.isLoading);
  const items = useMemo(() => queries.flatMap(query => query.data ?? []).filter(record => allowedFor(record, company)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [company, ...queries.map(query => query.data)]);
  const byId = useMemo(() => new Map(items.map(item => [item.id, item])), [items]);
  return { items, byId, loading };
}

export function useVendors() {
  const vendors = useQuery({ queryKey: ['master', 'vendor'], queryFn: () => api.listMaster('vendor') });
  return useMemo(() => {
    const list = vendors.data ?? [];
    return { list, name: (id: string | null | undefined) => text(list.find(vendor => vendor.id === id)?.data.name) || '—' };
  }, [vendors.data]);
}

/** Page header shared by the inventory pages, laid out like the Master pages' bar: icon, title, count, then tools. */
export function InvHero({ icon: Icon, title, count, children }: { icon: IconType; title: string; count?: number; children?: ReactNode }) {
  return (
    <header className="inv-head">
      <div className="master-bar">
        <div className="master-bar-title">
          <span className="master-icon"><Icon aria-hidden="true" /></span>
          <h1>{title}</h1>
          {count !== undefined && <span className="m-count" title="Total">{count.toLocaleString('en-IN')}</span>}
        </div>
        <div id="inv-tools" className="inv-tools" />
        <span className="spacer" />
        {children}
      </div>
    </header>
  );
}

export function NoAccess({ page }: { page: string }) {
  return <div className="p-6"><Callout tone="info" title={`No access to ${page}`}>Ask an administrator to give you this page under Users.</Callout></div>;
}

export function Tag({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`st-tag ${tone}`}>{children}</span>;
}

/** A column heading of the masters table style. */
export const mTh = (label: string, cls?: string) => <th key={label} className={cls}><span className="m-th">{label}</span></th>;

/** A large dialog with the same header as the rest of the app. */
export function DocDialog({ icon: Icon, title, sub, onClose, children }: { icon: IconType; title: string; sub?: string; onClose: () => void; children: ReactNode }) {
  return (
    <Modal show onClose={onClose} size="6xl" dismissible>
      <div className="ux-dlg-head">
        <span className="uz-hero-icon"><Icon aria-hidden="true" /></span>
        <div className="ux-dlg-title"><h3>{title}</h3>{sub && <span>{sub}</span>}</div>
        <button type="button" className="ux-dlg-close" aria-label="Close" onClick={onClose}><HiX aria-hidden="true" /></button>
      </div>
      <ModalBody className="bg-[var(--surface-1)]"><div className="st-form flex flex-col gap-4">{children}</div></ModalBody>
    </Modal>
  );
}

/** Asks why before a saved document is cancelled. `save` does it; the lists refresh and the window closes. */
export function CancelDoc({ title, confirmLabel, save, onClose, children }: { title: string; confirmLabel: string; save: (reason: string) => Promise<unknown>; onClose: () => void; children: ReactNode }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [missing, setMissing] = useState(false);
  const cancel = useMutation({ mutationFn: () => save(reason.trim()), onSuccess: () => { for (const key of ['inventory', 'stock', 'cpo']) void qc.invalidateQueries({ queryKey: [key] }); onClose(); } });
  return (
    <ConfirmDialog open onClose={onClose} title={title} confirmLabel={confirmLabel} dismissLabel="Keep it" busy={cancel.isPending}
      error={missing && !reason.trim() ? 'Enter the reason for cancelling.' : cancel.error ? errorText(cancel.error) : null}
      onConfirm={() => { if (reason.trim()) cancel.mutate(); else setMissing(true); }}>
      {children}
      <ReasonField value={reason} onChange={setReason} />
    </ConfirmDialog>
  );
}
export const ReasonField = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
  <label className="ux-field text-left"><span>Reason<em className="text-[var(--brand)]"> *</em></span><input className="st-in" maxLength={400} placeholder="e.g. wrong quantity entered" value={value} onChange={event => onChange(event.target.value)} /></label>
);

/** Number input that keeps what is typed as text, so a half-typed "1." is not lost. */
export function QtyInput({ value, onChange, label, disabled }: { value: string; onChange: (value: string) => void; label: string; disabled?: boolean }) {
  return <input className="st-in num" type="number" min={0} step="any" aria-label={label} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} />;
}
export const num = (value: string) => (value.trim() === '' ? null : Number(value));

/** Click a column heading to sort by it; click again to reverse, a third time to clear. */
export function useSort<T>(rows: T[], keys: Record<string, (row: T) => string | number>) {
  const [sort, setSort] = useKept<{ key: string; dir: 1 | -1 } | null>('sort', null);
  const sorted = useMemo(() => {
    if (!sort || !keys[sort.key]) return rows;
    const get = keys[sort.key]!;
    return [...rows].sort((a, b) => {
      const x = get(a); const y = get(b);
      return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true })) * sort.dir;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);
  const th = (key: string, label: ReactNode, className?: string, props?: ThHTMLAttributes<HTMLTableCellElement>) => {
    const on = sort?.key === key;
    const Arrow = !on ? HiSelector : sort.dir === 1 ? HiArrowUp : HiArrowDown;
    return (
      <th key={key} {...props} className={className} aria-sort={on ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
        <button type="button" className="st-sort" data-on={on || undefined}
          onClick={() => setSort(!on ? { key, dir: 1 } : sort.dir === 1 ? { key, dir: -1 } : null)}>{label}<Arrow aria-hidden="true" /></button>
      </th>
    );
  };
  return { sorted, th, sort };
}

/** Puts a page's search, filters and export into the header bar, right after the title. */
export function HeadTools({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setSlot(document.getElementById('inv-tools')), []);
  return slot ? createPortal(children, slot) : null;
}

/** The tabs of Stock Recon., as in the old system: New Reconciliation · History · Return Challan. */
export function ReconTabs({ current, onSection }: { current: 'count' | 'history' | 'returns'; onSection?: (section: 'count' | 'history') => void }) {
  const tab = (key: 'count' | 'history', label: string) => onSection
    ? <button type="button" role="tab" aria-selected={current === key} onClick={() => onSection(key)}>{label}</button>
    : <Link to="/inventory/recon" role="tab" aria-selected={false}>{label}</Link>;
  return (
    <div className="uz-section" role="tablist" aria-label="Section">
      {tab('count', 'New Reconciliation')}{tab('history', 'History')}
      <Link to="/inventory/returns" role="tab" aria-selected={current === 'returns'}>Return Challan</Link>
    </div>
  );
}

type Tone = 'info' | 'ok' | 'warn' | 'hold';
/** A KPI card: the figure, then either a 30-day trend line with the change, or its share of the total. */
export function Kpi({ label, value, tone = 'info', trend, goodWhenUp = true, share, foot, icon: Icon, format = (n: number) => n.toLocaleString('en-IN') }: {
  label: string; value: number; tone?: Tone; icon?: IconType; trend?: number[]; goodWhenUp?: boolean; share?: number; foot?: string; format?: (n: number) => string;
}) {
  const id = useId();
  let delta: ReactNode = null;
  if (trend && trend.length > 1) {
    const first = trend[0]!; const change = value - first;
    const pct = first ? (change / Math.abs(first)) * 100 : null;
    const good = change === 0 ? null : (change > 0) === goodWhenUp;
    delta = (
      <span className={`kpi-delta ${good === null ? '' : good ? 'up' : 'down'}`}>
        {change > 0 ? '▲' : change < 0 ? '▼' : '•'} {pct === null ? format(Math.abs(change)) : `${Math.abs(pct).toFixed(1)}%`}
        <em>vs 30 days ago</em>
      </span>
    );
  }
  let spark: ReactNode = null;
  if (trend && trend.length > 1) {
    const min = Math.min(...trend); const max = Math.max(...trend); const span = max - min || 1;
    const pts = trend.map((v, i) => [(i / (trend.length - 1)) * 100, 26 - ((v - min) / span) * 22] as const);
    const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    spark = (
      <svg className="kpi-spark" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity=".28" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
        <path d={`${line} L100,28 L0,28 Z`} fill={`url(#${id})`} />
        <path d={line} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <div className={`kpi ${tone}`}>
      {Icon && <span className="kpi-icon" aria-hidden="true"><Icon /></span>}
      <dt>{label}</dt>
      <dd className="num">{format(value)}</dd>
      {spark}
      {share !== undefined && <div className="kpi-bar" role="img" aria-label={`${Math.round(share)}% of total`}><i style={{ width: `${Math.min(100, Math.max(0, share))}%` }} /></div>}
      <small className="kpi-foot">{delta ?? foot}</small>
    </div>
  );
}
