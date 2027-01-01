import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useReducer, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { Card, Hint } from '../shared/primitives';
import { TextField, SelectField, FieldShell } from '../shared/fields';
import { MdOutlineCable, MdOutlineCurrencyRupee, MdOutlineDensityMedium, MdOutlineLayers, MdOutlineLineWeight, MdOutlineShield } from 'react-icons/md';
import { fadeUp } from '../shared/motion';
import { useCurrency } from '../shared/currency';
import { fitLayers, resolveLayerPitchMm, type WireGauge } from '@meltek/engine';

const PI = Math.PI;
const CU_DENSITY = 8.89;

interface State {
  finishedID: number;
  resinCover: number;
  coreID: number;
  coreOD: number;
  coreWidth: number;
  density: number;
  stackingFactor: number;
  turns: number;
  leadLength: number;
  insThickness: number;
  layerTape: number;
  spacingFactor: number;
  flatAllowance: number;
  coreInsulation: number;
  coreRate: number;
  cuRate: number;
  wireMap: Record<number, number>;
  layerPitchOverridesMm?: Record<string, number>;
}

const initial: State = {
  finishedID: 0, resinCover: 0,
  coreID: 0, coreOD: 0, coreWidth: 0,
  density: 7.89, stackingFactor: 0.97,
  turns: 0, leadLength: 0,
  insThickness: 0.15, layerTape: 0.10,
  spacingFactor: 1.10, flatAllowance: 15,
  coreInsulation: 1,
  coreRate: 315, cuRate: 950,
  wireMap: {},
};

type Action =
  | { type: 'field'; key: keyof Omit<State, 'wireMap' | 'layerPitchOverridesMm'>; value: number }
  | { type: 'wire'; swg: number; count: number }
  | { type: 'sync'; patch: Partial<State> };

function reducer(s: State, a: Action): State {
  if (a.type === 'field') return { ...s, [a.key]: a.value };
  if (a.type === 'wire') return { ...s, wireMap: { ...s.wireMap, [a.swg]: a.count } };
  return { ...s, ...a.patch };
}

interface LayerRow { layer: number; turns: number; mlt: number; wire: number }

interface CalcResult {
  coreWeight: number;
  coreArea: number;
  turns: number;
  mltBase: number;
  mltFlat: number;
  mltPractical: number;
  actualAllowancePct: number;
  flatWireLength: number;
  practicalWireLength: number;
  layers: LayerRow[];
  copperByGauge: { swg: number; count: number; dia: number; area: number; weightPractical: number; weightFlat: number }[];
  totalCuPractical: number;
  totalCuFlat: number;
  totalCuArea: number;
  cuSurfacePerTurn: number;
  windingBuildMm: number;
  afterInsulation: number;
  possibleID: number;
  numLayers: number;
  spaceLayers: number;
  boreFillPct: number;
  windingFits: boolean;
  boreMm: number;
  boreCirc: number;
  turnPitch: number;
  turnsPerLayer: number;
}

