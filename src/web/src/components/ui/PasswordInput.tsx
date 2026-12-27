// Password field with accessible show/hide toggle (R54, design §10).
//   - toggle is <button type="button"> with aria-label «نمایش رمز عبور» / «پنهان کردن رمز عبور»
//     and aria-pressed; focus stays on the toggle, the input value is untouched.
//   - autocomplete="current-password" | "new-password" passed through (password managers, paste OK).
// Picks up id / aria-describedby / aria-invalid / required from <Field>.
import { forwardRef, useState } from 'react';
import type { InputHTMLAttributes } from 'react';

import { cx } from '../../lib/cx';
import { useFieldWiring } from './Field';

export const SHOW_PASSWORD_LABEL = 'نمایش رمز عبور';
export const HIDE_PASSWORD_LABEL = 'پنهان کردن رمز عبور';

export interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  /** autocomplete="current-password" for login, "new-password" for registration. */
  autoComplete?: 'current-password' | 'new-password' | string;
  /** Initial visibility (default hidden). */
  defaultVisible?: boolean;
}

function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="3" />
      {off ? <path d="M4 4l16 16" /> : null}
    </svg>
  );
}

export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(function PasswordInput(
  { className, id, 'aria-describedby': describedBy, 'aria-invalid': ariaInvalid, required, defaultVisible = false, ...rest },
  ref,
) {
  const [visible, setVisible] = useState(defaultVisible);
  const wiring = useFieldWiring({
    id,
    'aria-describedby': describedBy,
    'aria-invalid': ariaInvalid,
    required,
  });

  return (
    <span className="password-wrap">
      <input
        ref={ref}
        {...rest}
        id={wiring.id}
        type={visible ? 'text' : 'password'}
        className={cx('input', className)}
        aria-describedby={wiring['aria-describedby']}
        aria-invalid={wiring['aria-invalid']}
        required={wiring.required}
      />
      <button
        type="button"
        className="toggle-pw"
        aria-label={visible ? HIDE_PASSWORD_LABEL : SHOW_PASSWORD_LABEL}
        aria-pressed={visible}
        aria-controls={wiring.id}
        onClick={() => setVisible((v) => !v)}
      >
        <EyeIcon off={visible} />
      </button>
    </span>
  );
});
