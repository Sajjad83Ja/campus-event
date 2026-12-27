// Text input (B6). Picks up id / aria-describedby / aria-invalid / required from <Field>.
// `dir="ltr"` for card number, expiry, CVV and other Latin-digit fields (design-tokens §4).
import { forwardRef } from 'react';
import type { InputHTMLAttributes } from 'react';

import { cx } from '../../lib/cx';
import { useFieldWiring } from './Field';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Adds `.input--code` (spaced, tabular digits for card numbers / codes). */
  code?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, code = false, id, 'aria-describedby': describedBy, 'aria-invalid': ariaInvalid, required, ...rest },
  ref,
) {
  const wiring = useFieldWiring({
    id,
    'aria-describedby': describedBy,
    'aria-invalid': ariaInvalid,
    required,
  });
  return (
    <input
      ref={ref}
      {...rest}
      id={wiring.id}
      className={cx('input', code && 'input--code', className)}
      aria-describedby={wiring['aria-describedby']}
      aria-invalid={wiring['aria-invalid']}
      required={wiring.required}
    />
  );
});
