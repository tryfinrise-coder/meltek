import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Modal, ModalBody, ModalFooter } from 'flowbite-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  HiChevronDown, HiChevronUp, HiOutlineBan, HiOutlineCheckCircle, HiOutlineClipboardCopy, HiOutlineDownload, HiOutlineEye, HiOutlineEyeOff,
  HiOutlineKey, HiOutlineSearch, HiOutlineTable, HiOutlineUserGroup, HiOutlineViewList, HiOutlineShieldCheck, HiLockClosed, HiPencil, HiPlus, HiTrash, HiX,
} from 'react-icons/hi';
import { saveWorkbook } from '../shared/xlsxWriter';
import { RowMenu } from '../master/RowMenu';
import { PERMISSION_PAGES, ROLES, ROLE_DESCRIPTION, ROLE_LABEL, ROLE_PERMISSIONS, type CustomRole, type Permission, type PermissionPage, type Role } from '@meltek/schema';
import { api, ApiError, type AccountUser } from '../shared/api';
import { useCurrentUser, usePermission } from '../auth/session';
import { SelectField, TextField } from '../shared/fields';
import { ConfirmDialog } from '../shared/ConfirmDialog';
import { Badge, Button, Callout, Skeleton } from '../shared/primitives';


/** The Users page: its own screen, opened from Users in the menu. */
export function UsersPage() {
  const canManage = usePermission('users.manage');
  return (
    canManage ? <UsersPanel /> : (
      <div className="uz">
        <header className="uz-hero"><div className="uz-hero-title"><span className="uz-hero-icon"><HiOutlineUserGroup aria-hidden="true" /></span><div><h1>Users</h1></div></div></header>
        <Callout tone="warn" title="Administrators only">Ask an administrator if you need an account added or changed.</Callout>
      </div>
    )
  );
}

