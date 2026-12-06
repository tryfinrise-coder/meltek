import type { MasterKind, MasterRecord } from '@meltek/schema';
import type { Store } from '../store/index.js';

/*
 * shortcut: custom roles are rows of the generic master table under the private kind 'role',
 * like attachments, so all three stores hold them with no new table. Move to their own table if
 * roles ever need more than a name, a description and ticks.
 */
export const ROLE_KIND = 'role' as unknown as MasterKind;

export async function findRole(store: Store, id: string): Promise<MasterRecord | null> {
  const record = id ? await store.getMaster(id) : null;
  return record && record.kind === ROLE_KIND ? record : null;
}

