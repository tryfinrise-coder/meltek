import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { HiOutlineReply, HiX } from 'react-icons/hi';
import { returnedOf, round, type CpoDoc, type CustomerReturnDoc, type DispatchDoc, type MasterRecord } from '@meltek/schema';
import { api } from '../shared/api';
import { DateInput } from '../shared/DateInput';
import { Button, Callout } from '../shared/primitives';
import { DocDialog, OrderLink, QtyInput, Tag, day, errorText, fmt, mTh, nameOf, stamp, text, today } from './common';

export const returnQty = (entry: CustomerReturnDoc, part: 'good' | 'rejected') => round(entry.data.lines.reduce((sum, line) => sum + line[part], 0));

/** Every customer return, newest first; a cancelled one stays in the list. */
export function ReturnsTable({ returns, orders, byId, onCancel }: { returns: CustomerReturnDoc[]; orders: Map<string, CpoDoc>; byId: Map<string, MasterRecord>; onCancel?: (entry: CustomerReturnDoc) => void }) {
  return (
    <table className="m-table cpo-dense">
      <thead><tr>{mTh('#', 'right m-fit')}{mTh('Return No.')}{mTh('Date')}{mTh('POR No.')}{mTh('Customer Name')}{mTh('Dispatch')}{mTh('Items')}{mTh('To Stock', 'right')}{mTh('Rejected', 'right')}{mTh('Customer Gets')}{mTh('Reason')}{mTh('Status')}{onCancel && mTh('Action', 'm-actions')}</tr></thead>
      <tbody>{returns.map((entry, i) => {
        const { data } = entry;
        const order = orders.get(data.cpoId);
        return (
          <tr key={entry.id} style={{ '--i': Math.min(i, 14) } as React.CSSProperties}>
            <td className="right num">{i + 1}</td>
            <td className="whitespace-nowrap" title={`Entered ${stamp(entry.createdAt)} by ${entry.createdBy ?? ''}`}><span className="m-code">{entry.code}</span>{data.noteNo && <small className="st-dim block">{data.noteNo}</small>}</td>
            <td className="whitespace-nowrap">{day(data.date)}</td><td className="num whitespace-nowrap">{order ? <OrderLink id={order.id} code={order.code} /> : '—'}</td>
            <td className="wrap">{text(byId.get(order?.data.customerId ?? '')?.data.name) || '—'}</td><td className="num whitespace-nowrap">{data.dispatchCode}</td>
            <td className="wrap">{data.lines.map(line => <span key={line.key} className="block">{byId.get(line.itemId)?.code} {nameOf(byId.get(line.itemId))}</span>)}</td>
            <td className="right num st-pos"><b>{fmt(returnQty(entry, 'good'))}</b></td><td className={`right num ${returnQty(entry, 'rejected') ? 'st-neg' : 'st-zero'}`}><b>{fmt(returnQty(entry, 'rejected'))}</b></td>
            <td className="whitespace-nowrap">{data.replace ? 'Replacement' : 'Credit'}</td><td className="wrap">{data.reason}</td>
            <td className="wrap"><Tag tone={data.cancelled ? 'cancelled' : 'completed'}>{data.cancelled ? 'Cancelled' : 'Received'}</Tag>{data.cancelled && <small className="st-dim block">{data.cancelled.reason}</small>}</td>
            {onCancel && <td className="m-actions">{!data.cancelled && <button type="button" className="ux-tool cpo-plan" aria-label={`Cancel ${entry.code}`} onClick={() => onCancel(entry)}><HiX aria-hidden="true" />Cancel</button>}</td>}
          </tr>
        );
      })}</tbody>
    </table>
  );
}

