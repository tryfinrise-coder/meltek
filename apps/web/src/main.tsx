import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from 'flowbite-react';
import { meltekTheme } from './shared/flowbite-theme';
import {
  createRootRoute, createRoute, createRouter, redirect, Outlet, RouterProvider, useMatches,
} from '@tanstack/react-router';
import { Shell } from './shared/Shell';
import { CurrencyProvider } from './shared/currency';
import { Dashboard } from './design/Dashboard';
import { Button, Card, EmptyState, Skeleton } from './shared/primitives';
import { AuthGate } from './auth/AuthGate';
import './index.css';
import './app-theme.css';
import './calculator-theme.css';
import './technical-studio.css';
import { validateAdminSearch } from './admin/adminTabs';

const NewDesign = lazy(() => import('./design/NewDesign').then(module => ({ default: module.NewDesign })));
const Register = lazy(() => import('./auth/Register').then(module => ({ default: module.Register })));
const DesignDetail = lazy(() => import('./design/DesignDetail').then(module => ({ default: module.DesignDetail })));
const MasterHome = lazy(() => import('./master/MasterPage').then(module => ({ default: module.MasterHome })));
const MasterPage = lazy(() => import('./master/MasterPage').then(module => ({ default: module.MasterPage })));
const MmsDashboard = lazy(() => import('./inventory/MmsDashboard').then(module => ({ default: module.MmsDashboard })));
const UsersPage = lazy(() => import('./admin/UsersPanel').then(module => ({ default: module.UsersPage })));
const StockPage = lazy(() => import('./inventory/StockPage').then(module => ({ default: module.StockPage })));
const ReconPage = lazy(() => import('./inventory/StockPage').then(module => ({ default: module.ReconPage })));
const InwardPage = lazy(() => import('./inventory/InwardPage').then(module => ({ default: module.InwardPage })));
const IqcPage = lazy(() => import('./inventory/InwardPage').then(module => ({ default: module.IqcPage })));
const ExcessPage = lazy(() => import('./inventory/InwardPage').then(module => ({ default: module.ExcessPage })));
const ReturnsPage = lazy(() => import('./inventory/ReturnsPage').then(module => ({ default: module.ReturnsPage })));
const PlansPage = lazy(() => import('./inventory/ProductionPage').then(module => ({ default: module.PlansPage })));
const IssuePage = lazy(() => import('./inventory/ProductionPage').then(module => ({ default: module.IssuePage })));
const IssuedPage = lazy(() => import('./inventory/ProductionPage').then(module => ({ default: module.IssuedPage })));
const JobWorkPage = lazy(() => import('./inventory/ProductionPage').then(module => ({ default: module.JobWorkPage })));
const CompilationPage = lazy(() => import('./inventory/PurchasePage').then(module => ({ default: module.CompilationPage })));
const DraftPoPage = lazy(() => import('./inventory/PurchasePage').then(module => ({ default: module.DraftPoPage })));
const PoPage = lazy(() => import('./inventory/PurchasePage').then(module => ({ default: module.PoPage })));
const PendencyPage = lazy(() => import('./inventory/PurchasePage').then(module => ({ default: module.PendencyPage })));
const JobOrderPage = lazy(() => import('./inventory/JobOrderPages').then(module => ({ default: module.JobOrderPage })));
const JobRegisterPage = lazy(() => import('./inventory/JobOrderPages').then(module => ({ default: module.JobRegisterPage })));
const JobReceiptPage = lazy(() => import('./inventory/JobOrderPages').then(module => ({ default: module.JobReceiptPage })));
const ProductionInwardPage = lazy(() => import('./inventory/JobOrderPages').then(module => ({ default: module.ProductionInwardPage })));
const IndentPage = lazy(() => import('./inventory/IndentPage').then(module => ({ default: module.IndentPage })));
const CpoPage = lazy(() => import('./inventory/CpoPage').then(module => ({ default: module.CpoPage })));
const CpoPendencyPage = lazy(() => import('./inventory/CpoPendencyPage').then(module => ({ default: module.CpoPendencyPage })));
const ProductionListPage = lazy(() => import('./inventory/ProductionListPage').then(module => ({ default: module.ProductionListPage })));
const DispatchPage = lazy(() => import('./inventory/DispatchPage').then(module => ({ default: module.DispatchPage })));
const ProductionDetailsPage = lazy(() => import('./inventory/ProductionListPage').then(module => ({ default: module.ProductionDetailsPage })));
const OrderPage = lazy(() => import('./inventory/OrderPage').then(module => ({ default: module.OrderPage })));
const CpoPlanPage = lazy(() => import('./inventory/CpoPlanPage').then(module => ({ default: module.CpoPlanPage })));
const Admin = lazy(() => import('./admin/Admin').then(module => ({ default: module.Admin })));

/** Every page fades and rises in, under a thin bar that sweeps across the top. Keyed by path so it replays on each visit. */
function Root() {
  // The page being shown, not the address: the address changes first, and a key on it starts the old page again under the new path, saving its filters there.
  const pathname = useMatches({ select: matches => matches.at(-1)?.pathname });
  return <Shell><span key={`bar${pathname}`} className="page-bar" aria-hidden="true" /><Suspense fallback={<Card><div className="p-5 flex flex-col gap-4" role="status" aria-label="Loading page"><Skeleton className="h-8 w-48" /><Skeleton className="h-40 w-full" /></div></Card>}><div key={pathname} className="page-enter"><Outlet /></div></Suspense></Shell>;
}

