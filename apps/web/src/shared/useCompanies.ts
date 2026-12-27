import { useQuery } from '@tanstack/react-query';
import { useCurrentUser, usePermission } from '../auth/session';
import { api } from './api';

/** The companies this account can work for. `allowed` is the account's own list (null = every company); `known` is false until the names are loaded. */
export function useCompanies() {
  const canView = usePermission('master.vertical.view');
  const user = useCurrentUser();
  const verticals = useQuery({ queryKey: ['master', 'vertical'], queryFn: () => api.listMaster('vertical'), enabled: canView });
  const allowed = user?.companies?.length ? user.companies : null;
  const names = allowed ?? (verticals.data ?? []).filter(record => record.status === 'active').map(record => String(record.data.name ?? '')).filter(Boolean);
  return { allowed, names, known: Boolean(allowed || verticals.data), loading: !allowed && verticals.isLoading };
}
