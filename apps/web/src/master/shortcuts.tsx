import { AnimatePresence, motion } from 'motion/react';
import { useEffect } from 'react';
import { HiX } from 'react-icons/hi';

/** Mac keyboards say ⌘ and ⌥ where Windows says Ctrl and Alt. */
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const MOD = IS_MAC ? '⌘' : 'Ctrl';
export const ALT = IS_MAC ? '⌥' : 'Alt';

/** Ctrl on Windows, ⌘ on Mac. */
export const modKey = (event: KeyboardEvent | React.KeyboardEvent) => (IS_MAC ? event.metaKey : event.ctrlKey);

/** True while the person is typing, so single-letter shortcuts stay out of the way. */
export const typing = (event: KeyboardEvent) => Boolean((event.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]'));

const GROUPS: { title: string; keys: [string[], string][] }[] = [
  { title: 'List', keys: [
    [['/'], 'Search'], [[MOD, 'K'], 'Search'], [['Esc'], 'Clear the search (while in it)'],
    [[ALT, 'N'], 'Add a new record'], [[ALT, 'F'], 'Open filters'], [[ALT, 'I'], 'Import from Excel'], [[ALT, 'E'], 'Export to Excel'],
    [[ALT, 'R'], 'Reset search, filters and sorting'], [[ALT, '→'], 'Next page'], [[ALT, '←'], 'Previous page'],
    [['Tab'], 'Move between rows and buttons'], [['Enter'], 'Open the focused record'], [[MOD, 'D'], 'Duplicate the focused record'],
  ] },
  { title: 'Record details', keys: [
    [['↑'], 'Previous record'], [['↓'], 'Next record'], [['E'], 'Edit'], [[MOD, 'D'], 'Duplicate'], [['Esc'], 'Close'],
  ] },
  { title: 'Add / edit window', keys: [
    [[MOD, 'S'], 'Save'], [[MOD, 'Enter'], 'Save'], [[MOD, 'Shift', 'S'], 'Save and add another'],
    [['Tab'], 'Next field (also picks the highlighted choice)'], [['Shift', 'Tab'], 'Previous field'], [['Esc'], 'Close the list, then the window'],
  ] },
  { title: 'Anywhere', keys: [[['?'], 'Show these shortcuts'], [['Esc'], 'Close the window on top']] },
];

/** The list of keyboard shortcuts. */
export function ShortcutHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape' || event.key === '?' || (event.code === 'Slash' && event.shiftKey)) { event.stopImmediatePropagation(); onClose(); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="m-import-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div className="m-keys" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={event => event.stopPropagation()}
            initial={{ opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8 }} transition={{ type: 'spring', stiffness: 340, damping: 28 }}>
            <header><h2>Keyboard shortcuts</h2><button type="button" className="m-icon-btn" aria-label="Close" autoFocus onClick={onClose}><HiX aria-hidden="true" /></button></header>
            <div className="m-keys-body">
              {GROUPS.map(group => (
                <section key={group.title}>
                  <h3>{group.title}</h3>
                  <dl>{group.keys.map(([combo, what]) => (
                    <div key={combo.join('+') + what}><dt>{combo.map((key, at) => <kbd key={at}>{key}</kbd>)}</dt><dd>{what}</dd></div>
                  ))}</dl>
                </section>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