function calculate(s: State, gauges: WireGauge[]): CalcResult | null {
  const { coreID: ID, coreOD: OD, coreWidth: W, density, stackingFactor: sf } = s;
  if (ID <= 0 || OD <= ID || W <= 0 || s.turns <= 0) return null;

  const turns = s.turns;
  const meanCirc = (ID + OD) / 2 * PI;
  const crossSection = (OD - ID) / 2 * W;
  const coreWeight = meanCirc * crossSection * density * sf / 1e6;

  const mltBase = (OD - ID) + W * 2;
  const flatFactor = 1 + s.flatAllowance / 100;
  const mltFlat = mltBase * flatFactor;

  const wires = gauges
    .filter(g => (s.wireMap[g.swg] ?? 0) > 0)
    .map(g => ({ swg: g.swg, count: s.wireMap[g.swg], dia: g.diaMm, area: g.areaSqmm }));

  const totalCuArea = wires.reduce((sum, w) => sum + w.count * w.area, 0);
  const cuSurfacePerTurn = wires.reduce((sum, w) => sum + w.count * w.dia, 0);

  let maxWireDia = 0;
  try {
    maxWireDia = Math.max(0,...gauges.filter(g=>(s.wireMap[g.swg] ?? 0)>0).map(g=>resolveLayerPitchMm(g,g.diaMm+s.insThickness,s.layerPitchOverridesMm) ?? g.diaMm+s.insThickness));
  } catch { return null; }

  // Same works method as the engine: circumference measured on the core side of the winding.
  const turnPitch = cuSurfacePerTurn * s.spacingFactor;
  const buildFor = (n: number) => n * maxWireDia + (n - 1) * s.layerTape;
  const fit = (turnPitch > 0 ? fitLayers(turns, s.finishedID + s.resinCover, turnPitch, buildFor) : null)
    ?? { layers: 1, spaceLayers: 1, turnsPerLayer: turns, boreMm: s.finishedID + s.resinCover + 2 * buildFor(1) };
  const { boreMm, turnsPerLayer, layers: numLayers, spaceLayers } = fit;
  const boreCirc = boreMm * PI;
  const layerThickness = maxWireDia + s.layerTape;

  const layers: LayerRow[] = [];
  let totalWireLength = 0;
  let turnsLeft = turns;

  for (let i = 0; i < numLayers; i++) {
    const layerTurns = Math.min(turnsPerLayer, turnsLeft);
    turnsLeft -= layerTurns;
    const radialOffset = i * layerThickness + layerThickness / 2;
    const layerMLT = mltBase + 2 * PI * radialOffset;
    const layerWire = layerTurns * layerMLT;
    layers.push({ layer: i + 1, turns: layerTurns, mlt: layerMLT, wire: layerWire });
    totalWireLength += layerWire;
  }

  const totalWithLead = totalWireLength + s.leadLength * 2;
  const flatWireLength = turns * mltFlat + s.leadLength * 2;
  const practicalAvgMLT = turns > 0 ? totalWireLength / turns : 0;
  const actualAllowancePct = mltBase > 0 ? ((practicalAvgMLT / mltBase) - 1) * 100 : 0;

  const windingBuildMm = buildFor(spaceLayers);
  // Possible ID = required core ID = finishedID + resinCover + coreInsulation + 2 × windingBuild
  const afterInsulation = s.finishedID + s.resinCover + s.coreInsulation;
  const possibleID = afterInsulation + 2 * windingBuildMm;
  const lastLayerTurns = layers.length > 0 ? layers[layers.length - 1].turns : 0;
  const lastLayerOccupied = lastLayerTurns * turnPitch;
  const boreFillPct = boreCirc > 0 ? (lastLayerOccupied / boreCirc) * 100 : 0;
  const windingFits = possibleID < OD;

  let totalCuPractical = 0;
  let totalCuFlat = 0;
  const copperByGauge = wires.map(w => {
    const wp = w.count * w.area * totalWithLead * CU_DENSITY / 1e6;
    const wf = w.count * w.area * flatWireLength * CU_DENSITY / 1e6;
    totalCuPractical += wp;
    totalCuFlat += wf;
    return { ...w, weightPractical: wp, weightFlat: wf };
  });

  return {
    coreWeight, coreArea: crossSection, turns,
    mltBase, mltFlat, mltPractical: practicalAvgMLT,
    actualAllowancePct, flatWireLength, practicalWireLength: totalWithLead,
    layers, copperByGauge, totalCuPractical, totalCuFlat,
    totalCuArea, cuSurfacePerTurn, windingBuildMm, afterInsulation, possibleID, numLayers, spaceLayers,
    boreFillPct, windingFits, boreMm, boreCirc, turnPitch, turnsPerLayer,
  };
}

function fmt(n: number, d = 2) { return n.toFixed(d); }

interface WindingAnalysisProps {
  designWireCombination?: { swg: number; count: number }[] | null;
  layerPitchOverridesMm?: Record<string, number>;
  inputHost?: HTMLElement | null;
  reduce: boolean;
  gauges: WireGauge[];
  finishedIdMm: number;
  resinCoverMm: number;
  /** Packing factor the design calculation used, so this panel starts from the same spacing. */
  packingFactor: number;
  /** Saved rates the design costing uses; null when the grade has no rate on record. */
  coreRatePerKg: number | null;
  copperRatePerKg: number | null;
  /** The design's official material cost, shown beside this panel's check figure. */
  designCost: number | null;
  coreIdMm: number;
  coreOdMm: number;
  coreWidthMm: number;
  turns: number;
  selectedSwg: number;
  coreWeightKg: number;
}

