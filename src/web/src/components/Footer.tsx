// Site footer (markup mirrors prototypes/index.html).
//
// CSS hooks: .site-footer.on-dark, .container, .footer-grid, .footer-brand, .footer-lede,
//   .footer-col, .footer-base
import { Link } from 'react-router';

import { BRAND_NAME } from './Header';

export function Footer() {
  return (
    <footer className="site-footer on-dark">
      <div className="container">
        <div className="footer-grid">
          <div>
            <p className="footer-brand">{BRAND_NAME}</p>
            <p className="footer-lede">
              بلیت همایش‌ها، کارگاه‌ها و جشنواره‌های دانشگاه — با صندلی شماره‌دار و پرداخت شبیه‌سازی‌شده.
            </p>
          </div>

          <nav className="footer-col" aria-label="پیوندهای رویدادها">
            <h2>رویدادها</h2>
            <ul>
              <li>
                <Link to="/">همه رویدادها</Link>
              </li>
              <li>
                <Link to="/tickets">بلیت‌های من</Link>
              </li>
            </ul>
          </nav>

          <nav className="footer-col" aria-label="پیوندهای حساب">
            <h2>حساب من</h2>
            <ul>
              <li>
                <Link to="/login">ورود و ثبت‌نام</Link>
              </li>
              <li>
                <Link to="/admin/events">پنل مدیریت</Link>
              </li>
            </ul>
          </nav>
        </div>

        <div className="footer-base">
          <span>© ۱۴۰۵ رویداد کالج — ویژه دانشجویان دانشگاه</span>
          <span>پرداخت در این نسخه شبیه‌سازی شده است.</span>
        </div>
      </div>
    </footer>
  );
}
