// Site header (markup mirrors prototypes/index.html + prototypes/admin.html).
//
// CSS hooks: .skip-link (AppLayout), .site-header, .container.header-inner, .brand, .brand__mark,
//   .brand__name, .site-nav, .header-user, .user-chip, .user-chip__avatar, .user-chip__name,
//   .header-badge, .header-user__placeholder, .btn.btn--ghost.btn--sm, .btn.btn--primary.btn--sm
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, NavLink, useNavigate } from 'react-router';

import { logout, useMe } from '../api/queries';
// Cross-boundary import: src/web/src/styles/ is frozen for this task, so the header placeholder
// rule lives with the shell feature instead.
import '../features/shell/header.css';

export const BRAND_NAME = 'رویداد کالج';

const NAV_LINK_CLASS = 'site-nav__link';

function BrandMark() {
  return (
    <svg
      className="brand__mark"
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <rect x="7" y="7" width="18" height="18" rx="2" />
      <rect x="7" y="7" width="18" height="18" rx="2" transform="rotate(45 16 16)" />
      <circle cx="16" cy="16" r="3.2" fill="#F2B01E" stroke="none" />
    </svg>
  );
}

export function Header() {
  const meQuery = useMe();
  const user = meQuery.data;
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const logoutMutation = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      // Drop every user-scoped cache entry (tickets, orders, holds, admin, me); keep public events.
      queryClient.removeQueries({
        predicate: (query) => query.queryKey[0] !== 'events',
      });
      void navigate('/', { replace: true });
    },
  });

  const isAdmin = user?.role === 'admin';
  const avatarInitial = user?.name.trim().charAt(0) ?? '';

  return (
    <header className="site-header">
      <div className="container header-inner">
        <Link className="brand" to="/" aria-label={`${BRAND_NAME} — صفحه اصلی`}>
          <BrandMark />
          <span className="brand__name">{BRAND_NAME}</span>
        </Link>

        <nav className="site-nav" aria-label="ناوبری اصلی">
          <NavLink to="/" end className={NAV_LINK_CLASS}>
            رویدادها
          </NavLink>
          <NavLink to="/tickets" className={NAV_LINK_CLASS}>
            بلیت‌های من
          </NavLink>
          {isAdmin ? (
            <NavLink to="/admin/events" className={NAV_LINK_CLASS}>
              پنل مدیریت
            </NavLink>
          ) : null}
        </nav>

        <div className="header-user">
          {user ? (
            <>
              <span className="user-chip">
                <span className="user-chip__avatar" aria-hidden="true">
                  {avatarInitial}
                </span>
                <span className="user-chip__name">{user.name}</span>
              </span>
              {isAdmin ? <span className="header-badge">مدیر</span> : null}
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => logoutMutation.mutate()}
                disabled={logoutMutation.isPending}
                aria-busy={logoutMutation.isPending || undefined}
              >
                خروج
              </button>
            </>
          ) : meQuery.isPending ? (
            // Reserve the row height while the session probe runs so the header never grows.
            <span className="header-user__placeholder" aria-hidden="true" />
          ) : (
            <>
              <Link className="btn btn--ghost btn--sm" to="/login">
                ورود
              </Link>
              <Link className="btn btn--primary btn--sm" to="/register">
                ثبت‌نام
              </Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
