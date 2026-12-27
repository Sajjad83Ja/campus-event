// Layout-route guard: requires a signed-in session.
//   - 401 from /api/auth/me -> <Navigate to="/login?next=<encoded pathname+search>" replace />
//   - other errors -> StateView error with retry
//   - pending -> StateView loading
//   - signed in -> <Outlet />
import { Navigate, Outlet, useLocation } from 'react-router';

import { isUnauthorizedError } from '../api/client';
import { useMe } from '../api/queries';

import { StateView } from './StateView';

export function loginRedirectPath(location: { pathname: string; search: string }): string {
  const next = encodeURIComponent(`${location.pathname}${location.search}`);
  return `/login?next=${next}`;
}

export function RequireAuth() {
  const meQuery = useMe();
  const location = useLocation();

  if (meQuery.isPending) {
    return (
      <div className="container">
        <StateView status="loading" />
      </div>
    );
  }

  if (meQuery.isError) {
    if (isUnauthorizedError(meQuery.error)) {
      return <Navigate to={loginRedirectPath(location)} replace />;
    }
    return (
      <div className="container">
        <StateView
          status="error"
          title="خطا در بررسی نشست"
          description={meQuery.error.message}
          onRetry={() => void meQuery.refetch()}
        />
      </div>
    );
  }

  return <Outlet />;
}
