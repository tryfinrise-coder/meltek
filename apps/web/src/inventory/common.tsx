import '../master/master.css';
import { useMemo, type ReactNode } from 'react';
import { Modal, ModalBody } from 'flowbite-react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { HiX } from 'react-icons/hi';
import type { IconType } from 'react-icons';
import type { MasterRecord, StockKind } from '@meltek/schema';
import { api, ApiError } from '../shared/api';
import { allowedFor, useCompany } from '../shared/company';
import { Callout } from '../shared/primitives';

export const KINDS: { kind: StockKind; label: string }[] = [{ kind: 'rm', label: 'Raw materials' }, { kind: 'sfg', label: 'SFG' }, { kind: 'fg', label: 'FG' }];

export const text = (value: unknown) => (value === undefined || value === null ? '' : String(value));
export const fmt = (value: number) => value.toLocaleString('en-IN', { maximumFractionDigits: 4 });
export const money = (value: number) => value.toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
export const today = () => new Date().toISOString().slice(0, 10);
export const uomOf = (item: MasterRecord) => text(item.data.stockUom ?? item.data.uom);
export const nameOf = (item: MasterRecord | undefined) => (item ? text(item.data.itemName) : 'Item no longer exists');
export const errorText = (error: unknown) => (error instanceof ApiError ? error.message : 'Try again.');
/** Stock units in one purchase unit: 1 when both UOMs match, else the RM master's pack quantity. */
export const factorOf = (item: MasterRecord) =>
  item.kind !== 'rm' || !item.data.purchaseUom || item.data.purchaseUom === item.data.stockUom ? 1 : Number(item.data.pkgQty) || 1;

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

/** Page header shared by the inventory pages. */
export function InvHero({ icon: Icon, title, sub, children }: { icon: IconType; title: string; sub: string; children?: ReactNode }) {
  return (
    <header className="uz-hero">
      <div className="uz-hero-title">
        <span className="uz-hero-icon"><Icon aria-hidden="true" /></span>
        <div><h1>{title}</h1><p>{sub}</p></div>
      </div>
      {children}
    </header>
  );
}

export function NoAccess({ page }: { page: string }) {
  return <div className="p-6"><Callout tone="info" title={`No access to ${page}`}>Ask an administrator to give you this page under Users.</Callout></div>;
}

export function Tag({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`st-tag ${tone}`}>{children}</span>;
}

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

/** Number input that keeps what is typed as text, so a half-typed "1." is not lost. */
export function QtyInput({ value, onChange, label, disabled }: { value: string; onChange: (value: string) => void; label: string; disabled?: boolean }) {
  return <input className="st-in num" type="number" min={0} step="any" aria-label={label} value={value} disabled={disabled} onChange={event => onChange(event.target.value)} />;
}
export const num = (value: string) => (value.trim() === '' ? null : Number(value));
