import { EngineError, MissingReferenceData, type EngineWarning, type ProcessSettings, type SteelGrade } from './types.js';
import { positive } from './validate.js';

/** A Nano or composite (Nano + CRGO) core proposed for a CRGO core that came out too wide for its build-up. */
export interface NanoAdvice {
  /** Width : build-up of the CRGO core, and the limit it went over. */
  ratio: number;
  limitRatio: number;
  /** Allowed AT/cm (AT loss ÷ mean magnetic length) and what Nano takes at its working flux. */
  allowedAtPerCm: number;
  nanoAtPerCm: number;
  fluxT: number;
  /** Share of the core Nano has to carry by the works rule, before the all-Nano cut-off is applied. */
  percent: number;
  fullAbovePercent: number;
  kind: 'composite' | 'nano';
  totalAreaCm2: number;
  nanoAreaCm2: number;
  crgoAreaCm2: number;
  totalWidthMm: number;
  nanoWidthMm: number;
  crgoWidthMm: number;
  /** The Nano part inside its casing: the cover is added on every side. */
  casing: { label: string; coverMm: number; idMm: number; odMm: number; widthMm: number }[];
}

/** The Nano grade's code in the reference data. As a core it is all Nano; `NANO+M-4` is a composite of Nano and that CRGO grade. */
export const NANO_CODE = 'NANO';
export const compositeCode = (crgoCode: string) => `${NANO_CODE}+${crgoCode}`;
/** Null for a plain grade; otherwise the CRGO grade beside the Nano, or null when the core is all Nano. */
export const nanoCoreOf = (gradeCode: string): { crgoCode: string | null } | null =>
  gradeCode === NANO_CODE ? { crgoCode: null } : gradeCode.startsWith(`${NANO_CODE}+`) ? { crgoCode: gradeCode.slice(NANO_CODE.length + 1) } : null;

/** A calculated Nano or composite core: what each part is, weighs and costs. */
export interface NanoCore {
  kind: 'composite' | 'nano';
  /** Share Nano has to carry by the works rule; its width is that share of the ordered width, taken up to a whole mm. */
  percent: number;
  fullAbovePercent: number;
  fluxT: number;
  nanoAtPerCm: number;
  crgoGradeCode: string | null;
  crgoGradeLabel: string | null;
  nanoWidthMm: number;
  crgoWidthMm: number;
  nanoWeightKg: number;
  crgoWeightKg: number;
  nanoCost: number | null;
  crgoCost: number | null;
  /** The Nano part inside its casing, on the final core ID and OD. */
  casing: NanoAdvice['casing'];
}

/** The Nano part inside its casing: the cover is added on every side. */
export function nanoCasing(idMm: number, odMm: number, nanoWidthMm: number, settings: Pick<ProcessSettings, 'nanoCasingSsMm' | 'nanoCasingEpoxyMm'>): NanoAdvice['casing'] {
  const cased = (label: string, coverMm: number | undefined) => (coverMm === undefined ? [] : [{
    label, coverMm, idMm: idMm - 2 * coverMm, odMm: odMm + 2 * coverMm, widthMm: nanoWidthMm + 2 * coverMm,
  }]);
  return [...cased('SS casing', settings.nanoCasingSsMm), ...cased('Epoxy / PVC casing', settings.nanoCasingEpoxyMm)];
}

/**
 * The works rule for Nano: Nano carries (its AT/cm at the working flux × 100 ÷ allowed AT/cm) percent of the core,
 * the whole core is sized at Nano's working flux, and above the cut-off the core is all Nano.
 * Null when the core is within the width : build-up limit or the Nano settings are not on record (older snapshots).
 */
