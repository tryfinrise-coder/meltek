import { useEffect, useRef, useState } from 'react';
import { ReferenceSettings } from './ReferenceSettings';
import { CatalogueTools, CatalogueStats, CatalogueEmpty, SaveFeedback, ViewSwitch, CurvePlot, GaugeComparison } from './CatalogueTools';
import { downloadSnapshot } from '../shared/downloadSnapshot';
import './reference-console.css';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { ADMIN_TABS as TABS, ADMIN_LABELS as LABEL, parseAdminTab } from './adminTabs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion, useReducedMotion } from 'motion/react';
import type { Die, FluxBand, SteelGrade, WireGauge } from '@meltek/engine';
import { HiPencil, HiPlus, HiTrash } from 'react-icons/hi';
import { api, ApiError, type Customer } from '../shared/api';
import { useReference } from '../design/useCalculator';
import { Checkbox, Label, TextInput } from 'flowbite-react';
import {
  Badge, Button, Callout, Card, ProvisionalMark, Skeleton,
} from '../shared/primitives';
import { TextField } from '../shared/fields';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { CustomerDialog, GaugeDialog, GradeDialog } from './dialogs';
import { usePermission } from '../auth/session';
import { ease, fadeUp } from '../shared/motion';

/** Admin — reference data (§11.5). */
export function Admin() {
  const reduce = useReducedMotion();
  const reference = useReference();
  const canEditReference = usePermission('reference.edit');
  const canEditCustomers = usePermission('customers.edit');
  const canDeleteCustomers = usePermission('customers.delete');
  const search = useSearch({ from: '/admin' });
  const navigate = useNavigate();
  const tab = parseAdminTab(search.tab);
  const tabs = TABS;
  const tabsHost = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = tabsHost.current;
    const active = host?.querySelector<HTMLElement>('[aria-current="page"]');
    if (host && active && host.scrollWidth > host.clientWidth) host.scrollLeft = active.offsetLeft - (host.clientWidth - active.offsetWidth) / 2;
  }, [tab, reference.data]);

  if (reference.isLoading) {
    return <Card><div className="flex flex-col gap-3 p-5"><Skeleton className="h-8 w-48" /><Skeleton className="h-64" /></div></Card>;
  }
  if (!reference.data) {
    return <Callout tone="warn" title="Reference data could not be loaded"><p className="mb-3">Check that the API is running.</p><Button size="sm" onClick={() => { void reference.refetch(); }}>Try again</Button></Callout>;
  }

  const ref = reference.data;
  const unconfirmed = ref.settingRows.filter((s) => !s.isConfirmed);

  return (
    <div className="reference-console flex flex-col gap-6">
      <header className="reference-hero"><div><span className="reference-eyebrow">LT CT / REFERENCE CONTROL CENTRE</span><h1>Better inputs. Clearer decisions.</h1><p>Manage the process values, material data and stock registers used by your calculator. Approved designs retain their saved reference values.</p></div><div className="reference-hero-actions"><Button size="sm" onClick={() => void navigate({ to: '/design/new' })}>Back to calculator</Button><Button size="sm" onClick={() => downloadSnapshot({ exportedAt: new Date().toISOString(), settings: ref.settingRows, fluxBands: ref.fluxBands, grades: ref.grades, gauges: ref.gauges, dies: ref.dies, slitWidthsMm: ref.slitWidthsMm, copperRatePerKg: ref.copperRatePerKg }, 'lt-ct-reference-snapshot.json')}>Download reference snapshot</Button></div></header>
      <section className="reference-metrics" aria-label="Reference register overview"><div><span>Process settings</span><strong>{ref.settingRows.length}</strong><small>{ref.settingRows.length - unconfirmed.length} confirmed · {unconfirmed.length} to review</small></div><div><span>Steel grades</span><strong>{ref.grades.length}</strong><small>{ref.grades.filter(g => g.ratePerKg === null).length} without a rate</small></div><div><span>Wire gauges</span><strong>{ref.gauges.length}</strong><small>{ref.gauges.filter(g => g.isAvailable).length} marked in stock</small></div><div><span>Tooling & slit stock</span><strong>{ref.dies.length} <em>/</em> {ref.slitWidthsMm.length}</strong><small>Registered dies / stocked widths</small></div></section>

      {unconfirmed.length > 0 && (
        <Callout tone="warn" title={`${unconfirmed.length} settings still hold their shipped default`}>
          These values have not yet been confirmed for your works. Each one
          explains what it controls and what to consider when setting it.
        </Callout>
      )}

      <div ref={tabsHost} className="reference-tabs" aria-label="Reference data sections">
        {tabs.map((t) => (
          <button
            key={t} type="button" onClick={() => void navigate({ to: '/admin', search: { tab: t } })}
            aria-current={tab === t ? 'page' : undefined}
            className="relative px-3 py-2.5 text-[13px]"
            style={{ color: tab === t ? 'var(--text)' : 'var(--text-2)' }}
          >
            {LABEL[t]}
            {tab === t && (
              <motion.span
                layoutId="admin-tab" className="absolute inset-x-2 -bottom-px h-[2px] rounded-full"
                style={{ background: 'var(--brand)' }}
                transition={reduce ? { duration: 0 } : ease.spring}
              />
            )}
          </button>
        ))}
      </div>

      {!canEditReference && (
        <Callout tone="info" title="You can read this, but not change it">
          Reference data changes every future calculation, so it is maintained by an approver
          or an administrator. Ask one of them if something here needs correcting.
        </Callout>
      )}

      <motion.div variants={fadeUp(Boolean(reduce))} initial="hidden" animate="show" key={tab}>
        {/*
          * A disabled fieldset disables every control inside it, so a read-only account
          * cannot reach a change the API would refuse anyway. The interface and the server
          * agree rather than arguing after the fact.
          */}
        {tab === 'settings' && <div className="reference-settings-layout"><ReferenceSettings rows={ref.settingRows} canEdit={canEditReference} /><fieldset disabled={!canEditReference} className="contents"><FluxBands bands={ref.fluxBands ?? []} /></fieldset></div>}
        {tab === 'grades' && <Grades grades={ref.grades} canEdit={canEditReference} />}
        {tab === 'gauges' && <Gauges gauges={ref.gauges} canEdit={canEditReference} />}
        {tab === 'dies' && <Dies dies={ref.dies} slitWidths={ref.slitWidthsMm} canEdit={canEditReference} />}
        {tab === 'rates' && <Rates copperRatePerKg={ref.copperRatePerKg} grades={ref.grades} storeKind={ref.storeKind} canEdit={canEditReference} />}
        {/* Customers are maintained under a separate permission from reference data. */}
        <fieldset disabled={!canEditCustomers} className="contents">
          {tab === 'customers' && <Customers canDelete={canDeleteCustomers} />}
        </fieldset>
      </motion.div>
    </div>
  );
}

