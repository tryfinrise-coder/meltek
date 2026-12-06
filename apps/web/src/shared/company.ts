import { useSyncExternalStore } from 'react';
import type { MasterRecord } from '@meltek/schema';

// The company chosen in the top bar ('' = all companies). Remembered on this computer only.
const KEY = 'meltek-company';
const EVENT = 'meltek-company';

const read = (): string => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } };
const subscribe = (notify: () => void) => {
  window.addEventListener(EVENT, notify);
  window.addEventListener('storage', notify); // another tab switched
  return () => { window.removeEventListener(EVENT, notify); window.removeEventListener('storage', notify); };
};

export function setCompany(name: string) {
  try { if (name) localStorage.setItem(KEY, name); else localStorage.removeItem(KEY); } catch { /* private window: lasts until reload */ }
  window.dispatchEvent(new Event(EVENT));
}

export function useCompany(): string {
  return useSyncExternalStore(subscribe, read, () => '');
}

/** A record with no companies ticked is allowed for every company. */
export function allowedFor(record: Pick<MasterRecord, 'data'>, company: string): boolean {
  const companies = record.data.companies;
  return !company || !Array.isArray(companies) || companies.length === 0 || companies.includes(company);
}
