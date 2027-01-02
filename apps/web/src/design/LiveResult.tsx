import type { RankedOption } from '@meltek/engine';
import { MdOutlineArrowForward } from 'react-icons/md';

const keyOf = (o: RankedOption) => `${o.gradeCode}:${o.swg}`;
const wireOf = (o: RankedOption) => o.wireCombinationLabel || `${o.swg} SWG`;

/** Front and side view of the CT, both at one scale. */
function Section({ id, od, option }: { id: number; od: number; option: RankedOption | null }) {
  if (!(id > 0 && od > id)) return <p className="live-empty">Enter the finished ID and OD to see the drawing.</p>;
  const g = option?.geometry;
  const core = option && g && g.coreIdMm > 0 && g.coreOdMm > g.coreIdMm ? g : null;
  const width = core ? option!.orderedWidthMm : 0;
  const k = Math.min(112 / od, 84 / Math.max(width, 1));
  const band = (from: number, to: number, className: string) => <circle className={className} cx="76" cy="84" r={(from + to) * k / 4} strokeWidth={Math.max((to - from) * k / 2, 0)} />;
  const left = 226 - width * k / 2;
  return (
    <svg className="live-drawing" viewBox={core ? '0 0 290 152' : '-69 0 290 152'} role="img" aria-label={`Finished ID ${id} mm, OD ${od} mm${width ? `, core width ${width.toFixed(0)} mm` : ''}`}>
      {band(id, od, 'live-resin')}
      {core && band(core.coreIdMm - 2 * core.windingBuildMm, core.coreOdMm + 2 * core.windingBuildMm, 'live-copper')}
      {core && band(core.coreIdMm, core.coreOdMm, 'live-core')}
      <path className="live-dim" d={`M${76 - od * k / 2} 14v8M${76 + od * k / 2} 14v8M${76 - od * k / 2} 18h${od * k}`} />
      <text x="76" y="10">⌀ {od}</text>
      <text x="76" y="88">⌀ {id}</text>
      {core && width > 0 && <>
        <rect className="live-core-side" x={left} y={84 - core.coreOdMm * k / 2} width={width * k} height={core.coreOdMm * k} rx="2" />
        <path className="live-bore" d={`M${left} ${84 - core.coreIdMm * k / 2}h${width * k}M${left} ${84 + core.coreIdMm * k / 2}h${width * k}`} />
        <path className="live-dim" d={`M${left} 14v8M${left + width * k} 14v8M${left} 18h${width * k}`} />
        <text x="226" y="10">{width.toFixed(0)} mm</text>
      </>}
    </svg>
  );
}

/** The answer beside the inputs: it changes while the user types. */
export function LiveResult({ id, od, options, selected, message, money, onSelect, onAll }: {
  id: number; od: number; options: RankedOption[]; selected: RankedOption | null; message: string | null;
  money: (amount: number) => string; onSelect: (key: string) => void; onAll: () => void;
}) {
  const workable = options.filter(o => o.isFeasible).sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
  const shown = selected?.isFeasible ? selected : null;
  const most = Math.max(...workable.slice(0, 3).map(o => o.totalCost ?? 0), 1);
  return (
    <aside className="live-result" aria-label="Live result">
      <header><h2>Live result</h2><span className="live-count num" data-ok={workable.length > 0 || undefined}>{options.length ? `${workable.length} of ${options.length} workable` : 'Waiting'}</span></header>
      <Section id={id} od={od} option={shown} />
      {shown ? <>
        <div className="live-legend" aria-hidden="true"><span>Core</span><span>Winding</span><span>Resin</span></div>
        <div className="live-price"><div><strong className="num">{shown.totalCost != null ? money(shown.totalCost) : '—'}</strong><small>estimate per unit</small></div><span>{shown.gradeLabel}<br />{wireOf(shown)}</span></div>
        <dl className="live-facts num">
          <div><dt>Core width</dt><dd>{shown.orderedWidthMm.toFixed(0)} mm</dd></div>
          <div><dt>Flux</dt><dd>{shown.bUsedT.toFixed(3)} T</dd></div>
          <div><dt>Turns</dt><dd>{shown.geometry.turns}</dd></div>
          <div><dt>Steel</dt><dd>{shown.coreWeightKg.toFixed(3)} kg</dd></div>
          <div><dt>Copper</dt><dd>{shown.copperWeightKg.toFixed(3)} kg</dd></div>
          <div><dt>Resistance</dt><dd>{shown.resistanceOhm.toFixed(3)} Ω</dd></div>
        </dl>
      </> : <p className="live-empty">{message ?? 'No workable design for these values. Open Results to see why each one was rejected.'}</p>}
      {workable.length > 0 && <div className="live-options">
        <h3>Best options</h3>
        {workable.slice(0, 3).map(o => <button key={keyOf(o)} type="button" aria-pressed={o === selected} onClick={() => onSelect(keyOf(o))}>
          <span>{o.gradeLabel}</span><strong className="num">{o.totalCost != null ? money(o.totalCost) : '—'}</strong>
          <i style={{ width: `${(o.totalCost ?? 0) / most * 100}%` }} />
        </button>)}
      </div>}
      {options.length > 0 && <button type="button" className="live-all" onClick={onAll}>Compare all {options.length}<MdOutlineArrowForward aria-hidden="true" /></button>}
    </aside>
  );
}