export function WindingAnalysis({
  inputHost, designWireCombination, layerPitchOverridesMm, reduce, gauges, finishedIdMm, resinCoverMm, packingFactor, coreRatePerKg, copperRatePerKg, designCost, coreIdMm, coreOdMm, coreWidthMm, turns, selectedSwg, coreWeightKg,
}: WindingAnalysisProps) {
  const [s, dispatch] = useReducer(reducer, initial);
  const { money, sym } = useCurrency();
  const designWireSignature = JSON.stringify(designWireCombination);
  const pitchSignature = JSON.stringify(layerPitchOverridesMm);

  const setField = useCallback((key: keyof Omit<State, 'wireMap' | 'layerPitchOverridesMm'>, v: string) => {
    dispatch({ type: 'field', key, value: parseFloat(v) || 0 });
  }, []);

  useEffect(() => {
    const wireMap: Record<number, number> = designWireCombination === undefined
      ? { ...s.wireMap }
      : Object.fromEntries(designWireCombination?.length ? designWireCombination.map(w => [w.swg, w.count]) : [[selectedSwg, 1]]);
    if (!Object.values(wireMap).some(v => v > 0)) {
      wireMap[selectedSwg] = 1;
    }
    dispatch({
      type: 'sync',
      patch: {
        layerPitchOverridesMm,
        finishedID: finishedIdMm,
        resinCover: resinCoverMm,
        spacingFactor: 1 / packingFactor,
        ...(coreRatePerKg == null ? {} : { coreRate: coreRatePerKg }),
        ...(copperRatePerKg == null ? {} : { cuRate: copperRatePerKg }),
        coreID: coreIdMm,
        coreOD: coreOdMm,
        coreWidth: coreWidthMm,
        turns,
        wireMap,
      },
    });
  }, [finishedIdMm, resinCoverMm, packingFactor, coreRatePerKg, copperRatePerKg, coreIdMm, coreOdMm, coreWidthMm, turns, selectedSwg, designWireSignature, pitchSignature]);

  const result = useMemo(() => calculate(s, gauges), [s, gauges]);

  const maxLen = result ? Math.max(result.flatWireLength, result.practicalWireLength, 1) : 1;
  const diff = result ? result.practicalWireLength - result.flatWireLength : 0;

  if (!result) return null;

  const comparisonInput = (
          <div className="px-5 pt-4 pb-2">
            <FieldShell label={`Flat Allowance — ${s.flatAllowance}%`}
              hint="The Excel method uses a single flat percentage. Drag to see the effect.">
              <input type="range" min={0} max={40} step={0.5}
                value={s.flatAllowance}
                onChange={e => setField('flatAllowance', e.target.value)}
                className="w-full accent-[var(--brand)] cursor-pointer"
              />
              <div className="mt-0.5 flex justify-between text-[11px] text-[var(--text-3)]">
                <span>0%</span><span>10%</span><span>20%</span><span>30%</span><span>40%</span>
              </div>
            </FieldShell>
          </div>
  );
  const rateInputs = (
          <div className="grid grid-cols-2 gap-4 px-5 py-4">
            <TextField icon={MdOutlineCurrencyRupee} label="Core Rate" unit={`${sym}/kg`} type="number" value={s.coreRate}
              onChange={e => setField('coreRate', e.target.value)} />
            <TextField icon={MdOutlineCurrencyRupee} label="Copper Rate" unit={`${sym}/kg`} type="number" value={s.cuRate}
              onChange={e => setField('cuRate', e.target.value)} />
          </div>

  );
  const wireResults = <>
          {result.copperByGauge.length > 0 && (
            <div className="border-t border-[var(--line)] bg-[var(--surface-2)] px-5 py-3">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-3)]">
                Wire Combination Result
              </p>
              <div className="flex flex-wrap gap-x-8 gap-y-1 text-[13px]">
                <ResultPill label="Total Cu Area" value={fmt(result.totalCuArea, 3) + ' mm²'} />
                <ResultPill label="Cu Surface / Turn" value={fmt(result.cuSurfacePerTurn, 3) + ' mm'} />
              </div>
              <div className="mt-2 flex flex-wrap gap-x-8 gap-y-1 text-[13px]">
                <ResultPill label="After Resin + Insulation ID" value={fmt(result.afterInsulation, 1) + ' mm'} />
                <ResultPill label={`Winding Build (${result.numLayers} layer${result.numLayers > 1 ? 's' : ''}, per side)`} value={fmt(result.windingBuildMm, 2) + ' mm'} />
                <ResultPill label="Possible ID (Req. Core ID)" value={fmt(result.possibleID, 1) + ' mm'}
                  accent={result.windingFits} warn={!result.windingFits} />
              </div>
              {!result.windingFits && (
                <p className="mt-2 text-[12px] font-medium" style={{ color: 'var(--warn)' }}>
                  Required core ID exceeds core OD — winding does not fit. Reduce wire count or use thinner gauge.
                </p>
              )}
              {result.windingFits && (
                <div className="mt-2 flex flex-wrap gap-x-8 gap-y-1 text-[13px]">
                  <ResultPill label="Total Wire Required" value={fmt(result.practicalWireLength, 1) + ' mm'} />
                  <ResultPill label="Bore Fill (last layer)" value={fmt(result.boreFillPct, 1) + ' %'}
                    warn={result.boreFillPct > 95} accent={result.boreFillPct <= 85} />
                </div>
              )}
              <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 border-t border-[var(--line)] pt-2 text-[13px]">
                {result.copperByGauge.map(c => (
                  <ResultPill key={c.swg} label={`${c.swg} SWG × ${c.count}`}
                    value={fmt(c.area * c.count, 3) + ' mm² · ' + fmt(c.weightPractical, 4) + ' kg'} />
                ))}
              </div>
            </div>
          )}
  </>;
  const windingResults = (
          <div className="border-t border-[var(--line)] bg-[var(--surface-2)] px-5 py-3">
            <div className="flex flex-wrap gap-x-8 gap-y-1 text-[13px]">
              <ResultPill label="Layers" value={String(result.layers.length)} />
              <ResultPill label="Turns/Layer" value={String(result.layers[0]?.turns ?? '—')} />
              <ResultPill label="Theoretical MLT" value={fmt(result.mltBase, 1) + ' mm'} />
              <ResultPill label="Practical MLT (avg)" value={fmt(result.mltPractical, 1) + ' mm'} accent />
            </div>
          </div>
  );
  const windingInputs = <>
      {/* ━━━ Wire selection ━━━ */}
      {designWireCombination === undefined && <>
      <motion.div variants={fadeUp(reduce)}>
        <Card eyebrow="Wire combination" title="Wire Selection"
          subtitle="Choose wire gauges and how many wires are wound in parallel for each">
          <div className="px-5 py-3">
            <div className="winding-wire-head mb-2 grid grid-cols-[80px_1fr_72px] gap-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-3)]">
              <span>Gauge</span>
              <span>Diameter</span>
              <span className="text-center">Wires</span>
            </div>
            {gauges.filter(g => g.isAvailable).map(g => (
              <div key={g.swg}
                className="winding-wire-row grid grid-cols-[80px_1fr_72px] items-center gap-2 border-t border-[var(--line)] py-2"
              >
                <span className="text-[13px] font-medium">{g.swg} SWG</span>
                <span className="text-[12px] text-[var(--text-3)] mono">⌀ {g.diaMm.toFixed(3)} mm</span>
                <input
                  type="number" min={0} step={1}
                  value={s.wireMap[g.swg] ?? 0}
                  onChange={e => dispatch({ type: 'wire', swg: g.swg, count: parseInt(e.target.value) || 0 })}
                  className="w-full rounded-[var(--radius-sm)] border border-[var(--line)] bg-[var(--surface-2)] px-2 py-1 text-center text-[13px] font-medium num focus:border-[var(--brand)] focus:outline-none"
                />
              </div>
            ))}
          </div>
          {!inputHost && wireResults}
        </Card>
      </motion.div>

      {/* ━━━ Winding parameters ━━━ */}
      </>}
      <motion.div variants={fadeUp(reduce)}>
        <Card eyebrow="Winding parameters" title="Insulation & Spacing"
          subtitle="Insulation thickness, inter-layer tape and winding tightness">
          <div className="grid grid-cols-4 gap-4 px-5 py-4">
            <TextField icon={MdOutlineLineWeight} label="Insulation" unit="mm" type="number" step="0.01" value={s.insThickness}
              hint="Tape/coating on each wire"
              onChange={e => setField('insThickness', e.target.value)} />
            <TextField icon={MdOutlineLayers} label="Inter-layer Tape" unit="mm" type="number" step="0.01" value={s.layerTape}
              hint="Tape between winding layers"
              onChange={e => setField('layerTape', e.target.value)} />
            <TextField icon={MdOutlineShield} label="Core Insulation" unit="mm" type="number" step="0.1" value={s.coreInsulation}
              hint="Blister cap between winding and steel"
              onChange={e => setField('coreInsulation', e.target.value)} />
            <TextField icon={MdOutlineCable} label="Lead Length" unit="mm" type="number" value={s.leadLength}
              hint="Extra wire at both ends"
              onChange={e => setField('leadLength', e.target.value)} />
            <SelectField icon={MdOutlineDensityMedium} label="Spacing" span
              hint="How tightly the wire is wound"
              value={String(s.spacingFactor)}
              onChange={e => setField('spacingFactor', e.target.value)}>
              <option value={String(1 / packingFactor)}>As design (packing {packingFactor})</option>
              <option value="1.05">Tight (×1.05)</option>
              <option value="1.10">Normal (×1.10)</option>
              <option value="1.20">Loose / Hand (×1.20)</option>
            </SelectField>
          </div>
          {!inputHost && windingResults}
        </Card>
      </motion.div>

    {inputHost && <Card title="Comparison & material rates">{comparisonInput}{rateInputs}</Card>}
  </>;

  return (
    <>
      {/* ━━━ Pre-filled core info ━━━ */}
      <motion.div variants={fadeUp(reduce)}>
        <Card eyebrow="From selected design" title="Core & Turns"
          subtitle="Pre-filled from your selected grade × gauge combination">
          <div className="flex flex-wrap gap-x-8 gap-y-1 px-5 py-3 text-[13px]">
            <ResultPill label="Finished ID" value={fmt(s.finishedID, 1) + ' mm'} />
            <ResultPill label="Core ID" value={fmt(s.coreID, 1) + ' mm'} />
            <ResultPill label="Core OD" value={fmt(s.coreOD, 1) + ' mm'} />
            <ResultPill label="Core Width" value={fmt(s.coreWidth, 1) + ' mm'} />
            <ResultPill label="Turns" value={String(s.turns) + ' T'} accent />
            <ResultPill label="Core Weight" value={fmt(coreWeightKg, 4) + ' kg'} />
          </div>
        </Card>
      </motion.div>

      {inputHost ? createPortal(windingInputs, inputHost) : windingInputs}
      {inputHost && <Card className="winding-construction" title={<>Winding construction results<Hint label="Winding construction results">Wire requirements, radial build and layer geometry.</Hint></>} actions={<span className={`winding-fit-status ${result.windingFits ? 'is-fit' : 'needs-review'}`}>{result.windingFits ? 'Radial build fits' : 'Review radial build'}</span>}>
        <div className="winding-highlights">
          <div><span>Winding layers<Hint label="Winding layers">Number of concentric wire layers wound around the core.<br/><br/>More layers = thicker winding build = smaller bore opening. The layer count is determined by how many turns fit in one layer around the bore circumference — see the step-by-step breakdown below.</Hint></span><strong className="num">{result.layers.length}</strong></div>
          <div><span>Total wire required<Hint label="Total wire required">Total length of wire needed for the secondary winding, including practical additions for lead-out connections and wastage.<br/><br/>Each layer has a different mean turn length (MLT) because outer layers wrap further from the core centre.</Hint></span><strong className="num">{fmt(result.practicalWireLength / 1000, 3)} <small>m</small></strong></div>
          <div><span>Build per side<Hint label="Build per side">Radial thickness of the completed winding on one side of the core — all wire layers plus inter-layer insulation tape.<br/><br/><strong>Formula:</strong> (layers × wire dia) + ((layers − 1) × tape thickness).<br/><br/>This reduces the bore opening from each side, so total bore reduction = 2 × build per side.</Hint></span><strong className="num">{fmt(result.windingBuildMm, 2)} <small>mm</small></strong></div>
        </div>
        <div className="winding-layer-calc">
          <h3>How the number of layers is determined</h3>
          <ol>
            <li>
              <span className="winding-calc-label">Winding diameter (core side)</span>
              <span className="winding-calc-formula">Finished ID + resin cover + 2 × winding build = {fmt(s.finishedID, 1)} + {fmt(s.resinCover, 1)} + 2 × {fmt(result.windingBuildMm, 2)} = <strong>{fmt(result.boreMm, 2)} mm</strong></span>
              <span className="winding-calc-note">Measured on the core side of the winding, with space for {result.spaceLayers} layer{result.spaceLayers !== 1 ? 's' : ''}. One layer of space is tried first; more is added only if the turns do not fit.</span>
            </li>
            <li>
              <span className="winding-calc-label">Bore circumference</span>
              <span className="winding-calc-formula">π × {fmt(result.boreMm, 2)} = <strong>{fmt(result.boreCirc, 2)} mm</strong></span>
              <span className="winding-calc-note">Available length around the bore for placing turns side by side.</span>
            </li>
            <li>
              <span className="winding-calc-label">Copper surface per turn</span>
              <span className="winding-calc-formula">{result.copperByGauge.map(c => `${c.count} × ${fmt(c.dia, 3)}`).join(' + ')} = <strong>{fmt(result.cuSurfacePerTurn, 3)} mm</strong></span>
              <span className="winding-calc-note">Sum of bare wire diameters across all parallel strands in one turn.</span>
            </li>
            <li>
              <span className="winding-calc-label">Turn pitch (with spacing)</span>
              <span className="winding-calc-formula">{fmt(result.cuSurfacePerTurn, 3)} × {fmt(s.spacingFactor, 2)} = <strong>{fmt(result.turnPitch, 3)} mm</strong></span>
              <span className="winding-calc-note">Space each turn occupies, including a {((s.spacingFactor - 1) * 100).toFixed(0)}% gap for winding irregularity.</span>
            </li>
            <li>
              <span className="winding-calc-label">Turns per layer</span>
              <span className="winding-calc-formula">floor({fmt(result.boreCirc, 2)} ÷ {fmt(result.turnPitch, 3)}) = <strong>{result.turnsPerLayer}</strong></span>
              <span className="winding-calc-note">Maximum whole turns that fit in one layer around the bore.</span>
            </li>
            <li>
              <span className="winding-calc-label">Layers needed</span>
              <span className="winding-calc-formula">ceil({result.turns} ÷ {result.turnsPerLayer}) → <strong>{result.numLayers} layer{result.numLayers !== 1 ? 's' : ''}</strong></span>
              <span className="winding-calc-note">{result.numLayers === 1 ? `All ${result.turns} turns fit in a single layer.` : `${result.turns} turns need ${result.numLayers} layers because only ${result.turnsPerLayer} turns fit per layer.`}{result.spaceLayers > result.numLayers ? ` Space for ${result.spaceLayers} layers is reserved: at a smaller diameter the turns do not fit.` : ''}</span>
            </li>
          </ol>
        </div>
        {!result.windingFits && <p className="winding-fit-warning">Required core ID exceeds core OD. Reduce wire count or use a thinner gauge.</p>}
        <div className="winding-result-groups">
          <section><h3>Conductor & turn length</h3><dl>
            <WindingMetric label="Total copper area" value={fmt(result.totalCuArea, 3)} unit="mm²" hint={<>Combined cross-sectional area of all parallel wires in the secondary winding.<br/><br/>More area = lower resistance, but a bulkier winding that takes more bore space.</>} />
            <WindingMetric label="Copper surface per turn" value={fmt(result.cuSurfacePerTurn, 3)} unit="mm" hint={<>Sum of bare wire diameters across all parallel strands in one turn. This is the width one turn occupies when laid side by side.<br/><br/>Used in the layer calculation to determine how many turns fit around the bore.</>} />
            <WindingMetric label="Turns in first layer" value={String(result.layers[0]?.turns ?? '—')} hint={<>How many turns fit in the first (innermost) winding layer.<br/><br/><strong>Formula:</strong> floor(bore circumference ÷ turn pitch).<br/><br/>If total turns exceed this number, additional layers are needed.</>} />
            <WindingMetric label="Theoretical MLT" value={fmt(result.mltBase, 1)} unit="mm" hint={<>Mean Length per Turn — the average path length of one turn based on core dimensions alone.<br/><br/><strong>Formula:</strong> (OD − ID) + 2 × width.<br/><br/>This is the baseline before accounting for winding build-up across layers.</>} />
            <WindingMetric label="Average practical MLT" value={fmt(result.mltPractical, 1)} unit="mm" hint={<>Actual average wire length per turn, accounting for the fact that outer layers wrap further from the core centre.<br/><br/>Used to calculate total wire length and copper weight. The practical MLT is always longer than the theoretical MLT.</>} />
          </dl></section>
          <section><h3>Bore & winding geometry</h3><dl>
            <WindingMetric label="ID after resin + insulation" value={fmt(result.afterInsulation, 1)} unit="mm" hint={<>The inner opening after adding resin cover and core insulation to the finished ID, but <strong>before</strong> the winding.<br/><br/><strong>Formula:</strong> finished ID + resin cover + core insulation.<br/><br/>This is the bore diameter the winding wraps around.</>} />
            <WindingMetric label="Required core ID" value={fmt(result.possibleID, 1)} unit="mm" hint={<>Minimum bare core inner diameter needed so that the finished CT (after winding + insulation) meets the specified finished ID.<br/><br/><strong>Formula:</strong> ID after insulation + 2 × winding build.<br/><br/>The actual core ID from the design must be ≥ this value.</>} />
            <WindingMetric label="Last-layer bore fill" value={fmt(result.boreFillPct, 1)} unit="%" hint={<>Percentage of the innermost winding layer's circumference occupied by wire.<br/><br/><strong>Above 95%</strong> means the layer is nearly full — adding more turns would require a new layer.<br/><br/>A low fill percentage means there is room to add more turns on the same layer if the design changes.</>} />
          </dl>
            <div className="winding-fill-track" role="meter" aria-label="Last-layer bore fill" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, Math.max(0, result.boreFillPct))} aria-valuetext={`${fmt(result.boreFillPct, 1)} percent`}><span style={{width: `${Math.min(100, Math.max(0, result.boreFillPct))}%`, background: result.boreFillPct > 95 ? 'var(--warn)' : 'var(--brand)'}} /></div>
            <p className="winding-fill-note">Circumference occupied by the final winding layer.</p>
          </section>
        </div>
        <div className="winding-wire-breakdown"><h3>Wire combination breakdown</h3><div className="overflow-x-auto"><table><thead><tr><th scope="col">Gauge</th><th scope="col">Parallel wires</th><th scope="col">Copper area</th><th scope="col">Practical weight</th></tr></thead><tbody>{result.copperByGauge.map(c => <tr key={c.swg}><th scope="row"><span className="num">{c.swg}</span> SWG</th><td className="num">{c.count}</td><td className="num">{fmt(c.area * c.count, 3)} mm²</td><td className="num">{fmt(c.weightPractical, 4)} kg</td></tr>)}</tbody></table></div></div>
      </Card>}

      {/* ━━━ Layer breakdown ━━━ */}
      {result.layers.length > 0 && (
        <motion.div variants={fadeUp(reduce)}>
          <Card eyebrow="Layer breakdown" title={<>Layer-by-Layer MLT<Hint label="Layer-by-Layer MLT">Each layer sits further from the core — its MLT is longer.</Hint></>}>
            <div className="overflow-x-auto px-5 py-3">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wide text-[var(--text-3)]">
                    <th className="py-1.5 text-left font-semibold">Layer</th>
                    <th className="py-1.5 text-right font-semibold">Turns</th>
                    <th className="py-1.5 text-right font-semibold">MLT (mm)</th>
                    <th className="py-1.5 text-right font-semibold">Wire Length (mm)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--line)]">
                  {result.layers.map(l => (
                    <tr key={l.layer}>
                      <td className="py-1.5 mono">{l.layer}</td>
                      <td className="py-1.5 text-right mono">{l.turns}</td>
                      <td className="py-1.5 text-right mono">{fmt(l.mlt, 1)}</td>
                      <td className="py-1.5 text-right mono">{l.wire.toFixed(0)}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-[var(--brand)] font-semibold" style={{ color: 'var(--brand)' }}>
                    <td className="py-1.5">Total</td>
                    <td className="py-1.5 text-right mono">{result.turns}</td>
                    <td className="py-1.5 text-right mono">{fmt(result.mltPractical, 1)} avg</td>
                    <td className="py-1.5 text-right mono">{result.practicalWireLength.toFixed(0)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Card>
        </motion.div>
      )}

      {/* ━━━ Flat vs practical comparison ━━━ */}
      <motion.div variants={fadeUp(reduce)}>
        <Card eyebrow="Comparison" title={<>Flat vs Practical Allowance<Hint label="Flat vs Practical Allowance">Compare the selected flat allowance against the practical calculation.</Hint></>}>
          {!inputHost && comparisonInput}

          <div className="divide-y divide-[var(--line)] border-t border-[var(--line)]">
            <Row label="Theoretical MLT (no allowance)" value={fmt(result.mltBase, 1) + ' mm'} />
            <Row label={`Flat ${s.flatAllowance}% MLT`} value={fmt(result.mltFlat, 1) + ' mm'} />
            <Row label="Practical MLT (layer average)" value={fmt(result.mltPractical, 1) + ' mm'} accent />
            <Row label="Actual winding allowance"
              value={<>
                {fmt(result.actualAllowancePct, 1)}%
                <DiffTag diff={result.actualAllowancePct - s.flatAllowance}
                  suffix={`vs flat ${s.flatAllowance}%`} />
              </>} />
          </div>

          <div className="mx-5 my-4 rounded-[var(--radius-md)] bg-[var(--surface-2)] p-3">
            <div className="mb-2 flex justify-between text-[11.5px] text-[var(--text-3)]">
              <span>Total Wire Length</span>
              <span className="mono">
                {diff >= 0 ? '+' : ''}{diff.toFixed(0)} mm
                ({diff >= 0 ? '+' : ''}{(result.flatWireLength > 0 ? (diff / result.flatWireLength * 100) : 0).toFixed(1)}%)
              </span>
            </div>
            <div className="flex flex-col gap-1.5">
              <BarRow label={`Flat ${s.flatAllowance}%`}
                pct={(result.flatWireLength / maxLen) * 100} dim />
              <BarRow label="Practical"
                pct={(result.practicalWireLength / maxLen) * 100} />
            </div>
          </div>

          <div className="divide-y divide-[var(--line)] border-t border-[var(--line)]">
            <Row label="Total Copper (Practical)" value={fmt(result.totalCuPractical, 4) + ' kg'} accent />
            <Row label={`Total Copper (Flat ${s.flatAllowance}%)`} value={fmt(result.totalCuFlat, 4) + ' kg'} />
            <Row label="Difference" value={<>
              {((result.totalCuPractical - result.totalCuFlat) * 1000).toFixed(1)} g
              <DiffTag diff={result.totalCuPractical - result.totalCuFlat}
                suffix={result.totalCuFlat > 0
                  ? ((result.totalCuPractical - result.totalCuFlat) / result.totalCuFlat * 100).toFixed(1) + '%'
                  : '0%'} />
            </>} />
          </div>
        </Card>
      </motion.div>

      {/* ━━━ Cost ━━━ */}
      <motion.div variants={fadeUp(reduce)}>
        <Card eyebrow="Cost check" title={<>Layer-by-layer cost check<Hint label="Layer-by-layer cost check">A cross-check only. The design estimate is the official figure used for saving and quoting.</Hint></>}>
          {!inputHost && rateInputs}
          <div className="divide-y divide-[var(--line)] border-t border-[var(--line)]">
            <Row label="Core Cost" value={money(coreWeightKg * s.coreRate)} />
            <Row label="Copper Cost (layer by layer)" value={money(result.totalCuPractical * s.cuRate)} />
            <Row label="Check total" value={money(coreWeightKg * s.coreRate + result.totalCuPractical * s.cuRate)} />
          </div>
          {designCost != null && <div className="border-t-2 border-[var(--line-strong)]">
            <Row label="Design estimate (official)" value={money(designCost)} accent />
            <Row label="Difference" value={money(coreWeightKg * s.coreRate + result.totalCuPractical * s.cuRate - designCost)} />
            <p className="px-5 pb-3 text-[12px] text-[var(--text-3)]">The check weighs the copper layer by layer; the design estimate uses one average turn length. A small difference is expected. A large one means the rates above were changed from the saved rates ({coreRatePerKg ?? '—'} steel, {copperRatePerKg ?? '—'} copper per kg).</p>
          </div>}
        </Card>
      </motion.div>

      {/* ━━━ Note ━━━ */}
      <motion.div variants={fadeUp(reduce)}>
        <div className="rounded-[var(--radius-md)] bg-[var(--surface-2)] p-4 text-[13px] leading-relaxed text-[var(--text-2)]">
          <strong className="text-[var(--text)]">How it works:</strong> A flat allowance (like 15%)
          assumes every turn of wire has the same path length. In reality, the first layer sits on
          the core surface, the second layer sits on top of the first, and so on — each layer has
          a longer path. This analysis computes the actual turns per layer, the MLT of each layer,
          and sums them to get the true copper requirement. The slider lets you compare this
          practical result against any flat percentage.
        </div>
      </motion.div>
    </>
  );
}

