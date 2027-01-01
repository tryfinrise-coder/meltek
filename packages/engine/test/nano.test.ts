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

describe('Nano / composite as the chosen core', () => {
  const inputs: DesignInputs = { primaryCurrent: 150, secondaryCurrent: 5, burdenVA: 5, accuracyClass: '0.5S', finishedIdMm: 35, finishedOdMm: 70, ctType: 'ring' };
  // Nano is on record with no rate; these are test figures so it can be weighed and costed.
  const stocked = { ...reference, grades: reference.grades.map(g => (g.code === 'NANO' ? { ...g, ratePerKg: 2000, densityGCm3: 7.2, stackingFactor: 0.8, isAvailable: true } : g)) };
  const m4 = reference.grades.find(g => g.code === 'M-4')!;

  it('a composite core is sized at the Nano flux, split by the Nano share, and each part weighed and costed at its own figures', () => {
    const r = solve(inputs, stocked, DEFAULT_SETTINGS, 'NANO+M-4', 18);
    expect(r.gradeCode).toBe('NANO+M-4');
    expect(r.bUsedT).toBe(0.4);
    expect(r.core!.kind).toBe('composite');
    expect(r.core!.percent).toBeCloseTo(0.94 / r.h, 6);
    expect(r.core!.nanoWidthMm).toBe(Math.ceil(r.orderedWidthMm * r.core!.percent / 100));
    expect(r.core!.nanoWidthMm + r.core!.crgoWidthMm).toBe(r.orderedWidthMm);
    const nanoVolume = r.coreVolumeCm3 * r.core!.nanoWidthMm / r.orderedWidthMm;
    expect(r.core!.nanoWeightKg).toBeCloseTo(nanoVolume * 7.2 * 0.8 / 1000, 9);
    expect(r.core!.crgoWeightKg).toBeCloseTo((r.coreVolumeCm3 - nanoVolume) * DEFAULT_SETTINGS.steelDensity * DEFAULT_SETTINGS.stackingFactor / 1000, 9);
    expect(r.coreWeightKg).toBeCloseTo(r.core!.nanoWeightKg + r.core!.crgoWeightKg, 9);
    expect(r.coreCost).toBeCloseTo(r.core!.nanoWeightKg * 2000 + r.core!.crgoWeightKg * m4.ratePerKg!, 6);
    expect(r.totalCost).toBeCloseTo(r.coreCost! + r.copperCost, 6);
    expect(r.nano).toBeUndefined();   // it is the Nano core already, so nothing more to propose
    expect(r.steps.find(s => s.key === 'coreWeight')!.substituted).toContain('Nano');
  });
  it('the cut-off decides which of the two can be made', () => {
    expect(() => solve(inputs, stocked, DEFAULT_SETTINGS, 'NANO', 18)).toThrow(/composite/);
    const allNano = { ...DEFAULT_SETTINGS, nanoFullAbovePercent: 10 };
    expect(() => solve(inputs, stocked, allNano, 'NANO+M-4', 18)).toThrow(/100% Nano/);
    const r = solve(inputs, stocked, allNano, 'NANO', 18);
    expect(r.core!.kind).toBe('nano');
    expect(r.core!.nanoWidthMm).toBe(r.orderedWidthMm);
    expect(r.core!.crgoWeightKg).toBe(0);
    expect(r.coreCost).toBeCloseTo(r.coreWeightKg * 2000, 6);
  });
  it('without a Nano rate the core is weighed but not costed', () => {
    const r = solve(inputs, reference, DEFAULT_SETTINGS, 'NANO+M-4', 18);
    expect(r.coreWeightKg).toBeGreaterThan(0);
    expect(r.totalCost).toBeNull();
    expect(() => solve(inputs, reference, DEFAULT_SETTINGS, 'NANO+NANO', 18)).toThrow();
  });
  it('the options list gives Nano one row, ranked by cost once it has a rate and is in stock; the other rows do not move', () => {
    const rows = (ref: typeof reference) => optimise(inputs, ref, DEFAULT_SETTINGS).options;
    const nano = rows(stocked).filter(o => o.gradeCode.startsWith('NANO'));
    expect(nano).toHaveLength(1);
    expect(nano[0]!.core!.kind).toBe('composite');
    expect(nano[0]!.isFeasible).toBe(true);
    expect(nano[0]!.rank).not.toBeNull();
    expect(nano[0]!.gradeLabel).toContain(' + ');
    const before = rows(reference);
    expect(before.find(o => o.gradeCode.startsWith('NANO'))!.infeasibleReasons.join(' ')).toMatch(/not in stock.*No rate on record/);
    const plain = (list: typeof before) => list.filter(o => !o.gradeCode.startsWith('NANO')).map(({ gradeCode, swg, isFeasible, totalCost }) => ({ gradeCode, swg, isFeasible, totalCost }));
    expect(plain(rows(stocked))).toEqual(expect.arrayContaining(plain(before)));
  });
});