export function nanoAdvice(
  core: { widthMm: number; radialBuildMm: number; allowedAtPerCm: number; coreIdMm: number; coreOdMm: number; areaCm2At: (fluxT: number, nanoShare: number) => number },
  settings: Pick<ProcessSettings, 'nanoTriggerRatio' | 'nanoWorkingFluxT' | 'nanoAtPerCm' | 'nanoFullAbovePercent' | 'nanoCasingSsMm' | 'nanoCasingEpoxyMm'>,
): NanoAdvice | null {
  const { nanoTriggerRatio: limitRatio, nanoWorkingFluxT: fluxT, nanoAtPerCm, nanoFullAbovePercent: fullAbovePercent } = settings;
  if (limitRatio === undefined || fluxT === undefined || nanoAtPerCm === undefined || fullAbovePercent === undefined) return null;
  if (!(limitRatio > 0 && fluxT > 0 && nanoAtPerCm > 0 && core.allowedAtPerCm > 0 && core.radialBuildMm > 0)) return null;
  const ratio = core.widthMm / core.radialBuildMm;
  // Compared as shown on screen (two decimals), so a core at exactly the limit is not pushed over by rounding noise.
  if (!(Math.round(ratio * 100) / 100 > limitRatio)) return null;

  const percent = Math.min(100, (nanoAtPerCm * 100) / core.allowedAtPerCm);
  const kind = percent > fullAbovePercent ? 'nano' : 'composite';
  const share = kind === 'nano' ? 1 : percent / 100;
  const totalAreaCm2 = core.areaCm2At(fluxT, share);
  // Both parts sit side by side on the same core ID and OD, so area splits as width does.
  const totalWidthMm = (totalAreaCm2 / ((core.coreOdMm - core.coreIdMm) / 20)) * 10;
  const nanoWidthMm = totalWidthMm * share;
  return {
    ratio, limitRatio, allowedAtPerCm: core.allowedAtPerCm, nanoAtPerCm, fluxT, percent, fullAbovePercent, kind,
    totalAreaCm2, nanoAreaCm2: totalAreaCm2 * share, crgoAreaCm2: totalAreaCm2 * (1 - share),
    totalWidthMm, nanoWidthMm, crgoWidthMm: totalWidthMm - nanoWidthMm,
    casing: nanoCasing(core.coreIdMm, core.coreOdMm, nanoWidthMm, settings),
  };
}

const f = (value: number, dp: number) => value.toFixed(dp);
export type NanoRule = Pick<NanoCore, 'kind' | 'percent' | 'fullAbovePercent' | 'fluxT' | 'nanoAtPerCm'>;

/** The works rule for a core picked as Nano or composite. Refuses the one of the two that the cut-off rules out. */
export function nanoRuleFor(crgoCode: string | null, allowedAtPerCm: number, settings: Pick<ProcessSettings, 'nanoWorkingFluxT' | 'nanoAtPerCm' | 'nanoFullAbovePercent'>): NanoRule {
  const { nanoWorkingFluxT: fluxT, nanoAtPerCm, nanoFullAbovePercent: fullAbovePercent } = settings;
  if (fluxT === undefined || nanoAtPerCm === undefined || fullAbovePercent === undefined) throw new MissingReferenceData('The Nano settings are not on record. Set them under Reference data.');
  positive(fluxT, 'Nano working flux');
  positive(nanoAtPerCm, 'Nano AT/cm');
  const percent = Math.min(100, (nanoAtPerCm * 100) / allowedAtPerCm);
  const kind = percent > fullAbovePercent ? 'nano' : 'composite';
  if (kind === 'nano' && crgoCode) throw new EngineError('INVALID_INPUT', `Nano share is ${f(percent, 1)}%, above the ${fullAbovePercent}% cut-off, so this core is made 100% Nano, not composite.`);
  if (kind === 'composite' && !crgoCode) throw new EngineError('INVALID_INPUT', `Nano share is ${f(percent, 1)}%, within the ${fullAbovePercent}% cut-off, so this core is made composite (Nano + CRGO), not 100% Nano.`);
  return { kind, percent, fullAbovePercent, fluxT, nanoAtPerCm };
}

/** The Nano part is its share of the ordered width, taken up to the next whole mm so it is never less than its share. */
export const nanoWidthOf = (rule: NanoRule, orderedWidthMm: number) =>
  rule.kind === 'nano' ? orderedWidthMm : Math.min(orderedWidthMm, Math.ceil((orderedWidthMm * rule.percent) / 100 - 1e-9));

