import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import {
  Dropdown, DropdownDivider, DropdownHeader, DropdownItem, Tooltip,
} from 'flowbite-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  HiCheck, HiChevronDown, HiChevronRight, HiLogout, HiMenu, HiOutlineArchive, HiOutlineBell,
  HiOutlineChip, HiOutlineCog, HiOutlineCollection, HiOutlineDatabase, HiOutlineDocumentReport, HiOutlineHome, HiOutlineMoon,
  HiOutlineOfficeBuilding, HiOutlineSearch, HiOutlineShoppingCart, HiOutlineSun, HiOutlineUser, HiOutlineViewList, HiX,
} from 'react-icons/hi';
import { TbLayoutSidebar } from 'react-icons/tb';
import { useQueryClient } from '@tanstack/react-query';
import { setCompany, useCompany } from './company';
import { useCompanies } from './useCompanies';
import { Avatar } from './Avatar';
import type { IconType } from 'react-icons';
import { IS_MAC, modKey } from '../master/shortcuts';
import { CalculatorStatusContext, type CalculatorStatus } from './CalculatorStatus';
import { MASTERS, ROLE_LABEL, isMasterKind, masterPermission, type MasterKind, type Permission } from '@meltek/schema';

import { duration, ease } from './motion';
import { useCurrentUser, useSession, useSignOut } from '../auth/session';
import { useReference } from '../design/useCalculator';
import { useNotifications } from './useNotifications';
import { openAlert, useWorkAlerts } from './useWorkAlerts';
import { ChangePasswordDialog } from '../auth/ChangePasswordDialog';
import { ProfileDialog } from '../auth/ProfileDialog';

/** Initials for the avatar. "J. Saha" → "JS", "Design office" → "DO". */
function initialsOf(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N} .-]/gu, '').split(/[\s.-]+/).filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

interface NavItem {
  to: string; label: string;
  params?: Record<string, string>; search?: Record<string, string>;
  match: (path: string, tab: unknown) => boolean;
  /** Hidden from accounts without it. */
  permission?: Permission;
}
const masterItem = (kind: MasterKind, label: string): NavItem =>
  ({ to: '/master/$kind', params: { kind }, label, match: p => p === `/master/${kind}`, permission: masterPermission(kind, 'view') });

