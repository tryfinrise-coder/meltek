import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HiCheck, HiChevronDown, HiX } from 'react-icons/hi';

/** `code`, `name`, `mark` and `tag` are for the wide list (see `note`); the label is what is searched and what shows once chosen. */
export interface Choice { value: string; label: string; code?: string; name?: string; tag?: string; mark?: string }

const SHOWN = 80;
/** Five 30px rows plus the list's padding: longer lists scroll. */
const LIST_HEIGHT = 5 * 30 + 8;

/** The text with what was typed picked out. */
function Found({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return text;
  const parts = text.split(new RegExp(`(${words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi'));
  return parts.map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}

/** A dropdown you can type in to narrow the choices. The list floats above the page so a scrolling form cannot clip it.
 * With `note` the list is wide, one line per choice, with the note and the count on top. */
export function SearchSelect({ id, label, value, options, onChange, className = '', note, empty = 'Nothing left to choose.' }: {
  id?: string; label?: string; value: string; options: Choice[]; onChange: (value: string) => void; className?: string; note?: string; empty?: string;
}) {
  const listId = useId();
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<{ left: number; width: number; top?: number; bottom?: number; maxHeight: number } | null>(null);

  const current = options.find(option => option.value === value);
  const words = useMemo(() => query.toLowerCase().split(/\s+/).filter(Boolean), [query]);
  const matches = useMemo(() => {
    return words.length ? options.filter(option => { const text = option.label.toLowerCase(); return words.every(word => text.includes(word)); }) : options;
  }, [options, words]);
  const shown = matches.slice(0, SHOWN);

  const show = () => {
    const rect = box.current?.getBoundingClientRect();
    if (!rect) return;
    const below = window.innerHeight - rect.bottom - 12;
    const wide = note !== undefined;
    const up = below < (wide ? 300 : 180) && rect.top > below;
    const width = wide ? Math.min(660, window.innerWidth - 24) : Math.max(rect.width, 220);
    setPlace({
      left: wide ? Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)) : rect.left, width, maxHeight: Math.min(wide ? 360 : LIST_HEIGHT, Math.max(96, up ? rect.top - 12 : below)),
      ...(up ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
    });
    setQuery(''); setActive(Math.max(0, options.findIndex(option => option.value === value))); setOpen(true);
  };
  const pick = (choice: Choice | undefined) => { if (choice) onChange(choice.value); setOpen(false); };

  useEffect(() => {
    if (!open) return;
    const away = (event: Event) => {
      const target = event.target as Node;
      if (!box.current?.contains(target) && !list.current?.contains(target)) setOpen(false);
    };
    // The list is pinned to where the box was; if the page moves underneath it, close rather than float adrift.
    const moved = (event: Event) => { if (!list.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', moved);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('scroll', moved, true); window.removeEventListener('resize', moved); };
  }, [open]);
  useEffect(() => { if (open) list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' }); }, [open, active]);

  const onKey = (event: React.KeyboardEvent) => {
    if (!open) { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) { event.preventDefault(); show(); } return; }
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive(at => Math.min(shown.length - 1, at + 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(at => Math.max(0, at - 1)); }
    else if (event.key === 'Enter') { event.preventDefault(); pick(shown[active]); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); } // closes the list, not the window behind it
    else if (event.key === 'Tab') { if (query) pick(shown[active]); else setOpen(false); } // like a spreadsheet: type, Tab, next field
  };

  return (
    <div ref={box} className={`m-combo ${className}`} data-open={open}>
      <input id={id} aria-label={label} className="m-input" role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" autoComplete="off" title={open ? undefined : current?.label}
        aria-activedescendant={open && shown[active] ? `${listId}-${active}` : undefined}
        placeholder={open ? (current?.label ?? 'Type to search…') : 'Select'} value={open ? query : (current?.label ?? value)}
        onChange={event => { setQuery(event.target.value); setActive(0); if (!open) show(); }}
        onMouseDown={() => { if (!open) show(); }} onKeyDown={onKey} />
      {value && !open
        ? <button type="button" className="m-combo-clear" aria-label={`Clear ${label ?? 'the choice'}`} tabIndex={-1} onClick={() => onChange('')}><HiX aria-hidden="true" /></button>
        : <HiChevronDown className="m-combo-arrow" aria-hidden="true" />}
      {open && place && createPortal(
        <ul ref={list} id={listId} role="listbox" className={`m-combo-list ${note === undefined ? '' : 'wide'}`} style={place}>
          {note !== undefined && <li className="m-combo-head" role="presentation"><span title={note}>{note}</span><b className="num">{matches.length}</b></li>}
          {shown.map((option, index) => (
            <li key={option.value} id={`${listId}-${index}`} role="option" aria-selected={option.value === value} data-active={index === active}
              onMouseEnter={() => setActive(index)} onMouseDown={event => event.preventDefault()} onClick={() => pick(option)}>
              {note === undefined ? <span>{option.label}</span> : <>
                <span className="m-code"><Found text={option.code ?? ''} words={words} /></span>
                <span className="m-combo-name" title={option.name}><Found text={option.name ?? option.label} words={words} /></span>
                {option.mark && <span className="m-combo-mark">{option.mark}</span>}
                {option.tag && <span className="m-chip" data-tag={option.tag}>{option.tag}</span>}
              </>}{option.value === value && <HiCheck aria-hidden="true" />}
            </li>
          ))}
          {shown.length === 0 && <li className="m-combo-none" role="presentation">{query ? <>Nothing matches “{query}”.</> : empty}</li>}
          {matches.length > SHOWN && <li className="m-combo-none" role="presentation">Showing {SHOWN} of {matches.length}. Type more to narrow it down.</li>}
        </ul>, document.body,
      )}
    </div>
  );
}
