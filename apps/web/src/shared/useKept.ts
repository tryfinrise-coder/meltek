import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/**
 * useState for a page's search, filters, sort and tab: kept per page address in this browser tab, so a refresh
 * does not lose them. Closing the tab or signing out starts afresh. A null name is not kept.
 */
export function useKept<T>(name: string | null, start: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [key] = useState(() => (name === null ? null : `meltek-keep:${window.location.pathname}:${name}`));
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = key === null ? null : sessionStorage.getItem(key);
      if (saved !== null) return JSON.parse(saved) as T;
    } catch { /* private window: lasts until reload */ }
    return start instanceof Function ? start() : start;
  });
  useEffect(() => {
    try { if (key !== null) sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* private window */ }
  }, [key, value]);
  return [value, setValue];
}

/** Sets what a page will find kept when it opens, e.g. the bell opening a list on its overdue rows. */
export function presetKept(path: string, values: Record<string, unknown>): void {
  try { for (const [name, value] of Object.entries(values)) sessionStorage.setItem(`meltek-keep:${path}:${name}`, JSON.stringify(value)); } catch { /* private window */ }
}
