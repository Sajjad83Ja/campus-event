// 403 page (docs/ux/screen-states.md): «دسترسی مجاز نیست» + «این بخش فقط برای مدیران است.» + CTA.
//
// CSS hooks: .container, .status-page, .status-page__code, .btn.btn--primary
import { Link } from 'react-router';

export const FORBIDDEN_TITLE = 'دسترسی مجاز نیست';
export const FORBIDDEN_DESCRIPTION = 'این بخش فقط برای مدیران است.';
export const FORBIDDEN_CTA = 'بازگشت به رویدادها';

export interface ForbiddenPageProps {
  /** Override the explanation, e.g. for a role-specific message. */
  description?: string;
}

export default function ForbiddenPage({ description = FORBIDDEN_DESCRIPTION }: ForbiddenPageProps) {
  return (
    <div className="container">
      <section className="status-page page-error" data-page="forbidden" aria-labelledby="forbidden-title">
        <p className="status-page__code" aria-hidden="true">
          ۴۰۳
        </p>
        <h1 id="forbidden-title">{FORBIDDEN_TITLE}</h1>
        <p>{description}</p>
        <Link className="btn btn--primary" to="/">
          {FORBIDDEN_CTA}
        </Link>
      </section>
    </div>
  );
}
