import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, nanoAdvice, optimise, seedReferenceData, solve, type DesignInputs } from '../src/index.js';

const reference = seedReferenceData();
// 10 mm radial build, 100 cm² asked for whatever the flux, so the split is easy to read.
const core = (widthMm: number, allowedAtPerCm: number) => ({ widthMm, radialBuildMm: 10, allowedAtPerCm, coreIdMm: 50, coreOdMm: 70, areaCm2At: () => 3 });

describe('Nano / composite core proposal', () => {
  it('stays silent while width : build-up is within the limit', () => {
    expect(nanoAdvice(core(20, 0.05), DEFAULT_SETTINGS)).toBeNull();   // exactly 2 : 1
    expect(nanoAdvice(core(25, 0.05), DEFAULT_SETTINGS)).not.toBeNull();
  });
  it('Nano share is 0.0094 × 100 ÷ allowed AT/cm, and the rest is CRGO', () => {
    const n = nanoAdvice(core(30, 0.047), DEFAULT_SETTINGS)!;
    expect(n.percent).toBeCloseTo(20, 6);
    expect(n.kind).toBe('composite');
    expect(n.nanoAreaCm2).toBeCloseTo(0.6, 6);
    expect(n.crgoAreaCm2).toBeCloseTo(2.4, 6);
    expect(n.totalWidthMm).toBeCloseTo(30, 6);         // 3 cm² on a 1 cm build
    expect(n.nanoWidthMm + n.crgoWidthMm).toBeCloseTo(n.totalWidthMm, 6);
  });
  it('goes 100% Nano above the cut-off, and the cut-off is a setting', () => {
    const n = nanoAdvice(core(30, 0.0188), DEFAULT_SETTINGS)!;   // 50%
    expect(n.percent).toBeCloseTo(50, 6);
    expect(n.kind).toBe('nano');
    expect(n.crgoAreaCm2).toBe(0);
    expect(nanoAdvice(core(30, 0.0188), { ...DEFAULT_SETTINGS, nanoFullAbovePercent: 60 })!.kind).toBe('composite');
    expect(nanoAdvice(core(30, 0.005), DEFAULT_SETTINGS)!.percent).toBe(100);   // never above the whole core
  });
  it('casing covers the Nano part on every side: 5 mm for SS, 3 mm for epoxy / PVC', () => {
    const [ss, epoxy] = nanoAdvice(core(30, 0.0188), DEFAULT_SETTINGS)!.casing;
    expect(ss).toMatchObject({ coverMm: 5, idMm: 40, odMm: 80, widthMm: 40 });
    expect(epoxy).toMatchObject({ coverMm: 3, idMm: 44, odMm: 76, widthMm: 36 });
  });
  it('a snapshot saved before Nano existed gets no proposal', () => {
    const { nanoTriggerRatio: _, ...old } = DEFAULT_SETTINGS;
    expect(nanoAdvice(core(30, 0.0188), old)).toBeNull();
  });

  const inputs: DesignInputs = { primaryCurrent: 150, secondaryCurrent: 5, burdenVA: 5, accuracyClass: '0.5S', finishedIdMm: 35, finishedOdMm: 70, ctType: 'ring' };
  it('a full solve carries the proposal, its warning and its working; the CRGO figures are untouched', () => {
    const { nanoTriggerRatio: _, ...old } = DEFAULT_SETTINGS;
    const r = solve(inputs, reference, DEFAULT_SETTINGS, 'M-4', 18);
    const plain = solve(inputs, reference, old, 'M-4', 18);
    expect(r.orderedWidthMm / r.geometry.radialBuildMm).toBeGreaterThan(2);
    expect(r.nano!.percent).toBeCloseTo(0.94 / r.h, 6);
    expect(r.nano!.kind).toBe('composite');
    // V = 0.0222 × N × B × A at 0.4 T, with V the settled burden + winding voltage (more than the bare 1 V).
    expect(r.nano!.totalAreaCm2).toBeGreaterThan(1 / (0.0222 * 30 * 0.4));
    expect(r.nano!.totalAreaCm2).toBeLessThan(2 / (0.0222 * 30 * 0.4));
    expect(r.nano!.totalWidthMm).toBeLessThan(r.coreWidthMm);   // M-4 works at 0.22 T here, so 0.4 T is narrower
    expect(r.warnings.some(w => w.code === 'NANO_SUGGESTED')).toBe(true);
    expect(r.steps.map(s => s.key)).toEqual(expect.arrayContaining(['nanoRatio', 'nanoShare', 'nanoArea', 'nanoSplit', 'nanoCasing']));
    expect(plain.nano).toBeUndefined();
    expect({ ...r, nano: undefined, steps: [], warnings: [] }).toEqual({ ...plain, nano: undefined, steps: [], warnings: [] });
  });
  it('the options list carries the proposal too', () => {
    expect(optimise(inputs, reference, DEFAULT_SETTINGS).options.some(o => o.nano)).toBe(true);
  });
});