/** A tab left open during a deployment asks for page files that are gone, so the first failure reloads by itself, without this page's kept filters in case one of them is the cause; a second within a minute shows the message. */
function RouteError() {
  const [retry] = useState(() => Date.now() - Number(sessionStorage.getItem('meltek-reloaded') ?? 0) > 60_000);
  useEffect(() => {
    if (!retry) return;
    sessionStorage.setItem('meltek-reloaded', String(Date.now()));
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(`meltek-keep:${window.location.pathname}:`)) sessionStorage.removeItem(key);
    window.location.reload();
  }, [retry]);
  if (retry) return <div className="route-state" role="status"><p>Loading the latest version…</p></div>;
  return <div className="route-state" role="alert"><span className="eyebrow">WORKSPACE INTERRUPTED</span><h1>This page could not be displayed</h1><p>Reload the workspace to try again. Everything you saved is safe.</p><Button variant="primary" onClick={() => window.location.reload()}>Reload workspace</Button></div>;
}

const rootRoute = createRootRoute({
  component: Root,
  errorComponent: RouteError,
  notFoundComponent: () => (
    <Card><EmptyState title="That page does not exist">
      Use the navigation menu to open the dashboard, calculator or design register.
    </EmptyState></Card>
  ),
});

const routes = [
  // The site opens on the MMS dashboard; the design workspace's home has its own address.
  createRoute({ getParentRoute: () => rootRoute, path: '/', beforeLoad: () => { throw redirect({ to: '/dashboard', replace: true }); } }),
  createRoute({ getParentRoute: () => rootRoute, path: '/design', component: Dashboard }),
  createRoute({ getParentRoute: () => rootRoute, path: '/dashboard', component: MmsDashboard }),
  createRoute({ getParentRoute: () => rootRoute, path: '/calculator', component: NewDesign }),
  createRoute({ getParentRoute: () => rootRoute, path: '/design/new', validateSearch: (search: Record<string, unknown>): { edit?: string } => (typeof search.edit === 'string' ? { edit: search.edit } : {}), component: NewDesign }),
  createRoute({ getParentRoute: () => rootRoute, path: '/register', component: Register }),
  createRoute({ getParentRoute: () => rootRoute, path: '/designs/$id', component: DesignDetail }),
  createRoute({ getParentRoute: () => rootRoute, path: '/master', component: MasterHome }),
  createRoute({ getParentRoute: () => rootRoute, path: '/master/$kind', component: MasterPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/users', component: UsersPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/inventory/stock', component: StockPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/inventory/recon', validateSearch: (search: Record<string, unknown>): { item?: string } => (typeof search.item === 'string' ? { item: search.item } : {}), component: ReconPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/inventory/inward', component: InwardPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/inventory/iqc', component: IqcPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/inventory/returns', component: ReturnsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/inventory/excess', component: ExcessPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/inventory/indent', component: IndentPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/inventory/issue', component: IssuePage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/inventory/issued', component: IssuedPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/inventory/jobwork', component: JobWorkPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/customer-order', component: CpoPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/customer-order/pendency', component: CpoPendencyPage }),
  createRoute({
    getParentRoute: () => rootRoute, path: '/customer-order/plan', component: CpoPlanPage,
    // CPO Pendency's Plan Prod.: the order line to plan for.
    validateSearch: (search: Record<string, unknown>): { cpo: string; key: string } => ({ cpo: String(search.cpo ?? ''), key: String(search.key ?? '') }),
  }),
  createRoute({
    getParentRoute: () => rootRoute, path: '/customer-order/order', component: OrderPage,
    validateSearch: (search: Record<string, unknown>): { id: string } => ({ id: String(search.id ?? '') }),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/customer-order/production', component: ProductionListPage }),
  createRoute({
    getParentRoute: () => rootRoute, path: '/customer-order/production-details', component: ProductionDetailsPage,
    validateSearch: (search: Record<string, unknown>): { id: string } => ({ id: String(search.id ?? '') }),
  }),
  createRoute({
    getParentRoute: () => rootRoute, path: '/customer-order/dispatch', component: DispatchPage,
    // Production List's truck: opens New Dispatch on that order.
    validateSearch: (search: Record<string, unknown>): { order?: string } => (search.order ? { order: String(search.order) } : {}),
  }),
  createRoute({ getParentRoute: () => rootRoute, path: '/production/job-order', component: JobOrderPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/production/job-register', component: JobRegisterPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/production/job-receipt', component: JobReceiptPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/production/inward', component: ProductionInwardPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/production/plans', component: PlansPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/purchase/compilation', component: CompilationPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/purchase/draft', component: DraftPoPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/purchase/orders', component: PoPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/purchase/pendency', component: PendencyPage }),
  createRoute({ getParentRoute: () => rootRoute, path: '/admin', validateSearch: validateAdminSearch, component: Admin }),
];

const router = createRouter({ routeTree: rootRoute.addChildren(routes) });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider theme={meltekTheme}>
        <AuthGate>
          <CurrencyProvider>
            <RouterProvider router={router} />
          </CurrencyProvider>
        </AuthGate>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