/* ─── Small reusable pieces ─── */

function ResultPill({ label, value, accent, warn }: { label: string; value: string; accent?: boolean; warn?: boolean }) {
  return (
    <span className="inline-flex items-baseline gap-1.5 py-0.5">
      <span className="text-[var(--text-3)]">{label}:</span>
      <span className={`mono font-medium ${warn ? 'text-[var(--warn)]' : accent ? 'text-[var(--brand)]' : ''}`}>{value}</span>
    </span>
  );
}

function Row({ label, value, accent }: { label: string; value: React.ReactNode; accent?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-5 py-2.5 text-[13px]">
      <span className="text-[var(--text-2)]">{label}</span>
      <span className={`mono shrink-0 font-medium ${accent ? 'text-[var(--brand)]' : ''}`}>{value}</span>
    </div>
  );
}

function BarRow({ label, pct, dim }: { label: string; pct: number; dim?: boolean }) {
  return (
    <div className="flex items-center gap-2">
      <span className="w-20 shrink-0 text-[11px] text-[var(--text-3)]">{label}</span>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--surface-3)]">
        <div
          className={`h-full rounded-full transition-all duration-300 ${dim ? 'bg-[var(--text-3)]' : 'bg-[var(--brand)]'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function DiffTag({ diff, suffix }: { diff: number; suffix: string }) {
  const over = diff > 0.001;
  const under = diff < -0.001;
  if (!over && !under) return null;
  return (
    <span className={`ml-2 inline-block rounded-[3px] px-1.5 py-0.5 text-[11px] font-semibold mono
      ${over
        ? 'bg-[rgba(var(--warn-rgb,217,164,65),0.15)] text-[var(--warn)]'
        : 'bg-[rgba(var(--ok-rgb,63,179,127),0.15)] text-[var(--ok)]'
      }`}
    >
      {over ? '+' : ''}{suffix}
    </span>
  );
}
function WindingMetric({ label, value, unit, hint }: { label: string; value: string; unit?: string; hint?: ReactNode }) {
  return <div className="winding-metric"><dt>{label}{hint && <Hint label={label}>{hint}<br/><br/><strong>This design:</strong> {value}{unit && ` ${unit}`}</Hint>}</dt><dd className="num">{value}{unit && <span> {unit}</span>}</dd></div>;
}
