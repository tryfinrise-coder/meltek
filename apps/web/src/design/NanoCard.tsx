import type { RankedOption, SolveResult } from '@meltek/engine';
import { Badge, Button, Card } from '../shared/primitives';
import { useCurrency } from '../shared/currency';

const n1 = (value: number, dp = 1) => value.toFixed(dp);
type Cased = NonNullable<SolveResult['nano']>['casing'];

const Casing = ({ rows }: { rows: Cased }) => rows.map(cased => (
  <div key={cased.label}><dt>Nano in {cased.label} ({cased.coverMm} mm)</dt><dd>{n1(cased.idMm)} × {n1(cased.odMm)} × {n1(cased.widthMm)}</dd><small>ID × OD × width, mm</small></div>
));

const Split = ({ share, all }: { share: number; all: boolean }) => <>
  <div className="nano-split" role="img" aria-label={all ? 'The whole core is Nano' : `Nano ${n1(share)} percent, CRGO ${n1(100 - share)} percent`}>
    <i style={{ width: `${share}%` }} />{!all && <i />}
  </div>
  <p className="nano-legend"><span><i />Nano <b>{n1(share)}%</b></span>{!all && <span><i />CRGO <b>{n1(100 - share)}%</b></span>}</p>
</>;

/**
 * Two cards in one place. On a CRGO design that is too wide for its build-up: the Nano or composite core proposed,
 * with a button to switch to it. On a Nano or composite design: what each part of the core is, weighs and costs.
 */
export function NanoCard({ result, gradeLabel, offer, onUse }: {
  result: Pick<SolveResult, 'nano' | 'core' | 'coreWidthMm' | 'orderedWidthMm' | 'bUsedT' | 'coreWeightKg' | 'coreCost'>;
  gradeLabel: string;
  /** The Nano row of the options list, when there is one to switch to. */
  offer?: RankedOption;
  onUse?: (option: RankedOption) => void;
}) {
  const { money } = useCurrency();
  const cost = (value: number | null) => (value === null ? 'No rate' : money(value));
  const core = result.core;
  if (core) {
    const all = core.kind === 'nano';
    const share = (core.nanoWidthMm / result.orderedWidthMm) * 100;
    return (
      <Card
        className="nano-card"
        title={all ? '100% Nano core' : `Composite core: Nano + ${core.crgoGradeLabel}`}
        subtitle={`Sized at Nano's ${core.fluxT} T. Nano has to carry ${n1(core.percent)}% (${core.nanoAtPerCm} × 100 ÷ allowed AT/cm), ${all ? `above the ${core.fullAbovePercent}% cut-off, so the whole core is Nano` : `so ${core.nanoWidthMm} of the ${result.orderedWidthMm} mm width is Nano`}`}
        actions={<Badge tone="warn">{all ? '100% Nano' : `${n1(core.percent)}% Nano`}</Badge>}
      >
        <Split share={share} all={all} />
        <dl className="nano-facts">
          <div><dt>Nano part</dt><dd>{core.nanoWidthMm} mm · {n1(core.nanoWeightKg, 3)} kg</dd><small>{cost(core.nanoCost)}</small></div>
          {!all && <div><dt>{core.crgoGradeLabel} part</dt><dd>{core.crgoWidthMm} mm · {n1(core.crgoWeightKg, 3)} kg</dd><small>{cost(core.crgoCost)}</small></div>}
          <div><dt>Whole core</dt><dd>{result.orderedWidthMm} mm · {n1(result.coreWeightKg, 3)} kg</dd><small>{cost(result.coreCost)}</small></div>
          <Casing rows={core.casing} />
        </dl>
        <p className="nano-note">Nano's rate, density, stacking factor and stock tick are on the Nano grade under Reference data. The flux, cut-off and casing cover are under Settings.</p>
      </Card>
    );
  }
  const nano = result.nano;
  if (!nano) return null;
  const all = nano.kind === 'nano';
  const share = all ? 100 : nano.percent;
  const narrower = nano.totalWidthMm < result.coreWidthMm;
  return (
    <Card
      className="nano-card"
      title={all ? 'Go with a 100% Nano core' : 'Go with a composite core (Nano + CRGO)'}
      subtitle={`Width : build-up is ${n1(nano.ratio, 2)} : 1, above the ${nano.limitRatio} : 1 limit for a CRGO core`}
      actions={<>
        <Badge tone="warn">{all ? '100% Nano' : `${n1(nano.percent)}% Nano`}</Badge>
        {offer?.converged && onUse && <Button size="sm" variant="primary" onClick={() => onUse(offer)}>Use {offer.gradeLabel}</Button>}
      </>}
    >
      <Split share={share} all={all} />
      <dl className="nano-facts">
        <div><dt>Nano share needed</dt><dd>{n1(nano.percent)}%</dd>
          <small>{nano.nanoAtPerCm} × 100 ÷ {n1(nano.allowedAtPerCm, 4)} AT/cm. {all ? `Above the ${nano.fullAbovePercent}% cut-off, so all Nano.` : `Up to ${nano.fullAbovePercent}% stays composite.`}</small></div>
        <div><dt>Total core area at {nano.fluxT} T</dt><dd>{n1(nano.totalAreaCm2, 3)} cm²</dd>
          <small>{n1(nano.totalWidthMm)} mm wide on the same core ID and OD</small></div>
        <div><dt>Nano part</dt><dd>{n1(nano.nanoWidthMm)} mm</dd><small>{n1(nano.nanoAreaCm2, 3)} cm²</small></div>
        {!all && <div><dt>CRGO part</dt><dd>{n1(nano.crgoWidthMm)} mm</dd><small>{n1(nano.crgoAreaCm2, 3)} cm²</small></div>}
        <div><dt>Against {gradeLabel} alone</dt><dd className={narrower ? 'ok' : 'bad'}>{n1(nano.totalWidthMm)} vs {n1(result.coreWidthMm)} mm</dd>
          <small>{narrower ? 'Narrower core.' : `Not narrower: ${gradeLabel} already works at ${n1(result.bUsedT, 2)} T here, above Nano's ${nano.fluxT} T.`}</small></div>
        <Casing rows={nano.casing} />
      </dl>
      <p className="nano-note">
        {offer && !offer.isFeasible && <><b>{offer.gradeLabel} cannot be saved as the design yet:</b> {offer.infeasibleReasons.join('; ')}. </>}
        Widths here are as calculated; the Nano core itself is rounded to a stocked width. Weight and cost on this page are for the {gradeLabel} core.
      </p>
    </Card>
  );
}
