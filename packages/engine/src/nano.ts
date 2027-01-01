import type { ProcessSettings } from './types.js';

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
  core: { widthMm: number; radialBuildMm: number; allowedAtPerCm: number; coreIdMm: number; coreOdMm: number; areaCm2At: (fluxT: number) => number },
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
  const totalAreaCm2 = core.areaCm2At(fluxT);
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
