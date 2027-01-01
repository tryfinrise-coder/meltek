import type { SolveResult } from '@meltek/engine';
import { Badge, Card } from '../shared/primitives';

const n1 = (value: number, dp = 1) => value.toFixed(dp);

/** The Nano or composite (Nano + CRGO) core proposed when the CRGO core is too wide for its build-up. */
export function NanoCard({ result, gradeLabel }: { result: Pick<SolveResult, 'nano' | 'coreWidthMm' | 'bUsedT'>; gradeLabel: string }) {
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
      actions={<Badge tone="warn">{all ? '100% Nano' : `${n1(nano.percent)}% Nano`}</Badge>}
    >
      <div className="nano-split" role="img" aria-label={all ? 'The whole core is Nano' : `Nano ${n1(share)} percent, CRGO ${n1(100 - share)} percent`}>
        <i style={{ width: `${share}%` }} />{!all && <i />}
      </div>
      <p className="nano-legend"><span><i />Nano <b>{n1(share)}%</b></span>{!all && <span><i />CRGO <b>{n1(100 - share)}%</b></span>}</p>
      <dl className="nano-facts">
        <div><dt>Nano share needed</dt><dd>{n1(nano.percent)}%</dd>
          <small>{nano.nanoAtPerCm} × 100 ÷ {n1(nano.allowedAtPerCm, 4)} AT/cm. {all ? `Above the ${nano.fullAbovePercent}% cut-off, so all Nano.` : `Up to ${nano.fullAbovePercent}% stays composite.`}</small></div>
        <div><dt>Total core area at {nano.fluxT} T</dt><dd>{n1(nano.totalAreaCm2, 3)} cm²</dd>
          <small>{n1(nano.totalWidthMm)} mm wide on the same core ID and OD</small></div>
        <div><dt>Nano part</dt><dd>{n1(nano.nanoWidthMm)} mm</dd><small>{n1(nano.nanoAreaCm2, 3)} cm²</small></div>
        {!all && <div><dt>CRGO part</dt><dd>{n1(nano.crgoWidthMm)} mm</dd><small>{n1(nano.crgoAreaCm2, 3)} cm²</small></div>}
        <div><dt>Against {gradeLabel} alone</dt><dd className={narrower ? 'ok' : 'bad'}>{n1(nano.totalWidthMm)} vs {n1(result.coreWidthMm)} mm</dd>
          <small>{narrower ? 'Narrower core.' : `Not narrower: ${gradeLabel} already works at ${n1(result.bUsedT, 2)} T here, above Nano's ${nano.fluxT} T.`}</small></div>
        {nano.casing.map(cased => (
          <div key={cased.label}><dt>Nano in {cased.label} ({cased.coverMm} mm)</dt><dd>{n1(cased.idMm)} × {n1(cased.odMm)} × {n1(cased.widthMm)}</dd><small>ID × OD × width, mm</small></div>
        ))}
      </dl>
      <p className="nano-note">Widths are as calculated, not rounded to a stocked size. Weight and cost on this page are still for the CRGO core. The limit, flux, cut-off and casing cover are under Reference data, Settings.</p>
    </Card>
  );
}