function useRefreshing<T>(fn: (v: T) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['reference'] }); },
  });
}

/* ─────────── process settings ─────────── */

/* ─────────── flux bands ─────────── */

type BandDraft = Record<keyof FluxBand, string>;
const toDraft = (b: FluxBand): BandDraft => ({ fromA: String(b.fromA), toA: String(b.toA), triggerT: String(b.triggerT), capT: String(b.capT) });

/** Flux ceiling by primary current. A design's own values win; currents outside every band use the two settings below. */
function FluxBands({ bands }: { bands: FluxBand[] }) {
  const save = useRefreshing((v: FluxBand[]) => api.saveFluxBands(v));
  const [rows, setRows] = useState<BandDraft[]>(() => bands.map(toDraft));
  const set = (i: number, patch: Partial<BandDraft>) => setRows(all => all.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const parsed = rows.map(r => ({ fromA: Number(r.fromA), toA: Number(r.toA), triggerT: Number(r.triggerT), capT: Number(r.capT) }));
  const filled = rows.every(r => Object.values(r).every(v => v.trim() !== '' && Number.isFinite(Number(v))));
  const cols: [keyof FluxBand, string, string][] = [['fromA', 'From', 'A'], ['toA', 'To', 'A'], ['triggerT', 'Trigger above', 'T'], ['capT', 'Flux used', 'T']];
  return (
    <Card
      title="Flux bands"
      subtitle="Flux ceiling by primary current, e.g. 0–300 A: above 0.8 T on the curve, size the core at 0.6 T. A design can set its own; currents outside every band use the Flux ceiling process settings."
    >
      {save.isError && <div className="p-4"><Callout tone="warn" title="Bands could not be saved">{save.error.message}</Callout></div>}
      <div className="flux-precedence"><span>01 · Design override</span><b>→</b><span>02 · Matching current band</span><b>→</b><span>03 · Process settings</span></div>
      {rows.length > 0 && (
        <div className="reference-table-scroll"><table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-[var(--line-strong)] text-left">
              {cols.map(([, label, unit]) => <th key={label} className="label px-4 py-2 font-semibold">{label} ({unit})</th>)}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} className="border-b border-[var(--line)]">
                {cols.map(([key, label]) => (
                  <td key={key} className="px-4 py-2">
                    <TextInput sizing="sm" type="number" step="any" min={0} aria-label={`${label}, band ${i + 1}`} className="num w-28 [&_input]:text-right"
                      value={row[key]} onChange={(e) => set(i, { [key]: e.target.value })} />
                  </td>
                ))}
                <td className="px-4 py-2 text-right">
                  <Button size="xs" title={`Remove band ${i + 1}`} onClick={() => setRows(all => all.filter((_, j) => j !== i))}>
                    <HiTrash className="h-3.5 w-3.5" aria-hidden style={{ color: 'var(--warn)' }} />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      <div className="flex flex-wrap items-center gap-3 p-4">
        <Button size="sm" onClick={() => {
          const last = parsed[parsed.length - 1];
          setRows(all => [...all, { fromA: last ? String(last.toA + 1) : '0', toA: '', triggerT: '', capT: '' }]);
        }}><HiPlus className="h-4 w-4" aria-hidden />Add band</Button>
        <Button variant="primary" size="sm" disabled={!filled || save.isPending} onClick={() => save.mutate(parsed)}>
          {save.isPending ? 'Saving…' : 'Save bands'}
        </Button>
        {bands.length === 0 && <span className="text-[12px] text-[var(--text-3)]">No bands yet: every design uses the Flux ceiling settings.</span>}
      </div>
    </Card>
  );
}

/* ─────────── grades ─────────── */

function Grades({ grades, canEdit }: { grades: SteelGrade[]; canEdit: boolean }) {
  const qc = useQueryClient();
  const save = useRefreshing(({ code, body }: { code: string; body: unknown }) => api.saveGrade(code, body));
  const remove = useRefreshing((code: string) => api.deleteGrade(code));
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ mode: 'add' | 'edit'; grade?: SteelGrade } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<SteelGrade | null>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['reference'] }); };

  const [query, setQuery] = useState(''); const [filter, setFilter] = useState('all'); const [sort, setSort] = useState('register');
  const [comparison, setComparison] = useState<string[]>([]);
  const compared = grades.filter(g => comparison.includes(g.code));
  const shown = grades.filter(g => `${g.label} ${g.code} ${g.note ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()) && (filter === 'all' || (filter === 'stock' ? g.isAvailable : filter === 'unavailable' ? !g.isAvailable : filter === 'rate' ? g.ratePerKg === null : !g.curve.some(p => p.hAtCm !== null))));
  if (sort === 'name') shown.sort((a, b) => a.label.localeCompare(b.label));
  if (sort === 'rate') shown.sort((a, b) => (a.ratePerKg ?? Infinity) - (b.ratePerKg ?? Infinity));
  return (
    <div className="catalogue-panel grades-catalogue">
      <CatalogueStats items={[{ label: 'Steel grades', value: grades.length, note: 'Saved material records' }, { label: 'Marked in stock', value: grades.filter(g => g.isAvailable).length, note: 'Availability from the register' }, { label: 'Missing rates', value: grades.filter(g => g.ratePerKg === null).length, note: 'No price supplied' }, { label: 'Without curve data', value: grades.filter(g => !g.curve.some(p => p.hAtCm !== null)).length, note: 'No characterised points supplied' }]} />
      <CatalogueTools title="Steel grades" note="Find material records, inspect supplied curves and compare up to three grades." query={query} onQuery={setQuery} filter={filter} onFilter={setFilter} filters={[["all","All grades"],["stock","In stock"],["unavailable","Not in stock"],["rate","Missing rate"],["curve","Missing curve data"]]} sort={sort} onSort={setSort} sorts={[["register","Register order"],["name","Grade name"],["rate","Saved rate · low to high"]]} count={shown.length} total={grades.length} onClear={() => { setQuery(''); setFilter('all'); setSort('register'); }} snapshot={shown} filename="visible-steel-grades.json" />
      {compared.length > 0 && <section className="catalogue-comparison"><header><div><h3>Curve comparison <span>{compared.length} / 3</span></h3><p>Compare the supplied measurements on common axes.</p></div><Button size="sm" onClick={() => setComparison([])}>Clear comparison</Button></header><CurvePlot grades={compared} /></section>}
      <SaveFeedback pending={save.isPending} error={save.error} success={save.isSuccess} />
      <Card
        actions={
          <Button size="sm" variant="primary" disabled={!canEdit} onClick={() => setDialog({ mode: 'add' })}>
            <HiPlus className="mr-1.5 h-4 w-4" aria-hidden /> Add grade
          </Button>
        }
        title="Steel grades" subtitle="The B–H curve is what turns magnetising force into flux density for each grade. A grade with no curve cannot be calculated and is greyed out in the options table.">
        <ul className="grade-record-grid">
          {shown.map((g) => (
            <li key={g.code} className="grade-record">
              <div className="grade-record-main">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[14px] font-medium">{g.label}</span>
                    <span className="mono text-[11px] text-[var(--text-3)]">{g.code}</span>
                    {!g.isAvailable && <Badge tone="warn">not in stock</Badge>}
                    {g.curve.filter((p) => p.hAtCm !== null).length === 0 && <Badge tone="warn">no curve</Badge>}
                    {g.ratePerKg === null && <Badge tone="warn">no rate</Badge>}
                  </div>
                  {g.note && <p className="measure mt-1 text-[12.5px] text-[var(--text-2)]">{g.note}</p>}
                </div>
                <div className="grade-record-actions">
                  <Label className="flex items-center gap-2">
                    ₹/kg
                    <TextInput
                      className="num w-24 [&_input]:text-right" type="number" step="any"
                      key={`${g.code}:${g.ratePerKg}`} disabled={!canEdit} aria-label={`${g.label} rate per kg`} defaultValue={g.ratePerKg ?? ''}
                      placeholder="—"
                      onBlur={(e) => {
                        const v = e.target.value === '' ? null : Number(e.target.value);
                        if (v !== g.ratePerKg) save.mutate({ code: g.code, body: { ...g, ratePerKg: v } });
                      }}
                    />
                  </Label>
                  <Label className="flex cursor-pointer items-center gap-2 normal-case tracking-normal text-[13px] text-[var(--text-2)]">
                    <Checkbox
                      disabled={!canEdit} aria-label={`${g.label} in stock`} checked={g.isAvailable}
                      onChange={(e) => save.mutate({ code: g.code, body: { ...g, isAvailable: e.target.checked } })}
                    />
                    in stock
                  </Label>
                  <Button size="sm" disabled={!comparison.includes(g.code) && compared.length >= 3} onClick={() => setComparison(comparison.includes(g.code) ? comparison.filter(code => code !== g.code) : [...compared.map(item => item.code), g.code])}>{comparison.includes(g.code) ? 'Remove comparison' : 'Compare curve'}</Button>
                  <Button size="sm" onClick={() => setOpen(open === g.code ? null : g.code)}>
                    {open === g.code ? 'Hide curve' : `Curve (${g.curve.filter((p) => p.hAtCm !== null).length} pts)`}
                  </Button>
                  <Button size="sm" disabled={!canEdit} title={`Edit ${g.label}`} onClick={() => setDialog({ mode: 'edit', grade: g })}>
                    <HiPencil className="h-4 w-4" aria-hidden />
                  </Button>
                  <Button size="sm" disabled={!canEdit} title={`Delete ${g.label}`} onClick={() => setPendingDelete(g)}>
                    <HiTrash className="h-4 w-4" aria-hidden style={{ color: 'var(--warn)' }} />
                  </Button>
                </div>
              </div>

              {open === g.code && (
                <div className="grade-curve-editor"><CurvePlot grades={[g]} /><h3>Curve point editor</h3><p className="catalogue-note">Values save on leaving the field. B in tesla; H in AT/cm.</p>
                  <p className="measure mb-3 text-[12.5px] text-[var(--text-2)]">
                    Magnetising force in AT/cm against flux density in tesla. Leave a cell blank
                    where the grade is not characterised — blank rows are skipped, never read as
                    zero.
                  </p>
                  <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-6">
                    {g.curve.map((p, i) => (
                      <label key={p.teslaT} className="flex items-center gap-2">
                        <span className="mono w-12 shrink-0 text-right text-[12px] text-[var(--text-3)]">{p.teslaT}</span>
                        <TextInput
                          className="num flex-1" sizing="sm" type="number" step="any"
                          key={`${g.code}:${p.teslaT}:${p.hAtCm}`} disabled={!canEdit} aria-label={`${g.label} H at ${p.teslaT} tesla`} defaultValue={p.hAtCm ?? ''}
                          placeholder="—"
                          onBlur={(e) => {
                            const v = e.target.value === '' ? null : Number(e.target.value);
                            if (v === p.hAtCm) return;
                            const curve = g.curve.map((q, j) => (j === i ? { ...q, hAtCm: v } : q));
                            save.mutate({ code: g.code, body: { ...g, curve } });
                          }}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
        {shown.length === 0 && <CatalogueEmpty />}
      </Card>

      <GradeDialog
        key={dialog?.mode === 'edit' ? `edit-${dialog.grade?.code}` : dialog ? 'new' : 'closed'}
        open={dialog !== null}
        existing={dialog?.mode === 'edit' ? dialog.grade : null}
        onClose={() => setDialog(null)}
        onSaved={refresh}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) remove.mutate(pendingDelete.code, { onSuccess: () => setPendingDelete(null) });
        }}
        title={pendingDelete ? `Delete ${pendingDelete.label}?` : 'Delete grade'}
        confirmLabel="Delete grade"
        busy={remove.isPending}
        error={remove.error instanceof ApiError ? remove.error.message : null}
      >
        <p>
          The grade and its B–H curve are removed, and it stops appearing in new calculations.
        </p>
        <p>
          Designs already approved keep their own copy of the curve and rate, so their costings
          do not change.
        </p>
      </ConfirmDialog>
    </div>
  );
}

/* ─────────── gauges ─────────── */

function Gauges({ gauges, canEdit }: { gauges: WireGauge[]; canEdit: boolean }) {
  const qc = useQueryClient();
  const save = useRefreshing(({ swg, body }: { swg: number; body: unknown }) => api.saveGauge(swg, body));
  const remove = useRefreshing((swg: number) => api.deleteGauge(swg));
  const [dialog, setDialog] = useState<{ mode: 'add' | 'edit'; gauge?: WireGauge } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<WireGauge | null>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['reference'] }); };

  const [query, setQuery] = useState(''); const [filter, setFilter] = useState('all'); const [sort, setSort] = useState('register'); const [view, setView] = useState('cards');
  const [comparison, setComparison] = useState<number[]>([]); const compared = gauges.filter(g => comparison.includes(g.swg));
  const shown = gauges.filter(g =>  `SWG ${g.swg} ${g.diaMm}`.toLowerCase().includes(query.trim().toLowerCase()) && (filter === 'all' || (filter === 'stock' ? g.isAvailable : filter === 'unavailable' ? !g.isAvailable : g.ohmPerM75c === null)));
  if (sort === 'swg') shown.sort((a, b) => a.swg - b.swg); if (sort === 'diameter') shown.sort((a, b) => a.diaMm - b.diaMm);
  return (
    <div className="catalogue-panel gauges-catalogue">
    <CatalogueStats items={[{ label: 'Wire gauges', value: gauges.length, note: 'Saved wire sizes' }, { label: 'In stock', value: gauges.filter(g => g.isAvailable).length, note: 'Current availability flags' }, { label: '75 °C data missing', value: gauges.filter(g => g.ohmPerM75c === null).length, note: 'Not estimated or filled in' }]} />
    <CatalogueTools title="Wire gauges" note="Review wire properties, compare saved gauges and switch between cards and a technical table." query={query} onQuery={setQuery} filter={filter} onFilter={setFilter} filters={[["all","All gauges"],["stock","In stock"],["unavailable","Not in stock"],["temperature","Missing 75 °C resistance"]]} sort={sort} onSort={setSort} sorts={[["register","Register order"],["swg","SWG · ascending"],["diameter","Diameter · ascending"]]} count={shown.length} total={gauges.length} onClear={() => { setQuery(''); setFilter('all'); setSort('register'); }} snapshot={shown} filename="visible-wire-gauges.json"><ViewSwitch value={view} onChange={setView} /></CatalogueTools>
    <GaugeComparison gauges={compared} onClear={() => setComparison([])} />
    <SaveFeedback pending={save.isPending} error={save.error} success={save.isSuccess} />
    <Card
      actions={
        <Button size="sm" variant="primary" disabled={!canEdit} onClick={() => setDialog({ mode: 'add' })}>
          <HiPlus className="mr-1.5 h-4 w-4" aria-hidden /> Add wire size
        </Button>
      }
      title="Wire gauges"
      subtitle="Wire sizes available to the calculation. Resistance at 75 °C is shown as missing until you enter it, rather than estimated."
    >
      <div className="catalogue-register-scroll" data-view={view} tabIndex={view === 'table' ? 0 : undefined} aria-label="Wire gauge register">
        <table className="catalogue-register wire-register w-full text-[13px]">
          <thead>
            <tr className="border-b border-[var(--line-strong)] text-left">
              {['SWG', 'Dia mm', 'Layer pitch mm', 'Area mm²', 'Ω/m @20°C', 'Ω/m @75°C', 'g/m', 'In stock', ''].map((h, i) => (
                <th key={h || `a-${i}`} className="label px-4 py-2 font-semibold">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((g) => (
              <tr key={g.swg} className="border-b border-[var(--line)]">
                <td data-label="SWG" className="px-4 py-2 num font-medium">{g.swg}</td>
                <td data-label="Diameter · mm" className="px-4 py-2 num">{g.diaMm}</td>
                <td data-label="Layer pitch · mm" className="px-4 py-2 num">{g.layerPitchMm == null ? 'Auto (round up)' : g.layerPitchMm}</td>
                <td data-label="Area · mm²" className="px-4 py-2 num">{g.areaSqmm}</td>
                <td data-label="Resistance · 20 °C · Ω/m" className="px-4 py-2 num mono text-[12px]">{g.ohmPerM20c}</td>
                <td data-label="Resistance · 75 °C · Ω/m" className="px-4 py-2">
                  {g.ohmPerM75c === null
                    ? <Badge tone="warn">not entered</Badge>
                    : <span className="num mono text-[12px]">{g.ohmPerM75c}</span>}
                </td>
                <td data-label="Mass · g/m" className="px-4 py-2 num">{g.gramPerM}</td>
                <td data-label="In stock" className="px-4 py-2">
                  <Checkbox
                    disabled={!canEdit} checked={g.isAvailable}
                    aria-label={`SWG ${g.swg} in stock`}
                    onChange={(e) => save.mutate({ swg: g.swg, body: { ...g, isAvailable: e.target.checked } })}
                  />
                </td>
                <td className="gauge-row-actions px-4 py-2">
                  <div className="flex justify-end gap-1">
                    <Button size="xs" disabled={!comparison.includes(g.swg) && compared.length >= 3} onClick={() => setComparison(comparison.includes(g.swg) ? comparison.filter(swg => swg !== g.swg) : [...compared.map(item => item.swg), g.swg])}>{comparison.includes(g.swg) ? 'Remove comparison' : 'Compare'}</Button>
                    <Button size="xs" disabled={!canEdit} title={`Edit SWG ${g.swg}`} onClick={() => setDialog({ mode: 'edit', gauge: g })}>
                      <HiPencil className="h-3.5 w-3.5" aria-hidden />
                    </Button>
                    <Button size="xs" disabled={!canEdit} title={`Delete SWG ${g.swg}`} onClick={() => setPendingDelete(g)}>
                      <HiTrash className="h-3.5 w-3.5" aria-hidden style={{ color: 'var(--warn)' }} />
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length === 0 && <CatalogueEmpty />}

      <GaugeDialog
        key={dialog?.mode === 'edit' ? `edit-${dialog.gauge?.swg}` : dialog ? 'new' : 'closed'}
        open={dialog !== null}
        existing={dialog?.mode === 'edit' ? dialog.gauge : null}
        onClose={() => setDialog(null)}
        onSaved={refresh}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) remove.mutate(pendingDelete.swg, { onSuccess: () => setPendingDelete(null) });
        }}
        title={pendingDelete ? `Delete SWG ${pendingDelete.swg}?` : 'Delete wire size'}
        confirmLabel="Delete wire size"
        busy={remove.isPending}
        error={remove.error instanceof ApiError ? remove.error.message : null}
      >
        <p>This wire size stops appearing in new calculations. Existing designs are unaffected.</p>
      </ConfirmDialog>
    </Card>
    </div>
  );
}

/* ─────────── dies & slit widths ─────────── */

function Dies({ dies, slitWidths, canEdit }: { dies: Die[]; slitWidths: number[]; canEdit: boolean }) {
  const saveDies = useRefreshing((v: unknown[]) => api.saveDies(v));
  const saveSlits = useRefreshing((v: number[]) => api.saveSlitWidths(v));
  const [draft, setDraft] = useState({ dieNo: '', minOdMm: '', maxOdMm: '', maxWidthMm: '', quantity: '1', location: '' });
  const [slits, setSlits] = useState(slitWidths.join(', '));
  const [pendingDelete, setPendingDelete] = useState<Die | null>(null);

  /** Dies are stored as a set, so an edit rewrites the row in place and saves them all. */
  const patchDie = (id: string, patch: Partial<Die>) =>
    saveDies.mutate(dies.map((d) => (d.id === id ? { ...d, ...patch } : d)));

  const [query, setQuery] = useState(''); const [filter, setFilter] = useState('all'); const [sort, setSort] = useState('register'); const [view, setView] = useState('cards');
  const shown = dies.filter(d => `${d.dieNo} ${d.location ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()) && (filter === 'all' || (filter === 'available' ? d.isAvailable : !d.isAvailable)));
  if (sort === 'name') shown.sort((a, b) => a.dieNo.localeCompare(b.dieNo)); if (sort === 'width') shown.sort((a, b) => a.maxWidthMm - b.maxWidthMm);
  const draftWidths = slits.split(',').map(v => Number(v.trim())).filter(n => Number.isFinite(n) && n > 0);
  return (
    <div className="catalogue-panel dies-catalogue">
      <CatalogueStats items={[{ label: 'Registered dies', value: dies.length, note: 'Saved tooling records' }, { label: 'Available dies', value: dies.filter(d => d.isAvailable).length, note: 'Availability from the register' }, { label: 'Stocked slit widths', value: slitWidths.length, note: 'Saved stock dimensions in mm' }]} />
      <CatalogueTools title="Dies & slit widths" note="Browse tooling, edit saved dimensions and preview stock-list changes before saving." query={query} onQuery={setQuery} filter={filter} onFilter={setFilter} filters={[["all","All dies"],["available","Available dies"],["unavailable","Unavailable dies"]]} sort={sort} onSort={setSort} sorts={[["register","Register order"],["name","Die number"],["width","Maximum width · ascending"]]} count={shown.length} total={dies.length} onClear={() => { setQuery(''); setFilter('all'); setSort('register'); }} snapshot={{ dies: shown, slitWidthsMm: slitWidths }} filename="visible-tooling-register.json"><ViewSwitch value={view} onChange={setView} /></CatalogueTools>
      <SaveFeedback pending={saveDies.isPending} error={saveDies.error} success={saveDies.isSuccess} />
      <Card
        title="Die register"
        subtitle="Your moulds, and the core sizes each one takes. Until at least one die is entered, options are not checked against tooling."
      >
        <p className="catalogue-note catalogue-editor-hint">Existing tooling fields save when you leave the field. Dimensions are in mm; quantities and locations are retained as recorded.</p>
        <fieldset disabled={!canEdit} className="catalogue-edit-scope">
        {dies.length === 0 ? (
          <div className="px-5 py-4">
            <Callout tone="warn" title="No dies on record">
              Options are not checked against tooling. Add your dies and the options table will
              start rejecting cores no mould can take.
            </Callout>
          </div>
        ) : (
          <div className="catalogue-register-scroll" data-view={view} tabIndex={view === 'table' ? 0 : undefined} aria-label="Die register"><table className="catalogue-register die-register w-full text-[13px]">
            <thead>
              <tr className="border-b border-[var(--line-strong)] text-left">
                {['Die no', 'Min OD', 'Max OD', 'Max width', 'Qty', 'Location', ''].map((h) => (
                  <th key={h} className="label px-4 py-2 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((d) => (
                <tr key={d.id} className="border-b border-[var(--line)]">
                  <td data-label="Die number" className="px-4 py-2">
                    <TextInput key={`${d.id}:name:${d.dieNo}`} aria-label={`Die number ${d.dieNo}`}
                      sizing="sm" defaultValue={d.dieNo}
                      onBlur={(e) => { if (e.target.value !== d.dieNo) patchDie(d.id, { dieNo: e.target.value }); }}
                    /><Badge tone={d.isAvailable ? 'ok' : 'warn'}>{d.isAvailable ? 'Available' : 'Unavailable'}</Badge>
                  </td>
                  {(['minOdMm', 'maxOdMm', 'maxWidthMm', 'quantity'] as const).map((field) => (
                    <td data-label={{ minOdMm: 'Minimum OD · mm', maxOdMm: 'Maximum OD · mm', maxWidthMm: 'Maximum width · mm', quantity: 'Quantity' }[field]} key={field} className="px-4 py-2">
                      <TextInput key={`${d.id}:${field}:${d[field]}`} aria-label={`${d.dieNo} ${field}`}
                        sizing="sm" type="number" step="any" className="num w-24 [&_input]:text-right"
                        defaultValue={d[field]}
                        onBlur={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v !== d[field]) patchDie(d.id, { [field]: v } as Partial<Die>);
                        }}
                      />
                    </td>
                  ))}
                  <td data-label="Location" className="px-4 py-2">
                    <TextInput key={`${d.id}:location:${d.location}`} aria-label={`${d.dieNo} location`}
                      sizing="sm" defaultValue={d.location ?? ''}
                      onBlur={(e) => { if (e.target.value !== (d.location ?? '')) patchDie(d.id, { location: e.target.value || null }); }}
                    />
                  </td>
                  <td className="px-4 py-2 text-right">
                    <Button size="xs" title={`Delete die ${d.dieNo}`} onClick={() => setPendingDelete(d)}>
                      <HiTrash className="h-3.5 w-3.5" aria-hidden style={{ color: 'var(--warn)' }} />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}

        {dies.length > 0 && shown.length === 0 && <CatalogueEmpty />}
        </fieldset>
        <details className="catalogue-create-record"><summary>Add a die to the register <span aria-hidden="true">＋</span></summary><fieldset disabled={!canEdit} className="catalogue-edit-scope"><div className="catalogue-create-grid grid grid-cols-2 gap-3 border-t border-[var(--line)] p-4 md:grid-cols-6">
          {([['dieNo', 'Die no'], ['minOdMm', 'Min OD'], ['maxOdMm', 'Max OD'], ['maxWidthMm', 'Max width'], ['quantity', 'Qty'], ['location', 'Location']] as const).map(([k, label]) => (
            <TextField
              key={k} label={label} value={draft[k]}
              onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
            />
          ))}
          <div className="col-span-2 md:col-span-6">
            <Button
              variant="primary" size="sm"
              disabled={!draft.dieNo || !draft.maxWidthMm}
              onClick={() => {
                saveDies.mutate([...dies, {
                  dieNo: draft.dieNo,
                  minOdMm: Number(draft.minOdMm || 0),
                  maxOdMm: Number(draft.maxOdMm || 0),
                  maxWidthMm: Number(draft.maxWidthMm),
                  quantity: Number(draft.quantity || 1),
                  location: draft.location || null,
                  isAvailable: true,
                }]);
                setDraft({ dieNo: '', minOdMm: '', maxOdMm: '', maxWidthMm: '', quantity: '1', location: '' });
              }}
            >
              Add die
            </Button>
          </div>
        </div></fieldset></details>
      </Card>

      <Card
        title="Stocked slit widths"
        subtitle="Maintain the widths you actually stock. With no stocked widths, the calculator uses the configured fallback slit step."
      >
        <div className="slit-stock-overview"><div><span className="reference-eyebrow">SAVED STOCK REGISTER</span><p>{slitWidths.length ? `${slitWidths.length} saved widths · mm` : 'No stocked widths saved'}</p></div><div className="slit-chips">{slitWidths.map((width, i) => <span key={`${width}:${i}`}>{width}<small>mm</small></span>)}</div></div>
        {saveSlits.isError && <div className="px-4"><Callout tone="warn" title="Widths could not be saved">{saveSlits.error.message}</Callout></div>}
        {saveSlits.isSuccess && <p className="settings-save-state" role="status">Stocked widths saved.</p>}
        <fieldset disabled={!canEdit} className="catalogue-edit-scope"><div className="slit-stock-editor flex flex-wrap items-end gap-3 p-4">
          <div className="min-w-0 flex-1">
            <TextField
              label="Widths, mm, comma separated" value={slits}
              onChange={(e) => setSlits(e.target.value)} placeholder="10, 15, 20, 25, 30…"
            />
          </div>
          <Button
            variant="primary"
            onClick={() => saveSlits.mutate(
              slits.split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0),
            )}
          >
            Save widths
          </Button>
          <Button onClick={() => setSlits(slitWidths.join(', '))}>Revert draft</Button>
          {slitWidths.length === 0 && <span className="text-[12px]" style={{ color: 'var(--warn)' }}>none on record</span>}
        </div></fieldset>
        <div className="slit-draft-preview"><div><h3>Draft width preview</h3><span>{slits === slitWidths.join(', ') ? 'Matches saved text' : 'Unsaved editor text'}</span></div><p>Positive numeric entries from the current comma-separated text. Saving uses the existing parser and server validation.</p><div className="slit-chips">{draftWidths.map((width, i) => <span key={`${width}:${i}`}>{width}<small>mm</small></span>)}</div>{!draftWidths.length && <p>No positive numeric widths in the editor.</p>}</div>
      </Card>

      <ConfirmDialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            saveDies.mutate(dies.filter((x) => x.id !== pendingDelete.id), {
              onSuccess: () => setPendingDelete(null),
            });
          }
        }}
        title={pendingDelete ? `Delete die ${pendingDelete.dieNo}?` : 'Delete die'}
        confirmLabel="Delete die"
        busy={saveDies.isPending}
      >
        <p>
          Options will no longer be checked against this mould. If it was the only die wide
          enough for a design, that design will start reporting no tooling.
        </p>
      </ConfirmDialog>
    </div>
  );
}

