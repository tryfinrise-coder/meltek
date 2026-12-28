import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { HiOutlineCalendar, HiOutlineChevronLeft, HiOutlineChevronRight } from 'react-icons/hi';
import { addDays, addMonths, dayText, monthDays, parseDay, todayIso } from './dates';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEK = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const QUICK = [7, 15, 30];

/** The app's date box: type 28-12-2026 or pick from the calendar. `value`, `min` and `max` are ISO dates (2026-12-28) or ''. */
export function DateInput({ value, onChange, min, max, label, id, title, disabled, className = 'st-in', style }: {
  value: string; onChange: (value: string) => void; min?: string; max?: string; label?: string; id?: string; title?: string; disabled?: boolean; className?: string; style?: CSSProperties;
}) {
  const pop = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(false);
  const popId = useId();
  const [open, setOpen] = useState(false);
  // What is being typed; null = show the chosen date.
  const [draft, setDraft] = useState<string | null>(null);
  const [view, setView] = useState<'days' | 'months' | 'years'>('days');
  const [cursor, setCursor] = useState(value || todayIso());
  const [slide, setSlide] = useState(0);
  const today = todayIso();
  const allowed = (iso: string) => (!min || iso >= min) && (!max || iso <= max);
  const year = Number(cursor.slice(0, 4));
  const month = Number(cursor.slice(5, 7)) - 1;
  const typed = draft === null ? null : parseDay(draft);
  const wrong = draft !== null && draft.trim() !== '' && (draft.length >= 8 ? !typed || !allowed(typed) : false);

  const go = (iso: string) => { setSlide(iso.slice(0, 7) === cursor.slice(0, 7) ? slide : iso > cursor ? 1 : -1); setCursor(iso); };
  const hide = () => { if (pop.current?.matches(':popover-open')) pop.current.hidePopover(); };
  const show = () => {
    const box = pop.current;
    if (!box || disabled || box.matches(':popover-open')) return;
    const start = value || (min && min > today ? min : max && max < today ? max : today);
    // Drawn first, so its real height is known when it is placed.
    flushSync(() => { setCursor(start); setView('days'); setSlide(0); setOpen(true); });
    box.showPopover();
    // The top layer keeps it clear of windows and scrolling tables; below the box, or above when there is no room.
    const at = input.current!.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = box;
    const up = at.bottom + 6 + h > window.innerHeight && at.top - 6 - h > 0;
    box.style.top = `${Math.max(8, up ? at.top - 6 - h : Math.min(at.bottom + 6, window.innerHeight - h - 8))}px`;
    box.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - w - 8))}px`;
    box.dataset.up = String(up);
  };
  const pick = (iso: string) => { onChange(iso); setDraft(null); hide(); input.current?.focus(); };
  const focusDay = () => pop.current?.querySelector<HTMLElement>('.cal-grid [tabindex="0"]')?.focus();

  // The page moving under an open calendar would leave it hanging in the wrong place.
  useEffect(() => {
    if (!open) return;
    const onScroll = (event: Event) => { if (!pop.current?.contains(event.target as Node)) hide(); };
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [open]);

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); hide(); input.current?.focus(); } // closes the calendar, not the window behind it
  };
  const onGridKey = (event: KeyboardEvent) => {
    const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>)[event.key];
    const months = ({ PageUp: -1, PageDown: 1 } as Record<string, number>)[event.key];
    if (view !== 'days' || (!step && !months)) return;
    event.preventDefault();
    const next = step ? addDays(cursor, step) : addMonths(cursor, months!);
    flushSync(() => go(min && next < min ? min : max && next > max ? max : next));
    focusDay();
  };
  const turn = (by: number) => { const next = addMonths(cursor, view === 'days' ? by : by * (view === 'months' ? 12 : 144)); if (next >= '1900' && next < '2200') { go(next); setSlide(by); } };
  const firstYear = year - (year % 12);
  const heading = view === 'days' ? `${MONTHS[month]} ${year}` : view === 'months' ? String(year) : `${firstYear} – ${firstYear + 11}`;
  const has = (from: string, to: string) => (!max || from <= max) && (!min || to >= min);

  return (
    <span className="date-in" style={style} onKeyDown={onKey}>
      <input ref={input} id={id} className={`${className} num`} type="text" autoComplete="off" placeholder="dd-mm-yyyy" title={title} aria-label={label} aria-haspopup="dialog" aria-expanded={open} aria-controls={popId} aria-invalid={wrong || undefined}
        // A phone opens the calendar, not the keyboard over it.
        inputMode={window.matchMedia('(pointer: coarse)').matches ? 'none' : 'numeric'}
        disabled={disabled} maxLength={10} value={draft ?? (value ? dayText(value) : '')}
        onPointerDown={() => { wasOpen.current = open; }} onClick={() => { if (!wasOpen.current) show(); }}
        onChange={event => {
          const next = event.target.value; setDraft(next);
          const iso = parseDay(next);
          if (!next.trim()) onChange(''); else if (iso && allowed(iso)) { onChange(iso); go(iso); }
        }}
        onBlur={() => setDraft(null)}
        onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); show(); focusDay(); } else if (event.key === 'Tab') { if (!event.shiftKey) hide(); } else if (event.key === 'Enter' && open) { event.preventDefault(); hide(); } }} />
      <HiOutlineCalendar className="date-icon" aria-hidden="true" />
      <div ref={pop} id={popId} popover="auto" className="cal" role="dialog" aria-label={`${label ?? 'Date'}: choose a day`} onToggle={event => setOpen(event.newState === 'open')} onClick={event => event.preventDefault()} onKeyDown={onGridKey}>
        {open && <>
          <header>
            <button type="button" className="cal-nav" aria-label="Previous" onClick={() => turn(-1)}><HiOutlineChevronLeft aria-hidden="true" /></button>
            <button type="button" className="cal-title" aria-live="polite" title={view === 'years' ? undefined : 'Choose month and year'} onClick={() => setView(view === 'days' ? 'months' : 'years')}>{heading}</button>
            <button type="button" className="cal-nav" aria-label="Next" onClick={() => turn(1)}><HiOutlineChevronRight aria-hidden="true" /></button>
          </header>
          {view === 'days' ? <>
            <div className="cal-week" aria-hidden="true">{WEEK.map(name => <span key={name}>{name}</span>)}</div>
            <div key={cursor.slice(0, 7)} className="cal-grid" data-slide={slide}>
              {monthDays(year, month).map(iso => (
                <button key={iso} type="button" tabIndex={iso === cursor ? 0 : -1} disabled={!allowed(iso)} aria-label={dayText(iso)} aria-pressed={iso === value} aria-current={iso === today ? 'date' : undefined}
                  data-out={iso.slice(0, 7) !== cursor.slice(0, 7) || undefined} data-range={(min && value && iso >= min && iso < value) || undefined} onClick={() => pick(iso)}>{Number(iso.slice(8))}</button>
              ))}
            </div>
          </> : (
            <div key={view + heading} className="cal-grid big" data-slide={slide}>
              {view === 'months' ? MONTHS.map((name, i) => {
                const key = `${year}-${String(i + 1).padStart(2, '0')}`;
                return <button key={name} type="button" disabled={!has(`${key}-01`, `${key}-31`)} aria-pressed={value.slice(0, 7) === key} aria-current={today.slice(0, 7) === key ? 'date' : undefined} onClick={() => { setSlide(0); setCursor(addMonths(cursor, i - month)); setView('days'); }}>{name.slice(0, 3)}</button>;
              }) : Array.from({ length: 12 }, (_, i) => firstYear + i).map(entry => (
                <button key={entry} type="button" disabled={!has(`${entry}-01-01`, `${entry}-12-31`)} aria-pressed={value.slice(0, 4) === String(entry)} aria-current={today.slice(0, 4) === String(entry) ? 'date' : undefined} onClick={() => { setSlide(0); setCursor(addMonths(cursor, (entry - year) * 12)); setView('months'); }}>{entry}</button>
              ))}
            </div>
          )}
          <footer>
            <button type="button" disabled={!allowed(today)} onClick={() => pick(today)}>Today</button>
            {QUICK.map(days => <button key={days} type="button" title={dayText(addDays(today, days))} aria-label={`${days} days from today`} disabled={!allowed(addDays(today, days))} onClick={() => pick(addDays(today, days))}>+{days}d</button>)}
            <button type="button" className="cal-clear" disabled={!value} onClick={() => pick('')}>Clear</button>
          </footer>
        </>}
      </div>
    </span>
  );
}