/** Account administration. Only an administrator can reach this. */
export function UsersPanel() {
  const qc = useQueryClient();
  const me = useCurrentUser();
  const users = useQuery({ queryKey: ['users'], queryFn: api.users });
  const [dialog, setDialog] = useState<{ mode: 'add' } | { mode: 'edit'; user: AccountUser; tab?: DialogTab } | null>(null);
  const [view, setView] = useState<'list' | 'matrix'>('list');
  const searchBox = useRef<HTMLInputElement>(null);
  // '/' jumps to the search box, Alt+N adds an account; both stay out of the way while typing or with a window open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (dialog || target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
      if (event.key === '/') { event.preventDefault(); searchBox.current?.focus(); }
      else if (event.altKey && event.code === 'KeyN') { event.preventDefault(); setDialog({ mode: 'add' }); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog]);
  const [pendingDelete, setPendingDelete] = useState<AccountUser | null>(null);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [section, setSection] = useState<'people' | 'roles'>('people');
  const roles = useRoles();
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'disabled'>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 });
  const [picked, setPicked] = useState<string[]>([]);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const refresh = () => { void qc.invalidateQueries({ queryKey: ['users'] }); };

  const remove = useMutation({
    mutationFn: (u: AccountUser) => api.deleteUser(u.id),
    onSuccess: () => { refresh(); setPendingDelete(null); },
  });

  const setActive = useMutation({
    mutationFn: ({ u, isActive }: { u: AccountUser; isActive: boolean }) =>
      api.updateUser(u.id, { isActive }),
    onSuccess: refresh,
  });

  // One request per account, in turn; the first refusal stops the run and is shown.
  const bulk = useMutation({
    mutationFn: async (body: { isActive?: boolean; role?: Role; customRole?: string | null; permissions?: null }) => {
      for (const id of picked) await api.updateUser(id, body);
    },
    onMutate: () => setBulkError(null),
    onError: (err) => setBulkError(err instanceof ApiError ? err.message : 'Some accounts could not be changed.'),
    onSettled: () => { refresh(); setPicked([]); },
  });

  const rows = users.data ?? [];
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = rows.filter(u => (roleFilter === 'all' || roleKeyOf(u) === roleFilter)
    && (statusFilter === 'all' || (statusFilter === 'active') === u.isActive)
    && words.every(word => `${u.name} ${u.email} ${roleInfo(roleKeyOf(u), roles).label}`.toLowerCase().includes(word)))
    .sort((x, y) => sortValue(x, sort.key, roles) < sortValue(y, sort.key, roles) ? -sort.dir : sortValue(x, sort.key, roles) > sortValue(y, sort.key, roles) ? sort.dir : 0);
  const selectable = shown.filter(u => u.id !== me?.id && !u.isProtected);
  const allPicked = selectable.length > 0 && selectable.every(u => picked.includes(u.id));
  const head = (key: SortKey, label: string) => (
    <th aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="ux-sort" onClick={() => setSort(previous => ({ key, dir: previous.key === key ? (previous.dir === 1 ? -1 : 1) : 1 }))}>
        {label}{sort.key === key && (sort.dir === 1 ? <HiChevronUp aria-hidden="true" /> : <HiChevronDown aria-hidden="true" />)}
      </button>
    </th>
  );
  const exportExcel = () => saveWorkbook(`Meltek_users_${new Date().toISOString().slice(0, 10)}.xlsx`, [{
    name: 'Users', freezeColumns: 1,
    columns: [{ header: 'Name', width: 26 }, { header: 'Email', width: 32 }, { header: 'Role', width: 14 }, { header: 'Access', width: 22 },
      { header: 'Status', kind: 'status' }, { header: 'Last signed in', width: 20 }, { header: 'Created', width: 20 }],
    rows: shown.map(u => [u.name, u.email, roleInfo(roleKeyOf(u), roles).label,
      u.role === 'admin' ? 'Everything' : `${pagesWith(effectiveOf(u, roles)!)} of ${PERMISSION_PAGES.length} pages${u.permissions ? ' (custom)' : ''}`,
      u.isActive ? 'Active' : 'Inactive', u.lastSignInAt ? new Date(u.lastSignInAt).toLocaleString('en-IN') : 'Never', new Date(u.createdAt).toLocaleString('en-IN')]),
  }]);
  const filtered = Boolean(words.length) || roleFilter !== 'all' || statusFilter !== 'all';
  const stats = [
    { label: 'Accounts', value: rows.length, tone: '' },
    { label: 'Active', value: rows.filter(u => u.isActive).length, tone: 'ok' },
    { label: 'Disabled', value: rows.filter(u => !u.isActive).length, tone: 'off' },
    { label: 'Custom access', value: rows.filter(u => u.role !== 'admin' && u.permissions).length, tone: 'info' },
  ];
  const selected = rows.find(u => u.id === selectedId) ?? shown[0] ?? null;

  return (
    <div className="uz">
      <header className="uz-hero">
        <div className="uz-hero-title">
          <span className="uz-hero-icon"><HiOutlineUserGroup aria-hidden="true" /></span>
          <div>
            <h1>Users</h1>
            <p>Who can sign in, and what each person can see and change on every page.</p>
          </div>
        </div>
        <div className="uz-section" role="tablist" aria-label="Section">
          <button type="button" role="tab" aria-selected={section === 'people'} onClick={() => setSection('people')}><HiOutlineUserGroup aria-hidden="true" />People</button>
          <button type="button" role="tab" aria-selected={section === 'roles'} onClick={() => setSection('roles')}><HiOutlineShieldCheck aria-hidden="true" />Roles &amp; permissions<span className="num">{ROLES.length + roles.length}</span></button>
        </div>
        <dl className="uz-metrics">
          {stats.map(stat => (
            <div key={stat.label} className={`uz-metric ${stat.tone}`}>
              <dt>{stat.label}</dt>
              <dd className="num">{users.isLoading ? '–' : stat.value}</dd>
            </div>
          ))}
        </dl>
        <div className="uz-hero-actions">
          <button type="button" className="ux-tool" title="Download the list as Excel" onClick={exportExcel} disabled={!shown.length}>
            <HiOutlineDownload aria-hidden="true" />Export
          </button>
          <Button size="sm" variant="primary" title="Alt+N" onClick={() => setDialog({ mode: 'add' })}>
            <HiPlus className="mr-1.5 h-4 w-4" aria-hidden /> Add account
          </Button>
        </div>
      </header>

      {section === 'roles' ? <RolesView users={rows} /> : (
      <div className="uz-body">
      <section className="ux-card uz-main">
        <div className="uz-tabs" role="tablist" aria-label="Status">
          {([['all', 'All accounts', rows.length], ['active', 'Active', rows.filter(u => u.isActive).length], ['disabled', 'Disabled', rows.filter(u => !u.isActive).length]] as const).map(([key, label, count]) => (
            <button key={key} type="button" role="tab" aria-selected={statusFilter === key} onClick={() => setStatusFilter(key)}>
              {label}<span className="num">{count}</span>
            </button>
          ))}
        </div>
        <div className="ux-toolbar">
          <label className="ux-search">
            <HiOutlineSearch aria-hidden="true" />
            <input ref={searchBox} type="search" placeholder="Search name, email or role  ( / )" value={search} aria-label="Search accounts"
              onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === 'Escape') setSearch(''); }} />
          </label>
          <div className="ux-segments" role="group" aria-label="Filter by role">
            {['all', ...ROLES, ...roles.map(role => `custom:${role.id}`)].map(role => (
              <button key={role} type="button" aria-pressed={roleFilter === role} onClick={() => setRoleFilter(role)}>
                {role === 'all' ? 'All roles' : roleInfo(role, roles).label}
                <span className="num">{role === 'all' ? rows.length : rows.filter(u => roleKeyOf(u) === role).length}</span>
              </button>
            ))}
          </div>
          <div className="ux-view ux-add" role="group" aria-label="View">
            <button type="button" aria-pressed={view === 'list'} title="List" onClick={() => setView('list')}><HiOutlineViewList aria-hidden="true" />List</button>
            <button type="button" aria-pressed={view === 'matrix'} title="Who can do what, on every page" onClick={() => setView('matrix')}><HiOutlineTable aria-hidden="true" />Access map</button>
          </div>
        </div>

        {picked.length > 0 && (
          <div className="ux-bulk" role="region" aria-label="Bulk actions">
            <b>{picked.length} selected</b>
            <button type="button" disabled={bulk.isPending} onClick={() => bulk.mutate({ isActive: true })}><HiOutlineCheckCircle aria-hidden="true" />Enable</button>
            <button type="button" disabled={bulk.isPending} onClick={() => bulk.mutate({ isActive: false })}><HiOutlineBan aria-hidden="true" />Disable</button>
            <label>Set role
              <select className="m-input" value="" disabled={bulk.isPending} onChange={(e) => { if (e.target.value) bulk.mutate(roleChange(e.target.value)); }}>
                <option value="">Choose…</option>
                <RoleOptions roles={roles} />
              </select>
            </label>
            <button type="button" className="ux-bulk-clear" onClick={() => setPicked([])}>Clear selection</button>
          </div>
        )}
        {bulkError && <div className="px-5 pt-3"><Callout tone="warn" title="Not every account changed">{bulkError}</Callout></div>}
        {setActive.error instanceof ApiError && (
          <div className="px-5 pb-3"><Callout tone="warn" title="That change was refused">{setActive.error.message}</Callout></div>
        )}
        {users.isLoading && <div className="p-5"><Skeleton className="h-24 w-full" /></div>}

        {rows.length > 0 && view === 'matrix' && (
          <AccessMap users={shown} onOpen={user => setDialog({ mode: 'edit', user, tab: 'access' })} />
        )}
        {rows.length > 0 && view === 'list' && (
          <div className="overflow-x-auto">
            <table className="ux-table">
              <thead>
                <tr>
                  <th className="ux-check"><input type="checkbox" aria-label="Select all shown" checked={allPicked} disabled={!selectable.length}
                    onChange={() => setPicked(allPicked ? [] : selectable.map(u => u.id))} /></th>
                  {head('name', 'Person')}{head('role', 'Role')}{head('access', 'Access')}{head('status', 'Status')}{head('last', 'Last signed in')}<th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {shown.map(u => {
                  const isSelf = u.id === me?.id;
                  // The built-in administrator is the way back in, so the controls that would strand the works are left out.
                  const locked = u.isProtected;
                  const list = effectiveOf(u, roles);
                  const pages = list ? pagesWith(list) : PERMISSION_PAGES.length;
                  return (
                    <tr key={u.id} className={`${u.isActive ? '' : 'off'} ${picked.includes(u.id) ? 'picked' : ''} ${selected?.id === u.id ? 'sel' : ''}`}
                      onClick={() => setSelectedId(u.id)} onDoubleClick={() => setDialog({ mode: 'edit', user: u })}>
                      <td className="ux-check">
                        {!isSelf && !locked && <input type="checkbox" aria-label={`Select ${u.name}`} checked={picked.includes(u.id)} onClick={event => event.stopPropagation()}
                          onChange={() => setPicked(previous => previous.includes(u.id) ? previous.filter(id => id !== u.id) : [...previous, u.id])} />}
                      </td>
                      <td>
                        <button type="button" className="ux-person" onClick={() => setSelectedId(u.id)} title="Show details (double-click to edit)">
                          <span className="ux-avatar" style={{ '--h': hue(u.name) } as CSSProperties}>{initials(u.name)}</span>
                          <span className="ux-who">
                            <b>{u.name}{isSelf && <em>you</em>}{locked && <Badge tone="info">built-in</Badge>}</b>
                            <small>{u.email}</small>
                          </span>
                        </button>
                      </td>
                      <td><RoleBadge roleKey={roleKeyOf(u)} roles={roles} /></td>
                      <td>
                        <div className="ux-access" title={list ? `${pages} of ${PERMISSION_PAGES.length} pages` : 'Everything, including users'}>
                          <span className="ux-meter"><i style={{ width: `${(pages / PERMISSION_PAGES.length) * 100}%` }} /></span>
                          <span>{list ? `${pages}/${PERMISSION_PAGES.length} pages` : 'Everything'}</span>
                          {u.role !== 'admin' && u.permissions && <span className="ux-custom">custom</span>}
                        </div>
                      </td>
                      <td>
                        <button type="button" role="switch" aria-checked={u.isActive} className="ux-switch" disabled={isSelf || locked || setActive.isPending}
                          title={locked ? 'The built-in administrator cannot be disabled' : isSelf ? 'You cannot disable your own account' : u.isActive ? 'Disable, signing them out everywhere' : 'Re-enable'}
                          onClick={(event) => { event.stopPropagation(); setActive.mutate({ u, isActive: !u.isActive }); }}>
                          <span aria-hidden="true" />{u.isActive ? 'Active' : 'Disabled'}
                        </button>
                      </td>
                      <td className="ux-when" title={u.lastSignInAt ? new Date(u.lastSignInAt).toLocaleString('en-IN') : undefined}>
                        {u.lastSignInAt ? ago(u.lastSignInAt) : <span className="text-[var(--text-3)]">Never</span>}
                      </td>
                      <td>
                        <div className="ux-actions" onClick={event => event.stopPropagation()}>
                          <button type="button" className="m-icon-btn" aria-label={`Edit ${u.name}`} title="Edit access and details" onClick={() => setDialog({ mode: 'edit', user: u })}><HiPencil aria-hidden="true" /></button>
                          {!isSelf && !locked && (
                            <RowMenu label={`More actions for ${u.name}`} items={[
                              { label: u.isActive ? 'Disable account' : 'Enable account', icon: u.isActive ? <HiOutlineBan aria-hidden="true" /> : <HiOutlineCheckCircle aria-hidden="true" />, onClick: () => setActive.mutate({ u, isActive: !u.isActive }) },
                              { label: 'Delete account', icon: <HiTrash aria-hidden="true" />, danger: true, onClick: () => setPendingDelete(u) },
                            ]} />
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {shown.length > 0 && rows.length < 4 && !filtered && (
              <div className="uz-invite">
                <span className="uz-invite-art" aria-hidden="true"><HiOutlineUserGroup /></span>
                <b>Bring the rest of the team in</b>
                <span>Add an account for each person, pick a role, then fine-tune what they can open on every page.</span>
                <Button size="sm" variant="primary" onClick={() => setDialog({ mode: 'add' })}><HiPlus className="mr-1.5 h-4 w-4" aria-hidden /> Add account</Button>
              </div>
            )}
            {shown.length === 0 && (
              <div className="ux-empty">
                <b>No account matches</b>
                <span>Try another search or role.</span>
                {filtered && <button type="button" className="m-btn" onClick={() => { setSearch(''); setRoleFilter('all'); setStatusFilter('all'); }}>Clear filters</button>}
              </div>
            )}
          </div>
        )}
      </section>

        <aside className="uz-side">
          {selected && (
            <Inspector user={selected} isSelf={selected.id === me?.id}
              onEdit={tab => setDialog({ mode: 'edit', user: selected, tab })}
              onToggle={() => setActive.mutate({ u: selected, isActive: !selected.isActive })}
              onDelete={() => setPendingDelete(selected)} busy={setActive.isPending} />
          )}
        </aside>
      </div>
      )}

      <UserDialog
        key={dialog?.mode === 'edit' ? `${dialog.user.id}-${dialog.tab ?? ''}` : 'add'}
        open={dialog !== null}
        user={dialog?.mode === 'edit' ? dialog.user : null}
        initialTab={dialog?.mode === 'edit' ? dialog.tab : undefined}
        onClose={() => setDialog(null)}
        onSaved={refresh}
        others={rows}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => { if (pendingDelete) remove.mutate(pendingDelete); }}
        title={pendingDelete ? `Delete ${pendingDelete.name}?` : 'Delete account'}
        confirmLabel="Delete account"
        busy={remove.isPending}
        error={remove.error instanceof ApiError ? remove.error.message : null}
      >
        <p>
          They will be signed out and will no longer be able to sign in. Designs they worked
          on keep their name in the history.
        </p>
        <p>To keep the record but stop access, disable the account instead.</p>
      </ConfirmDialog>
    </div>
  );
}

type SortKey = 'name' | 'role' | 'access' | 'status' | 'last';
function sortValue(u: AccountUser, key: SortKey, roles: CustomRole[]): string | number {
  if (key === 'role') return roleInfo(roleKeyOf(u), roles).label.toLowerCase();
  if (key === 'access') return u.role === 'admin' ? 999 : pagesWith(effectiveOf(u, roles)!);
  if (key === 'status') return u.isActive ? 0 : 1;
  if (key === 'last') return u.lastSignInAt ?? '';
  return u.name.toLowerCase();
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]!.toUpperCase()).join('') || '?';
const hue = (name: string) => [...name].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 360, 7);
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
/** "3 hours ago", "yesterday", "5 Mar". */
function ago(iso: string): string {
  const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (Math.abs(minutes) < 1) return 'just now';
  if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute');
  if (Math.abs(minutes) < 60 * 24) return relative.format(Math.round(minutes / 60), 'hour');
  if (Math.abs(minutes) < 60 * 24 * 7) return relative.format(Math.round(minutes / 1440), 'day');
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

type DialogTab = 'details' | 'access' | 'activity';

/** 16 characters with no look-alikes (0/O, 1/l/I), from the browser's secure random source. */
function strongPassword(): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint32Array(16))].map(n => letters[n % letters.length]).join('');
}

