import { useQuery } from '@tanstack/react-query';
import type { WorkAlerts } from '@meltek/schema';
import { api } from './api';
import { presetKept } from './useKept';

export interface WorkAlert { id: keyof WorkAlerts; tone: 'warn' | 'info'; count: number; title: string; detail: string; to: string; keep: Record<string, unknown> }

const lines = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
/** What each count says, the page that deals with it, and that page's filters so it opens on exactly those rows. */
const KINDS: [keyof WorkAlerts, WorkAlert['tone'], (n: number) => string, string, string, Record<string, unknown>][] = [
  ['overdueLines', 'warn', n => `${lines(n, 'order line')} overdue`, 'Past the last delivery date and not fully dispatched.', '/customer-order/pendency', { lateOnly: true, pendingOnly: false, search: '', type: '', month: '', from: '', to: '' }],
  ['readyLines', 'info', n => `${lines(n, 'order line')} ready to dispatch`, 'The stock is there; the goods can go today.', '/customer-order/dispatch', { status: 'ready', search: '' }],
  ['qcPlans', 'info', n => `${lines(n, 'production plan')} waiting for quality check`, 'Goods are made but do not count as stock yet.', '/customer-order/production', { status: 'qc', search: '', from: '', to: '' }],
  ['latePlans', 'warn', n => `${lines(n, 'production plan')} late`, 'Past the expected delivery date and not finished.', '/customer-order/production', { status: 'late', search: '', from: '', to: '' }],
  ['iqcGrns', 'info', n => `${lines(n, 'GRN')} waiting for IQC`, 'Received material cannot be used until it is inspected.', '/inventory/iqc', { tab: 'pending' }],
  ['draftPos', 'info', n => `${lines(n, 'purchase order')} to approve`, 'Nothing is on order until it is approved.', '/purchase/draft', { status: 'all', search: '' }],
  ['lowItems', 'warn', n => `${lines(n, 'raw material')} at reorder level`, 'At or below the level set in the RM master.', '/inventory/stock', { kind: 'rm', flags: ['reorder'], search: '', level: 'all', location: '', uomFilter: '' }],
];

/** The bell's daily work: refreshed every five minutes and when the window is used again. */
export function useWorkAlerts(enabled: boolean): WorkAlert[] {
  const { data } = useQuery({ queryKey: ['cpo', 'alerts'], queryFn: api.alerts, enabled, staleTime: 60_000, refetchInterval: 300_000, refetchOnWindowFocus: true });
  return KINDS.flatMap(([id, tone, title, detail, to, keep]) => (data?.[id] ? [{ id, tone, count: data[id], title: title(data[id]), detail, to, keep }] : []));
}
export const openAlert = (alert: WorkAlert, navigate: (to: string) => void) => {
  presetKept(alert.to, alert.keep);
  // A page already open has read its filters; loading it again applies them.
  if (window.location.pathname === alert.to) window.location.assign(alert.to); else navigate(alert.to);
};
