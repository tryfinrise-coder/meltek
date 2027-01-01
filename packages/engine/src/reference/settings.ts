import type { ProcessSettings } from '../types.js';

/**
 * Default process settings (§5.1).
 *
 * NOTHING here may be hardcoded at a call site. The running system loads these from
 * the `process_setting` table, each row carrying `isConfirmed` — false meaning the row
 * still holds the shipped default rather than a value set for this works.
 */
export const DEFAULT_SETTINGS: ProcessSettings = {
  resinCoverMm: 3,
  lengthFactor: 1.2,
  leadWireMm: 40,
  testMarginFactor: 0.95,
  stackingFactor: 0.95,
  steelDensity: 7.65,
  saturationCapTesla: 0.65,
  saturationTriggerTesla: 1.0,
  frequencyHz: 50,
  maxIterations: 20,
  convergenceTolerance: 2e-5,
  slitStepMm: 5,
  coreWidthRoundingTolerancePercent: 1,
  plusFiveAbove400A: false,
  wireInsulationMm: 0.15,
  interLayerTapeMm: 0.10,
  windingPackingFactor: 0.95,
  coreInsulationMm: 1,
  minSaturationFactor: 3,
  nanoTriggerRatio: 2,
  nanoWorkingFluxT: 0.4,
  nanoAtPerCm: 0.0094,
  nanoFullAbovePercent: 40,
  nanoCasingSsMm: 5,
  nanoCasingEpoxyMm: 3,
};

export interface SettingMeta {
  key: keyof ProcessSettings;
  unit: string;
  label: string;
  /**
   * false = still the shipped default. The admin screen marks these so an engineer can
   * see at a glance which numbers have been set for this works and which have not.
   * The open questions behind each one are recorded in §12 of the build brief.
   */
  isConfirmed: boolean;
  sourceNote: string;
}