/** Master sits on top; the design calculator's own pages are grouped below it. */
const NAV_GROUPS: { title: string; icon: IconType; items: NavItem[]; /** One page, shown by itself without a heading. */ single?: true }[] = [
  { title: 'Dashboard', icon: HiOutlineHome, single: true, items: [
    { to: '/dashboard', label: 'MMS Dashboard', match: p => p === '/dashboard' },
  ] },
  { title: 'Master', icon: HiOutlineDatabase, items: [
    { to: '/master', label: 'Overview', match: p => p === '/master' },
    { to: '/users', label: 'Users', match: p => p === '/users', permission: 'users.manage' },
    masterItem('rm', 'RM Master'),
    masterItem('uom', 'UOM Master'),
    masterItem('sfg', 'SFG Master'),
    masterItem('location', 'Location Master'),
    masterItem('fg', 'FG Master'),
    masterItem('vendor', 'Vendor Master'),
    masterItem('customer', 'Customer Master'),
    masterItem('vertical', 'Vertical Master'),
  ] },
  { title: 'Inventory', icon: HiOutlineArchive, items: [
    { to: '/inventory/stock', label: 'Stock Register', match: p => p === '/inventory/stock', permission: 'stock.view' },
    { to: '/inventory/recon', label: 'Stock Recon.', match: p => p === '/inventory/recon' || p === '/inventory/returns', permission: 'stock.view' },
    { to: '/inventory/inward', label: 'Material Inward', match: p => p === '/inventory/inward', permission: 'inward.view' },
    { to: '/inventory/issue', label: 'Material Issue', match: p => p === '/inventory/issue', permission: 'production.view' },
    { to: '/inventory/issued', label: 'Mat. Issued History', match: p => p === '/inventory/issued', permission: 'production.view' },
    { to: '/inventory/iqc', label: 'IQC', match: p => p === '/inventory/iqc', permission: 'inward.view' },
    { to: '/inventory/jobwork', label: 'Job Work Stock', match: p => p === '/inventory/jobwork', permission: 'production.view' },
    { to: '/inventory/excess', label: 'Vendor Excess', match: p => p === '/inventory/excess', permission: 'inward.view' },
    { to: '/inventory/indent', label: 'Consumable Indent', match: p => p === '/inventory/indent', permission: 'indent.view' },
  ] },
  { title: 'Customer Order', icon: HiOutlineDocumentReport, items: [
    { to: '/customer-order', label: 'CPO Registration', match: p => p === '/customer-order' || p === '/customer-order/order', permission: 'cpo.view' },
    { to: '/customer-order/pendency', label: 'CPO Pendency', match: p => p === '/customer-order/pendency' || p === '/customer-order/plan', permission: 'cpo.view' },
    { to: '/customer-order/production', label: 'Production List', match: p => p.startsWith('/customer-order/production'), permission: 'production.view' },
    { to: '/customer-order/dispatch', label: 'Dispatch Order', match: p => p === '/customer-order/dispatch', permission: 'cpo.view' },
  ] },
  { title: 'Purchase', icon: HiOutlineShoppingCart, items: [
    { to: '/purchase/compilation', label: 'Compilation', match: p => p === '/purchase/compilation', permission: 'purchase.view' },
    { to: '/purchase/draft', label: 'Draft PO', match: p => p === '/purchase/draft', permission: 'purchase.view' },
    { to: '/purchase/orders', label: 'PO management', match: p => p === '/purchase/orders', permission: 'purchase.view' },
    { to: '/purchase/pendency', label: 'PO pendency', match: p => p === '/purchase/pendency', permission: 'purchase.view' },
  ] },
  { title: 'Production', icon: HiOutlineChip, items: [
    { to: '/production/job-order', label: 'Job Order', match: p => p === '/production/job-order', permission: 'production.view' },
    { to: '/production/job-register', label: 'Job Work Register', match: p => p === '/production/job-register', permission: 'production.view' },
    { to: '/production/job-receipt', label: 'Job Work Mat. Receipt', match: p => p === '/production/job-receipt', permission: 'production.view' },
    { to: '/production/inward', label: 'Production Inward', match: p => p === '/production/inward', permission: 'production.view' },
    { to: '/production/plans', label: 'Production plans', match: p => p === '/production/plans', permission: 'production.view' },
  ] },
  { title: 'Designs', icon: HiOutlineCollection, items: [
    { to: '/design', label: 'Design home', match: p => p === '/design', permission: 'designs.view' },
    { to: '/design/new', label: 'New design', match: p => p === '/design/new', permission: 'designs.create' },
    { to: '/register', label: 'Designs', match: p => p.startsWith('/register') || p.startsWith('/designs'), permission: 'designs.view' },
    { to: '/admin', label: 'Reference data', match: p => p.startsWith('/admin'), permission: 'reference.view' },
  ] },
];

/** Breadcrumb group and page title for the inventory and production pages. */
const PAGE_TITLE: Record<string, [string, string]> = Object.fromEntries(
  NAV_GROUPS.filter(group => ['Inventory', 'Customer Order', 'Purchase', 'Production'].includes(group.title))
    .flatMap(group => group.items.map(item => [item.to, [group.title, item.label] as [string, string]]))
    .concat([['/dashboard', ['MMS', 'Dashboard']], ['/inventory/returns', ['Inventory', 'Return Challan']], ['/customer-order/plan', ['Customer Order', 'Production Planning']], ['/customer-order/order', ['Customer Order', 'Order']], ['/customer-order/production-details', ['Customer Order', 'Production Details']]]),
);

const EXPANDED = 248;
const COLLAPSED = 64;
const DRAWER_AT = 900;

