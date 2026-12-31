import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HiOutlineClipboardList, HiOutlineDocumentText, HiOutlinePlusCircle, HiOutlinePrinter, HiOutlineTrash } from 'react-icons/hi';
import {
  INDENT_STATUS_LABEL, indentStatus, masterRefLabel, round,
  type IndentData, type IndentStatus, type InventoryDoc, type MasterRecord,
} from '@meltek/schema';
import { api } from '../shared/api';
import { usePermission } from '../auth/session';
import { saveWorkbook } from '../shared/xlsxWriter';
import { SearchSelect } from '../master/SearchSelect';
import { Button, Callout } from '../shared/primitives';
import { useKept } from '../shared/useKept';
import { Excel, ListCard, PrintCell, Search, has, inner, row as rowAt, usePages } from './List';
import { IndentSheet } from './Sheets';
import { DocDialog, HeadTools, InvHero, NoAccess, QtyInput, Tag, errorText, fmt, mTh, nameOf, stampLines, today, uomOf, useItems, useSort, when } from './common';

type Indent = InventoryDoc<IndentData>;
type Section = 'new' | 'history' | 'issue';

/** Consumable indent: the shop asks for consumables; the store issues them on an issue slip. */
export function IndentPage() {
  const canView = usePermission('indent.view');
  const canCreate = usePermission('indent.create');
  const canIssue = usePermission('indent.issue');
  const [section, setSection] = useKept<Section>('section', canCreate ? 'new' : 'history');
  const indents = useQuery({ queryKey: ['inventory', 'indent'], queryFn: api.indents, enabled: canView });
  const stock = useQuery({ queryKey: ['stock'], queryFn: api.stock, enabled: usePermission('stock.view') });
  const physical = useMemo(() => new Map((stock.data?.rows ?? []).map(row => [row.itemId, row.qty.physical])), [stock.data]);
  const { byId } = useItems();
  const [open, setOpen] = useState<Indent | null>(null);
  if (!canView) return <NoAccess page="Consumable indent" />;
  const list = indents.data ?? [];
  const open_ = list.filter(indent => ['pending', 'partial'].includes(indentStatus(indent.data)));
  // Already asked for and not yet issued, per item, across open indents.
  const indented = new Map<string, number>();
  for (const indent of open_) for (const line of indent.data.lines) indented.set(line.itemId, round((indented.get(line.itemId) ?? 0) + line.qty - line.issued));

  return (
    <div className="cpo-page flex flex-col gap-2">
      <InvHero icon={HiOutlineClipboardList} title="Consumable Indent" count={list.length} />
      <HeadTools>
        <div className="uz-section" role="tablist" aria-label="Section">
          {canCreate && <button type="button" role="tab" aria-selected={section === 'new'} onClick={() => setSection('new')}><HiOutlinePlusCircle aria-hidden="true" />New indent</button>}
          <button type="button" role="tab" aria-selected={section === 'history'} onClick={() => setSection('history')}><HiOutlineClipboardList aria-hidden="true" />Indent history</button>
          <button type="button" role="tab" aria-selected={section === 'issue'} onClick={() => setSection('issue')}><HiOutlineDocumentText aria-hidden="true" />Issue slip <span className="num">{open_.length}</span></button>
        </div>
      </HeadTools>
      {section === 'new' && canCreate && <NewIndent physical={physical} indented={indented} onSaved={() => setSection('history')} />}
      {section !== 'new' && (
        <IndentList key={section} list={section === 'issue' ? open_ : list} loading={indents.isLoading} error={indents.error} byId={byId} issueMode={section === 'issue'} onOpen={setOpen} />
      )}
      {open && <IndentDialog indent={open} byId={byId} physical={physical} canIssue={canIssue} onClose={() => setOpen(null)} />}
    </div>
  );
}