function UserDialog({
  open, onClose, onSaved, user, others, initialTab,
}: { open: boolean; onClose: () => void; onSaved: () => void; user: AccountUser | null; others: AccountUser[]; initialTab?: DialogTab }) {
  const editing = Boolean(user);
  const [tab, setTab] = useState<DialogTab>(initialTab ?? 'details');
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const roles = useRoles();
  const [roleKey, setRoleKey] = useState<string>(user ? roleKeyOf(user) : 'engineer');
  const info = roleInfo(roleKey, roles);
  const { role, customRole } = roleChange(roleKey);
  const baseline = info.permissions ?? ROLE_PERMISSIONS[role];
  const [ticks, setTicks] = useState<Permission[]>(() => [...(user?.permissions ?? baseline)]);
  // Saved as the role's ticks (null) unless one differs, so a later change to the role reaches them too.
  const permissions = role === 'admin' || sameSet(ticks, baseline) ? null : ticks;
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const history = useQuery({ queryKey: ['users', user?.id, 'history'], queryFn: () => api.userHistory(user!.id), enabled: Boolean(user) && tab === 'activity' });
  const copyFrom = others.filter(other => other.id !== user?.id && other.role !== 'admin');

  const ready = editing
    ? name.trim() !== '' && email.trim() !== '' && (password === '' || password.length >= 12)
    : name.trim() !== '' && email.trim() !== '' && password.length >= 12;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        await api.updateUser(user!.id, { name: name.trim(), email: email.trim(), role, customRole, permissions, ...(password ? { password } : {}) });
      } else {
        await api.createUser({ name: name.trim(), email: email.trim(), role, customRole, permissions, password });
      }
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The account could not be saved.');
      setTab('details');
    } finally {
      setBusy(false);
    }
  };

  const generate = () => { setPassword(strongPassword()); setShowPassword(true); setCopied(false); };
  const copy = () => { void navigator.clipboard?.writeText(password).then(() => setCopied(true), () => setCopied(false)); };
  const pages = role === 'admin' ? PERMISSION_PAGES.length : pagesWith(ticks);

  return (
    <Modal show={open} onClose={onClose} size="5xl" dismissible>
      <div className="ux-dlg-head">
        <span className="ux-avatar lg" style={{ '--h': hue(name || 'New') } as CSSProperties}>{initials(name || 'New')}</span>
        <div className="ux-dlg-title">
          <h3>{editing ? name || user!.name : name || 'New account'}</h3>
          <span>
            <RoleBadge roleKey={roleKey} roles={roles} />
            <span>{email || (editing ? user!.email : 'No email yet')}</span>
            {permissions && <span className="ux-custom">custom access</span>}
          </span>
        </div>
        <button type="button" className="ux-dlg-close" aria-label="Close" onClick={onClose}><HiX aria-hidden="true" /></button>
      </div>
      <div className="ux-tabs" role="tablist">
        {([['details', 'Details'], ['access', `Access · ${pages}/${PERMISSION_PAGES.length} pages`], ...(editing ? [['activity', 'Activity']] : [])] as [DialogTab, string][]).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>
      <ModalBody className="bg-[var(--surface-1)]">
        {tab === 'details' && (
          <div className="flex flex-col gap-4">
            <div className="ux-form-grid">
              <TextField label="Name" value={name} autoFocus={!editing} onChange={(e) => setName(e.target.value)} />
              <TextField label="Email" type="email" value={email} autoComplete="off" onChange={(e) => setEmail(e.target.value)} />
              <SelectField
                label="Role" value={roleKey} disabled={user?.isProtected}
                onChange={(e) => { const next = e.target.value; setRoleKey(next); const nextInfo = roleInfo(next, roles); setTicks([...(nextInfo.permissions ?? ROLE_PERMISSIONS[roleChange(next).role])]); }}
                help={user?.isProtected ? 'The built-in administrator always stays an administrator.' : `${info.description} Fine-tune it under Access.`}
              >
                <RoleOptions roles={roles} />
              </SelectField>
              <div className="ux-password">
                <TextField
                  label={editing ? 'Set a new password' : 'Password'}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setCopied(false); }}
                  help={password && password.length < 12 ? `${12 - password.length} more characters needed.`
                    : editing ? 'Leave blank to keep the current one. A new one signs them out everywhere.'
                      : 'At least 12 characters. Pass it to them directly and have them change it.'}
                />
                <div className="ux-password-tools">
                  <button type="button" onClick={generate}><HiOutlineKey aria-hidden="true" />Generate</button>
                  {password && <button type="button" onClick={() => setShowPassword(value => !value)}>{showPassword ? <HiOutlineEyeOff aria-hidden="true" /> : <HiOutlineEye aria-hidden="true" />}{showPassword ? 'Hide' : 'Show'}</button>}
                  {password && <button type="button" onClick={copy}><HiOutlineClipboardCopy aria-hidden="true" />{copied ? 'Copied' : 'Copy'}</button>}
                </div>
              </div>
            </div>
            {editing && (
              <Callout tone="info" title="Changes take effect at once">
                Access changes apply from their next click. A new role or password also ends their current sessions, so they sign in again.
              </Callout>
            )}
          </div>
        )}

        {tab === 'access' && (
          <div className="flex flex-col gap-3">
            {role !== 'admin' && copyFrom.length > 0 && (
              <label className="ux-copy-from">
                <span>Copy access from</span>
                <select className="m-input" value="" onChange={(e) => {
                  const other = copyFrom.find(item => item.id === e.target.value);
                  if (other) setTicks([...(effectiveOf(other, roles) ?? [])]);
                }}>
                  <option value="">Choose a person…</option>
                  {copyFrom.map(other => <option key={other.id} value={other.id}>{other.name} — {roleInfo(roleKeyOf(other), roles).label}</option>)}
                </select>
              </label>
            )}
            <AccessEditor role={role} baseLabel={info.label} ticks={ticks} onChange={setTicks} custom={permissions !== null}
              onReset={() => setTicks([...baseline])} />
          </div>
        )}

        {tab === 'activity' && (
          <div className="ux-activity">
            {history.isLoading && <Skeleton className="h-24 w-full" />}
            {history.data?.entries.length === 0 && <p className="text-[13px] text-[var(--text-3)]">No changes recorded yet.</p>}
            <ol>
              {history.data?.entries.map(entry => (
                <li key={entry.id}>
                  <span className="ux-dot" aria-hidden="true" />
                  <div>
                    <p><b>{entry.actorName ?? entry.actor}</b> {entry.action.replace(' user', ' this account')}<span className="ux-when-sm" title={new Date(entry.at).toLocaleString('en-IN')}>{ago(entry.at)}</span></p>
                    {entry.changes.map(change => (
                      <p key={change.label} className="ux-change"><span>{change.label}</span><s>{change.from || '—'}</s> → <b>{change.to || '—'}</b></p>
                    ))}
                  </div>
                </li>
              ))}
              {user && <li><span className="ux-dot" aria-hidden="true" /><div><p><b>Account created</b><span className="ux-when-sm" title={new Date(user.createdAt).toLocaleString('en-IN')}>{ago(user.createdAt)}</span></p></div></li>}
            </ol>
          </div>
        )}

        {error && <div className="mt-4"><Callout tone="warn" title="That did not save">{error}</Callout></div>}
      </ModalBody>
      <ModalFooter className="justify-between border-[var(--line)] bg-[var(--surface-1)]">
        <span className="text-[12px] text-[var(--text-3)]">{tab === 'details' && !editing ? 'Next: set what they can open under Access.' : ''}</span>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!ready || busy}>
            {busy ? 'Saving…' : editing ? 'Save account' : 'Add account'}
          </Button>
        </div>
      </ModalFooter>
    </Modal>
  );
}

