// Root layout route: skip link -> Header -> <main id="main"> (Outlet) -> Footer + scroll restoration.
//
// CSS hooks: .skip-link (visually hidden until focused), .site-shell, .site-main
import type { MouseEvent } from 'react';
import { Outlet, ScrollRestoration } from 'react-router';

import { MAIN_CONTENT_ID, SKIP_LINK_LABEL, focusById } from '../lib/a11y';

import { Footer } from './Footer';
import { Header } from './Header';

export function AppLayout() {
  // Move focus to <main> without pushing a hash entry or jumping abruptly.
  const handleSkipLink = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault();
    focusById(MAIN_CONTENT_ID);
  };

  return (
    <div className="site-shell">
      <a className="skip-link" href={`#${MAIN_CONTENT_ID}`} onClick={handleSkipLink}>
        {SKIP_LINK_LABEL}
      </a>
      <Header />
      <main id={MAIN_CONTENT_ID} className="site-main" tabIndex={-1}>
        <Outlet />
      </main>
      <Footer />
      <ScrollRestoration />
    </div>
  );
}
