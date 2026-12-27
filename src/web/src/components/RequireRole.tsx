// Layout-route guard: requires a signed-in user with a specific role.
// Must be nested under <RequireAuth /> (session already checked); renders ForbiddenPage (403)
// when the signed-in user lacks the role.
import { Outlet } from 'react-router';

import type { UserRole } from '@shared/constants';
import { useMe } from '../api/queries';
import ForbiddenPage, { FORBIDDEN_DESCRIPTION } from '../features/errors/ForbiddenPage';

import { StateView } from './StateView';

export interface RequireRoleProps {
  role: UserRole;
  /** Explanation shown on the 403 page when the role does not match. */
  forbiddenDescription?: string;
}

export function RequireRole({ role, forbiddenDescription }: RequireRoleProps) {
  const meQuery = useMe();

  if (meQuery.isPending) {
    return (
      <div className="container">
        <StateView status="loading" />
      </div>
    );
  }

  if (meQuery.isError) {
    return (
      <div className="container">
        <StateView
          status="error"
          title="خطا در بررسی دسترسی"
          description={meQuery.error.message}
          onRetry={() => void meQuery.refetch()}
        />
      </div>
    );
  }

  if (meQuery.data.role !== role) {
    return <ForbiddenPage description={forbiddenDescription ?? FORBIDDEN_DESCRIPTION} />;
  }

  return <Outlet />;
}
