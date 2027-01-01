import { resolveLayerPitchMm } from './layerPitch.js';
import { roundToSlitWidth } from './slitWidth.js';
export { roundToSlitWidth } from './slitWidth.js';
import { interpolateB, type InterpolationResult } from './interpolate.js';
import { solveEngineering } from './engineering.js';
import { NANO_CODE, nanoAdvice, nanoCasing, nanoCoreOf, type NanoCore } from './nano.js';
import { computeWindingAllowance, fitLayers, type WindingResult } from './winding.js';
import { positive, validateDesign } from './validate.js';
import {
  EngineError,
  MissingReferenceData,
  type BhPoint,
  type CalcStep,
  type DesignInputs,
  type EngineWarning,
  type Geometry,
  type Iteration,
  type ProcessSettings,
  type ReferenceData,
  type SolveResult,
  type SteelGrade,
  type WireGauge,
  type WireCombinationEntry,
} from './types.js';

const f = (n: number, dp = 4): string => (Number.isFinite(n) ? n.toFixed(dp) : String(n));

export function findGrade(ref: ReferenceData, code: string): SteelGrade {
  const g = ref.grades.find((x) => x.code === code);
  if (!g) throw new EngineError('UNKNOWN_GRADE', `No steel grade "${code}" in the reference data.`, { code });
  return g;
}

export function findGauge(ref: ReferenceData, swg: number): WireGauge {
  const w = ref.gauges.find((x) => x.swg === swg);
  if (!w) throw new EngineError('UNKNOWN_GAUGE', `No SWG ${swg} in the wire gauge table.`, { swg });
  return w;
}

export function findClass(ref: ReferenceData, code: string) {
  const c = ref.classes.find((x) => x.code === code);
  if (!c) throw new EngineError('UNKNOWN_CLASS', `No accuracy class "${code}" in the reference data.`, { code });
  return c;
}

/**
 * Build a virtual WireGauge from a wire combination (multiple SWG wires in parallel).
 * Resistance is parallel (1/Σ(count/R)), weight and area are summed.
 */
export function virtualGaugeFromCombination(
  entries: WireCombinationEntry[],
  ref: ReferenceData,
): { gauge: WireGauge; label: string } {
  const active = entries.filter(e => e.count > 0);
  if (active.length === 0) throw new EngineError('INVALID_INPUT', 'Wire combination has no wires selected.');
  const primarySwg = active[0]!.swg;

  let conductance = 0;
  let gramPerM = 0;
  let areaSqmm = 0;
  let maxDiaMm = 0;
  const parts: string[] = [];

  for (const e of active) {
    const g = findGauge(ref, e.swg);
    positive(g.ohmPerM20c, `SWG ${e.swg} resistance`);
    positive(g.gramPerM, `SWG ${e.swg} mass`);
    conductance += e.count / g.ohmPerM20c;
    gramPerM += e.count * g.gramPerM;
    areaSqmm += e.count * g.areaSqmm;
    maxDiaMm = Math.max(maxDiaMm, g.diaMm);
    parts.push(`${e.count}×${e.swg}`);
  }

  return {
    gauge: {
      swg: primarySwg,
      diaMm: maxDiaMm,
      areaSqmm,
      ohmPerM20c: 1 / conductance,
      ohmPerM75c: null,
      gramPerM,
      isAvailable: true,
    },
    label: parts.join(' + '),
  };
}

/** Format a wire combination label for display. */
export function wireCombinationLabel(entries: WireCombinationEntry[]): string {
  return entries.filter(e => e.count > 0).map(e => `${e.count}×${e.swg}`).join(' + ');
}

/** Resin cover depends on the number of secondary turns (from the PDF spec, page 14). */
export function resinCoverForTurns(turns: number, defaultMm: number): number {
  if (turns <= 100) return 4;
  if (turns <= 200) return 6;
  return Math.max(defaultMm, 6);
}

/**
 * Compute the winding build using wire geometry.
 * Returns null when the packing factor is not set (0 or invalid).
 *
 * The winding's inner surface is at finishedIdMm + resinCover. The layer circumference
 * is measured on its core side (see fitLayers). Core insulation sits between the
 * winding and the steel, so it does not affect that circumference.
 */
export function computeWindingBuild(
  turns: number,
  gauge: WireGauge,
  finishedIdMm: number,
  resinCover: number,
  settings: ProcessSettings,
  combo?: { entries: WireCombinationEntry[]; ref: ReferenceData },
  layerPitchOverridesMm?: Record<string, number> | null,
): WindingResult | null {
  const packingFactor = (settings.windingPackingFactor > 0 && settings.windingPackingFactor <= 1)
    ? settings.windingPackingFactor : 0.95;
  const boreIdMm = finishedIdMm + resinCover;
  const roundedTurns = Math.round(turns);
  const active = combo?.entries.filter(e => e.count > 0);
  if (active && active.length > 0) {
    let bareBundleWidthMm = 0;
    let maxInsulatedDiaMm = 0;
    let configuredPitch = false;
    for (const e of active) {
      const g = findGauge(combo!.ref, e.swg);
      const insulatedDia = g.diaMm + settings.wireInsulationMm;
      bareBundleWidthMm += e.count * g.diaMm;
      const layerPitch = resolveLayerPitchMm(g, insulatedDia, layerPitchOverridesMm);
      configuredPitch ||= layerPitch !== undefined;
      maxInsulatedDiaMm = Math.max(maxInsulatedDiaMm, layerPitch ?? insulatedDia);
    }
    const pitch = bareBundleWidthMm / packingFactor;
    const buildFor = (n: number) => n * maxInsulatedDiaMm + (n - 1) * settings.interLayerTapeMm;
    const fit = fitLayers(roundedTurns, boreIdMm, pitch, buildFor);
    if (!fit) {
      if (configuredPitch) throw new EngineError('GEOMETRY_IMPOSSIBLE', 'The wire combination does not fit around the winding bore.');
      return null;
    }
    const windingBuildMm = buildFor(fit.spaceLayers);
    return { ...(configuredPitch ? {layerPitchMm:maxInsulatedDiaMm} : {}), ...fit, windingBuildMm, allowanceMm: windingBuildMm };
  }
  const insulatedDiaMm = gauge.diaMm + settings.wireInsulationMm;
  const layerPitch = resolveLayerPitchMm(gauge, insulatedDiaMm, layerPitchOverridesMm);
  try {
    return computeWindingAllowance(
      { ...(layerPitch === undefined ? {} : {layerPitchMm:layerPitch}), turns: roundedTurns, swg: gauge.swg, wireDiaMm: insulatedDiaMm, bareDiaMm: gauge.diaMm, parallelStrands: 1, boreIdMm },
      { layerStackingFactorBySwg: { [gauge.swg]: packingFactor }, interlayerThicknessMm: settings.interLayerTapeMm, minEpoxyThicknessMm: 0 },
    );
  } catch (error) {
    if (layerPitch !== undefined) throw error;
    return null;
  }
}