/** Splits a finished core into its parts, each weighed and costed at its own figures. `crgo` is ignored when the core is all Nano. */
export function buildNanoCore(
  rule: NanoRule, nano: SteelGrade, crgo: SteelGrade,
  core: { orderedWidthMm: number; volumeCm3: number; idMm: number; odMm: number; costFactor?: number },
  settings: ProcessSettings,
): NanoCore {
  const all = rule.kind === 'nano';
  const nanoWidthMm = nanoWidthOf(rule, core.orderedWidthMm);
  const weightOf = (part: SteelGrade, widthMm: number) => (core.volumeCm3 * widthMm / core.orderedWidthMm * (part.densityGCm3 ?? settings.steelDensity) * (part.stackingFactor ?? settings.stackingFactor)) / 1000;
  const costOf = (part: SteelGrade, kg: number) => (part.ratePerKg === null ? null : kg * part.ratePerKg * (core.costFactor ?? 1));
  const nanoWeightKg = weightOf(nano, nanoWidthMm);
  const crgoWeightKg = all ? 0 : weightOf(crgo, core.orderedWidthMm - nanoWidthMm);
  return {
    ...rule, crgoGradeCode: all ? null : crgo.code, crgoGradeLabel: all ? null : crgo.label,
    nanoWidthMm, crgoWidthMm: core.orderedWidthMm - nanoWidthMm, nanoWeightKg, crgoWeightKg,
    nanoCost: costOf(nano, nanoWeightKg), crgoCost: all ? 0 : costOf(crgo, crgoWeightKg),
    casing: nanoCasing(core.idMm, core.odMm, nanoWidthMm, settings),
  };
}

export function nanoSuggestion(nano: NanoAdvice, crgo: { label: string; widthMm: number; fluxT: number }): EngineWarning {
  return {
    code: 'NANO_SUGGESTED',
    message: `Width : build-up is ${f(nano.ratio, 2)} : 1, above the ${nano.limitRatio} : 1 limit, so go with ${nano.kind === 'nano' ? 'a 100% Nano core' : `a composite core: ${f(nano.percent, 1)}% Nano and ${f(100 - nano.percent, 1)}% CRGO`}. Nano share = ${nano.nanoAtPerCm} × 100 ÷ ${f(nano.allowedAtPerCm, 4)} AT/cm = ${f(nano.percent, 1)}%${nano.kind === 'nano' ? `, above the ${nano.fullAbovePercent}% cut-off` : ''}. Sized at ${nano.fluxT} T the core needs ${f(nano.totalAreaCm2, 3)} cm²${nano.kind === 'nano' ? '' : ` (Nano ${f(nano.nanoAreaCm2, 3)} cm², CRGO ${f(nano.crgoAreaCm2, 3)} cm²)`}, ${f(nano.totalWidthMm, 1)} mm wide on the same core ID and OD against ${f(crgo.widthMm, 1)} mm for ${crgo.label}.${nano.totalWidthMm >= crgo.widthMm ? ` That is not narrower: ${crgo.label} already works at ${f(crgo.fluxT, 2)} T here, above Nano's ${nano.fluxT} T.` : ''} Weight and cost below are still for the CRGO core.`,
    ref: 'Core material',
  };
}

/** Said when Nano is weighed with the steel figures because its own are not on record. */
export const nanoFiguresMissing = (nano: SteelGrade, settings: ProcessSettings): EngineWarning[] =>
  nano.densityGCm3 != null && nano.stackingFactor != null ? [] : [{
    code: 'UNCONFIRMED_SETTINGS',
    message: `Nano's own density or stacking factor is not on record, so the steel figures (${nano.densityGCm3 ?? settings.steelDensity} g/cm³, ${nano.stackingFactor ?? settings.stackingFactor}) are used for its weight and cost. Enter them on the Nano grade under Reference data.`,
    ref: 'Reference data',
  }];
