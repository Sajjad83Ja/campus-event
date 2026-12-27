// Route table (design §10). Data-router config used by App.tsx (browser router) and by
// tests/unit/web/routes.test.tsx (memory router).
//
//   /                              events list            (eager)
//   /events/:id                    event detail + seats   (eager)
//   /login, /register              auth forms             (eager)
//   /tickets                       my tickets             (auth, eager)
//   /checkout/:holdId              hold review + checkout (auth, eager)
//   /payment/:orderId              simulated gateway      (auth, lazy)
//   /payment/:orderId/result       payment result         (auth, lazy)
//   /admin                         -> /admin/events
//   /admin/events                  admin events table     (auth + admin, lazy)
//   /admin/events/new              create event           (auth + admin, lazy)
//   /admin/events/:id/edit         edit event             (auth + admin, lazy)
//   /admin/reservations            reservations           (auth + admin, lazy)
//   /403                           forbidden              (eager)
//   *                              404                    (eager)
import { Suspense, lazy } from 'react';
import type { ComponentType, LazyExoticComponent, ReactElement } from 'react';
import { Navigate, createBrowserRouter } from 'react-router';
import type { RouteObject } from 'react-router';

import { AppLayout } from './components/AppLayout';
import { RequireAuth } from './components/RequireAuth';
import { RequireRole } from './components/RequireRole';
import { StateView } from './components/StateView';
import LoginPage from './features/auth/LoginPage';
import RegisterPage from './features/auth/RegisterPage';
import EventDetailPage from './features/events/EventDetailPage';
import EventsPage from './features/events/EventsPage';
import ForbiddenPage from './features/errors/ForbiddenPage';
import NotFoundPage from './features/errors/NotFoundPage';
import CheckoutPage from './features/holds/CheckoutPage';
import TicketsPage from './features/tickets/TicketsPage';

const PaymentPage = lazy(() => import('./features/payment/PaymentPage'));
const PaymentResultPage = lazy(() => import('./features/payment/PaymentResultPage'));
const AdminEventsPage = lazy(() => import('./features/admin/AdminEventsPage'));
const AdminEventNewPage = lazy(() => import('./features/admin/AdminEventNewPage'));
const AdminEventEditPage = lazy(() => import('./features/admin/AdminEventEditPage'));
const AdminReservationsPage = lazy(() => import('./features/admin/AdminReservationsPage'));

function lazyPage(Component: LazyExoticComponent<ComponentType>): ReactElement {
  return (
    <Suspense
      fallback={
        <div className="container">
          <StateView status="loading" />
        </div>
      }
    >
      <Component />
    </Suspense>
  );
}

export const appRoutes: RouteObject[] = [
  {
    path: '/',
    element: <AppLayout />,
    children: [
      { index: true, element: <EventsPage /> },
      { path: 'events/:id', element: <EventDetailPage /> },
      { path: 'login', element: <LoginPage /> },
      { path: 'register', element: <RegisterPage /> },
      { path: '403', element: <ForbiddenPage /> },
      {
        // Signed-in area.
        element: <RequireAuth />,
        children: [
          { path: 'tickets', element: <TicketsPage /> },
          { path: 'checkout/:holdId', element: <CheckoutPage /> },
          { path: 'payment/:orderId', element: lazyPage(PaymentPage) },
          { path: 'payment/:orderId/result', element: lazyPage(PaymentResultPage) },
          {
            // Admin-only area.
            path: 'admin',
            element: <RequireRole role="admin" />,
            children: [
              { index: true, element: <Navigate to="/admin/events" replace /> },
              { path: 'events', element: lazyPage(AdminEventsPage) },
              { path: 'events/new', element: lazyPage(AdminEventNewPage) },
              { path: 'events/:id/edit', element: lazyPage(AdminEventEditPage) },
              { path: 'reservations', element: lazyPage(AdminReservationsPage) },
            ],
          },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(appRoutes);
}