/**
 * Steps 1-2 - turns and core geometry (§5.2).
 *
 * The allowance is the total for BOTH sides and is therefore added ONCE to the
 * diameter, not once per side. A 12 mm allowance leaves 6 mm of radial space each
 * side. Confirmed by the client - do not change this.
 */
export function computeGeometry(inputs: DesignInputs, settings: ProcessSettings, overrideAllowanceMm?: number): Geometry {
  validateDesign(inputs, settings);
  if (!(inputs.primaryCurrent > 0)) {
    throw new EngineError('INVALID_INPUT', 'Primary current must be greater than zero.');
  }
  if (!(inputs.secondaryCurrent > 0)) {
    throw new EngineError('INVALID_INPUT', 'Secondary current must be greater than zero.');
  }

  let turns = inputs.primaryCurrent / inputs.secondaryCurrent;

  // §12.4 - "+5 above 400 A". The client's instruction "please do not consider this"
  // is ambiguous between "leave it alone" and "drop it", and the position at which the
  // +5 is applied was never stated. Interpreted here as five extra secondary turns.
  // Default OFF: the 0.65 T ceiling already serves this purpose and stacking both would
  // quietly oversize every core above 400 A.
  // TODO(client §12.4): confirm whether this margin exists and where it applies.
  if (settings.plusFiveAbove400A && inputs.primaryCurrent > 400) turns += 5;

  const resinCover = resinCoverForTurns(turns, settings.resinCoverMm);
  const allowanceMm = overrideAllowanceMm ?? (resinCover + settings.coreInsulationMm);
  const coreIdMm = inputs.finishedIdMm + allowanceMm;
  const coreOdMm = inputs.finishedOdMm - allowanceMm;

  if (coreOdMm <= coreIdMm) {
    throw new EngineError(
      'GEOMETRY_IMPOSSIBLE',
      `Core OD ${f(coreOdMm, 1)} mm is smaller than core ID ${f(coreIdMm, 1)} mm. Reduce the allowance or increase the finished OD.`,
      { coreIdMm, coreOdMm, allowanceMm },
    );
  }

  const radialBuildMm = (coreOdMm - coreIdMm) / 2;

  return {
    turns,
    allowanceMm,
    windingBuildMm: 0,
    windingLayers: 0,
    turnsPerLayer: 0,
    coreIdMm,
    coreOdMm,
    radialBuildMm,
    radialBuildCm: radialBuildMm / 10,
    // §5.5 - Math.PI, not the spreadsheet's transposed 3.1426.
    mmlCm: (Math.PI * ((coreIdMm + coreOdMm) / 2)) / 10,
  };
}

/** The transformer constant, 4.44 x f x 1e-4. At 50 Hz this is 0.0222 (§5.7). */
export function transformerConstant(frequencyHz: number): number {
  return 4.44 * frequencyHz * 1e-4;
}


/** The minimum older snapshots were calculated with, before it became a setting. */
export const MIN_SATURATION_FACTOR = 2.5;
export const minSaturationFactorOf = (settings: Pick<ProcessSettings, 'minSaturationFactor'>) => settings.minSaturationFactor ?? MIN_SATURATION_FACTOR;

/** Flux ceiling for a design: its own values first, then the band covering its primary current, then the settings. */
export function fluxCeilingFor(inputs: Pick<DesignInputs, 'primaryCurrent' | 'fluxTriggerT' | 'fluxCapT'>, ref: Pick<ReferenceData, 'fluxBands'>, settings: Pick<ProcessSettings, 'saturationTriggerTesla' | 'saturationCapTesla'>) {
  const band = (ref.fluxBands ?? []).find(b => inputs.primaryCurrent >= b.fromA && inputs.primaryCurrent <= b.toA);
  return {
    triggerT: inputs.fluxTriggerT ?? band?.triggerT ?? settings.saturationTriggerTesla,
    capT: inputs.fluxCapT ?? band?.capT ?? settings.saturationCapTesla,
    source: inputs.fluxTriggerT != null || inputs.fluxCapT != null ? 'design' as const : band ? 'band' as const : 'settings' as const,
    band: band ?? null,
  };
}

/** shortcut: saturation flux is the highest flux on the grade's own B–H curve, add a per-grade field if mills quote a different figure. */
export function saturationFluxOf(curve: readonly BhPoint[]): number {
  return Math.max(0, ...curve.filter(point => point.hAtCm !== null).map(point => point.teslaT));
}

export interface SolveOptions {
  /** Attach the full substituted chain. On by default. */
  withSteps?: boolean;
}

/**
 * The calculation engine (§5). Pure: no I/O, no implicit reference data.
 */
