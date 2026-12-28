// Admin section tabs (رویدادها / رزروها) shared by the four admin pages.
// Styled as an editorial ruled bar: ink baseline rule, saffron underline on the active tab.
import { NavLink } from 'react-router';

import { ADMIN_NAV_EVENTS, ADMIN_NAV_LABEL, ADMIN_NAV_RESERVATIONS } from './labels';

export function AdminNav() {
  return (
    <nav className="admin-nav" aria-label={ADMIN_NAV_LABEL}>
      <NavLink to="/admin/events" className="admin-nav__link">
        {ADMIN_NAV_EVENTS}
      </NavLink>
      <NavLink to="/admin/reservations" className="admin-nav__link">
        {ADMIN_NAV_RESERVATIONS}
      </NavLink>
    </nav>
  );
}