function NewIndent({ physical, indented, onSaved }: { physical: Map<string, number>; indented: Map<string, number>; onSaved: () => void }) {
  const qc = useQueryClient();
  const { items, byId } = useItems();
  const [purpose, setPurpose] = useState('');
  const [department, setDepartment] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<{ itemId: string; qty: string; note: string }[]>([]);
  const [picker, setPicker] = useState('');
  const options = useMemo(() => items.filter(item => item.kind === 'rm').map(item => ({ value: item.id, label: masterRefLabel(item) })), [items]);
  const set = (index: number, patch: Partial<(typeof lines)[number]>) => setLines(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  const save = useMutation({
    mutationFn: () => api.createIndent({
      purpose: purpose.trim(), department: department.trim(), note: note.trim() || null,
      lines: lines.map(line => ({ itemId: line.itemId, qty: Number(line.qty), note: line.note.trim() || null })),
    }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['inventory'] }); setLines([]); setPurpose(''); setNote(''); onSaved(); },
  });
  const ready = purpose.trim() && department.trim() && lines.length > 0 && lines.every(line => Number(line.qty) > 0);

  return (
    <section className="ux-card st-count-card">
      <div className="st-step"><span>1</span><div><b>Why</b><small>Purpose and the department asking.</small></div></div>
      <div className="st-step-body st-grid">
        <label className="ux-field"><span>Purpose</span><input className="st-in" value={purpose} maxLength={200} placeholder="e.g. Winding line maintenance" onChange={event => setPurpose(event.target.value)} /></label>
        <label className="ux-field"><span>Department</span><input className="st-in" value={department} maxLength={120} placeholder="e.g. Production" onChange={event => setDepartment(event.target.value)} /></label>
      </div>
      <div className="st-step"><span>2</span><div><b>Items</b><small>Search by code or name, then enter how much you need.</small></div></div>
      <div className="st-step-body flex flex-col gap-3">
        <SearchSelect label="Add item" value={picker} options={options.filter(option => !lines.some(line => line.itemId === option.value))}
          onChange={id => { setLines([...lines, { itemId: id, qty: '', note: '' }]); setPicker(''); }} />
        {lines.length > 0 ? (
          <div className="ux-card overflow-x-auto">
            <table className="ux-table st-table st-lines">
              <thead><tr><th>Item</th><th className="r">Physical</th><th className="r">Already indented</th><th className="r">Indent qty</th><th>Remarks</th><th aria-label="Remove" /></tr></thead>
              <tbody>
                {lines.map((line, index) => {
                  const item = byId.get(line.itemId);
                  const stock = physical.get(line.itemId) ?? 0;
                  return (
                    <tr key={line.itemId}>
                      <td><span className="st-item"><b>{nameOf(item)}</b><small>{item?.code} · {item ? uomOf(item) : ''}</small></span></td>
                      <td className={`r num ${stock > 0 ? 'st-pos' : 'st-neg'}`}>{fmt(stock)}</td>
                      <td className="r num st-dim">{fmt(indented.get(line.itemId) ?? 0)}</td>
                      <td className="r"><QtyInput label="Indent quantity" value={line.qty} onChange={value => set(index, { qty: value })} /></td>
                      <td><input className="st-in" aria-label="Line remarks" value={line.note} maxLength={200} onChange={event => set(index, { note: event.target.value })} /></td>
                      <td><button type="button" className="st-icon" aria-label="Remove line" onClick={() => setLines(lines.filter((_, i) => i !== index))}><HiOutlineTrash aria-hidden="true" /></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <p className="st-dim">No items added. Search and select items above.</p>}
        <label className="ux-field"><span>Remarks</span><input className="st-in" value={note} maxLength={500} onChange={event => setNote(event.target.value)} /></label>
        {save.error && <Callout tone="warn" title="That did not save">{errorText(save.error)}</Callout>}
        <div className="st-actions"><Button variant="primary" disabled={!ready || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Create indent'}</Button></div>
      </div>
    </section>
  );
}

function IndentList({ list, loading, error, byId, issueMode, onOpen }: { list: Indent[]; loading: boolean; error: unknown; byId: Map<string, MasterRecord>; issueMode: boolean; onOpen: (indent: Indent) => void }) {
  const [search, setSearch] = useKept('search', '');
  const [status, setStatus] = useKept<IndentStatus | ''>('status', '');
  const [printing, setPrinting] = useState<Indent | null>(null);
  const found = list.filter(indent => (issueMode || !status || indentStatus(indent.data) === status)
    && has(search, indent.code, indent.data.purpose, indent.data.department, indent.createdBy, indent.data.lines.map(line => `${byId.get(line.itemId)?.code} ${nameOf(byId.get(line.itemId))}`).join(' ')));
  const { sorted, th } = useSort(found, { code: indent => indent.code, at: indent => indent.createdAt, purpose: indent => indent.data.purpose, department: indent => indent.data.department, items: indent => indent.data.lines.length, status: indent => INDENT_STATUS_LABEL[indentStatus(indent.data)] });
  const { shown, first, foot } = usePages(sorted);
  const exportExcel = () => saveWorkbook(`Meltek_indents_${today()}.xlsx`, [{
    name: 'Indents',
    columns: [{ header: 'Indent no.', width: 14 }, { header: 'Date', width: 20 }, { header: 'Purpose', width: 30 }, { header: 'Department', width: 18 },
      { header: 'Item code', width: 12 }, { header: 'Item', width: 36 }, { header: 'Indent qty', kind: 'number', width: 12 }, { header: 'Issued', kind: 'number', width: 12 },
      { header: 'Status', width: 16 }, { header: 'Created by', width: 26 }],
    rows: sorted.flatMap(indent => indent.data.lines.map(line => [indent.code, when(indent.createdAt), indent.data.purpose, indent.data.department,
      byId.get(line.itemId)?.code ?? '', nameOf(byId.get(line.itemId)), line.qty, line.issued, INDENT_STATUS_LABEL[indentStatus(indent.data)], indent.createdBy ?? ''])),
  }]);
  return <>
    <HeadTools>
      <Search value={search} onChange={setSearch} hint="Search by Indent No., Purpose, Department or Item" />
      {!issueMode && <select className="st-in" style={{ width: 'auto' }} aria-label="Status" value={status} onChange={event => setStatus(event.target.value as IndentStatus | '')}><option value="">All Statuses</option>{(Object.keys(INDENT_STATUS_LABEL) as IndentStatus[]).map(key => <option key={key} value={key}>{INDENT_STATUS_LABEL[key]}</option>)}</select>}
      <Excel onClick={exportExcel} disabled={!sorted.length} />
    </HeadTools>
    <ListCard loading={loading} error={error} icon={HiOutlineClipboardList} count={sorted.length} total={list.length} empty={issueMode ? 'Nothing waiting to be issued' : 'No indents yet'} hint={issueMode ? 'New indents show here until the store has issued them.' : 'Ask for shop consumables under New indent.'} foot={foot} onClear={() => { setSearch(''); setStatus(''); }}>
      <thead><tr>{mTh('#', 'right m-fit')}{th('code', 'Indent No.')}{th('at', 'Date')}{th('purpose', 'Purpose')}{th('department', 'Department')}{th('items', 'Items', 'right rg-blue')}{th('status', 'Status')}{mTh('Created By')}{mTh(issueMode ? 'Action' : 'PDF', 'm-actions')}</tr></thead>
      <tbody>{shown.map((indent, i) => {
        const state = indentStatus(indent.data);
        return (
          <tr key={indent.id} style={rowAt(i)} className="cursor-pointer" title={`Open ${indent.code}`} onClick={event => { if (!inner(event)) onOpen(indent); }}>
            <td className="right num">{first + i + 1}</td><td className="whitespace-nowrap"><button type="button" className="m-code" onClick={() => onOpen(indent)}>{indent.code}</button></td><td className="st-dim whitespace-nowrap">{stampLines(indent.createdAt)}</td><td className="wrap">{indent.data.purpose}</td><td>{indent.data.department}</td>
            <td className="right num rg-blue">{indent.data.lines.length}</td><td className="whitespace-nowrap"><Tag tone={state}>{INDENT_STATUS_LABEL[state]}</Tag></td><td className="st-dim wrap">{indent.createdBy}</td>
            {issueMode ? <td className="m-actions"><button type="button" className="ux-tool cpo-plan" aria-label={`Issue ${indent.code}`} onClick={() => onOpen(indent)}><HiOutlineDocumentText aria-hidden="true" />Issue</button></td> : <PrintCell code={indent.code} onClick={() => setPrinting(indent)} />}
          </tr>
        );
      })}</tbody>
    </ListCard>
    {printing && <IndentSheet indent={printing} onClose={() => setPrinting(null)} />}
  </>;
}

function IndentDialog({ indent, byId, physical, canIssue, onClose }: { indent: Indent; byId: Map<string, MasterRecord>; physical: Map<string, number>; canIssue: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const status = indentStatus(indent.data);
  const issuing = canIssue && (status === 'pending' || status === 'partial');
  const [qty, setQty] = useState(() => indent.data.lines.map(line => String(round(line.qty - line.issued))));
  const [note, setNote] = useState('');
  const done = () => { void qc.invalidateQueries({ queryKey: ['inventory'] }); void qc.invalidateQueries({ queryKey: ['stock'] }); onClose(); };
  const issue = useMutation({ mutationFn: () => api.issueIndent(indent.id, { lines: qty.map(value => Number(value) || 0), note: note.trim() || null }), onSuccess: done });
  const cancel = useMutation({ mutationFn: () => api.cancelIndent(indent.id), onSuccess: done });
  const over = indent.data.lines.some((line, index) => (Number(qty[index]) || 0) > round(line.qty - line.issued));
  const any = qty.some(value => Number(value) > 0);
  const [printing, setPrinting] = useState(false);

  return (
    <DocDialog icon={HiOutlineClipboardList} title={indent.code} sub={`${indent.data.department} · ${indent.data.purpose} · ${when(indent.createdAt)} · ${indent.createdBy ?? ''}`} onClose={onClose}>
      <div className="ux-card overflow-x-auto">
        <table className="ux-table st-table st-lines">
          <thead><tr><th>Item</th><th className="r">Indented</th><th className="r">Issued</th><th className="r">Pending</th><th className="r">Physical</th>{issuing && <th className="r">Issue now</th>}<th>Remarks</th></tr></thead>
          <tbody>
            {indent.data.lines.map((line, index) => {
              const item = byId.get(line.itemId);
              const pending = round(line.qty - line.issued);
              const stock = physical.get(line.itemId) ?? 0;
              return (
                <tr key={line.itemId}>
                  <td><span className="st-item"><b>{nameOf(item)}</b><small>{item?.code} · {item ? uomOf(item) : ''}</small></span></td>
                  <td className="r num">{fmt(line.qty)}</td>
                  <td className="r num st-pos">{fmt(line.issued)}</td>
                  <td className={`r num ${pending ? 'st-held' : 'st-zero'}`}>{fmt(pending)}</td>
                  <td className={`r num ${stock > 0 ? '' : 'st-neg'}`}>{fmt(stock)}</td>
                  {issuing && <td className="r"><QtyInput label="Issue quantity" value={qty[index]!} disabled={!pending} onChange={value => setQty(qty.map((q, i) => (i === index ? value : q)))} /></td>}
                  <td className="st-dim">{line.note ?? '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {indent.data.note && <p className="st-dim">Remarks: {indent.data.note}</p>}
      {issuing && <label className="ux-field"><span>Issue slip remarks</span><input className="st-in" value={note} maxLength={300} onChange={event => setNote(event.target.value)} /></label>}
      {over && <Callout tone="warn" title="More than is pending">Lower the issue quantity.</Callout>}
      {(issue.error || cancel.error) && <Callout tone="warn" title="That did not save">{errorText(issue.error ?? cancel.error)}</Callout>}
      <div className="st-actions">
        <Button variant="ghost" onClick={onClose}>Close</Button>
        <Button variant="secondary" onClick={() => setPrinting(true)}><HiOutlinePrinter className="mr-1.5 h-4 w-4" aria-hidden="true" />Print / PDF</Button>
        {issuing && <Button variant="secondary" disabled={cancel.isPending} onClick={() => cancel.mutate()}>Cancel the rest of this indent</Button>}
        {issuing && <Button variant="primary" disabled={over || !any || issue.isPending} onClick={() => issue.mutate()}>{issue.isPending ? 'Issuing…' : 'Issue'}</Button>}
      </div>
      {printing && <IndentSheet indent={indent} onClose={() => setPrinting(false)} />}
    </DocDialog>
  );
}