export function solve(
  inputs: DesignInputs,
  ref: ReferenceData,
  settings: ProcessSettings,
  gradeCode: string,
  swg: number,
  options: SolveOptions = {},
): SolveResult {
  if (inputs.engineering) return solveEngineering(inputs, ref, settings, gradeCode, swg);
  // Everything below reads the ceiling from settings, so the design/band values are put there once.
  const ceiling = fluxCeilingFor(inputs, ref, settings);
  if (!(ceiling.capT > 0) || ceiling.capT > ceiling.triggerT) throw new EngineError('INVALID_INPUT', 'The flux used once triggered must be above zero and no higher than the trigger.');
  settings = { ...settings, saturationTriggerTesla: ceiling.triggerT, saturationCapTesla: ceiling.capT };
  if (inputs.ctType !== 'ring') {
    throw new EngineError('UNSUPPORTED_CT_TYPE', 'Only ring type CTs can be calculated at present. Wound primary is not yet supported.');
  }

  if (['5P','10P','PS','PX'].includes(inputs.accuracyClass)) throw new EngineError('INVALID_INPUT', 'Protection and PS classes require engineering mode.');
  // A Nano core is sized by the works rule, not from a B-H curve. `grade` is then its CRGO part, or Nano itself when all Nano.
  const nanoOf = nanoCoreOf(gradeCode);
  if (nanoOf?.crgoCode && nanoCoreOf(nanoOf.crgoCode)) throw new EngineError('UNKNOWN_GRADE', `"${gradeCode}" is not a composite of Nano and a CRGO grade.`);
  const nanoGrade = nanoOf ? findGrade(ref, NANO_CODE) : null;
  const grade = findGrade(ref, nanoOf?.crgoCode ?? gradeCode);
  const parts = nanoGrade && nanoGrade !== grade ? [nanoGrade, grade] : [grade];

  const combo = inputs.wireCombination?.filter(e => e.count > 0);
  const isCombo = combo && combo.length > 0;
  const { gauge: resolvedGauge, label: comboLabel } = isCombo
    ? virtualGaugeFromCombination(combo, ref)
    : { gauge: findGauge(ref, swg), label: '' };
  const gauge = resolvedGauge;

  const klass = findClass(ref, inputs.accuracyClass);
  if (!isCombo) {
    positive(gauge.ohmPerM20c, 'Wire resistance');
    positive(gauge.gramPerM, 'Wire mass');
  }
  positive(klass.percent, 'Class error budget');
  positive(ref.copperRatePerKg, 'Copper rate', true);
  for (const part of parts) {
    if (part.ratePerKg !== null) positive(part.ratePerKg, 'Steel rate', true);
    positive(part.densityGCm3 ?? settings.steelDensity, 'Steel density');
    positive(part.stackingFactor ?? settings.stackingFactor, 'Stacking factor');
    if ((part.stackingFactor ?? settings.stackingFactor) > 1) throw new EngineError('INVALID_INPUT', 'Stacking factor cannot exceed 1.');
  }
  const warnings: EngineWarning[] = [];

  /* Steps 1-2: compute turns first, then SWG-specific winding build */
  const prelimTurns = inputs.primaryCurrent / inputs.secondaryCurrent
    + (settings.plusFiveAbove400A && inputs.primaryCurrent > 400 ? 5 : 0);
  const resinCover = resinCoverForTurns(prelimTurns, settings.resinCoverMm);
  const windingBuild = computeWindingBuild(
    prelimTurns, gauge, inputs.finishedIdMm, resinCover,
    inputs.windingPackingFactor == null ? settings : { ...settings, windingPackingFactor: inputs.windingPackingFactor },
    isCombo ? { entries: combo!, ref } : undefined,
    inputs.layerPitchOverridesMm,
  );
  const allowanceMm = windingBuild
    ? resinCover + settings.coreInsulationMm + 2 * windingBuild.windingBuildMm
    : resinCover + settings.coreInsulationMm;

  const geometry = computeGeometry(inputs, settings, allowanceMm);
  if (windingBuild) {
    if (windingBuild.layerPitchMm !== undefined) geometry.windingLayerPitchMm = windingBuild.layerPitchMm;
    geometry.windingBuildMm = windingBuild.windingBuildMm;
    geometry.windingLayers = windingBuild.layers;
    geometry.turnsPerLayer = windingBuild.turnsPerLayer;
  }
  const N = geometry.turns;

  /* Step 3 - burden voltage */
  const burdenVoltage = inputs.burdenVA / inputs.secondaryCurrent;

  /* Step 4 - AT loss, the error budget */
  const atLoss = (inputs.primaryCurrent * klass.percent * 2) / 100;
  if (!klass.perIS) {
    warnings.push({
      code: 'CLASS_NOT_PER_IS',
      message: `Class ${klass.code} is designed to an in-house error budget of +/-${klass.percent}%. IS does not publish an ampere-turn figure for this class.`,
      ref: 'Accuracy',
    });
  }

  /* Steps 5-6 - magnetic path and magnetising force. H is NOT truncated. */
  const h = atLoss / geometry.mmlCm;

  /* Step 7 - flux density with the saturation ceiling, applied to EVERY grade */
  let interp: InterpolationResult | null = null;
  let nanoRule: Pick<NanoCore, 'kind' | 'percent' | 'fullAbovePercent' | 'fluxT' | 'nanoAtPerCm'> | null = null;
  if (nanoOf) {
    const { nanoWorkingFluxT: fluxT, nanoAtPerCm, nanoFullAbovePercent: fullAbovePercent } = settings;
    if (fluxT === undefined || nanoAtPerCm === undefined || fullAbovePercent === undefined) throw new MissingReferenceData('The Nano settings are not on record. Set them under Reference data.');
    positive(fluxT, 'Nano working flux');
    positive(nanoAtPerCm, 'Nano AT/cm');
    const percent = Math.min(100, (nanoAtPerCm * 100) / h);
    const kind = percent > fullAbovePercent ? 'nano' : 'composite';
    if (kind === 'nano' && nanoOf.crgoCode) throw new EngineError('INVALID_INPUT', `Nano share is ${f(percent, 1)}%, above the ${fullAbovePercent}% cut-off, so this core is made 100% Nano, not composite.`);
    if (kind === 'composite' && !nanoOf.crgoCode) throw new EngineError('INVALID_INPUT', `Nano share is ${f(percent, 1)}%, within the ${fullAbovePercent}% cut-off, so this core is made composite (Nano + CRGO), not 100% Nano.`);
    nanoRule = { kind, percent, fullAbovePercent, fluxT, nanoAtPerCm };
  } else {
    interp = interpolateB(grade.curve, h);
    warnings.push(...interp.warnings);
  }
  const bRawT = nanoRule ? nanoRule.fluxT : interp!.bRawT;
  const wasCapped = !nanoRule && bRawT > settings.saturationTriggerTesla;
  const bUsedT = wasCapped ? settings.saturationCapTesla : bRawT;
  if (wasCapped) {
    warnings.push({
      code: 'FLUX_CEILING_APPLIED',
      message: `Flux ceiling applied. The ${grade.label} curve reaches ${f(bRawT, 4)} T here, above the ${settings.saturationTriggerTesla} T limit, so the core is sized at ${settings.saturationCapTesla} T. This makes the core wider than the curve alone suggests.`,
      ref: 'Core sizing',
    });
  }

  /* Steps 8-12 - the convergence loop */
  const k = transformerConstant(settings.frequencyHz);
  // Sizes the core on the unrounded core ID and OD at a given flux; also used to size a Nano core at its own flux.
  const idOdMm = geometry.coreOdMm - geometry.coreIdMm;
  const buildCm = geometry.radialBuildCm;
  const sizeAt = (fluxT: number) => {
    const denominator = k * N * fluxT;
    if (!(denominator > 0)) {
      throw new EngineError('INVALID_INPUT', 'Flux density resolved to zero - the core area cannot be computed.');
    }

    const iterations: Iteration[] = [];
    let V = burdenVoltage;
    let areaCm2 = 0;
    let widthCm = 0;
    let lengthM = 0;
    let resistanceOhm = 0;
    let vDrop = 0;
    let converged = false;

    for (let pass = 1; pass <= settings.maxIterations; pass++) {
      areaCm2 = V / denominator;
      widthCm = areaCm2 / buildCm;
      const perTurnMm = (idOdMm + 2 * widthCm * 10) * settings.lengthFactor;
      lengthM = (perTurnMm * N + settings.leadWireMm) / 1000;
      resistanceOhm = lengthM * gauge.ohmPerM20c;
      vDrop = inputs.secondaryCurrent * resistanceOhm;
      const vNext = burdenVoltage + vDrop;
      const delta = Math.abs(vNext - V);

      iterations.push({ pass, areaCm2, widthCm, perTurnMm, lengthM, resistanceOhm, vDrop, vIn: V, vNext, delta });

      if (delta < settings.convergenceTolerance) { converged = true; V = vNext; break; }
      V = vNext;
    }
    return { denominator, iterations, V, areaCm2, widthCm, lengthM, resistanceOhm, vDrop, converged };
  };
  const { denominator, iterations, V, areaCm2, widthCm, lengthM, resistanceOhm, vDrop, converged } = sizeAt(bUsedT);

  if (!converged) {
    warnings.push({
      code: 'NO_CONVERGENCE',
      message: `The core size did not settle within ${settings.maxIterations} passes and is still moving. Raise the iteration limit in Settings, or check the inputs.`,
      ref: 'Core sizing',
    });
  }

  const coreWidthMm = widthCm * 10;

  /* Steps 13-14 - rounding, weight and cost. PROVISIONAL (§5.9). */
  const steppedWidthMm = roundToSlitWidth(coreWidthMm, ref, settings, geometry.radialBuildMm);

  // Shape rule. A design sized at the flux ceiling has flux to spare, so when rounding would go up, the lower
  // step is taken on the same core ID/OD if that brings width : build-up nearer 2 : 1. The smaller area raises
  // the flux; it must stay within the curve value and keep the saturation factor at or above the minimum.
  const lowerStepMm = Math.floor(coreWidthMm / settings.slitStepMm) * settings.slitStepMm;
  const fluxAtLowerStepT = lowerStepMm > 0 ? bUsedT * coreWidthMm / lowerStepMm : Infinity;
  const offTwo = (ratio: number) => Math.abs(ratio - 2);
  const shaped = settings.coreWidthRoundingTolerancePercent !== undefined && wasCapped && steppedWidthMm > coreWidthMm
    && (ref.slitWidthsMm.length === 0 || ref.slitWidthsMm.some(w => Math.abs(w - lowerStepMm) < 1e-8))
    && fluxAtLowerStepT <= Math.min(bRawT, saturationFluxOf(grade.curve) / minSaturationFactorOf(settings))
    && offTwo(lowerStepMm / geometry.radialBuildMm) < offTwo(steppedWidthMm ** 2 / (coreWidthMm * geometry.radialBuildMm));
  const orderedWidthMm = shaped ? lowerStepMm : steppedWidthMm;
  const finalAreaCm2 = shaped ? (lowerStepMm / 10) * geometry.radialBuildCm : areaCm2;
  const finalFluxT = shaped ? fluxAtLowerStepT : bUsedT;
  if (shaped) {
    warnings.push({
      code: 'WIDTH_SHAPED',
      message: `Core width taken as ${lowerStepMm} mm instead of ${steppedWidthMm} mm to keep width : build-up nearer 2 : 1 on the same core ID and OD. The steel area is ${f((1 - lowerStepMm / coreWidthMm) * 100, 1)}% smaller than calculated, so the working flux is ${f(finalFluxT, 4)} T instead of ${f(bUsedT, 4)} T. The saturation factor stays at or above ${minSaturationFactorOf(settings)}.`,
      ref: 'Core sizing',
    });
  }

  // Snapshot the original geometry before OD adjustment for the calc chain.
  const origOdMm = geometry.coreOdMm;
  const origRadialBuildMm = geometry.radialBuildMm;
  const origRadialBuildCm = geometry.radialBuildCm;
  const origMmlCm = geometry.mmlCm;

  // Adjust OD to maintain the converged cross-sectional area after width rounding.
  // ID stays fixed; radial build changes so area = radialBuild × width is preserved.
  const orderedWidthCm = orderedWidthMm / 10;
  const newRadialBuildCm = finalAreaCm2 / orderedWidthCm;
  const newRadialBuildMm = newRadialBuildCm * 10;
  geometry.coreOdMm = geometry.coreIdMm + 2 * newRadialBuildMm;
  geometry.radialBuildMm = newRadialBuildMm;
  geometry.radialBuildCm = newRadialBuildCm;
  geometry.mmlCm = (Math.PI * ((geometry.coreIdMm + geometry.coreOdMm) / 2)) / 10;

  // Too wide for its build-up: propose a Nano or composite core on the same unrounded core ID and OD.
  const nano = nanoRule ? null : nanoAdvice({
    widthMm: orderedWidthMm, radialBuildMm: newRadialBuildMm, allowedAtPerCm: h, coreIdMm: geometry.coreIdMm, coreOdMm: origOdMm,
    areaCm2At: fluxT => sizeAt(fluxT).areaCm2,
  }, settings);
  if (nano) {
    warnings.push({
      code: 'NANO_SUGGESTED',
      message: `Width : build-up is ${f(nano.ratio, 2)} : 1, above the ${nano.limitRatio} : 1 limit, so go with ${nano.kind === 'nano' ? 'a 100% Nano core' : `a composite core: ${f(nano.percent, 1)}% Nano and ${f(100 - nano.percent, 1)}% CRGO`}. Nano share = ${nano.nanoAtPerCm} × 100 ÷ ${f(nano.allowedAtPerCm, 4)} AT/cm = ${f(nano.percent, 1)}%${nano.kind === 'nano' ? `, above the ${nano.fullAbovePercent}% cut-off` : ''}. Sized at ${nano.fluxT} T the core needs ${f(nano.totalAreaCm2, 3)} cm²${nano.kind === 'nano' ? '' : ` (Nano ${f(nano.nanoAreaCm2, 3)} cm², CRGO ${f(nano.crgoAreaCm2, 3)} cm²)`}, ${f(nano.totalWidthMm, 1)} mm wide on the same core ID and OD against ${f(coreWidthMm, 1)} mm for ${grade.label}.${nano.totalWidthMm >= coreWidthMm ? ` That is not narrower: ${grade.label} already works at ${f(bUsedT, 2)} T here, above Nano's ${nano.fluxT} T.` : ''} Weight and cost below are still for the CRGO core.`,
      ref: 'Core material',
    });
  }

  // Cost the winding actually ordered, while retaining converged intermediates.
  const orderedWireLengthM = (((geometry.coreOdMm - geometry.coreIdMm + 2 * orderedWidthMm) * settings.lengthFactor * N) + settings.leadWireMm) / 1000;
  if (![coreWidthMm, orderedWidthMm, orderedWireLengthM].every(Number.isFinite)) throw new EngineError('INVALID_INPUT', 'The winding calculation overflowed. Check the specification and wire resistance.');
  // Volume is area x magnetic path length and nothing else. The spreadsheet multiplies
  // by width a second time; area already contains the width.
  const coreVolumeCm3 = finalAreaCm2 * geometry.mmlCm;
  const weightOf = (part: SteelGrade, volumeCm3: number) => (volumeCm3 * (part.densityGCm3 ?? settings.steelDensity) * (part.stackingFactor ?? settings.stackingFactor)) / 1000;
  const costOf = (part: SteelGrade, kg: number) => (part.ratePerKg === null ? null : kg * part.ratePerKg);
  // The Nano part is its share of the ordered width, taken up to the next whole mm so it is never less than its share.
  const nanoWidthMm = !nanoRule ? 0 : nanoRule.kind === 'nano' ? orderedWidthMm : Math.min(orderedWidthMm, Math.ceil((orderedWidthMm * nanoRule.percent) / 100 - 1e-9));
  const nanoVolumeCm3 = (coreVolumeCm3 * nanoWidthMm) / orderedWidthMm;
  const nanoWeightKg = nanoGrade ? weightOf(nanoGrade, nanoVolumeCm3) : 0;
  const crgoWeightKg = nanoRule?.kind === 'nano' ? 0 : weightOf(grade, coreVolumeCm3 - nanoVolumeCm3);
  const coreWeightKg = nanoWeightKg + crgoWeightKg;
  const copperWeightKg = (orderedWireLengthM * gauge.gramPerM) / 1000;

  const nanoCost = nanoGrade ? costOf(nanoGrade, nanoWeightKg) : 0;
  const crgoCost = nanoRule?.kind === 'nano' ? 0 : costOf(grade, crgoWeightKg);
  const coreCost = nanoCost === null || crgoCost === null ? null : nanoCost + crgoCost;
  const copperCost = copperWeightKg * ref.copperRatePerKg;
  const totalCost = coreCost === null ? null : coreCost + copperCost;

  for (const part of parts.filter(entry => entry.ratePerKg === null)) {
    warnings.push({
      code: 'RATE_MISSING',
      message: `No rate per kg on record for ${part.label}, so this option cannot be costed or ranked. Add one under Reference data.`,
      ref: 'Rates',
    });
  }
  if (nanoGrade && (nanoGrade.densityGCm3 == null || nanoGrade.stackingFactor == null)) {
    warnings.push({
      code: 'UNCONFIRMED_SETTINGS',
      message: `Nano's own density or stacking factor is not on record, so the steel figures (${nanoGrade.densityGCm3 ?? settings.steelDensity} g/cm³, ${nanoGrade.stackingFactor ?? settings.stackingFactor}) are used for its weight and cost. Enter them on the Nano grade under Reference data.`,
      ref: 'Reference data',
    });
  }
  const core: NanoCore | null = nanoRule && {
    ...nanoRule, crgoGradeCode: nanoRule.kind === 'nano' ? null : grade.code, crgoGradeLabel: nanoRule.kind === 'nano' ? null : grade.label,
    nanoWidthMm, crgoWidthMm: orderedWidthMm - nanoWidthMm, nanoWeightKg, crgoWeightKg, nanoCost, crgoCost,
    casing: nanoCasing(geometry.coreIdMm, geometry.coreOdMm, nanoWidthMm, settings),
  };

  warnings.push({
    code: 'PROVISIONAL_OUTPUTS',
    message:
      'Ordered width, core weight, copper weight and costs are estimates from the current rate table. Check them against the works order before quoting.',
    ref: 'Costing',
  });

  if (settings.plusFiveAbove400A && inputs.primaryCurrent > 400) {
    warnings.push({
      code: 'PLUS_FIVE_APPLIED',
      message: 'The extra 5-turn margin above 400 A is switched on. It stacks with the flux ceiling and will make every core above 400 A wider than the calculation alone requires.',
      ref: 'Core sizing',
    });
  }

  const result: SolveResult = {
    inputs,
    gradeCode,
    swg: gauge.swg,
    ...(isCombo ? { wireCombination: combo, wireCombinationLabel: comboLabel } : {}),
    geometry,
    burdenVoltage,
    classPercent: klass.percent,
    atLoss,
    h,
    bRawT,
    bUsedT: finalFluxT,
    wasCapped,
    coreAreaCm2: areaCm2,
    coreWidthMm,
    wireLengthM: lengthM,
    resistanceOhm,
    vDrop,
    vTotal: V,
    converged,
    passes: iterations.length,
    iterations,
    orderedWidthMm,
    finalAreaCm2,
    coreVolumeCm3,
    coreWeightKg,
    copperWeightKg,
    coreCost,
    copperCost,
    totalCost,
    provisional: true,
    ...(nano ? { nano } : {}),
    ...(core ? { core } : {}),
    steps: [],
    warnings,
  };

  if (options.withSteps !== false) {
    result.steps = buildSteps(result, ref, settings, grade, gauge, klass.percent, interp, denominator, k, windingBuild, comboLabel, { origOdMm, origRadialBuildMm, origRadialBuildCm, origMmlCm, sizingFluxT: bUsedT, shaped });
  }
  return result;
}