export function Wordmark({ size = 20 }: { size?: number }) {
  return (
    <span
      className="font-[family-name:var(--font-display)] font-extrabold italic leading-none select-none"
      style={{ color: 'var(--brand)', fontSize: size, letterSpacing: '-0.02em' }}
    >
      MELTEK
    </span>
  );
}

function useViewport() {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const onResize = () => setWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return { isDrawer: width < DRAWER_AT };
}

function useTheme() {
  const [theme, setTheme] = useState<'dark' | 'light'>(
    () => (document.documentElement.dataset.theme as 'dark' | 'light') ?? 'light',
  );
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('meltek-theme', theme); } catch { /* private mode */ }
  }, [theme]);
  return { theme, toggle: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) };
}

export function Shell({ children }: { children: ReactNode }) {
  const reduce = useReducedMotion();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const currentUser = useCurrentUser();
  const { isDrawer } = useViewport();
  const location = useRouterState({ select: s => s.location });
  const tab = (location.search as { tab?: unknown }).tab;
  const permissions = useSession().data?.permissions ?? [];
  const isCalculatorRoute = path === '/calculator' || path === '/design/new';
  const [calculatorStatus, setCalculatorStatus] = useState<CalculatorStatus | null>(null);

  // Collapsed by default; pointer hover or keyboard focus reveals labels. Pinning is optional.
  const [pinned, setPinned] = useState(() => {
    try { return localStorage.getItem('meltek-rail-mode') === 'pinned'; } catch { return false; }
  });
  const [hovering, setHovering] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // The menu groups the user opened (all start folded), remembered on this device.
  const [unfolded, setUnfolded] = useState<string[]>(() => {
    try { return (JSON.parse(localStorage.getItem('meltek-nav-open') ?? '[]') as string[]); } catch { return []; }
  });
  const toggleGroup = (title: string) => setUnfolded(previous => {
    const next = previous.includes(title) ? previous.filter(entry => entry !== title) : [...previous, title];
    try { localStorage.setItem('meltek-nav-open', JSON.stringify(next)); } catch { /* private mode */ }
    return next;
  });
  // The group of the page on screen opens by itself.
  useEffect(() => {
    const group = NAV_GROUPS.find(entry => !entry.single && entry.items.some(item => item.match(path, undefined)));
    if (group) setUnfolded(previous => (previous.includes(group.title) ? previous : [...previous, group.title]));
  }, [path]);
  const sidebarRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = NAV_GROUPS.map(group => ({ ...group, items: group.items.filter(item => (!item.permission || permissions.includes(item.permission))
    && words.every(word => `${group.title} ${item.label}`.toLowerCase().includes(word))) })).filter(group => group.items.length > 0);
  // Ctrl+B goes to the menu search; focusing it also opens the folded sidebar.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!modKey(event) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'b') return;
      event.preventDefault();
      if (isDrawer) setDrawerOpen(true);
      // After the drawer has opened: a closed one takes no focus.
      setTimeout(() => searchRef.current?.focus(), 60);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isDrawer]);
  /** A page was chosen from the search: clear it and go on in the page. */
  const leaveSearch = () => {
    if (!query) return;
    setQuery(''); setKeyboardFocus(false);
    document.getElementById('workspace-content')?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!isDrawer || !drawerOpen) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusable = () => Array.from(sidebarRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex="0"]') ?? []);
    focusable()[0]?.focus({ preventScroll: true });
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setDrawerOpen(false); }
      if (event.key !== 'Tab') return;
      const items = focusable();
      const target = event.shiftKey ? items.at(-1) : items[0];
      if (document.activeElement === (event.shiftKey ? items[0] : items.at(-1))) {
        event.preventDefault();
        target?.focus();
      }
    };
    document.addEventListener('keydown', trapFocus);
    return () => {
      document.removeEventListener('keydown', trapFocus);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [isDrawer, drawerOpen]);

  const autoCollapsed = !pinned;
  const expanded = isDrawer ? drawerOpen : !autoCollapsed || hovering || keyboardFocus;
  const railWidth = isDrawer ? 0 : autoCollapsed ? COLLAPSED : EXPANDED;

  const togglePin = useCallback(() => {
    setPinned((p) => {
      try { localStorage.setItem('meltek-rail-mode', p ? 'auto' : 'pinned'); } catch { /* ignore */ }
      return !p;
    });
  }, []);

  // Close the drawer on navigation, otherwise it covers the page you just opened.
  useEffect(() => { setDrawerOpen(false); }, [location.href, isDrawer]);

  return (
    <CalculatorStatusContext.Provider value={setCalculatorStatus}>
    <div className="app-shell reference-shell min-h-dvh" style={{ '--calculator-rail-width': `${railWidth}px` } as CSSProperties}>
      <AnimatePresence>
        {isDrawer && drawerOpen && (
          <motion.div
            className="fixed inset-0 z-30 bg-black/50 no-print"
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            transition={{ duration: duration.micro }}
            onClick={() => setDrawerOpen(false)}
          />
        )}
      </AnimatePresence>

      <motion.aside
        ref={sidebarRef}
        role={isDrawer && drawerOpen ? 'dialog' : undefined}
        aria-modal={isDrawer && drawerOpen ? true : undefined}
        className="glossy-rail fixed inset-y-0 left-0 z-40 flex flex-col no-print"
        aria-label="Application sidebar"
        data-expanded={expanded}
        inert={isDrawer && !drawerOpen}
        onFocusCapture={e => { if (!isDrawer && e.target.matches(':focus-visible')) setKeyboardFocus(true); }}
        onBlurCapture={e => { if (!e.currentTarget.contains(e.relatedTarget)) setKeyboardFocus(false); }}
        onKeyDown={e => { if (e.key === 'Escape') { setQuery(''); setDrawerOpen(false); setHovering(false); setKeyboardFocus(false); } }}
        onMouseEnter={() => !isDrawer && autoCollapsed && setHovering(true)}
        onMouseLeave={() => setHovering(false)}
        initial={false}
        animate={{
          width: isDrawer ? EXPANDED : expanded ? EXPANDED : COLLAPSED,
          x: isDrawer && !drawerOpen ? -EXPANDED : 0,
        }}
        transition={reduce ? { duration: 0 } : { duration: duration.base, ease: ease.out }}
      >
        <div className="sb-top">
          <Link to="/" className="sb-brand">
            <img src="/meltek-logo.png" alt="" width={30} height={30} />
            {expanded ? <b>MELTEK</b> : <span className="sr-only">Meltek home</span>}
          </Link>
          {expanded && (
            <button
              type="button"
              className="sb-pin"
              onClick={() => (isDrawer ? setDrawerOpen(false) : togglePin())}
              aria-pressed={isDrawer ? undefined : pinned}
              aria-label={isDrawer ? 'Close menu' : 'Keep the sidebar open'}
              title={isDrawer ? undefined : pinned ? 'Fold the sidebar when not in use' : 'Keep the sidebar open'}
            >
              {isDrawer ? <HiX aria-hidden="true" /> : <TbLayoutSidebar aria-hidden="true" />}
            </button>
          )}
        </div>

        <label className="sb-search" title={expanded ? undefined : 'Search the menu'}>
          <HiOutlineSearch aria-hidden="true" />
          <input ref={searchRef} type="text" placeholder="Search…" aria-label="Search the menu" aria-keyshortcuts={IS_MAC ? 'Meta+B' : 'Control+B'} autoComplete="off" value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              // Enter opens the first page found.
              if (event.key === 'Enter' && words.length) sidebarRef.current?.querySelector<HTMLElement>('.rail-scroll .sb-link')?.click();
            }} />
          <kbd aria-hidden="true">{IS_MAC ? '⌘' : 'Ctrl'} B</kbd>
        </label>

        <div className="rail-scroll min-h-0 flex-1 overflow-y-auto px-2">
          <nav aria-label="Main navigation">
            {groups.map(group => {
              const open = expanded && (words.length > 0 || unfolded.includes(group.title));
              const holdsCurrent = group.items.some(item => item.match(path, tab));
              const listId = `menu-${group.title.toLowerCase().replace(/\W+/g, '-')}`;
              const link = (item: NavItem, icon?: ReactNode) => {
                const active = item.match(path, tab);
                return (
                  <Link
                    to={item.to}
                    {...(item.params ? { params: item.params } : {})}
                    {...(item.search ? { search: item.search } : {})}
                    className={icon ? 'sb-link sb-single' : 'sb-link'}
                    aria-label={item.label}
                    aria-current={active ? 'page' : undefined}
                    activeOptions={{ exact: true, includeSearch: false }} // else /customer-order is also marked current on its sub-pages
                    onClick={leaveSearch}
                  >
                    {icon}{expanded && <span>{item.label}</span>}
                  </Link>
                );
              };
              if (group.single) return <div key={group.title}>{link(group.items[0]!, <group.icon aria-hidden="true" />)}</div>;
              return (
                <div key={group.title}>
                  <button type="button" className="sb-head" data-current={holdsCurrent || undefined} aria-label={group.title} aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => toggleGroup(group.title)}>
                    <group.icon aria-hidden="true" />
                    {expanded && <><span>{group.title}</span><HiChevronDown className="sb-chev" aria-hidden="true" /></>}
                  </button>
                  <AnimatePresence initial={false}>
                    {open && (
                      <motion.ul id={listId} className="sb-list" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
                        transition={reduce ? { duration: 0 } : { duration: duration.base, ease: ease.out }}>
                        {group.items.map(item => <li key={item.label}>{link(item)}</li>)}
                      </motion.ul>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
            {expanded && words.length > 0 && groups.length === 0 && <p className="sb-none" role="status">No page matches “{query.trim()}”.</p>}
          </nav>

          {isCalculatorRoute && words.length === 0 && (
            <nav aria-label="Page sections">
              <div className="sb-head"><HiOutlineViewList aria-hidden="true" />{expanded && <span>On this page</span>}</div>
              {expanded && <ul className="sb-list">
                {[
                  ['calculator-inputs', 'Inputs'],
                  ['calculator-calculation', 'Calculation'],
                  ['calculator-results', 'Results'],
                  ['calculator-model', '3D model'],
                ].map(([id, label]) => (
                  <li key={id}><button type="button" className="sb-link" onClick={() => document.getElementById(id!)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}><span>{label}</span></button></li>
                ))}
              </ul>}
            </nav>
          )}
        </div>

        <div className="shrink-0 px-3 py-3" style={{ borderTop: '1px solid var(--sidebar-line)' }}>
          {expanded ? (
            <div className="flex items-center gap-2.5">
              <span className="rail-avatar shrink-0">
                {initialsOf(currentUser?.name ?? '?')}
              </span>
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="truncate text-[12px] font-medium" style={{ color: 'var(--sidebar-text)' }}>{currentUser?.name ?? 'Engineer'}</span>
                <span className="truncate text-[10px]" style={{ color: 'var(--sidebar-text-2)' }}>{currentUser ? ROLE_LABEL[currentUser.role] : 'Design team'}</span>
              </span>
            </div>
          ) : (
            <Tooltip content={`${currentUser?.name ?? 'Engineer'} · ${currentUser ? ROLE_LABEL[currentUser.role] : ''}`} placement="right">
              <span className="rail-avatar mx-auto">
                {initialsOf(currentUser?.name ?? '?')}
              </span>
            </Tooltip>
          )}
        </div>
      </motion.aside>

      <motion.div
        inert={isDrawer && drawerOpen}
        initial={false}
        animate={{ paddingLeft: railWidth }}
        transition={reduce ? { duration: 0 } : { duration: duration.base, ease: ease.out }}
      >
        <Header onOpenDrawer={() => setDrawerOpen(true)} isDrawer={isDrawer} calculatorStatus={calculatorStatus} />

        <a href="#workspace-content" className="skip-navigation">Skip to content</a>
        <main id="workspace-content" tabIndex={-1} className={`mx-auto max-w-[1440px] px-4 py-6 md:px-8 md:py-10 ${path.startsWith('/master') || path.startsWith('/inventory') || path.startsWith('/production') || path.startsWith('/purchase') || path.startsWith('/customer-order') || path === '/users' || path === '/dashboard' ? 'master-main' : ''} ${isCalculatorRoute ? 'reference-main' : ''}`}>
          {children}
        </main>
      </motion.div>
    </div>
    </CalculatorStatusContext.Provider>
  );
}

/* ─────────────────────────── header ─────────────────────────── */

function BreadcrumbForPath({ path }: { path: string }) {
  const crumbs: { label: string; to?: string }[] = [];
  if (path === '/design') crumbs.push({ label: 'Design home' });
  else if (path === '/design/new') { crumbs.push({ label: 'Designs', to: '/register' }); crumbs.push({ label: 'New design' }); }
  else if (path === '/calculator') crumbs.push({ label: 'Calculator' });
  else if (path.startsWith('/designs/')) { crumbs.push({ label: 'Designs', to: '/register' }); crumbs.push({ label: 'Design detail' }); }
  else if (path === '/register') crumbs.push({ label: 'Designs' });
  else if (path === '/admin') crumbs.push({ label: 'Reference data' });
  else if (path === '/users') { crumbs.push({ label: 'Master' }); crumbs.push({ label: 'Users' }); }
  else if (PAGE_TITLE[path]) { crumbs.push({ label: PAGE_TITLE[path][0] }); crumbs.push({ label: PAGE_TITLE[path][1] }); }
  else if (path === '/master') { crumbs.push({ label: 'Master' }); crumbs.push({ label: 'Overview' }); }
  else if (path.startsWith('/master/')) { const kind = path.slice(8); crumbs.push({ label: 'Master' }); crumbs.push({ label: isMasterKind(kind) ? MASTERS[kind].title : 'Master' }); }
  return (
    <nav className="flex items-center gap-1.5 text-[13px]" aria-label="Breadcrumb">
      {crumbs.map((c, i) => (
        <span key={i} className="flex items-center gap-1.5">
          {i > 0 && <span className="text-[var(--text-3)]">/</span>}
          {c.to ? <Link to={c.to} className="text-[var(--text-3)] hover:text-[var(--text)]">{c.label}</Link> : <span className="font-medium text-[var(--text)]">{c.label}</span>}
        </span>
      ))}
    </nav>
  );
}

/** Which company the master lists show. Hidden until at least one company exists in Vertical Master. */
function CompanySwitcher() {
  const company = useCompany();
  const queryClient = useQueryClient();
  const { allowed, names, known } = useCompanies();
  // A company that was renamed, deactivated, deleted or taken away falls back to all; an account with one company always works for it.
  useEffect(() => {
    if (!known) return;
    if (allowed?.length === 1 && company !== allowed[0]) setCompany(allowed[0]!);
    else if (company && !names.includes(company)) setCompany('');
  }, [known, allowed, company, names]);
  // Every list on screen is for the chosen company, so switching fetches them again.
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } void queryClient.invalidateQueries(); }, [company, queryClient]);
  if (!names.length) return null;
  return (
    <Dropdown
      arrowIcon={false} label="" className="acct-menu company-menu"
      renderTrigger={() => (
        <button type="button" className="bar-account bar-company" aria-label={`Company: ${company || 'All companies'}. Change company`}>
          <span className="bar-account-icon"><HiOutlineOfficeBuilding aria-hidden="true" /></span>
          <span className="bar-company-name">{company || 'All companies'}</span>
          <HiChevronDown className="h-4 w-4 text-[var(--text-3)]" aria-hidden="true" />
        </button>
      )}
    >
      <DropdownHeader>
        <span className="block text-[13px] font-semibold text-[var(--text)]">Working for</span>
        <span className="block text-[12px] text-[var(--text-2)]">Masters, stock and documents show this company's records only.</span>
      </DropdownHeader>
      {(allowed?.length === 1 ? names : ['', ...names]).map(name => (
        <DropdownItem key={name || '__all'} className="company-item" onClick={() => setCompany(name)}>
          <span className="flex-1 text-left">{name || (allowed ? 'All my companies' : 'All companies')}</span>
          {name === company && <HiCheck className="h-4 w-4 text-[var(--brand)]" aria-label="Chosen" />}
        </DropdownItem>
      ))}
    </Dropdown>
  );
}