/* ─────────── customers ─────────── */

function Customers({ canDelete }: { canDelete: boolean }) {
  const qc = useQueryClient();
  const customers = useQuery({ queryKey: ['customers'], queryFn: api.customers });
  const [editing, setEditing] = useState<Customer | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Customer | null>(null);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['customers'] });
    void qc.invalidateQueries({ queryKey: ['reference'] });
    void qc.invalidateQueries({ queryKey: ['designs'] });
  };

  const remove = useMutation({
    mutationFn: (c: Customer) => api.deleteCustomer(c.id),
    onSuccess: () => { refresh(); setPendingDelete(null); },
  });

  const rows = customers.data ?? [];

  return (
    <Card
      title="Customers"
      subtitle="Created automatically the first time a design is raised against a name. Rename one here and every design on record follows."
    >
      {customers.isLoading && <div className="p-5"><Skeleton className="h-24 w-full" /></div>}

      {!customers.isLoading && rows.length === 0 && (
        <div className="px-5 py-10 text-center text-[13px] text-[var(--text-2)]">
          No customers yet. The first design you save creates one.
        </div>
      )}

      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="data-table w-full text-[13px]">
            <thead>
              <tr className="border-b border-[var(--line-strong)] text-left">
                {['Customer', 'GSTIN', 'Contact', 'Email', 'Phone', 'Designs', ''].map((h, i) => (
                  <th key={h || `a-${i}`} className="label px-4 py-2 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="border-b border-[var(--line)]">
                  <td className="px-4 py-2.5 font-medium">{c.name}</td>
                  <td className="px-4 py-2.5 mono text-[12px] text-[var(--text-2)]">{c.gstin || '—'}</td>
                  <td className="px-4 py-2.5 text-[var(--text-2)]">{c.contactName || '—'}</td>
                  <td className="px-4 py-2.5 text-[var(--text-2)]">{c.contactEmail || '—'}</td>
                  <td className="px-4 py-2.5 num text-[var(--text-2)]">{c.phone || '—'}</td>
                  <td className="px-4 py-2.5 num">{c.designCount ?? 0}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex justify-end gap-1">
                      <Button size="xs" title={`Edit ${c.name}`} onClick={() => setEditing(c)}>
                        <HiPencil className="h-3.5 w-3.5" aria-hidden />
                      </Button>
                      <Button
                        size="xs"
                        title={!canDelete
                          ? 'Only an approver or administrator can delete a customer'
                          : (c.designCount ?? 0) > 0
                            ? 'Customers with designs on record cannot be deleted'
                            : `Delete ${c.name}`}
                        disabled={!canDelete || (c.designCount ?? 0) > 0}
                        onClick={() => setPendingDelete(c)}
                      >
                        <HiTrash className="h-3.5 w-3.5" aria-hidden style={{ color: 'var(--warn)' }} />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <CustomerDialog
        open={editing !== null}
        customer={editing}
        onClose={() => setEditing(null)}
        onSaved={refresh}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => { if (pendingDelete) remove.mutate(pendingDelete); }}
        title={pendingDelete ? `Delete ${pendingDelete.name}?` : 'Delete customer'}
        confirmLabel="Delete customer"
        busy={remove.isPending}
        error={remove.error instanceof ApiError ? remove.error.message : null}
      >
        <p>The customer record is removed. This cannot be undone.</p>
      </ConfirmDialog>
    </Card>
  );
}

/* ─────────── rates ─────────── */

function Rates({
  copperRatePerKg, grades, storeKind, canEdit,
}: { copperRatePerKg: number; grades: SteelGrade[]; storeKind: string; canEdit: boolean }) {
  const save = useRefreshing((v: number) => api.saveCopperRate(v));
  const [rate, setRate] = useState(String(copperRatePerKg));

  const navigate = useNavigate();
  const [query, setQuery] = useState(''); const [filter, setFilter] = useState('all'); const [sort, setSort] = useState('register');
  const shown = grades.filter(g => `${g.label} ${g.code}`.toLowerCase().includes(query.trim().toLowerCase()) && (filter === 'all' || (filter === 'missing' ? g.ratePerKg === null : g.ratePerKg !== null)));
  if (sort === 'name') shown.sort((a, b) => a.label.localeCompare(b.label)); if (sort === 'rate') shown.sort((a, b) => (a.ratePerKg ?? Infinity) - (b.ratePerKg ?? Infinity));
  const maxRate = Math.max(1, ...grades.map(g => g.ratePerKg ?? 0));
  const preview = rate.trim() !== '' && Number.isFinite(Number(rate)) ? Number(rate) - copperRatePerKg : null;
  return (
    <div className="catalogue-panel rates-catalogue">
      <CatalogueStats items={[{ label: 'Saved copper rate', value: `₹${copperRatePerKg}`, note: 'Per kg · current reference value' }, { label: 'Steel rates entered', value: grades.filter(g => g.ratePerKg !== null).length, note: 'Saved price records' }, { label: 'Steel rates missing', value: grades.filter(g => g.ratePerKg === null).length, note: 'No price supplied' }]} />
      <CatalogueTools title="Material rates" note="Review saved prices, inspect a copper-rate draft and find missing steel rates." query={query} onQuery={setQuery} filter={filter} onFilter={setFilter} filters={[["all","All steel grades"],["entered","Rate entered"],["missing","Missing rate"]]} sort={sort} onSort={setSort} sorts={[["register","Register order"],["name","Grade name"],["rate","Saved rate · low to high"]]} count={shown.length} total={grades.length} onClear={() => { setQuery(''); setFilter('all'); setSort('register'); }} snapshot={{ copperRatePerKg, grades: shown.map(g => ({ code: g.code, label: g.label, ratePerKg: g.ratePerKg, isAvailable: g.isAvailable })) }} filename="visible-material-rates.json"><Button size="sm" onClick={() => void navigate({ to: '/admin', search: { tab: 'grades' } })}>Manage steel grades</Button></CatalogueTools>
      <SaveFeedback pending={save.isPending} error={save.error} success={save.isSuccess} />
      <Card title="Material rates" subtitle="Approved designs snapshot the rates they were approved with, so a rate change never rewrites a past costing.">
        <div className="copper-rate-workspace"><section className="copper-rate-saved"><span className="reference-eyebrow">SAVED COPPER RATE</span><strong>₹{copperRatePerKg}<small>/ kg</small></strong><p>New calculations use the saved reference rate. The editor below remains a draft until you save.</p></section><fieldset disabled={!canEdit} className="copper-rate-editor catalogue-edit-scope"><div className="flex flex-wrap items-end gap-3">
          <div className="w-36">
            <TextField
              label="Copper ₹/kg" type="number" step="any" value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
          </div>
          <Button variant="primary" onClick={() => save.mutate(Number(rate))}>Save rate</Button><Button onClick={() => setRate(String(copperRatePerKg))}>Revert draft</Button>
        </div><div className="copper-rate-preview"><span>Draft difference from saved rate</span><strong>{preview === null ? '—' : `${preview > 0 ? '+' : preview < 0 ? '−' : ''}₹${Math.abs(preview).toFixed(2)} / kg`}</strong><small>Preview only. No saved rate or costing changes until Save rate is used.</small></div></fieldset></div>
        <div className="catalogue-section-heading"><h3>Saved steel rates</h3><span>₹ / kg · edit these in Steel grades</span></div>
        <ul className="steel-rate-list">
          {shown.map((g) => (
            <li key={g.code} className="steel-rate-record">
              <div><strong>{g.label}</strong><small>{g.code} · {g.isAvailable ? 'In stock' : 'Not in stock'}</small></div><div className="steel-rate-bar" aria-hidden="true"><span style={{ width: `${Math.max(0, (g.ratePerKg ?? 0) / maxRate * 100)}%` }} /></div>
              <span className="num">
                {g.ratePerKg === null
                  ? <Badge tone="warn">no rate on record</Badge>
                  : `₹${g.ratePerKg}`}
              </span>
            </li>
          ))}
        </ul>{shown.length === 0 && <CatalogueEmpty />}
      </Card>

      <Card title="System">
        <div className="flex flex-col gap-2 p-4 text-[13px] text-[var(--text-2)]">
          <p>Storage: <span className="mono">{storeKind}</span></p>
          <p className="flex items-center gap-2">
            Weights and costs are marked <ProvisionalMark /> because they follow the rate table
            above, which moves. The works order is the final word on a quoted price.
          </p>
        </div>
      </Card>
    </div>
  );
}
