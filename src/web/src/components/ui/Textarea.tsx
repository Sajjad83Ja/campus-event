// Multi-line textarea (B6). Picks up id / aria-describedby / aria-invalid / required from <Field>.
import { forwardRef } from 'react';
import type { TextareaHTMLAttributes } from 'react';

import { cx } from '../../lib/cx';
import { useFieldWiring } from './Field';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { className, id, 'aria-describedby': describedBy, 'aria-invalid': ariaInvalid, required, ...rest },
  ref,
) {
  const wiring = useFieldWiring({
    id,
    'aria-describedby': describedBy,
    'aria-invalid': ariaInvalid,
    required,
  });
  return (
    <textarea
      ref={ref}
      {...rest}
      id={wiring.id}
      className={cx('textarea', className)}
      aria-describedby={wiring['aria-describedby']}
      aria-invalid={wiring['aria-invalid']}
      required={wiring.required}
    />
  );
});
