import type { EngineeringSpec, EngineeringReport } from './engineeringTypes.js';
import type { NanoAdvice, NanoCore } from './nano.js';
/**
 * @meltek/engine — types
 *
 * Pure domain types. No I/O, no framework, no implicit reference data.
 * Every function in this package takes its reference data as an argument (§3.2).
 */

export type CtType = 'ring' | 'wound-primary';

export interface WireCombinationEntry {
  swg: number;
  count: number;
}

export interface DesignInputs {
  engineering?: EngineeringSpec | null;
  primaryCurrent: number; // A   — Ip
  secondaryCurrent: number; // A   — Is, 5 or 1
  burdenVA: number; // VA
  accuracyClass: string; // "0.5S" | "0.2S" | "0.5" | ...
  finishedIdMm: number;
  finishedOdMm: number;
  ctType: CtType; // Phase 1: 'ring' only
  /** Optional customer-imposed ceiling on the moulded width. */
  maxWidthMm?: number | null;
  /** When set, the optimizer uses this fixed wire combination instead of iterating gauges. */
  wireCombination?: WireCombinationEntry[] | null;
  /** Per-design layer allowance (wire + air), in mm by SWG. Tape is separate. */
  layerPitchOverridesMm?: Record<string, number> | null;
  /** Per-design packing factor (0 < f <= 1); blank uses the process setting. */
  windingPackingFactor?: number | null;
  /** Per-design flux ceiling: above this curve flux (T) the core is sized at fluxCapT. Blank uses the current band, then the settings. */
  fluxTriggerT?: number | null;
  fluxCapT?: number | null;
}

export interface ProcessSettings {
  resinCoverMm: number; // 3    — UNCONFIRMED §12.2
  lengthFactor: number; // 1.2  — wire crossover allowance
  leadWireMm: number; // 40   — CONFIRMED
  testMarginFactor: number; // 0.95 — CONFIRMED §5.4
  stackingFactor: number; // 0.95
  steelDensity: number; // 7.65 g/cm³
  saturationCapTesla: number; // 0.65 — CONFIRMED the rule exists
  saturationTriggerTesla: number; // 1.0  — UNCONFIRMED §12.3
  frequencyHz: number; // 50
  /** §12.5 — the spreadsheet stops at 3. We converge to tolerance. */
  maxIterations: number; // 20
  convergenceTolerance: number; // 2e-5
  /** §12.7 — fallback rounding step when the stocked slit list is empty. */
  slitStepMm: number; // 5
  /** Allowed excess above the lower slit step, as % of that lower width. Absent in historical snapshots. */
  coreWidthRoundingTolerancePercent?: number;
  /** §12.4 — "+5 above 400 A". Ambiguous instruction; default OFF. */
  plusFiveAbove400A: boolean; // false
  /** Enamel insulation thickness added to wire diameter (total, not per side), mm. */
  wireInsulationMm: number; // 0.15
  /** Interlayer tape/insulation thickness, mm. */
  interLayerTapeMm: number; // 0.1
  /** Packing factor for wire in winding layers (0 < f <= 1). */
  windingPackingFactor: number; // 0.9
  /** Core insulation (blister cap) between winding and steel, mm — diameter quantity. */
  coreInsulationMm: number; // 1
  /** Saturation voltage ÷ working voltage must reach this. Absent in older snapshots, which used 2.5. */
  minSaturationFactor?: number;
  /** Nano / composite core. Absent in older snapshots, which then get no Nano proposal. */
  /** Width : build-up above which a Nano or composite core is proposed. */
  nanoTriggerRatio?: number; // 2
  /** Flux the Nano / composite core is sized at, and the AT/cm Nano takes there (from its B-H curve). */
  nanoWorkingFluxT?: number; // 0.4
  nanoAtPerCm?: number; // 0.0094
  /** Above this Nano share the core is made all Nano instead of composite. */
  nanoFullAbovePercent?: number; // 40
  /** Cover a casing adds on every side of the Nano core, mm. */
  nanoCasingSsMm?: number; // 5
  nanoCasingEpoxyMm?: number; // 3
}

/** Flux ceiling for a primary current range, both ends included. */
export interface FluxBand {
  fromA: number;
  toA: number;
  triggerT: number;
  capT: number;
}

export interface BhPoint {
  /** Flux density, tesla. The shared index. */
  teslaT: number;
  /** Magnetising force, AT/cm. null = grade not characterised at this flux density. */
  hAtCm: number | null;
}

export interface SteelGrade {
  code: string;
  label: string;
  note?: string | null;
  ratePerKg: number | null; // null = UNCONFIRMED (§12.9)
  densityGCm3?: number | null;
  stackingFactor?: number | null;
  isAvailable: boolean;
  curve: BhPoint[]; // ascending by teslaT
}

export interface WireGauge {
  /** null: automatically round insulated diameter up to 1 mm; absent: historical behaviour. */
  layerPitchMm?: number | null;
  swg: number;
  diaMm: number;
  areaSqmm: number;
  ohmPerM20c: number;
  ohmPerM75c: number | null; // §12.10 — data does not exist yet
  gramPerM: number;
  isAvailable: boolean;
}

