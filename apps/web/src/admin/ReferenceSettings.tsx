import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Checkbox, TextInput } from 'flowbite-react';
import { api, type SettingRow } from '../shared/api';
import { Badge, Button, Callout } from '../shared/primitives';
import { downloadSnapshot } from '../shared/downloadSnapshot';

const GROUPS = [
  { id: 'magnetic', name: 'Electrical & magnetic', note: 'Operating frequency, flux ceilings and existing test factors.', keys: ['frequencyHz','saturationCapTesla','saturationTriggerTesla','testMarginFactor','minSaturationFactor','plusFiveAbove400A'] },
  { id: 'winding', name: 'Winding & insulation', note: 'Allowances, winding construction and insulation settings.', keys: ['resinCoverMm','lengthFactor','leadWireMm','wireInsulationMm','interLayerTapeMm','windingPackingFactor','coreInsulationMm'] },
  { id: 'materials', name: 'Steel & stock', note: 'Material properties and core-width rounding settings.', keys: ['stackingFactor','steelDensity','slitStepMm','coreWidthRoundingTolerancePercent'] },
  { id: 'nano', name: 'Nano & composite', note: 'Existing proposal thresholds and casing dimensions.', keys: ['nanoTriggerRatio','nanoWorkingFluxT','nanoAtPerCm','nanoFullAbovePercent','nanoCasingSsMm','nanoCasingEpoxyMm'] },
  { id: 'solver', name: 'Calculation controls', note: 'Iteration limit and convergence tolerance.', keys: ['maxIterations','convergenceTolerance'] },
  { id: 'other', name: 'Other settings', note: 'Additional settings supplied by the reference register.', keys: [] },
];
const groupOf = (row: SettingRow) => GROUPS.find(g => g.keys.includes(row.key))?.id ?? 'other';

export function ReferenceSettings({ rows, canEdit }: { rows: SettingRow[]; canEdit: boolean }) {
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('all');
  const [status, setStatus] = useState('all');
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: ({ key, value }: { key: string; value: number | boolean }) => api.saveSetting(key, value),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['reference'] }); },
  });
  const visible = rows.filter(row => (group === 'all' || groupOf(row) === group)
    && (status === 'all' || (status === 'confirmed' ? row.isConfirmed : !row.isConfirmed))
    && `${row.label} ${row.key} ${row.unit} ${row.sourceNote}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="settings-register" aria-label="Process settings register">
    <div className="settings-register-head"><div><span className="reference-eyebrow">PROCESS REGISTER</span><h2>Find the setting. Understand its role.</h2><p>Values and confirmation status come directly from the saved reference data.</p></div>
      <Button size="sm" onClick={() => downloadSnapshot({ exportedAt: new Date().toISOString(), settings: visible }, 'visible-process-settings.json')}>Export visible settings</Button>
    </div>
    <div className="settings-toolbar">
      <label className="settings-search">Search settings<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search label, key, unit or source note…" /></label>
      <label>Setting group<select value={group} onChange={e => setGroup(e.target.value)}><option value="all">All groups</option>{GROUPS.filter(g => rows.some(r => groupOf(r) === g.id)).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
      <label>Confirmation<select value={status} onChange={e => setStatus(e.target.value)}><option value="all">All settings</option><option value="default">Needs confirmation</option><option value="confirmed">Confirmed</option></select></label>
    </div>
    <div className="settings-register-status"><span aria-live="polite">Showing {visible.length} of {rows.length} settings</span><span>{canEdit ? 'Numbers save when you leave the field. Switches save immediately.' : 'Read-only reference access'}</span>{(query || group !== 'all' || status !== 'all') && <button type="button" onClick={() => { setQuery(''); setGroup('all'); setStatus('all'); }}>Clear filters</button>}</div>
    <div aria-live="polite">{save.isPending && <p className="settings-save-state" role="status">Saving setting…</p>}{save.isSuccess && <p className="settings-save-state" role="status">Saved {rows.find(r => r.key === save.variables.key)?.label ?? save.variables.key}.</p>}</div>
    {save.isError && <Callout tone="warn" title="Setting could not be saved">{save.error.message}</Callout>}
    {visible.length === 0 && <div className="reference-empty"><h3>No settings match these filters</h3><p>Try another term or clear the filters to see the full register.</p></div>}
    {GROUPS.map(g => {
      const members = visible.filter(row => groupOf(row) === g.id);
      if (!members.length) return null;
      return <section className="settings-category" key={g.id} aria-label={g.name}><header><div><h3>{g.name}<span>{members.length}</span></h3><p>{g.note}</p></div></header>
        {members.map(row => <article className="setting-record" key={row.key}>
          <div className="setting-description"><div className="setting-title"><h4>{row.label}</h4><Badge tone={row.isConfirmed ? 'ok' : 'warn'}>{row.isConfirmed ? 'Confirmed' : 'Needs confirmation'}</Badge></div><code>{row.key}</code>
            {row.sourceNote && <p>{row.sourceNote}</p>}
            <small>{row.updatedBy ? `Last changed by ${row.updatedBy}${row.updatedAt ? ` · ${row.updatedAt.slice(0, 10)}` : ''}` : 'No editor recorded in the reference register'}</small>
          </div>
          <fieldset disabled={!canEdit} className="setting-value"><legend className="sr-only">{row.label}</legend>
            {typeof row.value === 'boolean' ? <label className="setting-switch"><Checkbox aria-label={row.label} checked={row.value} onChange={e => save.mutate({ key: row.key, value: e.target.checked })} /><span>{row.value ? 'Enabled' : 'Disabled'}</span></label>
              : <><TextInput key={`${row.key}:${row.value}`} aria-label={row.label} className="num" type="number" step="any" defaultValue={row.value} onBlur={e => { if (e.target.value.trim() === '') return; const v = Number(e.target.value); if (Number.isFinite(v) && v !== row.value) save.mutate({ key: row.key, value: v }); }} /><span className="setting-unit">{row.unit || '—'}</span></>}
          </fieldset>
        </article>)}
      </section>;
    })}
  </section>;
}
