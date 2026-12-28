/** Calendar arithmetic on ISO days (2026-12-28), in UTC so no time zone can move a day. */
const pad = (part: number) => String(part).padStart(2, '0');
const isoOf = (at: Date) => at.toISOString().slice(0, 10);

/** Today where the user is; before 05:30 in India the UTC day is still yesterday. */
export const todayIso = () => { const now = new Date(); return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`; };
export const dayText = (iso: string) => iso.split('-').reverse().join('-');
/** A moment as 28-12-2026, in the user's own time zone. */
export const momentDay = (iso: string) => { const at = new Date(iso); return `${pad(at.getDate())}-${pad(at.getMonth() + 1)}-${at.getFullYear()}`; };
export const momentText = (iso: string) => `${momentDay(iso)}, ${new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })}`;
export const addDays = (iso: string, days: number) => { const at = new Date(`${iso}T00:00:00Z`); at.setUTCDate(at.getUTCDate() + days); return isoOf(at); };
/** The same day some months on; the 31st becomes the last day of a shorter month. */
export function addMonths(iso: string, months: number): string {
  const [year, month, day] = iso.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return isoOf(new Date(Date.UTC(year, month - 1 + months, Math.min(day, last))));
}
/** The six weeks shown for a month (0 = January), from a Sunday. */
export function monthDays(year: number, month: number): string[] {
  const first = `${year}-${pad(month + 1)}-01`;
  const start = addDays(first, -new Date(`${first}T00:00:00Z`).getUTCDay());
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}
/** Reads 28-12-2026, 28/12/26, 28.12.2026 or 28122026; null when it is not a real day. */
export function parseDay(typed: string): string | null {
  const parts = /^\s*(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})\s*$/.exec(typed) ?? /^\s*(\d{2})(\d{2})(\d{4})\s*$/.exec(typed);
  if (!parts) return null;
  const iso = `${parts[3]!.length === 2 ? `20${parts[3]}` : parts[3]}-${parts[2]!.padStart(2, '0')}-${parts[1]!.padStart(2, '0')}`;
  const at = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(at.getTime()) && isoOf(at) === iso && iso >= '1900' ? iso : null;
}