/** Drives the settings screen and the setup checklist in the header. */
export const SETTING_META: readonly SettingMeta[] = [
  { key: 'resinCoverMm', unit: 'mm', label: 'Resin cover (fallback)', isConfirmed: false,
    sourceNote: 'Fallback resin cover. The engine uses a turns-dependent rule: 4 mm for up to 100 turns, 6 mm for up to 200 turns, and the larger of this setting or 6 mm above 200 turns.' },
  { key: 'lengthFactor', unit: '—', label: 'Wire length factor', isConfirmed: false,
    sourceNote: 'Allowance for crossover as the wire is wound. 1.2 adds 20% to the bare turn length.' },
  { key: 'leadWireMm', unit: 'mm', label: 'Lead wire', isConfirmed: true,
    sourceNote: 'Tail left at each end for termination — 20 mm a side.' },
  { key: 'testMarginFactor', unit: '—', label: 'Test margin factor', isConfirmed: true,
    sourceNote: 'Deliberate safety margin on the error budget, because external test rigs read slightly differently from the works rig. 0.95 designs to sit inside the limit.' },
  { key: 'stackingFactor', unit: '—', label: 'Stacking factor', isConfirmed: true,
    sourceNote: 'Wound strip is roughly 5% air and varnish rather than steel.' },
  { key: 'steelDensity', unit: 'g/cm³', label: 'Steel density', isConfirmed: true,
    sourceNote: 'Density of grain-oriented silicon steel, used for core weight.' },
  { key: 'saturationCapTesla', unit: 'T', label: 'Flux ceiling', isConfirmed: true,
    sourceNote: 'Flux density the core is sized at once the ceiling applies, when no flux band under Reference data covers the primary current and the design sets none of its own.' },
  { key: 'saturationTriggerTesla', unit: 'T', label: 'Flux ceiling trigger', isConfirmed: false,
    sourceNote: 'Flux density above which the ceiling takes over from the B-H curve, when no flux band covers the primary current and the design sets none of its own. Review this against your own saturation testing.' },
  { key: 'minSaturationFactor', unit: '×', label: 'Minimum saturation factor', isConfirmed: true,
    sourceNote: 'Saturation voltage ÷ working voltage must be at least this. Designs below it are flagged, and the narrower core width is only taken when it keeps this margin.' },
  { key: 'frequencyHz', unit: 'Hz', label: 'Supply frequency', isConfirmed: true,
    sourceNote: 'Used in the transformer equation. 50 Hz across India.' },
  { key: 'maxIterations', unit: 'passes', label: 'Iteration limit', isConfirmed: false,
    sourceNote: 'How many passes the core size may take to settle before the calculation gives up. It normally settles in 6 to 9.' },
  { key: 'convergenceTolerance', unit: 'V', label: 'Settling tolerance', isConfirmed: false,
    sourceNote: 'How close two successive passes must be before the core size counts as settled.' },
  { key: 'slitStepMm', unit: 'mm', label: 'Slit rounding step', isConfirmed: false,
    sourceNote: 'Width increments for core rounding, normally 5 mm. With percentage tolerance enabled, stocked widths must also be multiples of this step. Enter stocked widths under Reference data to use an available eligible width.' },
  { key: 'coreWidthRoundingTolerancePercent', unit: '%', label: 'Core width rounding tolerance', isConfirmed: true,
    sourceNote: 'Percentage permitted above the lower slit-step width before rounding up. At 1% with a 5 mm step: 10.1 → 10 mm, 11 → 15 mm, 14.8 → 15 mm. Zero always rounds up. This is separate from steel stacking factor. Existing saved designs retain their recorded settings.' },
  { key: 'plusFiveAbove400A', unit: 'flag', label: 'Extra 5-turn margin above 400 A', isConfirmed: false,
    sourceNote: 'Adds five secondary turns on designs above 400 A primary. Off by default: the flux ceiling already guards against saturation, and switching both on makes every large core wider than the calculation requires.' },
  { key: 'wireInsulationMm', unit: 'mm', label: 'Wire insulation thickness', isConfirmed: false,
    sourceNote: 'Total enamel insulation added to the bare wire diameter (not per side) to get the insulated diameter used in winding build calculations.' },
  { key: 'interLayerTapeMm', unit: 'mm', label: 'Interlayer tape thickness', isConfirmed: false,
    sourceNote: 'Tape or insulation placed between winding layers. Used when computing the winding build from the actual wire geometry.' },
  { key: 'windingPackingFactor', unit: '—', label: 'Winding packing factor', isConfirmed: false,
    sourceNote: 'How tightly the wire packs in each layer — 1.0 is perfect packing, 0.9 allows 10% extra space for crossover and irregularity.' },
  { key: 'coreInsulationMm', unit: 'mm', label: 'Core insulation (blister cap)', isConfirmed: true,
    sourceNote: 'Insulation between the secondary winding and the steel core. A diameter quantity — 1 mm means 0.5 mm radial thickness each side.' },
  { key: 'nanoTriggerRatio', unit: ': 1', label: 'Nano: width : build-up limit', isConfirmed: false,
    sourceNote: 'When the rounded core width is more than this many times the radial build, the calculator proposes a Nano or composite (Nano + CRGO) core and works out the Nano share. 2 matches the 2 : 1 shape target; confirm the figure your works uses.' },
  { key: 'nanoWorkingFluxT', unit: 'T', label: 'Nano: working flux', isConfirmed: true,
    sourceNote: 'Flux density the Nano or composite core is sized at. Nano saturates above 0.9 to 1 T, so it normally works between 0.3 and 0.5 T.' },
  { key: 'nanoAtPerCm', unit: 'AT/cm', label: 'Nano: AT/cm at working flux', isConfirmed: true,
    sourceNote: 'From the Nano B-H curve: 0.0083 at 0.3 T, 0.0094 at 0.4 T, 0.0105 at 0.5 T. Change it together with the working flux. Nano share % = this × 100 ÷ allowed AT/cm.' },
  { key: 'nanoFullAbovePercent', unit: '%', label: 'Nano: all-Nano cut-off', isConfirmed: true,
    sourceNote: 'When the Nano share works out above this, the core is made 100% Nano. At or below it the core is composite: that share Nano and the rest CRGO.' },
  { key: 'nanoCasingSsMm', unit: 'mm', label: 'Nano: SS casing cover', isConfirmed: true,
    sourceNote: 'An SS casing covers the Nano core by this much on every side. Used for the cased core dimensions.' },
  { key: 'nanoCasingEpoxyMm', unit: 'mm', label: 'Nano: epoxy / PVC casing cover', isConfirmed: false,
    sourceNote: 'An epoxy or PVC casing covers the Nano core by 2 to 3 mm on every side. Used for the cased core dimensions.' },
];
