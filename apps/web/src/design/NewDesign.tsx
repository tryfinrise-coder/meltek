import { CalculatorStatusContext } from '../shared/CalculatorStatus';
import { accuracyClassLabel } from './accuracyClasses';
import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { IconType } from 'react-icons';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { z } from 'zod';
import {
  MdOutlineAdjust, MdOutlineAnalytics, MdOutlineBolt, MdOutlineBusiness, MdOutlineCalculate, MdOutlineCurrencyRupee, MdOutlineDescription, MdOutlineDesignServices, MdOutlineDonutLarge, MdOutlineElectricMeter,
  MdOutlineEngineering, MdOutlineFactCheck, MdOutlineHub, MdOutlineLayers, MdOutlineNumbers, MdOutlineOutput, MdOutlinePanoramaFishEye, MdOutlineReceiptLong, MdOutlineRestartAlt, MdOutlineSave, MdOutlineSquareFoot,
  MdOutlineSwapHoriz, MdOutlineTag, MdOutlineTrackChanges, MdOutlineTune, MdOutlineViewInAr, MdOutlineWater, MdOutlineWaves,
} from 'react-icons/md';
import { fluxCeilingFor, minSaturationFactorOf, resinCoverForTurns, saturationFactor, type DesignInputs, type EngineeringSpec, type WireCombinationEntry } from '@meltek/engine';
import { EngineeringEditor } from './EngineeringEditor';
import { LayerPitchField } from './LayerPitchField';
import { LiveResult } from './LiveResult';
import { DecisionWorkbench } from './DecisionWorkbench';
import { CoreWidthRounding } from './CoreWidthRounding';
import { CoreTestResults } from './CoreTestResults';
import { WindingAnalysis } from './WindingAnalysis';
import { createCalculatorInputs, wireCombinationFromMap, wireModeFromDraft } from './calculationInputs';
import { api, ApiError, type Design } from '../shared/api';
import { useCalculator, useDetail, useReference } from './useCalculator';
import { usePermission } from '../auth/session';
import { OptionsTable, type OptionRow } from './OptionsTable';
import { DetailPanel, WarningStrip } from './DetailPanel';
import { NanoCard } from './NanoCard';
import {
  AnimatedNumber, Badge, Button, Callout, Card, EmptyState,
  Hint, Skeleton,
} from '../shared/primitives';
import { DateInput } from '../shared/DateInput';
import { FieldShell, SelectField, TextField } from '../shared/fields';
import { useCurrency, CurrencyPicker } from '../shared/currency';
import { duration, ease, fadeUp } from '../shared/motion';

/** The form carries the order fields alongside the electrical spec (§11.1). */
const formSchema = z.object({
  customerName: z.string().min(1, 'Customer is required.'),
  enquiryNo: z.string().optional(),
  poNo: z.string().optional(),
  prdNo: z.string().optional(),
  quantity: z.coerce.number().int().positive().optional().or(z.literal('')),
  requiredBy: z.string().optional(),
  insulationType: z.string().optional(),
  primaryCurrent: z.coerce.number().positive('Primary current must be greater than zero.'),
  secondaryCurrent: z.coerce.number().positive(),
  burdenVA: z.coerce.number().positive('Burden must be greater than zero.'),
  accuracyClass: z.string().min(1),
  finishedIdMm: z.coerce.number().positive('Finished ID must be greater than zero.'),
  finishedOdMm: z.coerce.number().positive('Finished OD must be greater than zero.'),
  maxWidthMm: z.coerce.number().positive().optional().or(z.literal('')),
  fluxTriggerT: z.coerce.number().positive().max(3).optional().or(z.literal('')),
  fluxCapT: z.coerce.number().positive().max(3).optional().or(z.literal('')),
  ctType: z.enum(['ring', 'wound-primary']),
});

type FormValues = z.input<typeof formSchema>;

/** The line that opens and closes a group of inputs. */
/** `now` repeats the group's current values, so a folded group still says what is in it. */
const groupHead = (Icon: IconType, title: string, now?: string | false) => <summary><span className="workspace-group-badge"><Icon aria-hidden="true" /></span><span>{title}</span>{now && <small className="workspace-group-now num">{now}</small>}<span className="workspace-chevron" aria-hidden="true">⌄</span></summary>;

/** The ring seen from the front, with the hole drawn to scale. */
const RingToScale = ({ id, od }: { id: number; od: number }) => {
  const hole = id > 0 && od > id ? 13 * id / od : 6.5;
  return <svg className="workspace-ring" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r={(13 + hole) / 2} strokeWidth={13 - hole} /></svg>;
};

const SelectedDesignPreview = lazy(() => import('./SelectedDesignPreview'));

const DEFAULTS: FormValues = {
  customerName: '', enquiryNo: '', poNo: '', prdNo: '', quantity: '', requiredBy: '',
  insulationType: '', primaryCurrent: 300, secondaryCurrent: 5, burdenVA: 5,
  accuracyClass: '0.5S', finishedIdMm: 40, finishedOdMm: 75, maxWidthMm: '', fluxTriggerT: '', fluxCapT: '', ctType: 'ring',
};

const STORAGE_KEY = 'meltek-design-draft';

function loadDraft(): { form: Partial<FormValues>; wireMap: Record<number, number>; wireComboEnabled?: boolean; layerPitchOverridesMm?: Record<string, number>; packingFactor?: number } | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch { return null; }
}

function saveDraft(formValues: FormValues, wireMap: Record<number, number>, wireComboEnabled: boolean, layerPitchOverridesMm: Record<string, number>, packingFactor?: number) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ form: formValues, wireMap, wireComboEnabled, layerPitchOverridesMm, packingFactor })); } catch {}
}

/** A saved design in the same shape as a local draft, so editing reuses the calculator as it is. */
function draftFromDesign(design: Design): NonNullable<ReturnType<typeof loadDraft>> {
  const i = design.inputs;
  return {
    form: {
      customerName: design.customerName, enquiryNo: design.enquiryNo ?? '', poNo: design.poNo ?? '', prdNo: design.prdNo ?? '',
      quantity: design.quantity ?? '', requiredBy: design.requiredBy ?? '', insulationType: design.insulationType ?? '',
      primaryCurrent: i.primaryCurrent, secondaryCurrent: i.secondaryCurrent, burdenVA: i.burdenVA, accuracyClass: i.accuracyClass,
      finishedIdMm: i.finishedIdMm, finishedOdMm: i.finishedOdMm, maxWidthMm: i.maxWidthMm ?? '', fluxTriggerT: i.fluxTriggerT ?? '', fluxCapT: i.fluxCapT ?? '', ctType: i.ctType,
    } as Partial<FormValues>,
    wireMap: Object.fromEntries((i.wireCombination ?? []).map(w => [w.swg, w.count])),
    wireComboEnabled: Boolean(i.wireCombination?.length),
    layerPitchOverridesMm: i.layerPitchOverridesMm ?? {},
    ...(i.windingPackingFactor == null ? {} : { packingFactor: i.windingPackingFactor }),
  };
}