export interface AccuracyClass {
  code: string;
  percent: number;
  perIS: boolean;
  note: string;
  maxFluxDensityT?: number | null;
}

export interface Die {
  id: string;
  dieNo: string;
  minOdMm: number;
  maxOdMm: number;
  maxWidthMm: number;
  quantity: number;
  location?: string | null;
  isAvailable: boolean;
}

export interface ReferenceData {
  grades: SteelGrade[];
  gauges: WireGauge[];
  classes: AccuracyClass[];
  dies: Die[];
  /** Stocked slit widths in mm. Empty ⇒ fall back to settings.slitStepMm (§12.7). */
  slitWidthsMm: number[];
  copperRatePerKg: number;
  /** Flux ceilings by primary current. Absent in older snapshots. */
  fluxBands?: FluxBand[];
}

/* ─────────────────────────── results ─────────────────────────── */

export type WarningCode =
  | 'FLUX_CEILING_APPLIED'
  | 'WIDTH_SHAPED'
  | 'NANO_SUGGESTED'
  | 'H_BELOW_CURVE'
  | 'H_ABOVE_CURVE'
  | 'CLASS_NOT_PER_IS'
  | 'NO_CONVERGENCE'
  | 'UNCONFIRMED_SETTINGS'
  | 'RATE_MISSING'
  | 'PROVISIONAL_OUTPUTS'
  | 'PLUS_FIVE_APPLIED';

export interface EngineWarning {
  code: WarningCode;
  message: string;
  /** Section of the brief this traces back to, for the UI's "show the working". */
  ref?: string;
}

export type EngineErrorCode =
  | 'GEOMETRY_IMPOSSIBLE'
  | 'UNKNOWN_CLASS'
  | 'UNKNOWN_GRADE'
  | 'UNKNOWN_GAUGE'
  | 'CURVE_EMPTY'
  | 'INVALID_INPUT'
  | 'MISSING_REFERENCE_DATA'
  | 'UNSUPPORTED_CT_TYPE';

export class EngineError extends Error {
  readonly code: EngineErrorCode;
  readonly detail?: Record<string, unknown>;
  constructor(code: EngineErrorCode, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}

/** §12.1 — thrown until the winding reference tables exist. */
export class MissingReferenceData extends EngineError {
  constructor(message: string, detail?: Record<string, unknown>) {
    super('MISSING_REFERENCE_DATA', message, detail);
    this.name = 'MissingReferenceData';
  }
}

export interface Iteration {
  pass: number;
  areaCm2: number;
  widthCm: number;
  perTurnMm: number;
  lengthM: number;
  resistanceOhm: number;
  vDrop: number;
  vIn: number;
  vNext: number;
  delta: number;
}

/** Every substituted value of the 14-step chain, for the detail panel (§11.2). */
export interface CalcStep {
  step: number;
  key: string;
  label: string;
  formula: string;
  substituted: string;
  value: number | string;
  unit: string;
  /** §5.9 — outputs past spreadsheet cell C93 are reconstructions. */
  provisional?: boolean;
  note?: string;
}

export interface Geometry {
  windingLayerPitchMm?: number;
  turns: number;
  allowanceMm: number;
  windingBuildMm: number;
  windingLayers: number;
  turnsPerLayer: number;
  coreIdMm: number;
  coreOdMm: number;
  radialBuildMm: number;
  radialBuildCm: number;
  mmlCm: number;
}

export interface SolveResult {
  engineering?: EngineeringReport;
  inputs: DesignInputs;
  gradeCode: string;
  swg: number;
  /** Present when the solve used a wire combination instead of a single gauge. */
  wireCombination?: WireCombinationEntry[];
  wireCombinationLabel?: string;
  geometry: Geometry;
  burdenVoltage: number;
  classPercent: number;
  atLoss: number;
  h: number;
  bRawT: number;
  bUsedT: number;
  wasCapped: boolean;
  /** Converged values. */
  coreAreaCm2: number;
  coreWidthMm: number;
  wireLengthM: number;
  resistanceOhm: number;
  vDrop: number;
  vTotal: number;
  converged: boolean;
  passes: number;
  iterations: Iteration[];
  /** §5.9 — provisional reconstruction. */
  orderedWidthMm: number;
  finalAreaCm2: number;
  coreVolumeCm3: number;
  coreWeightKg: number;
  copperWeightKg: number;
  coreCost: number | null;
  copperCost: number;
  totalCost: number | null;
  provisional: true;
  /** Present when the core is over the width : build-up limit: the Nano or composite core proposed instead. */
  nano?: NanoAdvice;
  /** Present when this option is itself a Nano or composite core. */
  core?: NanoCore;
  steps: CalcStep[];
  warnings: EngineWarning[];
}

export interface RankedOption extends SolveResult {
  gradeLabel: string;
  dieId: string | null;
  dieNo: string | null;
  isFeasible: boolean;
  infeasibleReasons: string[];
  rank: number | null;
}

export interface OptimiseResult {
  options: RankedOption[];
  warnings: EngineWarning[];
  computedAtMs: number;
}
