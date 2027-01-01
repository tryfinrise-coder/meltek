import { TextInput } from 'flowbite-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { IconType } from 'react-icons';
import { HiOutlineExclamation, HiOutlineQuestionMarkCircle, HiX } from 'react-icons/hi';
import { Button, Callout } from './primitives';

/**
 * Confirmation before anything that cannot be undone.
 *
 * Deletes say what will go with the record, and a destructive one can require the name
 * to be typed. Nothing here is a generic "Are you sure?" — the operator is told exactly
 * what is about to happen (§16).
 */
export function ConfirmDialog({
  open, onClose, onConfirm, title, children, confirmLabel = 'Delete', dismissLabel = 'Cancel',
  tone = 'warning', icon, busy, error, typeToConfirm,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  children: ReactNode;
  confirmLabel?: string;
  /** The button that changes nothing; name it when the action itself is a cancellation. */
  dismissLabel?: string;
  tone?: 'warning' | 'primary';
  /** In place of the question or warning mark. */
  icon?: IconType;
  busy?: boolean;
  error?: string | null;
  /** When set, the operator must type this exactly before the action is enabled. */
  typeToConfirm?: string;
}) {
  const [typed, setTyped] = useState('');
  useEffect(() => { if (open) setTyped(''); }, [open]);
  const reduce = useReducedMotion();
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  // Escape closes only this window, and Tab stays inside it.
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); close.current(); }
      if (event.key !== 'Tab' || !box.current) return;
      const stops = [...box.current.querySelectorAll<HTMLElement>('button:not(:disabled), input')];
      const first = stops[0], last = stops[stops.length - 1];
      if (!box.current.contains(document.activeElement)) { event.preventDefault(); first?.focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    // Cancel takes the focus, so Enter never confirms by accident.
    if (!typeToConfirm) box.current?.querySelector<HTMLElement>('.cf-actions button')?.focus();
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); before?.focus?.(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const armed = !typeToConfirm || typed.trim() === typeToConfirm;
  const Icon = icon ?? (tone === 'warning' ? HiOutlineExclamation : HiOutlineQuestionMarkCircle);

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div className="cf-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}
          onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
          <motion.div ref={box} className={`cf-box ${tone}`} role="alertdialog" aria-modal="true" aria-labelledby={titleId}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.9, y: 18 }} animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, ...(reduce ? {} : { scale: 0.96, y: 8 }), transition: { duration: 0.12 } }} transition={{ type: 'spring', stiffness: 420, damping: 30 }}>
            <button type="button" className="cf-close" aria-label="Close" disabled={busy} onClick={onClose}><HiX aria-hidden="true" /></button>
            <motion.span className="cf-icon" aria-hidden="true" initial={reduce ? false : { scale: 0.4, rotate: -20 }} animate={{ scale: 1, rotate: 0 }}
              transition={{ type: 'spring', stiffness: 380, damping: 16, delay: 0.06 }}><Icon /></motion.span>
            <h3 id={titleId}>{title}</h3>
            <div className="cf-body">
              {children}
              {typeToConfirm && (
                <label className="flex flex-col gap-1.5 text-left">
                  <span className="label">
                    Type <span className="mono text-[var(--text)]">{typeToConfirm}</span> to confirm
                  </span>
                  <TextInput value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus />
                </label>
              )}
              {error && <Callout tone="warn" title="That did not work">{error}</Callout>}
            </div>
            <div className="cf-actions">
              <Button variant="ghost" onClick={onClose} disabled={busy}>{dismissLabel}</Button>
              <Button variant="primary" onClick={onConfirm} disabled={busy || !armed}>{busy ? 'Working…' : confirmLabel}</Button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