/** `/design/new` opens a blank calculator; `/design/new?edit=<id>` opens a saved design in it. */
export function NewDesign() {
  const { edit } = useSearch({ strict: false }) as { edit?: string };
  const q = useQuery({ queryKey: ['design', edit], queryFn: () => api.design(edit!), enabled: Boolean(edit) });
  if (!edit) return <Calculator />;
  if (q.isLoading) return <Card><div className="p-6">Loading design…</div></Card>;
  if (!q.data) return <Card><EmptyState title="This design could not be opened">Go back to the design list and try again.</EmptyState></Card>;
  const chosen = q.data.options.find(o => o.id === q.data.design.selectedOptionId);
  return <Calculator key={edit} editing={q.data.design} editingKey={chosen ? `${chosen.gradeCode}:${chosen.swg}` : null} />;
}

function Calculator({ editing, editingKey }: { editing?: Design; editingKey?: string | null }) {
  const qc = useQueryClient();
  const reduce = useReducedMotion();
  const { money } = useCurrency();
  const setCalculatorStatus = useContext(CalculatorStatusContext);
  const navigate = useNavigate();
  const reference = useReference();
  const canCreate = usePermission(editing ? 'designs.edit' : 'designs.create');
  const canSelect = usePermission('designs.select');
  const [selectedKey, setSelectedKey] = useState<string | null>(editingKey ?? null);
  const [showAll, setShowAll] = useState(false);
  const [roundingPending, setRoundingPending] = useState(false);
  const [testDataPending, setTestDataPending] = useState(false);
  const [activeSection, setActiveSection] = useState('calculator-inputs');
  useEffect(() => {
    let frame = 0;
    const updateSection = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const ids = ['calculator-inputs', 'calculator-results', 'calculator-calculation', 'calculator-model'];
        const threshold = Math.max(110, (document.querySelector('.workspace-bar')?.getBoundingClientRect().bottom ?? 178) + 32);
        const current = ids.filter(id => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= threshold).at(-1);
        setActiveSection(current ?? ids[0]!);
      });
    };
    window.addEventListener('scroll', updateSection, { passive: true });
    window.addEventListener('resize', updateSection);
    updateSection();
    return () => { window.removeEventListener('scroll', updateSection); window.removeEventListener('resize', updateSection); cancelAnimationFrame(frame); };
  }, []);
  const [windingInputHost, setWindingInputHost] = useState<HTMLDivElement | null>(null);
  const [engineering, setEngineering] = useState<EngineeringSpec | null>(editing?.inputs.engineering ?? null);

  const draft = useMemo(() => editing ? draftFromDesign(editing) : loadDraft(), []);
  const [wireComboEnabled, setWireComboEnabled] = useState(() => wireModeFromDraft(draft));
  const [wireMap, setWireMap] = useState<Record<number, number>>(draft?.wireMap ?? {});
  const [layerPitchOverridesMm, setLayerPitchOverridesMm] = useState<Record<string, number>>(draft?.layerPitchOverridesMm ?? {});
  const [packingFactor, setPackingFactor] = useState<number | undefined>(draft?.packingFactor);
  const setLayerPitch = (swg: number, pitch: number | undefined) => setLayerPitchOverridesMm(previous => {
    const next={...previous}; if(pitch===undefined) delete next[String(swg)]; else next[String(swg)]=pitch; return next;
  });

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { ...DEFAULTS, ...draft?.form },
    mode: 'onChange',
  });
  const values = form.watch();

  // Auto-save form + wireMap to localStorage on every change.
  // An edit must not overwrite the unsaved new-design draft.
  useEffect(() => { if (!editing) saveDraft(values, wireMap, wireComboEnabled, layerPitchOverridesMm, packingFactor); }, [values, wireMap, wireComboEnabled, layerPitchOverridesMm, packingFactor]);

  const wireCombination: WireCombinationEntry[] | null = useMemo(() => {
    return wireCombinationFromMap(wireComboEnabled, wireMap);
  }, [wireComboEnabled, wireMap]);

  const setWireCount = useCallback((swg: number, count: number) => {
    setWireMap(prev => ({ ...prev, [swg]: Math.max(0, count) }));
  }, []);

  /** Valid electrical spec → live engine run, in the browser, on every keystroke (§3.1). */
  const inputs: DesignInputs | null = useMemo(() => {
    return createCalculatorInputs(values, engineering, wireCombination, layerPitchOverridesMm, packingFactor);
  }, [values.primaryCurrent, values.secondaryCurrent, values.burdenVA, values.accuracyClass,
    values.finishedIdMm, values.finishedOdMm, values.ctType, values.maxWidthMm, values.fluxTriggerT, values.fluxCapT, engineering, wireCombination, layerPitchOverridesMm, packingFactor]);

  const { result, error } = useCalculator(inputs, reference.data);

  useEffect(() => {
    setCalculatorStatus?.({ text: reference.isLoading ? 'Loading reference data' : reference.isError ? 'Reference data unavailable' : error ? 'Review specification' : result ? 'Calculations up to date' : 'Enter a valid specification', mode: engineering ? 'Engineering mode' : 'Metering mode', ready: Boolean(result && !error) });
  }, [setCalculatorStatus, reference.isLoading, reference.isError, error, result, engineering]);
  useEffect(() => () => setCalculatorStatus?.(null), [setCalculatorStatus]);

  const options: OptionRow[] = result?.options ?? [];
  const best = options.find((o) => o.rank === 1) ?? null;

  // Keep a selection alive across recalculations, falling back to the leader.
  useEffect(() => {
    if (!result) return;
    const exists = options.some((o) => `${o.gradeCode}:${o.swg}` === selectedKey && o.converged);
    const fallback = best ?? options.find(o => o.converged);
    if (!exists) setSelectedKey(fallback ? `${fallback.gradeCode}:${fallback.swg}` : null);
  }, [result, options, selectedKey, best]);

  const selected = options.find((o) => `${o.gradeCode}:${o.swg}` === selectedKey) ?? best ?? options.find(o => o.converged) ?? options[0] ?? null;
  const detail = useDetail(inputs, reference.data, selected?.gradeCode ?? null, selected?.swg ?? null);
  /** The engine's own substituted working for a step, so each popup shows this design's numbers. */
  const example = (key: string) => {
    const step = detail?.steps.find(item => item.key === key);
    return step ? <><br/><br/><strong>This design:</strong> {step.substituted} = {typeof step.value === 'number' ? Number(step.value.toFixed(4)) : step.value} {step.unit}</> : null;
  };
  const grade = reference.data?.grades.find((g) => g.code === selected?.gradeCode);

  /** Similar design matching, shown before the save action (§11.1). */
  const similar = useQuery({
    queryKey: ['similar', inputs],
    queryFn: () => api.similar(inputs as unknown as Record<string, never>),
    enabled: Boolean(inputs),
    staleTime: 30_000,
  });

  const save = useMutation({
    mutationFn: async (v: FormValues) => {
      const body = {
        customerName: v.customerName,
        enquiryNo: v.enquiryNo || null,
        poNo: v.poNo || null,
        prdNo: v.prdNo || null,
        quantity: v.quantity === '' ? null : Number(v.quantity),
        requiredBy: v.requiredBy || null,
        insulationType: v.insulationType || null,
        inputs,
      };
      const design = editing ? await api.patchDesign(editing.id, body) : await api.createDesign(body);
      const calculated = await api.calculateDesign(design.id);
      const choice = calculated.options.find(o => `${o.gradeCode}:${o.swg}` === selectedKey && o.isFeasible)
        ?? calculated.options.find(o => o.rank === 1);
      if (choice && canSelect) await api.selectOption(design.id, choice.id);
      return design;
    },
    onSuccess: (design) => {
      void qc.invalidateQueries({ queryKey: ['design', design.id] });
      void qc.invalidateQueries({ queryKey: ['designs'] });
      return navigate({ to: '/designs/$id', params: { id: design.id } });
    },
  });

  const submitDesign = form.handleSubmit((v) => save.mutate(v), (errors) => {
    document.querySelectorAll<HTMLDetailsElement>('#calculator-inputs details').forEach(section => { section.open = true; });
    document.getElementById('calculator-inputs')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    const firstField = Object.keys(errors)[0] as keyof FormValues | undefined;
    if (firstField) requestAnimationFrame(() => form.setFocus(firstField));
  });

  const classes = engineering?.purpose === 'protection'
    ? ['5P','10P'].map(code=>({code,perIS:false,note:'Protection engineering screening; confirm standard and limits.'}))
    : engineering?.purpose === 'ps' ? ['PS','PX'].map(code=>({code,perIS:false,note:'Special protection: specify knee voltage, excitation and resistance requirements.'}))
    : (reference.data?.classes ?? []).filter(c=>!['5P','10P','PS','PX'].includes(c.code));
  const classNote = classes.find(c => c.code === values.accuracyClass && !c.perIS)?.note;
  const unconfirmed = (reference.data?.settingRows ?? []).filter((s) => !s.isConfirmed);

  const goTo = (target: string) => {
    setActiveSection(target);
    requestAnimationFrame(() => document.getElementById(target)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }));
  };

  return (
    <div className="calculator-page workspace-redesign reference-calculator technical-studio flex flex-col gap-6" data-view={activeSection}>
      <div className="studio-intro"><div><span className="studio-eyebrow">ENGINEERING WORKSPACE / LT CURRENT TRANSFORMER</span><h2>Precision starts with a better workspace.</h2><p>Define your specification. Compare the possibilities. Explore every layer.</p></div><span className="studio-live"><i /> Live calculation</span></div>
      <div className="workspace-bar">
      <header className="workspace-hero">
        <span className="workspace-group-badge"><MdOutlineDesignServices aria-hidden="true" /></span>
        <h1>{editing ? `Edit ${editing.designNo}` : 'New design'}</h1>
        <span className="workspace-hero-type">LT CT · Ring type</span>
        <Hint label="New design">Enter the specification, follow each calculation step, then compare the ranked core and winding options before saving.<br/><br/>The calculation updates as you type.</Hint>
        <div className="workspace-hero-actions">
          <span className="workspace-bar-price num">{selected?.totalCost != null && <><strong>{money(selected.totalCost)}</strong> / unit</>}</span>
          {editing ? <button type="button" className="btn-outline" onClick={() => navigate({ to: '/designs/$id', params: { id: editing.id } })}>Cancel</button> : <button type="button" className="btn-outline" onClick={() => { form.reset(DEFAULTS); setWireMap({}); setWireComboEnabled(false); setLayerPitchOverridesMm({}); setEngineering(null); try { localStorage.removeItem(STORAGE_KEY); } catch {} }}><MdOutlineRestartAlt aria-hidden="true" />Reset</button>}
          {canCreate && <button type="button" className="btn-primary" disabled={!inputs || !result || (!best && !engineering) || save.isPending || roundingPending || testDataPending} onClick={submitDesign}><MdOutlineSave aria-hidden="true" />{save.isPending ? 'Saving…' : editing ? 'Save changes' : 'Save design'}</button>}
        </div>
      </header>
      <nav className="workspace-view-switch" aria-label="Calculator workspace views" style={{ '--step': ['calculator-inputs', 'calculator-results', 'calculator-calculation', 'calculator-model'].indexOf(activeSection) } as CSSProperties}>
        {([
          ['calculator-inputs', MdOutlineTune, 'Inputs', 'Specification and construction'],
          ['calculator-results', MdOutlineAnalytics, 'Results', 'Compare and select'],
          ['calculator-calculation', MdOutlineCalculate, 'Calculations', 'Step by step working'],
          ['calculator-model', MdOutlineViewInAr, '3D model', 'Assembly and drawing'],
        ] as const).map(([target, Icon, label, subtitle]) => <button key={target} type="button" title={subtitle} aria-pressed={activeSection===target} aria-controls={target} onClick={()=>goTo(target)}><Icon aria-hidden="true" /><strong>{label}</strong></button>)}
      </nav>
      </div>
      <section className="workspace-overview" aria-label="Design at a glance">
        <div><MdOutlineElectricMeter aria-hidden="true" /><span>Current ratio</span><strong className="num">{values.primaryCurrent || '—'}<small> / {values.secondaryCurrent || '—'} A</small></strong></div>
        <div><RingToScale id={Number(values.finishedIdMm)} od={Number(values.finishedOdMm)} /><span>Finished ID × OD</span><strong className="num">{values.finishedIdMm || '—'}<small> × </small>{values.finishedOdMm || '—'}<small> mm</small></strong></div>
        <div><MdOutlineFactCheck aria-hidden="true" /><span>Feasible / evaluated</span><strong className="num">{options.filter(o=>o.isFeasible).length}<small> / {options.length}</small></strong></div>
        <div className="workspace-estimate"><MdOutlineCurrencyRupee aria-hidden="true" /><span>Estimate / unit</span><strong className="num">{selected?.totalCost != null ? money(selected.totalCost) : '—'}</strong></div>
      </section>

      <div className="calculator-columns">
        {/* ── Section 01: Inputs ── */}
        <div className="workspace-inputs">
        <form
          id="calculator-inputs"
          className="calculator-inputs flex min-w-0 flex-col gap-4"
          aria-label="Design input parameters"
          onSubmit={submitDesign}
        >
          <div className="workflow-heading"><span>01</span><div><h2>Input parameters</h2><p>{!canCreate ? 'Your account can calculate but not save designs.' : result ? `${result.options.length} combinations in ${result.computedAtMs} ms` : 'Waiting for a valid spec'}</p></div></div>
          <div className="parameter-grid">
          <details className="workspace-input-group" open>{groupHead(MdOutlineElectricMeter, 'Electrical requirements', `${values.primaryCurrent || '—'}/${values.secondaryCurrent || '—'} A · ${values.burdenVA || '—'} VA · ${values.accuracyClass}`)}
          <Card title="Electrical spec">
            <div className="grid grid-cols-2 gap-3 p-4">
              <TextField
                icon={MdOutlineBolt} label="Primary Ip" unit="A" type="number" step="any"
                hint="The large current being measured - the 300 in 300/5A."
                error={form.formState.errors.primaryCurrent?.message}
                {...form.register('primaryCurrent')}
              />
              <SelectField
                icon={MdOutlineOutput} label="Secondary Is"
                hint="Output to the meter. Almost always 5 A, occasionally 1 A."
                {...form.register('secondaryCurrent')}
              >
                <option value={5}>5 A</option>
                <option value={1}>1 A</option>
              </SelectField>
              <TextField
                icon={MdOutlineElectricMeter} label="Burden" unit="VA" type="number" step="any"
                hint="Power the customer's meter and its wiring draw from the CT."
                error={form.formState.errors.burdenVA?.message}
                {...form.register('burdenVA')}
              />
              <SelectField
                icon={MdOutlineTrackChanges} span label="Accuracy class" aria-label="Accuracy class"
                hint={`Permitted error. A tighter class needs more steel.${classNote ? ` ${classNote}` : ''}`}
                {...form.register('accuracyClass')}
                value={values.accuracyClass}
              >
                {classes.map((c) => (
                  <option key={c.code} value={c.code}>{accuracyClassLabel(c.code)}</option>
                ))}
              </SelectField>
              <SelectField
                icon={MdOutlineDonutLarge} label="CT type"
                hint="Ring type: the customer's busbar passes through, no primary winding."
                {...form.register('ctType')}
              >
                <option value="ring">Ring type</option>
                <option value="wound-primary" disabled>Wound primary (not yet supported)</option>
              </SelectField>
            </div>
          </Card>


          </details>
          <details className="workspace-input-group" open>{groupHead(MdOutlineSquareFoot, 'CT Dimensions', `${values.finishedIdMm || '—'} × ${values.finishedOdMm || '—'} mm`)}
          <Card title="Physical limits">
            <div className="grid grid-cols-2 gap-3 p-4">
              <TextField
                icon={MdOutlineAdjust} label="Finished ID" unit="mm" type="number" step="any"
                hint="Inner diameter of the moulded part, given by the customer."
                error={form.formState.errors.finishedIdMm?.message}
                {...form.register('finishedIdMm')}
              />
              <TextField
                icon={MdOutlinePanoramaFishEye} label="Finished OD" unit="mm" type="number" step="any"
                hint="Outer diameter of the moulded part, given by the customer."
                error={form.formState.errors.finishedOdMm?.message}
                {...form.register('finishedOdMm')}
              />
              <TextField
                icon={MdOutlineSwapHoriz} label="Max width" unit="mm" type="number" step="any"
                hint="Optional. Engineering mode limits finished axial width; legacy mode limits ordered core width."
                {...form.register('maxWidthMm')}
              />
              {(() => {
                // Blank fields show what applies instead: the band for this current, else the settings.
                const applies = reference.data ? fluxCeilingFor({ primaryCurrent: Number(values.primaryCurrent) || 0 }, reference.data, reference.data.settings) : null;
                const from = applies?.band ? `band ${applies.band.fromA}–${applies.band.toA} A` : 'process settings';
                return <>
                  <TextField icon={MdOutlineWaves} label="Flux trigger" unit="T" type="number" step="any" placeholder={applies ? String(applies.triggerT) : ''}
                    hint={`Optional. Above this flux on the B-H curve the core is sized at the flux below. Blank uses the ${from}.`}
                    error={form.formState.errors.fluxTriggerT?.message} {...form.register('fluxTriggerT')} />
                  <TextField icon={MdOutlineWater} label="Flux used" unit="T" type="number" step="any" placeholder={applies ? String(applies.capT) : ''}
                    hint={`Optional. Flux the core is sized at once the trigger is passed; not above the trigger. Blank uses the ${from}.`}
                    error={form.formState.errors.fluxCapT?.message} {...form.register('fluxCapT')} />
                </>;
              })()}
              <TextField icon={MdOutlineLayers} label="Insulation type" {...form.register('insulationType')} />
            </div>
          </Card>
          </details>
          <details className="workspace-input-group" open>{groupHead(MdOutlineLayers, 'Winding & material')}<div ref={setWindingInputHost} className="calculator-winding-inputs flex flex-col gap-4" /></details>
          <details className="workspace-input-group" open>{groupHead(MdOutlineHub, 'Wire configuration', wireCombination ? wireCombination.map(e => `${e.count}×${e.swg} SWG`).join(' + ') : !!selected?.isFeasible && `Selected: ${selected.swg} SWG`)}
          {/* Wire combination picker */}
          <Card title="Wire combination" subtitle={wireComboEnabled && wireCombination
            ? `${wireCombination.map(e => `${e.count}×${e.swg} SWG`).join(' + ')} — optimizer ranks grades only`
            : 'Fix the wire selection and rank by grade alone'}>
            <div className="wire-options">
              <label className="flex items-center gap-2 text-[12.5px] font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={wireComboEnabled}
                  onChange={e => setWireComboEnabled(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <span>Use a fixed wire combination</span>
                <Hint label="Fixed wire combination"><strong>On:</strong> set the number of wires for each gauge. The options are ranked by grade using this combination.<br/><br/><strong>Off:</strong> every grade and gauge pair is tried on its own. You can still enter wire counts first and switch this on afterwards.</Hint>
              </label>
                <label className="wire-packing">
                  <span>Packing factor<Hint label="Packing factor">How much of the circumference is really filled with copper. Wires never sit perfectly touching: there is enamel and small gaps.<br/><br/>A value from 0 to 1. <strong>Formula:</strong> turn pitch = copper width of one turn ÷ packing factor.<br/>Turns per layer = circumference ÷ turn pitch.<br/><br/><strong>1.00</strong> assumes the wires touch all the way round (most turns per layer). <strong>0.95</strong> leaves 5% spare room. A lower value can add a winding layer.<br/><br/>The circumference is measured on the core side of the winding: finished ID + resin cover + 2 × winding build.<br/><br/>Blank uses the saved process setting. A value entered here applies to this design and is saved with it.</Hint></span>
                  <input type="number" aria-label="Packing factor" min={0.5} max={1} step={0.01}
                    value={packingFactor ?? ''} placeholder={String(reference.data?.settings.windingPackingFactor ?? '')}
                    onChange={e => { const n = Number(e.target.value); setPackingFactor(e.target.value !== '' && n > 0 && n <= 1 ? n : undefined); }}
                    className="w-20 rounded border border-[var(--line)] bg-[var(--surface-1)] px-2 py-1 text-center text-[13px]" />
                </label>
            </div>
              <div className="wire-table">
                <div className="wire-configuration-grid grid gap-1" style={{ gridTemplateColumns: 'auto 1fr auto auto' }}>
                  <div className="text-[11px] font-medium text-[var(--text-3)] uppercase tracking-wider pb-1">Gauge</div>
                  <div className="text-[11px] font-medium text-[var(--text-3)] uppercase tracking-wider pb-1">Dia. mm</div>
                  <div className="text-[11px] font-medium text-[var(--text-3)] uppercase tracking-wider pb-1">Wires</div>
                  <div className="text-[11px] font-medium text-[var(--text-3)] uppercase tracking-wider pb-1">Pitch mm<Hint label="Layer pitch">Layer pitch includes the wire and air allowance. Tape is added separately.<br/><br/><strong>Blank</strong> uses the saved default for that wire, shown in grey; automatic defaults round the insulated diameter up to 1 mm.<br/><br/>For mixed gauges the largest layer pitch is used. A value entered here applies to this design and is saved with it.</Hint></div>
                  {(reference.data?.gauges ?? []).filter(g => g.isAvailable).map(g => {
                    const key = g.swg;
                    return (
                      <div key={key} className="contents" data-picked={(wireCombination ? wireCombination.some(w => w.swg === g.swg) : selected?.isFeasible && selected.swg === g.swg) || undefined}>
                        <div className="text-[13px] py-1 font-medium">{g.swg} SWG</div>
                        <div className="text-[13px] py-1 text-[var(--text-3)]">{g.diaMm.toFixed(3)}</div>
                        <input
                          type="number"
                          aria-label={`${g.swg} SWG parallel wires`}
                          min={0}
                          max={10}
                          value={wireMap[g.swg] === undefined ? '' : wireMap[g.swg]}
                          onChange={e => {
                            const raw = e.target.value;
                            if (raw === '') { setWireMap(prev => { const next = { ...prev }; delete next[g.swg]; return next; }); return; }
                            setWireCount(g.swg, parseInt(raw) || 0);
                          }}
                          onBlur={() => { if (wireMap[g.swg] === undefined) setWireCount(g.swg, 0); }}
                          className="w-14 rounded border border-[var(--line)] bg-[var(--surface-1)] px-2 py-1 text-center text-[13px]"
                        />
                        {reference.data && <LayerPitchField gauge={g} settings={reference.data.settings} value={layerPitchOverridesMm[String(g.swg)]} onChange={pitch=>setLayerPitch(g.swg,pitch)} />}
                      </div>
                    );
                  })}
                </div>
                {Object.keys(layerPitchOverridesMm).length > 0 && <button type="button" className="mt-3 text-[12px] text-[var(--brand)] underline underline-offset-4" onClick={()=>setLayerPitchOverridesMm({})}>Reset layer pitches to saved defaults</button>}
                {wireCombination && (
                  <div className="mt-3 rounded bg-[var(--surface-2)] px-3 py-2 text-[13px]">
                    <strong>Active:</strong>{' '}
                    {wireCombination.map(e => `${e.count}×${e.swg} SWG`).join(' + ')}
                    {' · '}Total area: {wireCombination.reduce((sum, e) => {
                      const g = (reference.data?.gauges ?? []).find(g => g.swg === e.swg);
                      return sum + (g ? g.areaSqmm * e.count : 0);
                    }, 0).toFixed(3)} mm²
                  </div>
                )}
                {wireComboEnabled && !wireCombination && (
                  <p className="mt-2 text-[12px] text-[var(--text-warn)]">Select at least one wire to enable combination mode.</p>
                )}
              </div>
          </Card>


          </details>
          <details className="workspace-input-group" open>{groupHead(MdOutlineBusiness, 'Customer & order', values.customerName)}
          <Card title="Customer & order">
            <div className="grid grid-cols-2 gap-3 p-4">
              <TextField
                icon={MdOutlineBusiness} label="Customer" span list="customers" placeholder="Company name"
                error={form.formState.errors.customerName?.message}
                {...form.register('customerName')}
              />
              <datalist id="customers">
                {(reference.data?.customers ?? []).map((c) => <option key={c.id} value={c.name} />)}
              </datalist>
              <TextField icon={MdOutlineDescription} label="Enquiry no" {...form.register('enquiryNo')} />
              <TextField icon={MdOutlineReceiptLong} label="PO no" {...form.register('poNo')} />
              <TextField icon={MdOutlineTag} label="PRD no" {...form.register('prdNo')} />
              <TextField icon={MdOutlineNumbers} label="Quantity" type="number" {...form.register('quantity')} />
              <FieldShell fieldId="required-by" label="Required by" span><DateInput id="required-by" className="m-input" value={form.watch('requiredBy') ?? ''} onChange={next => form.setValue('requiredBy', next, { shouldDirty: true })} /></FieldShell>
            </div>
          </Card>
          </details>
          <details className="workspace-input-group" data-wide={engineering ? '' : undefined} open>{groupHead(MdOutlineEngineering, 'Engineering settings', engineering ? 'On' : 'Off')}
          <EngineeringEditor value={engineering} reference={reference.data} onChange={next => {
            if ((next?.purpose ?? 'metering') !== (engineering?.purpose ?? 'metering')) form.setValue('accuracyClass', next?.purpose === 'protection' ? '5P' : next?.purpose === 'ps' ? 'PS' : '0.5S');
            setEngineering(next);
          }}/>


          </details>
          </div>{/* close parameter-grid */}

          {/* Similar designs, before the calculate/save action (§11.1). */}
          <AnimatePresence>
            {(similar.data?.similar.length ?? 0) > 0 && (
              <motion.div
                variants={fadeUp(Boolean(reduce))} initial="hidden" animate="show" exit="exit"
              >
                <Card
                  title={<>This has been designed before<Hint label="This has been designed before">A repeat order should reuse a proven design rather than starting again.</Hint></>}
                >
                  <ul className="divide-y divide-[var(--line)]">
                    {similar.data!.similar.map((s) => (
                      <li key={s.design.id} className="flex items-center justify-between gap-3 px-4 py-3">
                        <div>
                          <div className="flex items-center gap-2 text-[13px] font-medium">
                            {s.design.designNo}
                            <Badge tone={s.design.status === 'approved' ? 'ok' : 'neutral'}>{s.design.status}</Badge>
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-3)]">
                            {s.design.customerName} · {s.matches.join(' · ')}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          onClick={() => navigate({ to: '/designs/$id', params: { id: s.design.id } })}
                        >
                          Reuse this
                        </Button>
                      </li>
                    ))}
                  </ul>
                </Card>
              </motion.div>
            )}
          </AnimatePresence>

          {save.error instanceof ApiError && (
            <Callout tone="warn" title="This design could not be saved">
              {save.error.message}
              {save.error.issues.length > 0 && (
                <ul className="mt-1 list-disc pl-4">
                  {save.error.issues.map((i) => <li key={i.path}>{i.message}</li>)}
                </ul>
              )}
            </Callout>
          )}

          <button type="button" className="workspace-mobile-review" onClick={()=>{setActiveSection('calculator-results');requestAnimationFrame(()=>document.getElementById('calculator-results')?.scrollIntoView({behavior:'smooth',block:'start'}));}}>Review calculated results <span aria-hidden="true">→</span></button>
        </form>

        </div>

        {/* ── Section 02: Results ── */}
        <div id="calculator-results" className="calculator-results flex min-w-0 flex-col gap-4" aria-label="Calculated results">
          <div className="workflow-heading"><span>02</span><div><h2>Calculated results</h2>{result && <p>{options.length} combinations evaluated</p>}</div></div>
        <LiveResult id={Number(values.finishedIdMm)} od={Number(values.finishedOdMm)} options={options} selected={selected} money={money}
          message={!inputs ? 'Fill in the current ratio, burden and sizes to get a result.' : !result ? 'Calculating…' : null}
          onSelect={setSelectedKey} onAll={() => goTo('calculator-results')} />
          {reference.isLoading && (
            <Card><div className="flex flex-col gap-3 p-5"><Skeleton className="h-6 w-48" /><Skeleton className="h-40 w-full" /></div></Card>
          )}

          {reference.isError && (
            <Callout tone="warn" title="Reference data could not be loaded">
              The grades, gauges and process settings come from the server. Reload the page; if it
              persists, check that the API is running.
            </Callout>
          )}

          {error && <Callout tone="warn" title="This specification cannot be built">{error}</Callout>}

          {!inputs && !error && reference.data && (
            <Card><EmptyState title="Enter the electrical spec">
              Ratio, burden, class and the finished ID/OD are all it takes. The calculation runs
              as you type — there is no calculate button and no waiting.
            </EmptyState></Card>
          )}

          {result && !best && <Callout tone="warn" title="No feasible combination">Review the rejected options below, adjust your dimensions, or update stock and reference data.</Callout>}

          {result && selected && (
            <>
              <DecisionWorkbench options={options} selected={selected} quantity={Number(values.quantity)} customer={values.customerName} unconfirmed={unconfirmed.length} money={money}
                onSelect={setSelectedKey} onReference={() => void navigate({ to: '/admin', search: { tab: 'settings' } })} />
              <WarningStrip collapsible warnings={[
                ...result.warnings,
                ...(detail?.warnings ?? []),
                ...(unconfirmed.length
                  ? [{
                      code: 'UNCONFIRMED_SETTINGS',
                      ref: 'Settings',
                      message: `${unconfirmed.length} settings still hold their shipped default: ${unconfirmed.map((s) => s.label).join(', ')}. Review them under Reference data.`,
                    }]
                  : []),
              ]} />

              <Card
                title={<>Ranked options<Hint label="Ranked options">{wireCombination ? 'Each grade ranked by cost for your wire combination.' : 'Each grade ranked by cheapest gauge. Infeasible rows stay visible with their reason.'}</Hint></>}
                actions={<CoreWidthRounding onPendingChange={setRoundingPending} />}
              >
                <OptionsTable
                  referenceFormat
                  options={options}
                  selectedKey={selectedKey}
                  onSelect={(o) => setSelectedKey(`${o.gradeCode}:${o.swg}`)}
                  showAll={showAll || !best}
                  onToggleShowAll={() => setShowAll((v) => !v)}
                  hideWire={!!wireCombination}
                />
              </Card>

              <Card title="Selected design · key values" subtitle={`${selected.gradeLabel} · ${selected.wireCombinationLabel || `SWG ${selected.swg}`}`} actions={<CurrencyPicker />}><dl className="calculator-value-list">
                <div><dt>Core width (calc)<Hint label="Core width (calc)">Exact core strip width calculated from the required cross-sectional area and the radial build <code>(OD − ID) / 2</code>.<br/><br/><strong>Formula:</strong> Area ÷ radial build.{example('width')}</Hint></dt><dd><AnimatedNumber value={selected.coreWidthMm} dp={2} suffix=" mm" /></dd></div>
                <div><dt>Rounded core width<Hint label="Rounded core width">Core width rounded up to the nearest available slit width from your steel stock.<br/><br/>This is the width you actually order. The rounding step can be configured under Reference data → Slit step.{example('orderedWidth')}</Hint></dt><dd><AnimatedNumber value={selected.orderedWidthMm} dp={2} suffix=" mm" /></dd></div>
                <div><dt>Cross-sectional area<Hint label="Cross-sectional area">Core cross-section the flux needs. This determines how much magnetic flux the core can carry.<br/><br/><strong>Formula:</strong> A = V ÷ (4.44 × f × N × B). After the width is rounded, the outer diameter is adjusted so radial build × ordered width still equals this area.{example('area')}</Hint></dt><dd><AnimatedNumber value={selected.finalAreaCm2 * 100} dp={1} suffix=" mm²" /></dd></div>
                <div><dt>Flux density<Hint label="Flux density">Operating magnetic flux density in Tesla. Derived from the burden, current and turns using the CT design equation.<br/><br/>A <strong>lower</strong> value means less core saturation and better accuracy. A <strong>higher</strong> value means a smaller, cheaper core but closer to the saturation limit.{example('h')}{example('bUsed')}</Hint></dt><dd><AnimatedNumber value={selected.bUsedT} dp={4} suffix=" T" /></dd></div>
                <div><dt>Core inner diameter<Hint label="Core inner diameter">Inner diameter of the bare steel core ring before winding. The primary conductor (busbar or cable) passes through this opening.<br/><br/><strong>Formula:</strong> finished ID + allowance (resin + core insulation + 2 × winding build).{example('allowance')}{example('coreId')}</Hint></dt><dd><AnimatedNumber value={selected.geometry.coreIdMm} dp={2} suffix=" mm" /></dd></div>
                <div><dt>Core outer diameter (adj)<Hint label="Core outer diameter (adjusted)">Outer diameter of the core after adjusting for the ordered (rounded) width. The core OD may change from the original finished OD to preserve the cross-sectional area after width rounding.<br/><br/><strong>Formula:</strong> core ID + 2 × radial build.<br/><br/><strong>This design:</strong> {selected.geometry.coreIdMm.toFixed(2)} + 2 × {selected.geometry.radialBuildMm.toFixed(2)} = {selected.geometry.coreOdMm.toFixed(2)} mm</Hint></dt><dd><AnimatedNumber value={selected.geometry.coreOdMm} dp={2} suffix=" mm" /></dd></div>
                {selected.geometry.windingLayerPitchMm !== undefined && <div><dt>Winding layer pitch<Hint label="Winding layer pitch">Centre-to-centre distance between adjacent winding layers, including the wire diameter and inter-layer insulation tape.<br/><br/>A larger pitch means more space between layers, a thicker winding build, and a bigger core ID requirement.<br/><br/><strong>This design:</strong> {selected.geometry.windingLayerPitchMm.toFixed(2)} mm per layer; winding build {(selected.geometry.windingBuildMm ?? 0).toFixed(2)} mm per side.</Hint></dt><dd><AnimatedNumber value={selected.geometry.windingLayerPitchMm} dp={2} suffix=" mm" /></dd></div>}
                <div><dt>Secondary turns<Hint label="Secondary turns">Number of turns on the secondary winding. Equals the CT ratio: primary current ÷ secondary current.<br/><br/><strong>This design:</strong> {selected.inputs.primaryCurrent}/{selected.inputs.secondaryCurrent} A → {selected.geometry.turns} turns.<br/><br/>More turns = better accuracy but more copper and a larger winding build.</Hint></dt><dd><AnimatedNumber value={selected.geometry.turns} dp={0} suffix=" turns" /></dd></div>
                <div><dt>Steel weight<Hint label="Steel weight">Weight of the steel core ring, used for material costing.<br/><br/><strong>Formula:</strong> mean circumference × cross-section × steel density (≈ 7.65 g/cm³) × stacking factor.{example('coreWeight')}</Hint></dt><dd><AnimatedNumber value={selected.coreWeightKg} dp={4} suffix=" kg" /></dd></div>
                <div><dt>Copper weight<Hint label="Copper weight">Weight of the secondary copper winding, used for material costing.<br/><br/><strong>Formula:</strong> total wire length × wire cross-sectional area × copper density (≈ 8.89 g/cm³).{example('copperWeight')}</Hint></dt><dd><AnimatedNumber value={selected.copperWeightKg} dp={4} suffix=" kg" /></dd></div>
                <div><dt>{engineering?.costing.basis === 'manufacturing' ? 'Manufacturing cost' : 'Material cost'}<Hint label={engineering?.costing.basis === 'manufacturing' ? 'Manufacturing cost' : 'Material cost'}>{engineering?.costing.basis === 'manufacturing' ? <>Total manufacturing cost per unit including steel, copper, insulation, resin, labour, overhead and wastage.<br/><br/>Configure the cost components in the Engineering editor → Costing section.</> : <>Raw material cost per unit.<br/><br/><strong>Formula:</strong> (steel weight × steel rate) + (copper weight × copper rate).<br/><br/>Excludes labour, resin, overhead and tax. Switch to manufacturing costing in the Engineering editor for a full cost.{example('cost')}</>}</Hint></dt><dd>{money(selected.totalCost)}</dd></div>
                <div><dt>Resistance<Hint label="Resistance">DC resistance of the secondary winding at 20 °C.<br/><br/><strong>Formula:</strong> copper resistivity × total wire length ÷ wire cross-sectional area.<br/><br/>Higher resistance increases the voltage burden on the CT and affects accuracy at low currents.<br/><br/><strong>This design:</strong> {selected.wireLengthM.toFixed(3)} m of wire → {selected.resistanceOhm.toFixed(5)} Ω.</Hint></dt><dd><AnimatedNumber value={selected.resistanceOhm} dp={5} suffix=" Ω" /></dd></div>
                {(() => { const sat = grade ? saturationFactor({ curve: grade.curve, turns: selected.geometry.turns, areaCm2: selected.finalAreaCm2, workingVoltageV: selected.vTotal, frequencyHz: reference.data?.settings.frequencyHz ?? 50 }) : null; const minSat = minSaturationFactorOf(reference.data?.settings ?? {}); const low = sat !== null && sat.factor < minSat; return (
                  <div><dt>Saturation factor<Hint label="Saturation factor">How much voltage the core can take before it saturates, compared with the voltage it actually works at. It must be at least <strong>{minSat}</strong>; lower values are shown in red.<br/><br/><strong>Step 1 – saturation voltage:</strong> 4.44 × frequency × turns × saturation flux × core area. The saturation flux is the highest point on this grade's B–H curve.<br/><br/><strong>Step 2 – factor:</strong> saturation voltage ÷ final working voltage.<br/><br/>Turns and area are in both voltages, so the factor is simply saturation flux ÷ working flux. For example a design at 0.65 T on a 1.9 T grade gives 2.92.{sat && <><br/><br/><strong>This design:</strong> {Number((sat.saturationVoltageV / (selected.geometry.turns * sat.saturationFluxT * selected.finalAreaCm2)).toPrecision(4))} × {selected.geometry.turns} turns × {sat.saturationFluxT} T × {selected.finalAreaCm2.toFixed(4)} cm² = {sat.saturationVoltageV.toFixed(2)} V. Then {sat.saturationVoltageV.toFixed(2)} V ÷ {selected.vTotal.toFixed(2)} V = {sat.factor.toFixed(2)}, which {low ? `is below ${minSat}. Use a larger core area or a lower working flux.` : `passes (at least ${minSat}).`}</>}</Hint></dt><dd className="num" style={low ? { color: 'var(--brand)' } : undefined}>{sat ? sat.factor.toFixed(2) : '—'}{low && <span style={{ marginLeft: 6, fontSize: 11 }} title={`Below the minimum of ${minSat}`}>⚠</span>}</dd></div>
                ); })()}
                {(() => { const wbr = selected.geometry.radialBuildMm > 0 ? selected.orderedWidthMm / selected.geometry.radialBuildMm : 0; const wide = reference.data?.settings.nanoTriggerRatio ?? 2; const over = Math.round(wbr * 100) / 100 > wide; return (
                  <div><dt>Width : Build-up<Hint label="Width : Build-up ratio">Rounded core strip width ÷ radial build (wall thickness) after rounding.<br/><br/>Values <strong>above {wide}</strong> (flagged in red) indicate a tall, narrow core that may be harder to wind uniformly, and the calculator then proposes a Nano or composite core. The target is about 2 : 1. When a core is sized at the flux ceiling and rounding would go up a step, the calculator takes the lower step on the same core ID and OD if that lands nearer 2 : 1. The working flux then rises a little, and this is only done while the saturation factor stays at 2.5 or above.<br/><br/><strong>This design:</strong> {wbr > 0 ? `${wbr.toFixed(2)} : 1` : 'not available'}.</Hint></dt><dd className="num" style={over ? { color: 'var(--brand)' } : undefined}>{wbr > 0 ? `${wbr.toFixed(2)} : 1` : '—'}{over && <span style={{ marginLeft: 6, fontSize: 11 }} title={`Width is more than ${wide} times the radial build`}>⚠</span>}</dd></div>
                ); })()}
              </dl></Card>

              <NanoCard result={selected} gradeLabel={selected.gradeLabel} offer={options.find(o => o.core)} onUse={o => setSelectedKey(`${o.gradeCode}:${o.swg}`)} />

              {grade && selected.converged && <CoreTestResults
                result={selected} grade={grade} frequencyHz={reference.data?.settings.frequencyHz ?? 50}
                onPendingChange={setTestDataPending}
              />}

              <div className="workflow-heading"><span>•</span><div><h2>Winding analysis</h2><p>Layer-by-layer mean turn length for {selected.gradeLabel} · {selected.wireCombinationLabel || `SWG ${selected.swg}`}</p></div></div>
              <WindingAnalysis
                designWireCombination={wireCombination}
                layerPitchOverridesMm={layerPitchOverridesMm}
                inputHost={windingInputHost}
                reduce={Boolean(reduce)}
                gauges={reference.data?.gauges ?? []}
                finishedIdMm={selected.inputs.finishedIdMm}
                resinCoverMm={resinCoverForTurns(selected.geometry.turns, reference.data?.settings.resinCoverMm ?? 4)}
                packingFactor={[selected.inputs.windingPackingFactor, reference.data?.settings.windingPackingFactor].find(v => v != null && v > 0 && v <= 1) ?? 0.95}
                coreRatePerKg={selected.core ? (selected.coreCost != null && selected.coreWeightKg > 0 ? selected.coreCost / selected.coreWeightKg : null) : grade?.ratePerKg ?? null}
                copperRatePerKg={reference.data?.copperRatePerKg ?? null}
                designCost={selected.totalCost}
                coreIdMm={selected.geometry.coreIdMm}
                coreOdMm={selected.geometry.coreOdMm}
                coreWidthMm={selected.orderedWidthMm}
                turns={selected.geometry.turns}
                selectedSwg={selected.swg}
                coreWeightKg={selected.coreWeightKg}
              />
            </>
          )}
        </div>
        {/* ── Section 03: Calculation trace ── */}
        <section id="calculator-calculation" className="calculator-results flex min-w-0 flex-col gap-4" aria-label="Step-by-step calculation">
          <div className="workflow-heading"><span>03</span><div><h2>Step-by-step calculation</h2>{selected && <p>Tracing {selected.gradeLabel} · {selected.wireCombinationLabel || `SWG ${selected.swg}`} · pick another in Results</p>}</div></div>
          {!inputs && !error && reference.data && (
            <Card><EmptyState title="Enter a specification first">The step-by-step trace appears once you have a valid electrical spec.</EmptyState></Card>
          )}
          {result && selected && detail && (
            <AnimatePresence mode="wait">
              <motion.div
                key={`${selected.gradeCode}:${selected.swg}`}
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
                animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: duration.micro } }}
                transition={{ duration: duration.base, ease: ease.out }}
              >
                <Card
                  title={<>{selected.gradeLabel} · {selected.wireCombinationLabel || `SWG ${selected.swg}`}<Hint label="Step-by-step calculation">Every substituted value, the convergence passes, and the operating point on the grade's curve.</Hint></>}
                >
                  <DetailPanel result={detail} grade={grade} gradeLabel={selected.gradeLabel} presentation="report" frequencyHz={reference.data?.settings.frequencyHz ?? 50} minSat={minSaturationFactorOf(reference.data?.settings ?? {})} />
                </Card>
              </motion.div>
            </AnimatePresence>
          )}
        </section>

      </div>
      <section id="calculator-model" className="calculator-visuals" aria-label="Selected design 3D model and drawing">
        <div className="workflow-heading"><span>04</span><div><h2>3D model & dimensioned drawing</h2><p>Inspect the assembly, winding layers, insulation and resin cover.</p></div></div>
        {selected?.converged && <Suspense fallback={<Card><div className="p-6">Loading design views...</div></Card>}><SelectedDesignPreview option={selected} resinCoverMm={reference.data?.settings.resinCoverMm ?? 4} coreInsulationMm={reference.data?.settings.coreInsulationMm ?? 1} interLayerTapeMm={reference.data?.settings.interLayerTapeMm ?? 0.1} /></Suspense>}
        {!selected?.converged && <Card><EmptyState title="Your 3D model will appear here">Enter a valid specification to generate the selected design.</EmptyState></Card>}
      </section>

      {/* Bottom sticky bar — selected design summary */}
      {selected && (
        <footer className="workspace-bottom-bar" aria-label="Selected design summary">
          <div className="workspace-bottom-bar-inner">
            <span className="workspace-bottom-rank">#{selected.rank ?? '—'}</span>
            <div><span>Selected</span><strong>{selected.gradeLabel}{selected.wireCombinationLabel ? ` · ${selected.wireCombinationLabel}` : ` · SWG ${selected.swg}`}</strong></div>
            <div><span>Flux B</span><strong className="num">{selected.bUsedT.toFixed(3)} T</strong></div>
            <div><span>Rounded width</span><strong className="num">{selected.orderedWidthMm.toFixed(0)} mm</strong></div>
            <div><span>Feasible</span><strong className="num">{options.filter(o => o.isFeasible).length} / {options.length}</strong></div>
            <div className="workspace-dock-action"><div className="workspace-bottom-estimate"><span>Estimate / unit</span><strong className="num">{selected.totalCost != null ? money(selected.totalCost) : '—'}</strong></div>
            {canCreate && (
              <Button type="button" variant="primary" className="workspace-bottom-save" disabled={!inputs || !result || (!best && !engineering) || save.isPending || roundingPending || testDataPending} onClick={submitDesign}>
                {save.isPending ? 'Saving…' : editing ? 'Save changes' : 'Save design & options'}
              </Button>
            )}
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}

