import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { HiOutlineBadgeCheck, HiOutlineChip, HiOutlineCheckCircle } from 'react-icons/hi';
import { batchFigures, batchUse, planLines, planOutput, round, type InventoryDoc, type MasterRecord, type PlanData, type ProductionBatch } from '@meltek/schema';
import { api } from '../shared/api';
import { DateInput } from '../shared/DateInput';
import { usePermission } from '../auth/session';
import { Button, Callout } from '../shared/primitives';
import { DocDialog, QtyInput, Tag, errorText, fmt, mTh, nameOf, stamp, today, uomOf } from './common';

type Plan = InventoryDoc<PlanData>;
type Items = Map<string, MasterRecord>;
const value = (typed: string) => round(Number(typed) || 0);

/** Making or checking goods changes the plan, the stock and what the customer order still needs. */
function useRefresh() {
  const qc = useQueryClient();
  return () => { for (const key of ['production', 'stock', 'cpo']) void qc.invalidateQueries({ queryKey: [key] }); };
}

/** Record a batch made. Ticking "last batch" settles the material and closes the plan. */
export function ProduceDialog({ plan, byId, onClose }: { plan: Plan; byId: Items; onClose: () => void }) {
  const refresh = useRefresh();
  const { data } = plan;
  const item = byId.get(data.itemId);
  const unit = item ? uomOf(item) : '';
  const lines = planLines(data);
  const output = planOutput(data);
  const [typed, setTyped] = useState(output.left ? String(output.left) : '');
  const [finishPicked, setFinish] = useState<boolean | null>(null);
  const [returns, setReturns] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [date, setDate] = useState(today());
  const qty = value(typed);
  // On hold, the plan can only be closed; otherwise the last batch is offered once nothing is left to make.
  const finish = data.status === 'hold' || (finishPicked ?? qty >= output.left);
  const use = batchUse(data, qty);
  const backOf = (id: string) => (finish ? value(returns[id] ?? '') : 0);
  const over = lines.some(line => backOf(line.itemId) > line.balance);
  const short = lines.some(line => round((data.bom.find(part => part.itemId === line.itemId)?.perUnit ?? 0) * qty) > line.balance);
  const inspect = item?.data.qualityInspection !== 'Not-required';
  const save = useMutation({
    mutationFn: () => api.planProduce(plan.id, { qty, finish, date: date || null, note: note.trim() || null, returns: finish ? lines.map(line => ({ itemId: line.itemId, qty: backOf(line.itemId) })) : [] }),
    onSuccess: () => { refresh(); onClose(); },
  });
  return (
    <DocDialog icon={HiOutlineChip} title={`Record production ${plan.code}`} sub={`${data.jobOrder ? `${data.jobOrder.code} · ` : ''}${nameOf(item)} (${item?.code ?? ''}) · target ${fmt(data.qty)} ${unit} · made so far ${fmt(output.made)}`} onClose={onClose}>
      <div className="batch-form">
        <label className="ux-field"><span>Quantity made now</span><span className="plan-unit"><QtyInput label="Quantity made now" value={typed} onChange={setTyped} /><i>{unit}</i></span><small className="st-dim">{fmt(output.left)} still to make</small></label>
        <div className="ux-field"><span>Date</span><DateInput label="Date" value={date} max={today()} onChange={setDate} /></div>
        <label className="ux-field"><span>Remarks</span><input className="st-in" value={note} maxLength={300} onChange={event => setNote(event.target.value)} /></label>
        <label className="batch-last"><input type="checkbox" checked={finish} disabled={data.status === 'hold'} onChange={event => setFinish(event.target.checked)} />
          <span><b>This is the last batch</b><small>Closes the plan. Return leftover material below; the rest is booked as used.</small></span></label>
      </div>
      <div className="ux-card overflow-x-auto">
        <table className="ux-table st-table st-lines">
          <thead><tr><th>Material</th><th className="r">On the floor</th>{finish && <th className="r">Return to store</th>}<th className="r">Used by this batch</th><th className="r">Left on the floor</th></tr></thead>
          <tbody>{lines.map(line => {
            const part = byId.get(line.itemId);
            const used = finish ? Math.max(0, round(line.balance - backOf(line.itemId))) : use.get(line.itemId) ?? 0;
            return (
              <tr key={line.itemId}>
                <td><span className="st-item"><b>{nameOf(part)}</b><small>{part?.code} · {part ? uomOf(part) : ''}</small></span></td>
                <td className="r num">{fmt(line.balance)}</td>
                {finish && <td className="r"><QtyInput label={`Return ${nameOf(part)}`} value={returns[line.itemId] ?? ''} disabled={line.balance <= 0} onChange={next => setReturns({ ...returns, [line.itemId]: next })} /></td>}
                <td className="r num"><b>{fmt(used)}</b></td><td className="r num">{fmt(finish ? 0 : round(line.balance - used))}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      {!data.jobOrder ? <Callout tone="warn" title="No job order yet">Create the job order under Production plans first.</Callout>
        : over ? <Callout tone="warn" title="Return is more than on the floor">Lower the returned quantity.</Callout>
          : short && <Callout tone="info" title="Less material was issued than this quantity needs">You can still save. Only what is on the floor is booked as used.</Callout>}
      {finish && qty < output.left && <Callout tone="info" title="The plan closes short">{fmt(round(output.left - qty))} {unit} will not be made{data.cpo ? ' and goes back to pending in CPO Pendency' : ''}.</Callout>}
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}
      <div className="st-actions">
        <span className="st-dim mr-auto">{inspect ? 'The goods wait for the quality check before they count as stock.' : 'This item needs no inspection, so the goods go straight into stock.'}</span>
        <Button variant="ghost" onClick={onClose}>Close</Button>
        <Button variant="primary" disabled={!data.jobOrder || over || (!finish && qty <= 0) || qty < 0 || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : finish ? 'Save and close plan' : 'Save batch'}</Button>
      </div>
    </DocDialog>
  );
}

/** Final quality check: rework and rejected are typed, the rest passes. */
function CheckDialog({ plan, batch, item, onClose }: { plan: Plan; batch: ProductionBatch; item: MasterRecord | undefined; onClose: () => void }) {
  const refresh = useRefresh();
  const { waiting } = batchFigures(batch);
  const unit = item ? uomOf(item) : '';
  const [rework, setRework] = useState('');
  const [rejected, setRejected] = useState('');
  const [reason, setReason] = useState('');
  const bad = round(value(rework) + value(rejected));
  const passed = round(waiting - bad);
  const wrong = passed < 0 || value(rework) < 0 || value(rejected) < 0;
  const save = useMutation({
    mutationFn: () => api.planCheck(plan.id, { batch: batch.code, passed, rework: value(rework), rejected: value(rejected), reason: reason.trim() || null }),
    onSuccess: () => { refresh(); onClose(); },
  });
  const field = (label: string, typed: string, set: (next: string) => void, hint: string) => (
    <label className="ux-field"><span>{label}</span><span className="plan-unit"><QtyInput label={label} value={typed} onChange={set} /><i>{unit}</i></span><small className="st-dim">{hint}</small></label>
  );
  return (
    <DocDialog icon={HiOutlineBadgeCheck} title={`Quality check ${batch.code}`} sub={`${nameOf(item)} (${item?.code ?? ''}) · ${fmt(waiting)} ${unit} waiting`} onClose={onClose}>
      <div className="batch-check">
        <div className="batch-pass"><span>Passed</span><b className="num">{fmt(Math.max(0, passed))} {unit}</b><small>Goes into stock</small></div>
        {field('Needs rework', rework, setRework, 'Stays here and is checked again')}
        {field('Rejected', rejected, setRejected, 'Goes to rejected stock')}
      </div>
      {bad > 0 && <label className="ux-field"><span>Reason</span><input className="st-in" value={reason} maxLength={300} onChange={event => setReason(event.target.value)} /></label>}
      {wrong && <Callout tone="warn" title={`Only ${fmt(waiting)} are waiting`}>Lower the rework or rejected quantity.</Callout>}
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}
      <div className="st-actions">
        <Button variant="ghost" onClick={onClose}>Close</Button>
        <Button variant="primary" disabled={wrong || (bad > 0 && !reason.trim()) || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : bad ? 'Save check' : `Pass all ${fmt(waiting)}`}</Button>
      </div>
    </DocDialog>
  );
}

const STATE = { check: ['pending', 'Waiting for QC'], rework: ['partial', 'In rework'], done: ['completed', 'Checked'] } as const;

/** What a plan has made, batch by batch, with the final quality check of each. */
export function BatchesPanel({ plan, byId }: { plan: Plan; byId: Items }) {
  const canMake = usePermission('production.create');
  const canCheck = usePermission('production.check');
  const [making, setMaking] = useState(false);
  const [checking, setChecking] = useState<string | null>(null);
  const { data } = plan;
  const open = !['completed', 'cancelled'].includes(data.status);
  const output = planOutput(data);
  const batches = [...(data.batches ?? [])].reverse();
  const batch = batches.find(entry => entry.code === checking);
  const share = (qty: number) => ({ width: `${Math.min(100, (qty / data.qty) * 100)}%` });
  return (
    <section className="cpo-panel">
      <header><HiOutlineCheckCircle aria-hidden="true" /><h4>Production &amp; quality check<span className="m-count">{batches.length}</span></h4>
        <span className="cpo-bar" role="img" aria-label={`${fmt(output.passed)} passed and ${fmt(output.waiting)} waiting of ${fmt(data.qty)}`}><i className="d" style={share(output.passed)} /><i className="p" style={share(output.waiting)} /></span>
        <small className="st-dim num">{fmt(output.passed)} of {fmt(data.qty)} passed</small>
        {canMake && open && <button type="button" className="m-btn primary ml-auto" disabled={!data.jobOrder} title={data.jobOrder ? undefined : 'Create the job order under Production plans first.'} onClick={() => setMaking(true)}>Record production</button>}
      </header>
      {batches.length === 0 ? <p className="st-empty">{data.produced ? `${fmt(data.produced)} made in one go, straight into stock.` : 'Nothing has been made yet.'}</p> : (
        <div className="master-scroll prod-scroll">
          <table className="m-table cpo-inner">
            <thead><tr>{mTh('Batch')}{mTh('Made At')}{mTh('Made', 'right')}{mTh('Passed', 'right')}{mTh('Rejected', 'right')}{mTh('Waiting', 'right')}{mTh('Status')}{mTh('Remarks')}{canCheck && mTh('Action', 'm-actions')}</tr></thead>
            <tbody>{batches.map(entry => {
              const figures = batchFigures(entry);
              const [tone, label] = STATE[figures.status];
              const last = entry.checks.at(-1);
              return (
                <tr key={entry.code}>
                  <td className="whitespace-nowrap"><span className="m-code">{entry.code}</span></td><td className="whitespace-nowrap">{stamp(entry.at)}<small className="st-dim block">{entry.by}</small></td>
                  <td className="right num"><b>{fmt(entry.qty)}</b></td><td className="right num">{fmt(figures.passed)}</td><td className="right num">{fmt(figures.rejected)}</td><td className="right num">{fmt(figures.waiting)}</td>
                  <td className="whitespace-nowrap"><Tag tone={tone}>{entry.inspect ? label : 'No check needed'}</Tag>{last && <small className="st-dim block">{stamp(last.at)}<br />{last.by}</small>}</td>
                  <td className="wrap">{[entry.note, ...entry.checks.map(check => check.reason && `${[check.rework && `${fmt(check.rework)} rework`, check.rejected && `${fmt(check.rejected)} rejected`].filter(Boolean).join(', ')}: ${check.reason}`)].filter(Boolean).join(' · ') || '—'}</td>
                  {canCheck && <td className="m-actions">{figures.waiting > 0 && <button type="button" className="m-btn" onClick={() => setChecking(entry.code)}><HiOutlineBadgeCheck aria-hidden="true" />Check</button>}</td>}
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
      {making && <ProduceDialog plan={plan} byId={byId} onClose={() => setMaking(false)} />}
      {batch && <CheckDialog plan={plan} batch={batch} item={byId.get(data.itemId)} onClose={() => setChecking(null)} />}
    </section>
  );
}