/** The substituted chain the detail panel renders (§11.2, §16 "show the working"). */
function buildSteps(
  r: SolveResult,
  ref: ReferenceData,
  s: ProcessSettings,
  grade: SteelGrade,
  gauge: WireGauge,
  classPercent: number,
  interp: InterpolationResult | null,
  denominator: number,
  k: number,
  windingBuild: WindingResult | null,
  comboLabel: string,
  orig: { origOdMm: number; origRadialBuildMm: number; origRadialBuildCm: number; origMmlCm: number; sizingFluxT: number; shaped: boolean },
): CalcStep[] {
  const g = r.geometry;
  const i = r.inputs;
  const resinCover = resinCoverForTurns(g.turns, s.resinCoverMm);
  const windingDesc = windingBuild
    ? `${f(resinCover, 1)} + ${f(s.coreInsulationMm, 1)} + 2 × ${f(windingBuild.windingBuildMm, 2)} (${windingBuild.layers} layer${windingBuild.layers > 1 ? 's' : ''}, ${windingBuild.turnsPerLayer} turns/layer)`
    : `${f(resinCover, 1)} + ${f(s.coreInsulationMm, 1)} + 0 (winding build could not be computed)`;
  return [
    { step: 1, key: 'turns', label: 'Secondary turns', formula: 'N = Ip / Is',
      substituted: `${i.primaryCurrent} / ${i.secondaryCurrent}`, value: g.turns, unit: 'turns' },
    { step: 2, key: 'allowance', label: 'Allowance', formula: 'resin cover + core insulation + 2 × winding build',
      substituted: windingDesc, value: g.allowanceMm, unit: 'mm',
      note: `Resin cover ${f(resinCover, 1)} mm for ${Math.round(g.turns)} turns. Core insulation ${f(s.coreInsulationMm, 1)} mm. ${windingBuild ? `Circumference measured on the core side of the winding: ${f(i.finishedIdMm, 1)} + ${f(resinCover, 1)} + 2 × ${f(windingBuild.windingBuildMm, 2)} = ${f(windingBuild.boreMm, 1)} mm (circumference ${f(Math.PI * windingBuild.boreMm, 1)} mm, packing factor ${i.windingPackingFactor ?? s.windingPackingFactor}). ${windingBuild.spaceLayers > windingBuild.layers ? `Space for ${windingBuild.spaceLayers} layers is reserved because the turns do not fit at a smaller diameter; at this diameter they wind in ${windingBuild.layers}. ` : ''}${windingBuild.layers} layer${windingBuild.layers > 1 ? 's' : ''} of ${comboLabel || `SWG ${gauge.swg}`}, layer height ${f(g.windingLayerPitchMm ?? gauge.diaMm + s.wireInsulationMm, 2)} mm.` : 'Winding build could not be computed — wire may not fit through the bore.'}` },
    { step: 3, key: 'coreId', label: 'Core ID', formula: 'finished ID + allowance',
      substituted: `${i.finishedIdMm} + ${f(g.allowanceMm, 3)}`, value: g.coreIdMm, unit: 'mm' },
    { step: 4, key: 'coreOd', label: 'Core OD', formula: 'finished OD - allowance',
      substituted: `${i.finishedOdMm} - ${f(g.allowanceMm, 3)}`, value: orig.origOdMm, unit: 'mm' },
    { step: 5, key: 'radialBuild', label: 'Radial build', formula: '(core OD - core ID) / 2',
      substituted: `(${f(orig.origOdMm, 2)} - ${f(g.coreIdMm, 2)}) / 2`, value: orig.origRadialBuildMm, unit: 'mm' },
    { step: 6, key: 'burdenVoltage', label: 'Burden voltage', formula: 'VA / Is',
      substituted: `${i.burdenVA} / ${i.secondaryCurrent}`, value: r.burdenVoltage, unit: 'V' },
    { step: 7, key: 'atLoss', label: 'AT loss', formula: '(Ip x class% x 2) / 100',
      substituted: `(${i.primaryCurrent} x ${classPercent} x 2) / 100`,
      value: r.atLoss, unit: 'AT',
      note: 'The x2 covers the full error band, minus through plus.' },
    { step: 8, key: 'mml', label: 'Mean magnetic length', formula: 'pi x ((core ID + core OD) / 2) / 10',
      substituted: `pi x ((${f(g.coreIdMm, 2)} + ${f(orig.origOdMm, 2)}) / 2) / 10`, value: orig.origMmlCm, unit: 'cm' },
    { step: 9, key: 'h', label: 'Magnetising force', formula: 'H = AT loss / MML',
      substituted: `${f(r.atLoss, 4)} / ${f(orig.origMmlCm, 4)}`, value: r.h, unit: 'AT/cm',
      note: 'Not truncated before the lookup.' },
    ...(r.core ? [
      { step: 10, key: 'bRaw', label: 'Nano share', formula: 'Nano AT/cm at its working flux x 100 / allowed AT/cm',
        substituted: `${r.core.nanoAtPerCm} x 100 / ${f(r.h, 4)}`, value: r.core.percent, unit: '%',
        note: r.core.kind === 'nano' ? `Above the ${r.core.fullAbovePercent}% cut-off, so the core is 100% Nano.` : `Within the ${r.core.fullAbovePercent}% cut-off, so the core is composite: the rest is ${r.core.crgoGradeLabel}.` },
      { step: 11, key: 'bUsed', label: 'Flux density used', formula: 'Nano working flux, from the process settings',
        substituted: `${r.core.fluxT} T`, value: orig.sizingFluxT, unit: 'T',
        note: 'A Nano or composite core is sized at Nano\'s working flux, not from a B-H curve.' },
    ] : [
    { step: 10, key: 'bRaw', label: 'Flux density from the curve', formula: 'linear interpolation of the B-H curve',
      substituted: interp?.lower && interp.upper
        ? `${interp.lower.teslaT} T @ ${interp.lower.hAtCm} + ${f(interp.fraction, 4)} x (${interp.upper.teslaT} - ${interp.lower.teslaT})`
        : `clamped to the end of the ${grade.label} curve`,
      value: r.bRawT, unit: 'T' },
    { step: 11, key: 'bUsed', label: 'Flux density used', formula: `B > ${s.saturationTriggerTesla} T ? ${s.saturationCapTesla} T : B`,
      substituted: r.wasCapped
        ? `${f(r.bRawT, 4)} > ${s.saturationTriggerTesla} -> ${s.saturationCapTesla}`
        : `${f(r.bRawT, 4)} <= ${s.saturationTriggerTesla} -> uncapped`,
      value: orig.sizingFluxT, unit: 'T',
      note: 'The ceiling applies to every grade. It comes from the design, else the flux band for this primary current, else the process settings.' },
    ]),
    { step: 12, key: 'area', label: 'Core area (converged)', formula: 'A = V / (4.44 x f x 1e-4 x N x B)',
      substituted: `${f(r.vTotal, 5)} / (${f(k, 5)} x ${g.turns} x ${f(orig.sizingFluxT, 4)}) = ${f(r.vTotal, 5)} / ${f(denominator, 6)}`,
      value: r.coreAreaCm2, unit: 'cm2',
      note: `${r.passes} passes; wire drop ${f(r.vDrop, 5)} V on ${f(r.wireLengthM, 3)} m of ${comboLabel || `SWG ${gauge.swg}`}.` },
    { step: 13, key: 'width', label: 'Core width', formula: 'A / radial build',
      substituted: `${f(r.coreAreaCm2, 4)} / ${f(orig.origRadialBuildCm, 4)} cm`, value: r.coreWidthMm, unit: 'mm' },
    { step: 14, key: 'orderedWidth', label: 'Rounded core width', formula: s.coreWidthRoundingTolerancePercent === undefined ? 'nearest stocked slit width to core width' : `round to ${s.slitStepMm} mm steps; allow ${s.coreWidthRoundingTolerancePercent}% above the lower width; a core at the flux ceiling takes the lower step when that is nearer 2 : 1 and the saturation factor stays ≥ ${minSaturationFactorOf(s)}`,
      substituted: s.coreWidthRoundingTolerancePercent !== undefined
        ? `${f(r.coreWidthMm)} mm → ${f(r.orderedWidthMm, 0)} mm; tolerance ${s.coreWidthRoundingTolerancePercent}% of lower step${ref.slitWidthsMm.length ? '; stocked step widths checked' : ''}`
        : ref.slitWidthsMm.length
        ? `stocked widths: ${ref.slitWidthsMm.join(', ')} mm`
        : `no slit widths on record - rounded to nearest ${s.slitStepMm} mm`,
      value: r.orderedWidthMm, unit: 'mm', provisional: true,
      note: orig.shaped
        ? `Lower step taken for a better width : build-up (${f(r.orderedWidthMm / g.radialBuildMm, 2)} : 1). Core ID ${f(g.coreIdMm, 2)} mm and OD ${f(g.coreOdMm, 2)} mm are unchanged. Area becomes ${f(r.finalAreaCm2, 4)} cm², so flux rises from ${f(orig.sizingFluxT, 4)} to ${f(r.bUsedT, 4)} T.`
        : `OD adjusted from ${f(orig.origOdMm, 2)} to ${f(g.coreOdMm, 2)} mm (radial build ${f(orig.origRadialBuildMm, 2)} → ${f(g.radialBuildMm, 2)} mm) to preserve area ${f(r.coreAreaCm2, 4)} cm². Core ID stays ${f(g.coreIdMm, 2)} mm.` },
    r.core
      ? { step: 15, key: 'coreWeight', label: 'Core weight', formula: 'each part: its share of the width x area x MML x its density x its stacking / 1000',
        substituted: `Nano ${f(r.core.nanoWidthMm, 0)} mm = ${f(r.core.nanoWeightKg, 4)} kg${r.core.crgoGradeLabel ? ` + ${r.core.crgoGradeLabel} ${f(r.core.crgoWidthMm, 0)} mm = ${f(r.core.crgoWeightKg, 4)} kg` : ''}`,
        value: r.coreWeightKg, unit: 'kg', provisional: true,
        note: r.core.kind === 'composite' ? `The Nano part is ${f(r.core.percent, 1)}% of the ${f(r.orderedWidthMm, 0)} mm width, taken up to the next whole mm so it is never less than its share.` : 'The whole width is Nano.' }
      : { step: 15, key: 'coreWeight', label: 'Core weight', formula: 'area x MML x density x stacking / 1000',
      substituted: `${f(r.finalAreaCm2, 4)} x ${f(g.mmlCm, 4)} x ${grade.densityGCm3 ?? s.steelDensity} x ${grade.stackingFactor ?? s.stackingFactor} / 1000`,
      value: r.coreWeightKg, unit: 'kg', provisional: true },
    { step: 16, key: 'copperWeight', label: 'Copper weight', formula: 'wire length x g/m / 1000',
      substituted: `${f(r.copperWeightKg * 1000 / gauge.gramPerM, 4)} x ${f(gauge.gramPerM, 2)} / 1000`, value: r.copperWeightKg, unit: 'kg', provisional: true,
      note: comboLabel
        ? `Wire combination ${comboLabel}. Combined ${f(gauge.gramPerM, 2)} g/m. Wire length recomputed at the ordered slit width.`
        : 'Wire length is recomputed at the ordered slit width, including lead and crossover allowances.' },
    { step: 17, key: 'cost', label: 'Material cost', formula: r.core ? 'Nano kg x Nano rate + CRGO kg x its rate + copper kg x copper rate' : 'core kg x grade rate + copper kg x copper rate',
      substituted: r.coreCost === null
        ? 'a core rate is not on record'
        : r.core
        ? `${f(r.core.nanoCost ?? 0, 2)}${r.core.crgoGradeLabel ? ` + ${f(r.core.crgoCost ?? 0, 2)}` : ''} + ${f(r.copperWeightKg, 4)} x ${ref.copperRatePerKg}`
        : `${f(r.coreWeightKg, 4)} x ${grade.ratePerKg} + ${f(r.copperWeightKg, 4)} x ${ref.copperRatePerKg}`,
      value: r.totalCost ?? '-', unit: 'INR', provisional: true },
    ...(r.nano ? nanoSteps(r.nano, i.burdenVA / i.secondaryCurrent, k, g.turns) : []),
  ];
}