const sameSet = (a: readonly Permission[], b: readonly Permission[]) => a.length === b.length && a.every(item => b.includes(item));

const COLUMNS = ['view', 'create', 'edit', 'delete'] as const;
type Column = (typeof COLUMNS)[number];
const COLUMN_LABEL: Record<Column, string> = { view: 'View', create: 'Create', edit: 'Edit', delete: 'Delete' };

const rowPermissions = (page: PermissionPage): Permission[] =>
  [...COLUMNS.map(column => page[column]), ...(page.more ?? []).map(item => item.permission)].filter((item): item is Permission => Boolean(item));

/** Pages where the account holds at least one right. */
function pagesWith(list: readonly Permission[]): number {
  return PERMISSION_PAGES.filter(page => rowPermissions(page).some(permission => list.includes(permission))).length;
}

/** One row per page, with View / Create / Edit / Delete and any rights that page has of its own. */
function AccessEditor({ role, baseLabel, ticks, onChange, custom, onReset, readOnly = false, title }: {
  role: Role; baseLabel: string; ticks: Permission[]; onChange: (next: Permission[]) => void; custom: boolean; onReset: () => void;
  readOnly?: boolean; title?: string;
}) {
  const admin = role === 'admin';
  const has = (permission: Permission) => admin || ticks.includes(permission);
  const set = (list: Permission[], on: boolean) => onChange(on ? [...new Set([...ticks, ...list])] : ticks.filter(item => !list.includes(item)));
  // Anything beyond viewing needs the page open: ticking it ticks View too; unticking View clears the row.
  const toggle = (page: PermissionPage, permission: Permission, on: boolean) => {
    if (permission === page.view && !on) set(rowPermissions(page), false);
    else set(on && page.view ? [permission, page.view] : [permission], on);
  };
  const toggleColumn = (column: Column) => {
    const all = PERMISSION_PAGES.map(page => page[column]).filter((item): item is Permission => Boolean(item));
    const on = all.every(has);
    if (column === 'view') set(on ? PERMISSION_PAGES.flatMap(rowPermissions) : all, !on);
    else set(on ? all : [...all, ...PERMISSION_PAGES.filter(page => page[column] && page.view).map(page => page.view!)], !on);
  };
  const groups = [...new Set(PERMISSION_PAGES.map(page => page.group))];

  return (
    <fieldset className="access" disabled={admin || readOnly}>
      <legend className="sr-only">Access</legend>
      <div className="access-head">
        <span>
          <b>Access</b>{' '}
          {admin ? <span className="text-[var(--text-2)]">— administrators can do everything, including managing users.</span>
            : title ? <span className="text-[var(--text-3)]">— {title}</span>
              : custom ? <Badge tone="info">custom for this person</Badge>
                : <span className="text-[var(--text-3)]">— the {baseLabel} ticks</span>}
        </span>
        {!admin && !readOnly && custom && <button type="button" className="access-reset" onClick={onReset}>Reset to {baseLabel}</button>}
      </div>
      <div className="overflow-x-auto">
        <table className="access-table">
          <thead>
            <tr>
              <th>Page</th>
              {COLUMNS.map(column => {
                const all = PERMISSION_PAGES.map(page => page[column]).filter((item): item is Permission => Boolean(item));
                return (
                  <th key={column} className="access-col">
                    <label title={`${COLUMN_LABEL[column]} on every page`}>
                      <input type="checkbox" checked={all.every(has)} onChange={() => toggleColumn(column)} />
                      {COLUMN_LABEL[column]}
                    </label>
                  </th>
                );
              })}
              <th>More</th>
            </tr>
          </thead>
          {groups.map(group => (
            <tbody key={group}>
              <tr className="access-group"><th colSpan={6}>{group}</th></tr>
              {PERMISSION_PAGES.filter(page => page.group === group).map(page => {
                const row = rowPermissions(page);
                const full = row.every(has);
                return (
                  <tr key={page.page}>
                    <th scope="row">
                      <label className="access-page">
                        <input type="checkbox" checked={full} aria-label={`Everything on ${page.page}`} onChange={() => set(row, !full)} />
                        {page.page}
                      </label>
                    </th>
                    {COLUMNS.map(column => {
                      const permission = page[column];
                      return (
                        <td key={column} className="access-col">
                          {permission
                            ? <input type="checkbox" aria-label={`${COLUMN_LABEL[column]} ${page.page}`} checked={has(permission)}
                              onChange={event => toggle(page, permission, event.target.checked)} />
                            : <span className="text-[var(--text-3)]" aria-hidden="true">—</span>}
                        </td>
                      );
                    })}
                    <td>
                      <div className="access-more">
                        {(page.more ?? []).map(item => (
                          <label key={item.permission} className="access-chip">
                            <input type="checkbox" checked={has(item.permission)} onChange={event => toggle(page, item.permission, event.target.checked)} />
                            {item.label}
                          </label>
                        ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
      </div>
    </fieldset>
  );
}

/** Everyone against every page: V C E D lit where they have it. A click opens that person's access. */
function AccessMap({ users, onOpen }: { users: AccountUser[]; onOpen: (user: AccountUser) => void }) {
  const roles = useRoles();
  return (
    <div className="ux-map-wrap">
      <table className="ux-map">
        <thead>
          <tr>
            <th className="ux-map-who">Person</th>
            {PERMISSION_PAGES.map(page => <th key={page.page}><span>{page.page}</span></th>)}
          </tr>
        </thead>
        <tbody>
          {users.map(u => {
            const list = effectiveOf(u, roles);
            return (
              <tr key={u.id} className={u.isActive ? '' : 'off'}>
                <th className="ux-map-who">
                  <button type="button" className="ux-person" onClick={() => onOpen(u)} title={`Edit ${u.name}'s access`}>
                    <span className="ux-avatar sm" style={{ '--h': hue(u.name) } as CSSProperties}>{initials(u.name)}</span>
                    <span className="ux-who"><b>{u.name}</b><small>{roleInfo(roleKeyOf(u), roles).label}{u.permissions && u.role !== 'admin' ? ' · custom' : ''}</small></span>
                  </button>
                </th>
                {PERMISSION_PAGES.map(page => (
                  <td key={page.page}>
                    <button type="button" className="ux-map-cell" onClick={() => onOpen(u)} aria-label={`${u.name} on ${page.page}`}>
                      {COLUMNS.map(column => {
                        const permission = page[column];
                        if (!permission) return <i key={column} className="na" aria-hidden="true">·</i>;
                        const on = !list || list.includes(permission);
                        return <i key={column} className={on ? `on ${column}` : ''} title={`${COLUMN_LABEL[column]}: ${on ? 'yes' : 'no'}`}>{COLUMN_LABEL[column][0]}</i>;
                      })}
                    </button>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="ux-map-key"><i className="on view">V</i> View <i className="on create">C</i> Create <i className="on edit">E</i> Edit <i className="on delete">D</i> Delete · grey = no access · click a row to change it</p>
    </div>
  );
}

/** The side panel: one person at a glance, with their access page by page and what changed lately. */
function Inspector({ user, isSelf, onEdit, onToggle, onDelete, busy }: {
  user: AccountUser; isSelf: boolean; onEdit: (tab: DialogTab) => void; onToggle: () => void; onDelete: () => void; busy: boolean;
}) {
  const history = useQuery({ queryKey: ['users', user.id, 'history'], queryFn: () => api.userHistory(user.id) });
  const roles = useRoles();
  const list = effectiveOf(user, roles);
  const pages = list ? pagesWith(list) : PERMISSION_PAGES.length;
  const locked = user.isProtected || isSelf;
  return (
    <section className="uz-card uz-inspect" aria-label={`${user.name} details`}>
      <div className="uz-inspect-top" style={{ '--h': hue(user.name) } as CSSProperties}>
        <span className="ux-avatar xl" style={{ '--h': hue(user.name) } as CSSProperties}>{initials(user.name)}</span>
        <div className="uz-inspect-name">
          <h2>{user.name}{isSelf && <em>you</em>}</h2>
          <span>{user.email}</span>
          <span className="uz-tags">
            <RoleBadge roleKey={roleKeyOf(user)} roles={roles} />
            <span className={`uz-state ${user.isActive ? 'on' : ''}`}>{user.isActive ? 'Active' : 'Disabled'}</span>
            {user.isProtected && <Badge tone="info">built-in</Badge>}
          </span>
        </div>
      </div>

      <div className="uz-quick">
        <button type="button" onClick={() => onEdit('details')}><HiPencil aria-hidden="true" />Edit</button>
        <button type="button" onClick={() => onEdit('access')}><HiOutlineKey aria-hidden="true" />Access</button>
        {!locked && <button type="button" disabled={busy} onClick={onToggle}>{user.isActive ? <HiOutlineBan aria-hidden="true" /> : <HiOutlineCheckCircle aria-hidden="true" />}{user.isActive ? 'Disable' : 'Enable'}</button>}
        {!locked && <button type="button" className="danger" onClick={onDelete}><HiTrash aria-hidden="true" />Delete</button>}
      </div>

      <dl className="uz-facts">
        <div><dt>Last signed in</dt><dd title={user.lastSignInAt ? new Date(user.lastSignInAt).toLocaleString('en-IN') : undefined}>{user.lastSignInAt ? ago(user.lastSignInAt) : 'Never'}</dd></div>
        <div><dt>Member since</dt><dd>{new Date(user.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</dd></div>
        <div><dt>Access</dt><dd>{list ? `${pages} of ${PERMISSION_PAGES.length} pages` : 'Everything'}</dd></div>
        <div><dt>Set by</dt><dd>{user.role === 'admin' ? 'Administrator role' : user.permissions ? 'Custom ticks' : `${roleInfo(roleKeyOf(user), roles).label} role`}</dd></div>
      </dl>

      <h3>Access by page</h3>
      <ul className="uz-pages">
        {PERMISSION_PAGES.map(page => {
          const any = !list || rowPermissions(page).some(permission => list.includes(permission));
          return (
            <li key={page.page} className={any ? '' : 'none'}>
              <span>{page.page}</span>
              <span className="ux-map-cell">
                {COLUMNS.map(column => {
                  const permission = page[column];
                  if (!permission) return <i key={column} className="na" aria-hidden="true">·</i>;
                  const on = !list || list.includes(permission);
                  return <i key={column} className={on ? `on ${column}` : ''} title={`${COLUMN_LABEL[column]}: ${on ? 'yes' : 'no'}`}>{COLUMN_LABEL[column][0]}</i>;
                })}
              </span>
            </li>
          );
        })}
      </ul>

      <h3>Recent activity</h3>
      <ol className="uz-feed">
        {history.data?.entries.slice(0, 4).map(entry => (
          <li key={entry.id}>
            <b>{entry.actorName ?? entry.actor}</b> {entry.action.replace(' user', 'd this account')}
            {entry.changes.length > 0 && <span className="uz-feed-what"> · {entry.changes.map(change => change.label.toLowerCase()).join(', ')}</span>}
            <small>{ago(entry.at)}</small>
          </li>
        ))}
        <li><b>Account created</b><small>{ago(user.createdAt)}</small></li>
      </ol>
    </section>
  );
}

/* ─────────── roles: built-in ones plus the ones an administrator makes ─────────── */

function useRoles(): CustomRole[] {
  return useQuery({ queryKey: ['roles'], queryFn: api.roles }).data ?? [];
}

/** A role as one key: 'viewer' … 'admin', or 'custom:<id>'. */
const roleKeyOf = (u: Pick<AccountUser, 'role' | 'customRole'>): string => (u.role !== 'admin' && u.customRole ? `custom:${u.customRole}` : u.role);

/** What a role key means. Custom roles rest on the Viewer role underneath, so they can never be an administrator. */
function roleChange(key: string): { role: Role; customRole: string | null; permissions: null } {
  return key.startsWith('custom:') ? { role: 'viewer', customRole: key.slice(7), permissions: null } : { role: key as Role, customRole: null, permissions: null };
}

function roleInfo(key: string, roles: CustomRole[]): { label: string; description: string; permissions: readonly Permission[] | null; custom: boolean } {
  if (key.startsWith('custom:')) {
    const role = roles.find(item => item.id === key.slice(7));
    return role ? { label: role.name, description: role.description || 'A role made for your works.', permissions: role.permissions, custom: true }
      : { label: 'Removed role', description: 'This role was deleted; Viewer defaults apply.', permissions: null, custom: true };
  }
  const role = key as Role;
  return { label: ROLE_LABEL[role], description: ROLE_DESCRIPTION[role], permissions: role === 'admin' ? null : ROLE_PERMISSIONS[role], custom: false };
}

/** null = everything (administrators). */
function effectiveOf(u: AccountUser, roles: CustomRole[]): readonly Permission[] | null {
  if (u.role === 'admin') return null;
  return u.permissions ?? roleInfo(roleKeyOf(u), roles).permissions ?? ROLE_PERMISSIONS[u.role];
}

function RoleBadge({ roleKey, roles }: { roleKey: string; roles: CustomRole[] }) {
  return <span className="uz-role" data-role={roleKey.startsWith('custom:') ? 'custom' : roleKey}><i aria-hidden="true" />{roleInfo(roleKey, roles).label}</span>;
}

function RoleOptions({ roles }: { roles: CustomRole[] }) {
  return (
    <>
      <optgroup label="Built-in roles">{ROLES.map(role => <option key={role} value={role}>{ROLE_LABEL[role]}</option>)}</optgroup>
      {roles.length > 0 && <optgroup label="Your roles">{roles.map(role => <option key={role.id} value={`custom:${role.id}`}>{role.name}</option>)}</optgroup>}
    </>
  );
}

type RoleDraft = { mode: 'new'; from?: { name: string; permissions: readonly Permission[] } } | { mode: 'edit'; role: CustomRole } | { mode: 'view'; role: Role };

/** Roles & permissions: a list of roles on the left, the chosen role's full grid on the right. */
function RolesView({ users }: { users: AccountUser[] }) {
  const qc = useQueryClient();
  const rolesQuery = useQuery({ queryKey: ['roles'], queryFn: api.roles });
  const roles = rolesQuery.data ?? [];
  const [picked, setPicked] = useState<string>('viewer');
  const [draft, setDraft] = useState<RoleDraft | null>(null);
  const [deleting, setDeleting] = useState<CustomRole | null>(null);
  const remove = useMutation({
    mutationFn: (role: CustomRole) => api.deleteRole(role.id),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['roles'] }); setDeleting(null); setPicked('viewer'); },
  });
  const holders = (key: string) => users.filter(u => roleKeyOf(u) === key);
  const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;

  const custom = picked.startsWith('custom:') ? roles.find(role => role.id === picked.slice(7)) ?? null : null;
  const key = custom ? picked : picked.startsWith('custom:') ? 'viewer' : picked;
  const info = roleInfo(key, roles);
  const admin = key === 'admin';
  const base = info.permissions ?? [];
  const [ticks, setTicks] = useState<Permission[]>([...base]);
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) { setShownKey(key); setTicks([...base]); }
  const dirty = custom !== null && !sameSet(ticks, base);
  const save = useMutation({
    mutationFn: () => api.updateRole(custom!.id, { name: custom!.name, description: custom!.description, permissions: ticks }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['roles'] }); void qc.invalidateQueries({ queryKey: ['users'] }); },
  });
  const members = holders(key);

  const row = (rowKey: string, label: ReactNode, list: readonly Permission[] | null) => (
    <button key={rowKey} type="button" className="uz-rl-row" aria-current={rowKey === key} onClick={() => setPicked(rowKey)}>
      <span className="uz-rl-ic" style={{ '--h': hue(roleInfo(rowKey, roles).label) } as CSSProperties}>{rowKey === 'admin' ? <HiLockClosed aria-label="Protected" /> : initials(roleInfo(rowKey, roles).label)}</span>
      <span className="uz-rl-body">
        <span className="uz-rl-top">{label}<small>{people(holders(rowKey).length)}</small></span>
        <span className="uz-rl-bar">
          <span className="uz-rl-meter"><i style={{ width: `${list ? (pagesWith(list) / PERMISSION_PAGES.length) * 100 : 100}%` }} /></span>
          <span className="uz-rl-pages">{list ? `${pagesWith(list)}/${PERMISSION_PAGES.length} pages` : 'All pages'}</span>
        </span>
      </span>
    </button>
  );

  return (
    <div className="uz-rp">
      <aside className="uz-rl">
        <div className="uz-rl-head">
          <h2>Roles</h2>
          <Button size="xs" variant="primary" onClick={() => setDraft({ mode: 'new' })}><HiPlus className="mr-1 h-3.5 w-3.5" aria-hidden /> New role</Button>
        </div>
        <h3>Your roles <span>{roles.length}</span></h3>
        {roles.map(role => row(`custom:${role.id}`, <b className="uz-rl-label">{role.name}</b>, role.permissions))}
        {roles.length === 0 && (
          <button type="button" className="uz-rl-empty" onClick={() => setDraft({ mode: 'new' })}>
            <HiPlus aria-hidden="true" /> Make your first role
          </button>
        )}
        <h3>Built-in <span>{ROLES.length}</span></h3>
        {ROLES.map(role => row(role, <b className="uz-rl-label">{ROLE_LABEL[role]}</b>, role === 'admin' ? null : ROLE_PERMISSIONS[role]))}
      </aside>

      <section className="uz-rd">
        <header className="uz-rd-head">
          <span className="uz-hero-icon"><HiOutlineShieldCheck aria-hidden="true" /></span>
          <div className="uz-rd-title">
            <h2>{info.label}{admin && <span className="uz-lock"><HiLockClosed aria-hidden="true" />Protected</span>}</h2>
            <span>{custom ? 'Your role' : admin ? 'Protected role · can never be changed or deleted, not even by an administrator' : 'Built-in role · fixed'}{custom?.description ? ` · ${custom.description}` : ''}</span>
          </div>
          <dl className="uz-rd-stats">
            <div><dt>People</dt><dd>{members.length}</dd></div>
            <div><dt>Pages</dt><dd>{admin ? 'All' : `${pagesWith(ticks)}/${PERMISSION_PAGES.length}`}</dd></div>
            <div><dt>Rights</dt><dd>{admin ? 'All' : ticks.length}</dd></div>
          </dl>
          <div className="uz-role-actions">
            {custom ? (
              <>
                <button type="button" onClick={() => setDraft({ mode: 'edit', role: custom })}><HiPencil aria-hidden="true" />Rename</button>
                <button type="button" onClick={() => setDraft({ mode: 'new', from: { name: `${custom.name} copy`, permissions: ticks } })}><HiOutlineClipboardCopy aria-hidden="true" />Duplicate</button>
                <button type="button" className="danger" onClick={() => { remove.reset(); setDeleting(custom); }}><HiTrash aria-hidden="true" />Delete</button>
              </>
            ) : !admin && (
              <button type="button" onClick={() => setDraft({ mode: 'new', from: { name: `${info.label} (custom)`, permissions: base } })}><HiOutlineClipboardCopy aria-hidden="true" />Copy as a new role</button>
            )}
          </div>
        </header>

        <div className="uz-rd-people">
          <span className="uz-rd-label">Who has it</span>
          {members.length === 0 ? <span className="uz-rd-none">Nobody yet — give it to someone from People.</span>
            : members.slice(0, 12).map(u => (
              <span key={u.id} className="uz-rd-person"><span className="ux-avatar sm" style={{ '--h': hue(u.name) } as CSSProperties}>{initials(u.name)}</span>{u.name}</span>
            ))}
          {members.length > 12 && <span className="uz-rd-none">+{members.length - 12} more</span>}
        </div>

        <AccessEditor role={admin ? 'admin' : 'viewer'} baseLabel={info.label} ticks={ticks} onChange={setTicks} custom={false}
          onReset={() => undefined} readOnly={!custom} title={custom ? 'tick to change; everyone on this role gets it' : 'read only — copy it to make a role you can change'} />

        {custom && (
          <div className={`uz-rd-save${dirty ? ' on' : ''}`}>
            <span>{save.error instanceof ApiError ? save.error.message : dirty ? 'Unsaved changes' : save.isSuccess ? 'Saved' : 'No changes'}</span>
            <Button size="sm" variant="ghost" disabled={!dirty || save.isPending} onClick={() => setTicks([...base])}>Discard</Button>
            <Button size="sm" variant="primary" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save changes'}</Button>
          </div>
        )}
      </section>

      {draft && <RoleDialog key={draft.mode === 'edit' ? draft.role.id : draft.mode} draft={draft} roles={roles} onClose={() => setDraft(null)}
        onSaved={(role) => { void qc.invalidateQueries({ queryKey: ['roles'] }); void qc.invalidateQueries({ queryKey: ['users'] }); setDraft(null); setPicked(`custom:${role.id}`); }} />}

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => { if (deleting) remove.mutate(deleting); }}
        title={deleting ? `Delete the ${deleting.name} role?` : 'Delete role'}
        confirmLabel="Delete role"
        busy={remove.isPending}
        error={remove.error instanceof ApiError ? remove.error.message : null}
      >
        <p>The role is removed. A role that people still hold cannot be deleted; give them another role first.</p>
      </ConfirmDialog>
    </div>
  );
}

function RoleDialog({ draft, roles, onClose, onSaved }: { draft: RoleDraft; roles: CustomRole[]; onClose: () => void; onSaved: (role: CustomRole) => void }) {
  const viewing = draft.mode === 'view';
  const builtin = draft.mode === 'view' ? draft.role : null;
  const [name, setName] = useState(draft.mode === 'edit' ? draft.role.name : draft.mode === 'new' ? draft.from?.name ?? '' : ROLE_LABEL[draft.role]);
  const [description, setDescription] = useState(draft.mode === 'edit' ? draft.role.description : '');
  const [ticks, setTicks] = useState<Permission[]>(() => [...(draft.mode === 'edit' ? draft.role.permissions
    : draft.mode === 'new' ? draft.from?.permissions ?? ROLE_PERMISSIONS.viewer
      : draft.role === 'admin' ? [] : ROLE_PERMISSIONS[draft.role])]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true); setError(null);
    try {
      const body = { name: name.trim(), description: description.trim(), permissions: ticks };
      onSaved(draft.mode === 'edit' ? await api.updateRole(draft.role.id, body) : await api.createRole(body));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The role could not be saved.');
    } finally { setBusy(false); }
  };

  return (
    <Modal show onClose={onClose} size="5xl" dismissible>
      <div className="ux-dlg-head">
        <span className="uz-hero-icon"><HiOutlineShieldCheck aria-hidden="true" /></span>
        <div className="ux-dlg-title">
          <h3>{viewing ? `${ROLE_LABEL[builtin!]} role` : draft.mode === 'edit' ? `Edit ${draft.role.name}` : 'New role'}</h3>
          <span>{viewing ? 'Built-in roles are fixed. Copy one to make a role you can change.' : 'Name the role, then tick what it can do on each page.'}</span>
        </div>
        <button type="button" className="ux-dlg-close" aria-label="Close" onClick={onClose}><HiX aria-hidden="true" /></button>
      </div>
      <ModalBody className="bg-[var(--surface-1)]">
        <div className="flex flex-col gap-4">
          {!viewing && (
            <div className="ux-form-grid">
              <TextField label="Role name" value={name} autoFocus placeholder="e.g. Store keeper" onChange={(e) => setName(e.target.value)} />
              <TextField label="Description" value={description} placeholder="What this person does" onChange={(e) => setDescription(e.target.value)} />
            </div>
          )}
          {!viewing && (
            <label className="ux-copy-from">
              <span>Start from</span>
              <select className="m-input" value="" onChange={(e) => {
                const info = roleInfo(e.target.value, roles);
                if (e.target.value) setTicks([...(info.permissions ?? ROLE_PERMISSIONS.viewer)]);
              }}>
                <option value="">Choose a role to copy its ticks…</option>
                <optgroup label="Built-in roles">{ROLES.filter(role => role !== 'admin').map(role => <option key={role} value={role}>{ROLE_LABEL[role]}</option>)}</optgroup>
                {roles.length > 0 && <optgroup label="Your roles">{roles.map(role => <option key={role.id} value={`custom:${role.id}`}>{role.name}</option>)}</optgroup>}
              </select>
              <button type="button" className="access-reset" onClick={() => setTicks([])}>Clear all</button>
            </label>
          )}
          <AccessEditor role={builtin === 'admin' ? 'admin' : 'viewer'} baseLabel={name || 'this role'} ticks={ticks} onChange={setTicks} custom={false}
            onReset={() => undefined} readOnly={viewing} title={viewing ? 'read only' : `${pagesWith(ticks)} of ${PERMISSION_PAGES.length} pages`} />
          {error && <Callout tone="warn" title="That did not save">{error}</Callout>}
        </div>
      </ModalBody>
      <ModalFooter className="justify-end border-[var(--line)] bg-[var(--surface-1)]">
        <Button variant="ghost" onClick={onClose}>{viewing ? 'Close' : 'Cancel'}</Button>
        {!viewing && <Button variant="primary" onClick={save} disabled={!name.trim() || busy}>{busy ? 'Saving…' : draft.mode === 'edit' ? 'Save role' : 'Create role'}</Button>}
      </ModalFooter>
    </Modal>
  );
}
