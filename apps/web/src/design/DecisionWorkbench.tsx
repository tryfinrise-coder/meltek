import { useState } from 'react';
import type { RankedOption } from '@meltek/engine';
import { Button, Badge, Card } from '../shared/primitives';
import { downloadSnapshot } from '../shared/downloadSnapshot';

const keyOf = (o: RankedOption) => `${o.gradeCode}:${o.swg}`;
const finite = (v: number | null | undefined) => typeof v === 'number' && Number.isFinite(v);
export function DecisionWorkbench({ options, selected, quantity, customer, unconfirmed, money, onSelect, onReference }: {
  options: RankedOption[]; selected: RankedOption; quantity: number; customer: string; unconfirmed: number;
  money: (n: number | null) => string; onSelect: (key: string) => void; onReference: () => void;
}) {
  const [pinned, setPinned] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const shortlist = pinned.map(key => options.find(o => keyOf(o) === key)).filter((o): o is RankedOption => Boolean(o));
  const feasible = options.filter(o => o.isFeasible);
  const leader = feasible.find(o => o.rank === 1);
  const batch = Number.isInteger(quantity) && quantity > 0 ? quantity : null;
  const delta = selected.isFeasible && finite(selected.totalCost) && finite(leader?.totalCost) ? selected.totalCost! - leader!.totalCost! : null;
  const basis = selected.inputs.engineering?.costing.basis === 'manufacturing' ? 'Entered manufacturing cost' : 'Material cost';
  const number = (value: number, unit: string, dp = 2) => Number.isFinite(value) ? `${value.toFixed(dp)} ${unit}` : '—';
  const summary = () => ({
    generatedAt: new Date().toISOString(), customer: customer.trim() || null,
    specification: { ratio: `${selected.inputs.primaryCurrent}/${selected.inputs.secondaryCurrent} A`, burdenVA: selected.inputs.burdenVA, accuracyClass: selected.inputs.accuracyClass, finishedIdMm: selected.inputs.finishedIdMm, finishedOdMm: selected.inputs.finishedOdMm },
    selected: { grade: selected.gradeLabel, wire: selected.wireCombinationLabel || `SWG ${selected.swg}`, feasible: selected.isFeasible, rejectionReasons: selected.infeasibleReasons, costBasis: basis, unitEstimate: money(selected.totalCost), quantity: batch, batchEstimate: batch && finite(selected.totalCost) ? money(selected.totalCost! * batch) : null, coreWidthMm: selected.orderedWidthMm, fluxT: selected.bUsedT, die: selected.dieNo ?? null, warnings: selected.warnings },
    unconfirmedProcessSettings: unconfirmed,
    shortlistedOptions: shortlist.map(o => ({ grade: o.gradeLabel, wire: o.wireCombinationLabel || `SWG ${o.swg}`, feasible: o.isFeasible, unitEstimate: money(o.totalCost), coreWidthMm: o.orderedWidthMm, fluxT: o.bUsedT })),
    note: 'Current calculator estimates, not a quotation or production approval. Material costing excludes labour, resin, overhead and tax. Manufacturing costing uses only the entered cost components. Confirm customer requirements, reference data and manufacturing checks before release.',
  });
  return <Card className="decision-workbench" title="Decision workspace" subtitle="Compare the current options and prepare a clear customer handoff." actions={<Badge tone={selected.isFeasible ? 'ok' : 'warn'}>{selected.isFeasible ? 'Selected option feasible' : 'Selected option not feasible'}</Badge>}>
    <div className="decision-metrics">
      <div><span>{basis} / unit</span><strong>{money(selected.totalCost)}</strong><small>Current selection · estimate</small></div>
      <div><span>{batch ? `${batch.toLocaleString()} units · batch estimate` : 'Batch estimate'}</span><strong>{batch && finite(selected.totalCost) ? money(selected.totalCost! * batch) : '—'}</strong><small>{batch ? 'Unit estimate × order quantity' : 'Enter quantity in Customer & order'}</small></div>
      <div><span>Versus lowest feasible cost</span><strong>{delta === null ? '—' : delta <= 0 ? 'Lowest cost' : `+ ${money(delta)}`}</strong><small>{leader ? `${leader.gradeLabel} · SWG ${leader.swg}` : 'No ranked feasible option'}</small></div>
    </div>
    <div className="decision-actions"><Button size="sm" disabled={pinned.includes(keyOf(selected)) || shortlist.length >= 3} onClick={() => setPinned([...shortlist.map(keyOf), keyOf(selected)])}>Add selection to comparison</Button><Button size="sm" onClick={() => downloadSnapshot(summary(), 'lt-ct-decision-summary.json')}>Download decision summary</Button><Button size="sm" onClick={async () => { try { const s = summary(); await navigator.clipboard.writeText(`LT CT design review${s.customer ? ` — ${s.customer}` : ''}\n${s.specification.ratio} · ${s.specification.burdenVA} VA · Class ${s.specification.accuracyClass}\n${s.selected.grade} · ${s.selected.wire}\nStatus: ${s.selected.feasible ? 'Feasible' : 'Not feasible'}\n${basis}: ${s.selected.unitEstimate} / unit${batch ? `\nBatch: ${batch} units · ${s.selected.batchEstimate}` : ''}\nCore width: ${selected.orderedWidthMm} mm · Flux: ${selected.bUsedT} T\n${unconfirmed} process settings need confirmation.\nNotes: ${selected.warnings.map(w => w.message).join('; ') || 'No option-level warnings.'}\nRejection reasons: ${selected.infeasibleReasons.join('; ') || 'None'}\n${s.note}`); setMessage('Review summary copied.'); } catch { setMessage('Clipboard unavailable. Use Download decision summary instead.'); } }}>Copy review summary</Button><span role="status">{message}</span></div>
    <div className="decision-readiness"><div><strong>Reference review</strong><span>{unconfirmed ? `${unconfirmed} process settings need confirmation` : 'All process settings confirmed'}</span></div><div><strong>Tooling</strong><span>{selected.dieNo ? `Matched die ${selected.dieNo}` : 'No matched die recorded'}</span></div><button type="button" onClick={onReference}>Open reference settings →</button></div>
    <div className="decision-shortlist"><div className="decision-shortlist-heading"><div><h3>Side-by-side comparison <span>{shortlist.length} / 3</span></h3><p>Choose an option in Ranked options, then add it here. Values follow the current calculation.</p></div>{shortlist.length > 0 && <button type="button" onClick={() => setPinned([])}>Clear comparison</button>}</div>
      {!shortlist.length ? <p className="decision-empty">Build a shortlist to compare cost, core size, copper and flux without losing your place.</p> : <div className="decision-comparison">{shortlist.map(o => <article key={keyOf(o)} data-active={keyOf(o) === keyOf(selected)}><header><strong>{o.gradeLabel}</strong><button type="button" aria-label={`Remove ${o.gradeLabel} SWG ${o.swg} from comparison`} onClick={() => setPinned(pinned.filter(k => k !== keyOf(o)))}>×</button></header><p>{o.wireCombinationLabel || `SWG ${o.swg}`}</p><Badge tone={o.isFeasible ? 'ok' : 'warn'}>{o.isFeasible ? 'Feasible' : 'Not feasible'}</Badge><dl><div><dt>Unit estimate</dt><dd>{money(o.totalCost)}</dd></div><div><dt>Ordered core width</dt><dd>{number(o.orderedWidthMm, 'mm')}</dd></div><div><dt>Flux density</dt><dd>{number(o.bUsedT, 'T', 4)}</dd></div><div><dt>Steel / copper</dt><dd>{number(o.coreWeightKg, 'kg', 3)} / {number(o.copperWeightKg, 'kg', 3)}</dd></div><div><dt>Resistance</dt><dd>{number(o.resistanceOhm, 'Ω', 4)}</dd></div><div><dt>Option warnings</dt><dd>{o.warnings.length}</dd></div></dl>{!o.isFeasible && <p>{o.infeasibleReasons.join(' · ')}</p>}<Button size="sm" onClick={() => onSelect(keyOf(o))}>{keyOf(o) === keyOf(selected) ? 'Selected' : 'Inspect this option'}</Button></article>)}</div>}
    </div>
    <p className="decision-footnote">Estimates support comparison; they are not selling prices or production approval. Material cost excludes labour, resin, overhead and tax. Manufacturing cost uses the components entered in Engineering settings.</p>
  </Card>;
}