/** The Nano / composite proposal, worked step by step. */
function nanoSteps(n: NonNullable<SolveResult['nano']>, burdenVoltage: number, k: number, turns: number): CalcStep[] {
  const all = n.kind === 'nano';
  return [
    { step: 18, key: 'nanoRatio', label: 'Width : build-up', formula: `rounded core width / radial build; above ${n.limitRatio} : 1 a Nano core is proposed`,
      substituted: `${f(n.ratio, 2)} : 1 > ${n.limitRatio} : 1`, value: n.ratio, unit: ': 1', provisional: true },
    { step: 19, key: 'nanoShare', label: 'Nano share', formula: 'Nano AT/cm at its working flux x 100 / allowed AT/cm',
      substituted: `${n.nanoAtPerCm} x 100 / ${f(n.allowedAtPerCm, 4)}`, value: n.percent, unit: '%', provisional: true,
      note: all ? `Above the ${n.fullAbovePercent}% cut-off, so the core is 100% Nano.` : `At or below the ${n.fullAbovePercent}% cut-off, so the core is composite: ${f(n.percent, 1)}% Nano and ${f(100 - n.percent, 1)}% CRGO.` },
    { step: 20, key: 'nanoArea', label: `Total core area at ${n.fluxT} T`, formula: 'A = V / (4.44 x f x 1e-4 x N x B)',
      substituted: `V / (${f(k, 5)} x ${turns} x ${n.fluxT})`, value: n.totalAreaCm2, unit: 'cm2', provisional: true,
      note: `V is the burden voltage ${f(burdenVoltage, 4)} V plus the winding drop, settled the same way as the CRGO core. On the same core ID and OD this is ${f(n.totalWidthMm, 1)} mm wide.` },
    { step: 21, key: 'nanoSplit', label: all ? 'Nano core' : 'Nano part / CRGO part', formula: all ? 'the whole area is Nano' : 'Nano = share x total area; CRGO = the rest',
      substituted: all ? `${f(n.nanoAreaCm2, 4)} cm2, ${f(n.nanoWidthMm, 1)} mm wide` : `Nano ${f(n.nanoAreaCm2, 4)} cm2 (${f(n.nanoWidthMm, 1)} mm) + CRGO ${f(n.crgoAreaCm2, 4)} cm2 (${f(n.crgoWidthMm, 1)} mm)`,
      value: n.nanoWidthMm, unit: 'mm Nano', provisional: true,
      note: 'Widths are as calculated, not rounded to a stocked size. The Nano part must not be less than its share.' },
    ...(n.casing.length ? [{ step: 22, key: 'nanoCasing', label: 'Nano core in its casing', formula: 'casing cover added on every side',
      substituted: n.casing.map(c => `${c.label} (${c.coverMm} mm): ID ${f(c.idMm, 1)} x OD ${f(c.odMm, 1)} x W ${f(c.widthMm, 1)} mm`).join('; '),
      value: n.casing[0]!.widthMm, unit: 'mm wide', provisional: true }] : []),
  ];
}
