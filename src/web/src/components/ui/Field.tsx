// Form field wrapper (B6): label (htmlFor), required indicator, hint + error wired with
// aria-describedby and aria-invalid. Ids are generated with useId when not provided.
//
// Typical use — Input/Textarea/Select/PasswordInput read the wiring from context:
//   <Field label="ایمیل" error={errors.email} hint="…" required>
//     <Input name="email" type="email" autoComplete="email" />
//   </Field>
//
// Or with a render function when a custom control needs the ids directly:
//   <Field label="کد ملی">{(p) => <input {...p} />}</Field>
import { createContext, useContext, useId } from 'react';
import type { ReactNode } from 'react';

import { cx } from '../../lib/cx';

export interface FieldRenderProps {
  /** Id for the control; also used as the label's htmlFor target. */
  id: string;
  /** Space-separated ids of hint/error, or undefined when neither exists. */
  'aria-describedby': string | undefined;
  'aria-invalid': true | undefined;
  required: true | undefined;
}

export interface FieldProps {
  label: ReactNode;
  /** Control id; generated with useId when omitted. */
  id?: string;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  className?: string;
  /** Optional node rendered after the label (e.g. a "forgot password" link). */
  labelExtra?: ReactNode;
  /** Controls (read wiring via context) or a render function receiving the wired props. */
  children?: ReactNode | ((props: FieldRenderProps) => ReactNode);
}

interface FieldContextValue {
  id: string;
  describedBy: string | undefined;
  invalid: boolean;
  required: boolean;
}

const FieldContext = createContext<FieldContextValue | null>(null);

/** Reads the surrounding <Field> wiring (id, aria-describedby, aria-invalid, required). */
export function useFieldControl(): FieldContextValue | null {
  return useContext(FieldContext);
}

export interface FieldWiringInput {
  id?: string;
  'aria-describedby'?: string;
  /** Matches React 19's InputHTMLAttributes['aria-invalid'] union. */
  'aria-invalid'?: boolean | 'true' | 'false' | 'grammar' | 'spelling';
  required?: boolean;
}

/** Merges Field context with explicit props (explicit props win). */
export function useFieldWiring(explicit: FieldWiringInput): {
  id: string | undefined;
  'aria-describedby': string | undefined;
  'aria-invalid': true | undefined;
  required: true | undefined;
} {
  const field = useFieldControl();
  const describedBy = [explicit['aria-describedby'], field?.describedBy].filter(Boolean).join(' ');
  const explicitInvalid =
    explicit['aria-invalid'] !== undefined &&
    explicit['aria-invalid'] !== false &&
    explicit['aria-invalid'] !== 'false';
  return {
    id: explicit.id ?? field?.id,
    'aria-describedby': describedBy || undefined,
    'aria-invalid': explicitInvalid || field?.invalid ? true : undefined,
    required: explicit.required ?? field?.required ? true : undefined,
  };
}

export function Field({
  label,
  id,
  hint,
  error,
  required = false,
  className,
  labelExtra,
  children,
}: FieldProps) {
  const generatedId = useId();
  const controlId = id ?? `field-${generatedId}`;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  const invalid = Boolean(error);

  const context: FieldContextValue = {
    id: controlId,
    describedBy,
    invalid,
    required,
  };

  const renderProps: FieldRenderProps = {
    id: controlId,
    'aria-describedby': describedBy,
    'aria-invalid': invalid ? true : undefined,
    required: required ? true : undefined,
  };

  return (
    <div className={cx('field', invalid && 'field--invalid', className)}>
      <div className="field__label-row">
        <label className="field__label" htmlFor={controlId}>
          {label}
          {required ? (
            <span className="field__required" aria-hidden="true">
              *
            </span>
          ) : null}
        </label>
        {labelExtra}
      </div>
      <FieldContext.Provider value={context}>
        {typeof children === 'function' ? children(renderProps) : children}
      </FieldContext.Provider>
      {hint ? (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="field__error" id={errorId}>
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8v5M12 16h.01" />
          </svg>
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
