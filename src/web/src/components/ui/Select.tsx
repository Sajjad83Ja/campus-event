// Native <select> styled with .select inside a .select-wrap chevron (B6).
// Picks up id / aria-describedby / aria-invalid / required from <Field>.
import { forwardRef } from 'react';
import type { SelectHTMLAttributes } from 'react';

import { cx } from '../../lib/cx';
import { useFieldWiring } from './Field';

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { className, id, 'aria-describedby': describedBy, 'aria-invalid': ariaInvalid, required, children, ...rest },
  ref,
) {
  const wiring = useFieldWiring({
    id,
    'aria-describedby': describedBy,
    'aria-invalid': ariaInvalid,
    required,
  });
  return (
    <span className="select-wrap">
      <select
        ref={ref}
        {...rest}
        id={wiring.id}
        className={cx('select', className)}
        aria-describedby={wiring['aria-describedby']}
        aria-invalid={wiring['aria-invalid']}
        required={wiring.required}
      >
        {children}
      </select>
    </span>
  );
});
