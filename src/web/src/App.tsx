// App root: one browser router + one query client, wired so that
//   - any 401 (not INVALID_CREDENTIALS) -> drop user-scoped caches, then /login?next=<encoded pathname+search>
//   - any 403 (not CSRF_FAILED)         -> /403
// TanStack Query routes on its own (query/mutation caches); direct apiFetch callers use the
// global handlers registered here.
import { useEffect, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { RouterProvider } from 'react-router';

import type { ApiError } from './api/client';
import { resetAuthErrorHandlers, setAuthErrorHandlers } from './api/client';
import { seedEventPreload } from './api/preload';
import { createQueryClient } from './api/queries';
import { loginRedirectPath } from './components/RequireAuth';
import { createAppRouter } from './routes';

export default function App() {
  const [router] = useState(createAppRouter);
  const [queryClient] = useState(() => {
    const client = createQueryClient({
      onUnauthorized: () => handleUnauthorized(router, client),
      onForbidden: () => handleForbidden(router),
    });
    // DEF-01: if the server inlined `#event-preload` (GET/HEAD /events/<uuid>), seed the event
    // detail entry so the page paints from it without a GET /api/events/:id request. No-op when
    // the block is absent or malformed. The seeded entry is fresh for QUERY_STALE_TIME_MS.
    seedEventPreload(client);
    return client;
  });

  useEffect(() => {
    setAuthErrorHandlers({
      onUnauthorized: (_error: ApiError) => handleUnauthorized(router, queryClient),
      onForbidden: (_error: ApiError) => handleForbidden(router),
    });
    return () => resetAuthErrorHandlers();
  }, [router, queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}

type AppRouter = ReturnType<typeof createAppRouter>;

function handleUnauthorized(router: AppRouter, queryClient: QueryClient): void {
  // Session is gone: forget every user-scoped cache entry (tickets, orders, holds, admin, me);
  // keep public events so the list stays warm after re-login.
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'events' });

  const location = router.state.location;
  if (location.pathname === '/login' || location.pathname === '/register') return;
  void router.navigate(loginRedirectPath(location), { replace: true });
}

function handleForbidden(router: AppRouter): void {
  const location = router.state.location;
  if (location.pathname === '/403') return;
  void router.navigate('/403', { replace: true });
}
