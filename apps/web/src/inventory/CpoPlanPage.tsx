import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { HiOutlineArrowLeft, HiOutlineChip, HiOutlineCube, HiOutlineDocumentText, HiOutlineSave, HiOutlineUser } from 'react-icons/hi';
import { CPO_TYPE_LABEL, round } from '@meltek/schema';
import { api } from '../shared/api';
import { usePermission } from '../auth/session';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { Button, Callout, Skeleton } from '../shared/primitives';
import { InvHero, NoAccess, QtyInput, Tag, errorText, fmt, nameOf, text, today, uomOf, useItems } from './common';

const TYPE_TONE = { single: 'approved', scatter: 'partial', rc: 'pending' } as const;

/** Plan Prod. from CPO Pendency, as the old Production Planning page: make some, set some aside from stock, and the dates. */
export function CpoPlanPage() {
  const { cpo, key } = useSearch({ from: '/customer-order/plan' });
  const canPlan = usePermission('production.create');
  const navigate = useNavigate();
  const qc = useQueryClient();
  const plan = useQuery({ queryKey: ['cpo', 'plan', cpo, key], queryFn: () => api.cpoPlan(cpo, key), enabled: canPlan && Boolean(cpo) });
  const customers = useQuery({ queryKey: ['master', 'customer'], queryFn: () => api.listMaster('customer'), enabled: canPlan });
  const { items, byId } = useItems();
  const byCode = useMemo(() => new Map(items.map(item => [item.code, item])), [items]);

  const [produce, setProduce] = useState<string | null>(null);
  const [allocate, setAllocate] = useState('0');
  const [start, setStart] = useState(today());
  const [end, setEnd] = useState('');
  const [inspection, setInspection] = useState('');
  const [dispatch, setDispatch] = useState('');
  const [delivery, setDelivery] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const { row } = plan.data!;
      const made = Number(produce ?? row.pending) || 0;
      const fromStock = Number(allocate) || 0;
      // The plan first: it is refused when the item has no BOM, and then nothing is set aside either.
      if (made > 0) {
        await api.createPlan({
          itemId: row.itemId, qty: made, customerId: row.customerId, customerPo: row.poNo, cpo: { id: row.cpoId, key: row.key },
          startDate: start || null, endDate: end || null, inspectionDate: inspection || null, dispatchDate: dispatch || null, dueDate: (delivery ?? row.lastDelDate) || null,
          note: row.roNo ? `${row.code} / ${row.roNo}` : row.code,
        });
      }
      if (fromStock > 0) await api.allocateCpo(row.cpoId, { key: row.key, qty: fromStock });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['cpo'] });
      void qc.invalidateQueries({ queryKey: ['production'] });
      void navigate({ to: '/customer-order/pendency' });
    },
    onSettled: () => setAsking(false),
  });

  if (!canPlan) return <NoAccess page="Production Planning" />;
  if (plan.isLoading) return <div className="p-5"><Skeleton className="h-40 w-full" /></div>;
  if (!plan.data) return <div className="p-6"><Callout tone="warn" title="That order line was not found">{plan.error ? errorText(plan.error) : 'Open it again from CPO Pendency.'}</Callout></div>;

  const { row, stock } = plan.data;
  const item = byId.get(row.itemId);
  const made = Number(produce ?? row.pending) || 0;
  const fromStock = Number(allocate) || 0;
  const maxStock = Math.min(stock.available, row.pending);
  const problem = made < 0 || fromStock < 0 ? 'Quantities cannot be below zero.'
    : made + fromStock <= 0 ? 'Enter a production quantity or a quantity to allocate from stock.'
      : round(made + fromStock) > row.pending ? `Production and allocation together can be at most the pending ${fmt(row.pending)}.`
        : fromStock > maxStock ? `At most ${fmt(maxStock)} can be allocated from stock.`
          : end && start && end < start ? 'The end date is before the start date.' : null;
  const components = (Array.isArray(item?.data.components) ? item!.data.components as { item?: string; quantity?: number }[] : [])
    .map(line => ({ component: byCode.get(String(line.item ?? '')), code: String(line.item ?? ''), perUnit: Number(line.quantity) || 0 }));
  const customer = customers.data?.find(record => record.id === row.customerId);
  const dateField = (label: string, value: string, set: (value: string) => void, min?: string) => (
    <label className="ux-field"><span>{label}</span><input className="st-in" type="date" value={value} min={min} onChange={event => set(event.target.value)} /></label>
  );

  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineChip} title={`Production Planning #${row.code}${row.roNo ? ` / ${row.roNo}` : ''}`}>
        <Link to="/customer-order/pendency" className="ux-tool"><HiOutlineArrowLeft className="mr-1 inline h-4 w-4" aria-hidden="true" />Back</Link>
      </InvHero>
      <section className="ux-card p-4 grid gap-5 lg:grid-cols-[minmax(260px,1fr)_2fr]">
        <dl className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <div><dt className="st-dim flex items-center gap-1"><HiOutlineDocumentText aria-hidden="true" />POR No.</dt><dd><b>{row.code}</b>{row.roNo && <span className="st-dim"> · {row.roNo}</span>}</dd></div>
            <Tag tone={TYPE_TONE[row.type]}>{CPO_TYPE_LABEL[row.type].replace('Rate Contract PO', 'RC PO')}</Tag>
          </div>
          <div><dt className="st-dim flex items-center gap-1"><HiOutlineUser aria-hidden="true" />Customer</dt><dd>{text(customer?.data.name) || '—'}</dd></div>
          <div><dt className="st-dim flex items-center gap-1"><HiOutlineCube aria-hidden="true" />Item</dt><dd>{item ? `${item.code} - ${nameOf(item)}` : 'Item no longer exists'}</dd></div>
          <div><dt className="st-dim">Available Made to Stock</dt><dd><b>{fmt(stock.available)}</b> {item ? uomOf(item) || 'units' : 'units'}</dd></div>
        </dl>
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
          <label className="ux-field"><span>Production Qty</span>
            <QtyInput label="Production quantity" value={produce ?? String(row.pending)} onChange={setProduce} />
            <small className="st-dim">Pending: {fmt(row.pending)} · Max: {fmt(Math.max(0, round(row.pending - fromStock)))}</small></label>
          <label className="ux-field"><span>Allocate from Stock</span>
            <QtyInput label="Allocate from stock" value={allocate} onChange={setAllocate} />
            <small className="st-dim">Avail: {fmt(stock.available)} | Max: {fmt(maxStock)}</small></label>
          {dateField('Start', start, setStart)}
          {dateField('End', end, setEnd, start || undefined)}
          {dateField('Inspection', inspection, setInspection, start || undefined)}
          {dateField('Dispatch', dispatch, setDispatch, start || undefined)}
          {dateField('Expected Delivery', delivery ?? row.lastDelDate ?? '', setDelivery)}
          <div className="ux-field justify-end"><Button variant="primary" disabled={Boolean(problem) || save.isPending} onClick={() => setAsking(true)}>
            <HiOutlineSave className="mr-1.5 h-4 w-4" aria-hidden="true" />{save.isPending ? 'Saving…' : 'Save'}</Button></div>
        </div>
      </section>
      {problem && <small className="st-dim px-1">{problem}</small>}
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}

      <section className="ux-card">
        <h4 className="m-section-title px-4 pt-3">Component Details</h4>
        <div className="overflow-x-auto">
          <table className="ux-table st-table">
            <thead><tr><th>SKU Code</th><th>Item Name</th><th>Description</th><th>Type</th><th>UOM</th><th className="r">Required Qty</th></tr></thead>
            <tbody>
              {components.map(({ component, code, perUnit }, index) => (
                <tr key={`${code}-${index}`}>
                  <td className="num whitespace-nowrap"><b>{code}</b></td>
                  <td>{component ? nameOf(component) : 'Not in the masters'}</td>
                  <td className="st-dim">{text(component?.data.description) || 'N/A'}</td>
                  <td>{component?.kind.toUpperCase() ?? '—'}</td>
                  <td>{component ? uomOf(component) : '—'}</td>
                  <td className="r num">{(perUnit * made).toFixed(4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {components.length === 0 && <p className="st-empty">{item ? `${item.code} has no consumed components. Add its BOM in the ${item.kind.toUpperCase()} master before planning production.` : 'Loading items…'}</p>}
        </div>
      </section>

      <ConfirmDialog open={asking} onClose={() => setAsking(false)} tone="primary" confirmLabel="Save" busy={save.isPending} title={`Save the plan for ${row.code}?`} onConfirm={() => save.mutate()}>
        <p>{made > 0 && <>A production plan for <strong>{fmt(made)}</strong>{fromStock > 0 ? ' and ' : '.'}</>}{fromStock > 0 && <><strong>{fmt(fromStock)}</strong> set aside from stock.</>}</p>
      </ConfirmDialog>
    </div>
  );
}
