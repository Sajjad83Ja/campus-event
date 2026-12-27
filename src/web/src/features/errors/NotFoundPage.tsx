// 404 page (docs/ux/screen-states.md): «این صفحه پیدا نشد» + CTA «رفتن به رویدادها».
//
// CSS hooks: .container, .status-page, .status-page__code, .btn.btn--primary
import { Link } from 'react-router';

export const NOT_FOUND_TITLE = 'این صفحه پیدا نشد';
export const NOT_FOUND_DESCRIPTION = 'نشانی واردشده وجود ندارد یا جابه‌جا شده است.';
export const NOT_FOUND_CTA = 'رفتن به رویدادها';

export default function NotFoundPage() {
  return (
    <div className="container">
      <section className="status-page page-error" data-page="not-found" aria-labelledby="not-found-title">
        <p className="status-page__code" aria-hidden="true">
          ۴۰۴
        </p>
        <h1 id="not-found-title">{NOT_FOUND_TITLE}</h1>
        <p>{NOT_FOUND_DESCRIPTION}</p>
        <Link className="btn btn--primary" to="/">
          {NOT_FOUND_CTA}
        </Link>
      </section>
    </div>
  );
}
