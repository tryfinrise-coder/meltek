import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { HiDotsVertical } from 'react-icons/hi';

export interface RowMenuItem { label: string; icon: ReactNode; onClick: () => void; danger?: boolean; hint?: string }

/** "⋮" button (or a named main button, when `face` is given) with a small menu. The menu floats above the page so the scrolling table cannot clip it. */
export function RowMenu({ label, items, face, disabled }: { label: string; items: RowMenuItem[]; face?: ReactNode; disabled?: boolean }) {
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ top?: number; bottom?: number; right: number } | null>(null);

  const open = () => {
    const rect = button.current?.getBoundingClientRect();
    if (!rect) return;
    const up = window.innerHeight - rect.bottom < items.length * 36 + 24;
    setAt({ right: window.innerWidth - rect.right, ...(up ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }) });
  };
  const close = (refocus = false) => { setAt(null); if (refocus) button.current?.focus(); };

  useEffect(() => {
    if (!at) return;
    menu.current?.querySelector('button')?.focus();
    const away = (event: Event) => { const target = event.target as Node; if (!menu.current?.contains(target) && !button.current?.contains(target)) close(); };
    const moved = (event: Event) => { if (!menu.current?.contains(event.target as Node)) close(); };
    // Capture and stop: Escape closes only this menu, not the page or panel behind it.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopImmediatePropagation(); close(true); return; }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault(); event.stopImmediatePropagation();
      const all = [...(menu.current?.querySelectorAll('button') ?? [])];
      const now = all.indexOf(document.activeElement as HTMLButtonElement);
      all[(now + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
    };
    document.addEventListener('pointerdown', away);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', moved);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', away); window.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', moved); window.removeEventListener('keydown', onKey, true);
    };
  }, [at]);

  return (
    <>
      <button ref={button} type="button" className={face ? 'm-btn primary' : 'm-icon-btn'} title={face ? undefined : 'More actions'} aria-label={face ? undefined : label} disabled={disabled} aria-haspopup="menu" aria-expanded={Boolean(at)}
        onClick={() => (at ? close() : open())}>{face ?? <HiDotsVertical aria-hidden="true" />}</button>
      {at && createPortal(
        <div ref={menu} className="m-row-menu" role="menu" style={at}>
          {items.map(item => (
            <button key={item.label} type="button" role="menuitem" className={item.danger ? 'danger' : ''} onClick={() => { close(true); item.onClick(); }}>
              {item.icon}<span>{item.label}</span>{item.hint && <kbd>{item.hint}</kbd>}
            </button>
          ))}
        </div>, document.body,
      )}
    </>
  );
}