function Header({ onOpenDrawer, isDrawer, calculatorStatus }: { onOpenDrawer: () => void; isDrawer: boolean; calculatorStatus: CalculatorStatus | null }) {
  const reference = useReference();
  const notifications = useNotifications(reference.data);
  const user = useCurrentUser();
  const alerts = useWorkAlerts(Boolean(user));
  const signOut = useSignOut();
  const [changingPassword, setChangingPassword] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const { theme, toggle } = useTheme();
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const isDesignRoute = path === '/calculator' || path === '/design/new';

  return (
    <header className="glossy-bar sticky top-0 z-20 flex h-[56px] items-center justify-between gap-3 px-4 md:px-6 no-print">
      <div className="flex items-center gap-3">
        {isDrawer && (
          <button
            type="button" onClick={onOpenDrawer} aria-label="Open the menu"
            className="rounded-[8px] p-2 text-[var(--text-2)] hover:bg-[var(--surface-2)]"
          >
            <HiMenu className="h-5 w-5" />
          </button>
        )}
        <BreadcrumbForPath path={path} />
        {!isDesignRoute && <span className="workspace-mobile-title">{path === '/design' ? 'Design home' : path === '/register' ? 'Design register' : path.startsWith('/admin') ? 'Reference data' : path === '/users' ? 'Users' : PAGE_TITLE[path] ? PAGE_TITLE[path][1] : path.startsWith('/master') ? 'Master' : 'Design details'}</span>}
        {isDesignRoute && (
          <div className="workspace-ct-tabs hidden h-full sm:flex">
            <button type="button" className="font-semibold">LT CT</button>
            <span className="text-[13px] text-[var(--text-2)]">Low-tension current transformer</span>
            <span className="ct-tab-more">+ More soon</span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2">
        {isDesignRoute && (
          <span className="mr-2 hidden items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-3 py-1.5 text-[11px] text-[var(--text-2)] lg:flex">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: calculatorStatus?.ready ? '#2F7D4F' : 'var(--brand)' }} />
            {calculatorStatus?.text ?? 'Loading calculation'}
            <span className="text-[var(--text-3)]">{calculatorStatus?.mode ?? 'LT CT'}</span>
          </span>
        )}
        <CompanySwitcher />
        <Tooltip content={theme === 'dark' ? 'Switch to light' : 'Switch to dark'}>
          <button
            type="button" onClick={toggle}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="bar-icon"
          >
            {theme === 'dark' ? <HiOutlineSun className="h-[18px] w-[18px]" /> : <HiOutlineMoon className="h-[18px] w-[18px]" />}
          </button>
        </Tooltip>

        <Dropdown
          arrowIcon={false}
          label=""
          renderTrigger={() => (
            <button
              type="button"
              aria-label={`Notifications, ${alerts.length} to do today, ${notifications.length} in setup`}
              className="bar-icon relative"
            >
              <HiOutlineBell className="h-[18px] w-[18px]" />
              {alerts.length > 0 && (
                <span
                  className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold num text-white"
                  style={{ background: 'var(--brand)' }}
                >
                  {alerts.length}
                </span>
              )}
            </button>
          )}
        >
          <div className="max-h-[440px] w-[340px] overflow-y-auto">
            <DropdownHeader><span className="block text-[13px] font-semibold text-[var(--text)]">Needs attention</span></DropdownHeader>
            {alerts.length === 0 && <p className="px-4 py-5 text-center text-[13px] text-[var(--text-2)]">Nothing is waiting right now.</p>}
            {alerts.map(alert => (
              <DropdownItem key={alert.id} onClick={() => openAlert(alert, to => void navigate({ to }))} className="items-start">
                <span aria-hidden className="mt-[5px] h-2 w-2 shrink-0 rounded-full" style={{ background: `var(--${alert.tone})` }} />
                <span className="text-left">
                  <span className="block font-medium text-[var(--text)]">{alert.title}</span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-[var(--text-2)]">{alert.detail}</span>
                </span>
              </DropdownItem>
            ))}
            {notifications.length > 0 && <DropdownHeader>
              <span className="block text-[13px] font-semibold text-[var(--text)]">Setup</span>
              <span className="block text-[12px] text-[var(--text-2)]">CT design reference data still to be entered.</span>
            </DropdownHeader>}
            {notifications.map((n) => (
              <DropdownItem
                key={n.id}
                onClick={() => void navigate({ to: '/admin', search: { tab: n.tab } })}
                className="items-start"
              >
                <span
                  aria-hidden className="mt-[5px] h-2 w-2 shrink-0 rounded-full"
                  style={{ background: `var(--${n.tone === 'provisional' ? 'provisional' : n.tone})` }}
                />
                <span className="text-left">
                  <span className="flex items-center gap-2 font-medium text-[var(--text)]">
                    {n.title}
                    <span className="mono text-[10px] text-[var(--text-3)]">{n.ref}</span>
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-[var(--text-2)]">{n.detail}</span>
                </span>
              </DropdownItem>
            ))}
          </div>
        </Dropdown>

        <Dropdown
          arrowIcon={false}
          label=""
          className="acct-menu"
          renderTrigger={() => (
            <button
              type="button"
              className="bar-account"
              aria-label="Account"
            >
              <span className="bar-account-icon"><Avatar size={28} /></span>
              <span className="hidden text-[13px] font-semibold md:block">
                {user?.name.trim().split(/\s+/)[0] || 'Account'}
              </span>
            </button>
          )}
        >
          <DropdownHeader className="acct-head">
            <span className="acct-avatar"><Avatar size={46} /><i aria-hidden="true" /></span>
            <span className="min-w-0">
              <span className="acct-name">{user?.name ?? 'Not signed in'}</span>
              <span className="acct-email">{user?.email}</span>
              {user && <span className="acct-role">{ROLE_LABEL[user.role]}</span>}
            </span>
          </DropdownHeader>
          <DropdownItem className="acct-item" onClick={() => setProfileOpen(true)}>
            <span className="acct-ico"><HiOutlineUser aria-hidden="true" /></span>
            <span className="acct-text"><b>Profile</b><small>Your details and password</small></span>
            <HiChevronRight className="acct-go" aria-hidden="true" />
          </DropdownItem>
          <DropdownItem className="acct-item" onClick={() => void navigate({ to: '/admin' })}>
            <span className="acct-ico"><HiOutlineCog aria-hidden="true" /></span>
            <span className="acct-text"><b>Settings</b><small>Reference data and users</small></span>
            <HiChevronRight className="acct-go" aria-hidden="true" />
          </DropdownItem>
          <DropdownDivider />
          <DropdownItem className="acct-item danger" onClick={() => void signOut()}>
            <span className="acct-ico"><HiLogout aria-hidden="true" /></span>
            <span className="acct-text"><b>Sign out</b></span>
          </DropdownItem>
        </Dropdown>
      </div>

      <ProfileDialog open={profileOpen} onClose={() => setProfileOpen(false)} onChangePassword={() => setChangingPassword(true)} />
      <ChangePasswordDialog open={changingPassword} onClose={() => setChangingPassword(false)} />
    </header>
  );
}