/** Goods of one dispatch came back: how much of each item, in what state, and whether the customer gets them again. */
export function ReturnForm({ dispatch, order, returns, byId, onClose }: { dispatch: DispatchDoc; order: CpoDoc; returns: CustomerReturnDoc[]; byId: Map<string, MasterRecord>; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ date: today(), noteNo: '', reason: '' });
  const [replace, setReplace] = useState<boolean | null>(null);
  const [qty, setQty] = useState<Record<string, { good: string; rejected: string }>>({});
  const back = returnedOf(dispatch.id, returns);
  const typed = (key: string) => ({ good: Number(qty[key]?.good || 0), rejected: Number(qty[key]?.rejected || 0) });
  const rows = dispatch.data.lines.map(line => {
    const { good, rejected } = typed(line.key);
    const left = round(line.qty - (back.get(line.key) ?? 0));
    return { line, good, rejected, left, wrong: good < 0 || rejected < 0 || round(good + rejected) > left };
  });
  const chosen = rows.filter(row => row.good + row.rejected > 0);
  const save = useMutation({
    mutationFn: () => api.createCustomerReturn(dispatch.id, { date: form.date, noteNo: form.noteNo || null, reason: form.reason, replace: replace!, lines: chosen.map(({ line, good, rejected }) => ({ key: line.key, good, rejected })) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['cpo'] }); void qc.invalidateQueries({ queryKey: ['stock'] }); onClose(); },
  });
  const missing = rows.some(row => row.wrong) ? 'A quantity is more than what can still come back.' : !chosen.length ? 'Enter how much came back.' : !form.date ? 'Enter the date.'
    : form.date < dispatch.data.date ? 'The goods cannot come back before they were sent.' : !form.reason.trim() ? 'Enter the reason.' : replace === null ? 'Choose replacement or credit.' : '';
  const choice = (value: boolean, title: string, detail: string) => (
    <label className="ret-choice" data-on={replace === value || undefined}><input type="radio" name="replace" checked={replace === value} onChange={() => setReplace(value)} /><span><b>{title}</b><small>{detail}</small></span></label>
  );
  return (
    <DocDialog icon={HiOutlineReply} title="Customer Return" sub={`${dispatch.code} · ${order.code} · ${text(byId.get(order.data.customerId)?.data.name)}`} onClose={() => { if (!save.isPending) onClose(); }}>
      <div className="overflow-x-auto">
        <table className="ux-table st-table st-lines">
          <thead><tr><th style={{ minWidth: 220 }}>Item</th><th className="r">Dispatched</th><th className="r">Can Come Back</th><th>Good, to Stock</th><th>Rejected</th></tr></thead>
          <tbody>{rows.map(({ line, left, wrong }) => {
            const item = byId.get(line.itemId);
            const set = (part: 'good' | 'rejected') => (value: string) => setQty({ ...qty, [line.key]: { ...(qty[line.key] ?? { good: '', rejected: '' }), [part]: value } });
            return (
              <tr key={line.key}>
                <td><span className="cpo-item">{item && <span className="m-code">{item.code}</span>}<span>{nameOf(item)}{line.key.startsWith('|') ? null : <small className="st-dim block">{line.key.slice(0, line.key.lastIndexOf('|'))}</small>}</span></span></td>
                <td className="r num">{fmt(line.qty)}</td><td className="r num"><b>{fmt(left)}</b></td>
                <td><QtyInput label={`Good qty, ${item?.code ?? 'item'}`} value={qty[line.key]?.good ?? ''} disabled={left <= 0} onChange={set('good')} /></td>
                <td><QtyInput label={`Rejected qty, ${item?.code ?? 'item'}`} value={qty[line.key]?.rejected ?? ''} disabled={left <= 0} onChange={set('rejected')} />{wrong && <small className="st-neg block">At most {fmt(left)} together</small>}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
      <div className="ret-choices" role="radiogroup" aria-label="What the customer gets">
        {choice(true, 'Replacement', 'We send these pieces again. They become pending on the order.')}
        {choice(false, 'Credit', 'The customer does not want them again. The order stays as delivered.')}
      </div>
      <div className="cpo-grid">
        <label className="ux-field"><span>Returned On<em className="text-[var(--brand)]"> *</em></span><DateInput value={form.date} onChange={date => setForm({ ...form, date })} /></label>
        <label className="ux-field"><span>Customer's Challan / Note No.</span><input className="st-in" maxLength={80} value={form.noteNo} onChange={event => setForm({ ...form, noteNo: event.target.value })} /></label>
        <label className="ux-field cpo-wide"><span>Reason<em className="text-[var(--brand)]"> *</em></span><input className="st-in" maxLength={400} placeholder="e.g. damaged in transport" value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })} /></label>
      </div>
      {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}
      <div className="flex flex-wrap items-center justify-end gap-2"><small className="st-dim mr-auto">{missing}</small>
        <Button variant="ghost" disabled={save.isPending} onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={Boolean(missing) || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save return'}</Button></div>
    </DocDialog>
  );
}
