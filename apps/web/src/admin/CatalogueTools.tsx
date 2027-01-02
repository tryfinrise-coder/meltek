import { useId, type ReactNode } from 'react';
import type { SteelGrade, WireGauge } from '@meltek/engine';
import { Button } from '../shared/primitives';
import { downloadSnapshot } from '../shared/downloadSnapshot';

export function CatalogueTools({ title, note, query, onQuery, filter, onFilter, filters, sort, onSort, sorts, count, total, onClear, snapshot, filename, children }: {
  title: string; note: string; query: string; onQuery: (v: string) => void; filter: string; onFilter: (v: string) => void;
  filters: [string, string][]; sort: string; onSort: (v: string) => void; sorts: [string, string][]; count: number; total: number;
  onClear: () => void; snapshot: unknown; filename: string; children?: ReactNode;
}) {
  return <section className="catalogue-tools" aria-label={`${title} browse tools`}>
    <header><div><span className="reference-eyebrow">REFERENCE LIBRARY</span><h2>{title}</h2><p>{note}</p></div><Button size="sm" onClick={() => downloadSnapshot({ exportedAt: new Date().toISOString(), records: snapshot }, filename)}>Export visible records</Button></header>
    <div className="catalogue-search-row"><label>Search {title.toLowerCase()}<input type="search" value={query} onChange={e => onQuery(e.target.value)} placeholder="Search the register…" /></label><label>Show<select value={filter} onChange={e => onFilter(e.target.value)}>{filters.map(([v, label]) => <option value={v} key={v}>{label}</option>)}</select></label><label>Sort display<select value={sort} onChange={e => onSort(e.target.value)}>{sorts.map(([v, label]) => <option value={v} key={v}>{label}</option>)}</select></label></div>
    <footer><span role="status">Showing {count} of {total} records</span><div className="catalogue-view-actions">{children}{(query || filter !== 'all' || sort !== 'register') && <button type="button" onClick={onClear}>Reset view</button>}</div></footer>
  </section>;
}
export function CatalogueStats({ items }: { items: { label: string; value: ReactNode; note: string }[] }) {
  return <section className="catalogue-stats" aria-label="Register summary">{items.map(item => <div key={item.label}><span>{item.label}</span><strong>{item.value}</strong><small>{item.note}</small></div>)}</section>;
}
export function CatalogueEmpty() { return <div className="reference-empty"><h3>No matching records</h3><p>Adjust your search or reset the view to see the complete register.</p></div>; }
export function SaveFeedback({ pending, error, success }: { pending: boolean; error: Error | null; success: boolean }) {
  return <div className="catalogue-feedback" aria-live="polite">{pending ? <p>Saving reference data…</p> : error ? <p role="alert" className="catalogue-error">Could not save: {error.message}</p> : success ? <p>Reference data saved.</p> : null}</div>;
}
export function ViewSwitch({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return <div className="catalogue-view-switch" aria-label="Register display">{['cards', 'table'].map(v => <button type="button" key={v} aria-pressed={value === v} onClick={() => onChange(v)}>{v === 'cards' ? 'Cards' : 'Table'}</button>)}</div>;
}
const colors = ['#0891a1', '#b56c27', '#8970ce'];
/** Plot only supplied points; a missing measurement breaks the line. No curve fitting. */
export function CurvePlot({ grades }: { grades: SteelGrade[] }) {
  const id = useId();
  const points = grades.flatMap(g => g.curve).filter(p => p.hAtCm !== null && Number.isFinite(p.hAtCm) && Number.isFinite(p.teslaT));
  if (!points.length) return <p className="catalogue-note">No characterised curve points are available for this view.</p>;
  const maxH = Math.max(...points.map(p => p.hAtCm!), .001); const maxB = Math.max(...points.map(p => p.teslaT), .001);
  const x = (h: number) => 62 + h / maxH * 560; const y = (b: number) => 244 - b / maxB * 214;
  return <figure className="catalogue-curve" tabIndex={0} aria-label="B–H curve plot; scroll horizontally to inspect the axes"><p className="catalogue-curve-hint">Swipe across the plot to inspect the axes and supplied points.</p><svg viewBox="0 0 680 300" role="img" aria-labelledby={id}><title id={id}>Supplied B–H curve points for {grades.map(g => g.label).join(', ')}</title>
    {[0, .25, .5, .75, 1].map(t => <g key={t}><path d={`M62 ${y(t * maxB)}H622 M${x(t * maxH)} 30V244`} stroke="var(--line)" fill="none"/><text x="52" y={y(t * maxB) + 4} textAnchor="end">{Number((t * maxB).toPrecision(3))}</text><text x={x(t * maxH)} y="264" textAnchor="middle">{Number((t * maxH).toPrecision(3))}</text></g>)}
    <path d="M62 30V244H622" stroke="var(--text-3)" fill="none"/>
    <text x="340" y="292" textAnchor="middle">Magnetising force H (AT/cm) · linear scale</text><text x="16" y="137" transform="rotate(-90 16 137)" textAnchor="middle">Flux density B (T)</text>
    {grades.map((g, i) => { let pen = false; const path = g.curve.map(p => { if (p.hAtCm === null || !Number.isFinite(p.hAtCm) || !Number.isFinite(p.teslaT)) { pen = false; return ''; } const cmd = pen ? 'L' : 'M'; pen = true; return `${cmd}${x(p.hAtCm)} ${y(p.teslaT)}`; }).join(' '); return <g key={g.code} fill={colors[i % colors.length]}><path d={path} fill="none" stroke={colors[i % colors.length]} strokeWidth="2"/>{g.curve.filter(p => p.hAtCm !== null && Number.isFinite(p.hAtCm) && Number.isFinite(p.teslaT)).map(p => <circle key={p.teslaT} cx={x(p.hAtCm!)} cy={y(p.teslaT)} r="3"><title>{g.label}: H {p.hAtCm} AT/cm, B {p.teslaT} T</title></circle>)}</g>; })}
    </svg><figcaption><div>{grades.map((g, i) => <span key={g.code}><i style={{ background: colors[i % colors.length] }} />{g.label}</span>)}</div><p>Supplied measurements only. Missing points stay missing; the plot does not change the calculator’s curve interpolation.</p></figcaption></figure>;
}
export function GaugeComparison({ gauges, onClear }: { gauges: WireGauge[]; onClear: () => void }) {
  if (!gauges.length) return null;
  return <section className="catalogue-comparison"><header><div><h3>Wire comparison <span>{gauges.length} / 3</span></h3><p>Saved dimensions and resistance values. This view does not select a calculator option.</p></div><Button size="sm" onClick={onClear}>Clear comparison</Button></header><div className="gauge-comparison-grid">{gauges.map(g => <article key={g.swg}><strong>SWG {g.swg}</strong><dl>{[['Diameter', `${g.diaMm} mm`], ['Area', `${g.areaSqmm} mm²`], ['Layer pitch', g.layerPitchMm == null ? 'Auto (round up)' : `${g.layerPitchMm} mm`], ['Resistance · 20 °C', `${g.ohmPerM20c} Ω/m`], ['Resistance · 75 °C', g.ohmPerM75c === null ? 'Not entered' : `${g.ohmPerM75c} Ω/m`], ['Mass', `${g.gramPerM} g/m`], ['Stock', g.isAvailable ? 'In stock' : 'Not in stock']].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl></article>)}</div></section>;
}
