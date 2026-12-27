// Register page (/register) — R1, R2, R4, R5, R53, R54, R56.
// Name (2–60), email, password (8–128, letter + digit) validated on blur + submit; server 422
// fields mapped into the ErrorSummary; 409 EMAIL_TAKEN offers login while keeping ?next=;
// success announced («حساب شما ساخته شد») then redirected to a sanitized next or role default.
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';

import { ERROR_MESSAGES } from '@shared/error-codes';

import { NETWORK_ERROR_MESSAGE, isNetworkError, isValidationError } from '../../api/client';
import type { ApiError } from '../../api/client';
import { queryKeys, register, useMe } from '../../api/queries';
import type { AuthResponse, RegisterRequest } from '../../api/types.gen';
import { ERROR_SUMMARY_ID, ErrorSummary } from '../../components/ErrorSummary';
import { Button, Field, Input, PasswordInput } from '../../components/ui';
import { announce, focusById, focusFirstInvalidField } from '../../lib/a11y';
import { AuthAlert } from './AuthAlert';
import { AuthFormSkeleton, AuthShell } from './AuthShell';
import {
  REGISTER_FIELD_IDS,
  REGISTER_FIELD_ORDER,
  authHref,
  hasErrors,
  postAuthDestination,
  toRegisterPayload,
  validateRegister,
  validateRegisterField,
} from './authValidation';
import type { RegisterField, RegisterFieldErrors, RegisterValues } from './authValidation';
import {
  DEFAULT_RETRY_AFTER_SECONDS,
  RATE_LIMIT_TITLE,
  createRateLimitInfo,
  rateLimitMessage,
  useRateLimitLock,
} from './rateLimit';
import type { RateLimitInfo } from './rateLimit';

export const REGISTER_SUBMIT_LABEL = 'ثبت‌نام';
export const REGISTER_SUBMIT_BUSY_LABEL = 'در حال ثبت‌نام…';
export const EMAIL_TAKEN_MESSAGE = 'این ایمیل قبلاً ثبت شده است';
export const REGISTER_SUCCESS_MESSAGE = 'حساب شما ساخته شد';
export const PASSWORD_HINT = 'حداقل ۸ نویسه، شامل حرف و رقم';
export const REGISTER_EMAIL_HINT = 'با همین ایمیل وارد می‌شوید و بلیت‌ها به آن وصل می‌شوند.';

type RegisterFormError =
  | { kind: 'email-taken' }
  | { kind: 'rate-limit'; limit: RateLimitInfo }
  | { kind: 'network' }
  | { kind: 'generic'; message: string };

function RegisterForm({ nextParam }: { nextParam: string | null }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<RegisterFieldErrors>({});
  const [formError, setFormError] = useState<RegisterFormError | null>(null);
  const [summarySignal, setSummarySignal] = useState(0);
  const [alertSignal, setAlertSignal] = useState(0);

  const registerMutation = useMutation<AuthResponse, ApiError, RegisterRequest>({
    mutationFn: (body) => register(body),
    onSuccess: (data) => {
      announce(REGISTER_SUCCESS_MESSAGE);
      queryClient.setQueryData(queryKeys.auth.me(), data.user);
      void queryClient.invalidateQueries({ queryKey: queryKeys.auth.me() });
      navigate(postAuthDestination(nextParam, data.user.role), { replace: true });
    },
    onError: (error) => handleError(error),
  });

  const pending = registerMutation.isPending;

  const rateLimit = formError?.kind === 'rate-limit' ? formError.limit : null;
  const rateLock = useRateLimitLock(rateLimit);

  // Once the Retry-After window elapses, clear the lock alert and re-enable submit.
  useEffect(() => {
    if (formError?.kind === 'rate-limit' && !rateLock.locked) {
      setFormError((prev) => (prev?.kind === 'rate-limit' ? null : prev));
    }
  }, [formError, rateLock.locked]);

  // Move focus to the error summary after a failed submit / 422 field errors (R53).
  useEffect(() => {
    if (summarySignal === 0) return;
    if (!focusById(ERROR_SUMMARY_ID)) focusFirstInvalidField();
  }, [summarySignal]);

  function focusAlert() {
    setAlertSignal((n) => n + 1);
  }

  function handleError(error: ApiError) {
    if (error.code === 'EMAIL_TAKEN' || error.status === 409) {
      setFormError({ kind: 'email-taken' });
      focusAlert();
      return;
    }
    if (error.code === 'RATE_LIMITED' || error.status === 429) {
      const seconds =
        error.retryAfterSeconds ?? error.details?.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS;
      setFormError({ kind: 'rate-limit', limit: createRateLimitInfo(seconds) });
      focusAlert();
      return;
    }
    if (isNetworkError(error)) {
      setFormError({ kind: 'network' });
      focusAlert();
      return;
    }
    if (isValidationError(error)) {
      const mapped: RegisterFieldErrors = {};
      const extras: string[] = [];
      for (const item of error.fields ?? []) {
        if (item.field === 'name' || item.field === 'email' || item.field === 'password') {
          mapped[item.field] = item.message;
        } else {
          extras.push(item.message);
        }
      }
      if (Object.keys(mapped).length > 0) {
        setFieldErrors(mapped);
        setFormError(extras.length > 0 ? { kind: 'generic', message: extras.join(' ') } : null);
        setSummarySignal((n) => n + 1);
        return;
      }
      setFormError({
        kind: 'generic',
        message: error.message || ERROR_MESSAGES.VALIDATION_FAILED,
      });
      focusAlert();
      return;
    }
    setFormError({
      kind: 'generic',
      message: error.message || 'ثبت‌نام انجام نشد. دوباره تلاش کنید.',
    });
    focusAlert();
  }

  function submit() {
    if (pending || rateLock.locked) return;
    const values: RegisterValues = { name, email, password };
    const errors = validateRegister(values);
    if (hasErrors(errors)) {
      setFieldErrors(errors);
      setFormError(null);
      setSummarySignal((n) => n + 1);
      return;
    }
    setFieldErrors({});
    setFormError(null);
    registerMutation.mutate(toRegisterPayload(values));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  function handleBlur(field: RegisterField) {
    const message = validateRegisterField(field, { name, email, password });
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (message) next[field] = message;
      else delete next[field];
      return next;
    });
  }

  function handleChange(field: RegisterField, value: string) {
    if (field === 'name') setName(value);
    else if (field === 'email') setEmail(value);
    else setPassword(value);
    // Only re-validate fields that already show an error (they were validated on blur/submit).
    if (!fieldErrors[field]) return;
    const values: RegisterValues = {
      name: field === 'name' ? value : name,
      email: field === 'email' ? value : email,
      password: field === 'password' ? value : password,
    };
    const message = validateRegisterField(field, values);
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (message) next[field] = message;
      else delete next[field];
      return next;
    });
  }

  const summaryErrors = REGISTER_FIELD_ORDER.filter((field) => fieldErrors[field]).map((field) => ({
    field,
    fieldId: REGISTER_FIELD_IDS[field],
    message: fieldErrors[field] as string,
  }));

  const alertTitle =
    formError?.kind === 'email-taken'
      ? EMAIL_TAKEN_MESSAGE
      : formError?.kind === 'rate-limit'
        ? RATE_LIMIT_TITLE
        : formError?.kind === 'network'
          ? 'اتصال به سرور برقرار نیست'
          : 'ثبت‌نام انجام نشد';

  return (
    <>
      {formError ? (
        <AuthAlert
          variant={formError.kind === 'rate-limit' ? 'warning' : 'error'}
          role="alert"
          title={alertTitle}
          focusSignal={alertSignal}
        >
          {formError.kind === 'email-taken' ? (
            <p>
              حساب دارید؟ <Link to={authHref('/login', nextParam)}>ورود به حساب</Link>
            </p>
          ) : null}
          {formError.kind === 'rate-limit' ? <p>{rateLimitMessage(rateLock.minutes)}</p> : null}
          {formError.kind === 'network' ? (
            <>
              <p>{NETWORK_ERROR_MESSAGE}</p>
              <Button variant="secondary" size="sm" onClick={submit} disabled={pending}>
                تلاش دوباره
              </Button>
            </>
          ) : null}
          {formError.kind === 'generic' ? <p>{formError.message}</p> : null}
        </AuthAlert>
      ) : null}

      <ErrorSummary errors={summaryErrors} />

      <form className="auth-form" noValidate onSubmit={handleSubmit}>
        <Field label="نام و نام خانوادگی" id={REGISTER_FIELD_IDS.name} error={fieldErrors.name} required>
          <Input
            name="name"
            type="text"
            autoComplete="name"
            placeholder="مثلاً سارا محمدی"
            value={name}
            onChange={(event) => handleChange('name', event.target.value)}
            onBlur={() => handleBlur('name')}
            disabled={pending}
          />
        </Field>

        <Field
          label="ایمیل"
          id={REGISTER_FIELD_IDS.email}
          hint={REGISTER_EMAIL_HINT}
          error={fieldErrors.email}
          required
        >
          <Input
            name="email"
            type="email"
            dir="ltr"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="name@campus.ac.ir"
            value={email}
            onChange={(event) => handleChange('email', event.target.value)}
            onBlur={() => handleBlur('email')}
            disabled={pending}
          />
        </Field>

        <Field
          label="رمز عبور"
          id={REGISTER_FIELD_IDS.password}
          hint={PASSWORD_HINT}
          error={fieldErrors.password}
          required
        >
          <PasswordInput
            name="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => handleChange('password', event.target.value)}
            onBlur={() => handleBlur('password')}
            disabled={pending}
          />
        </Field>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          block
          loading={pending}
          disabled={pending || rateLock.locked}
        >
          {pending ? REGISTER_SUBMIT_BUSY_LABEL : REGISTER_SUBMIT_LABEL}
        </Button>

        <p className="auth-alt">
          حساب دارید؟ <Link to={authHref('/login', nextParam)}>ورود به حساب</Link>
        </p>
      </form>
    </>
  );
}

export default function RegisterPage() {
  const [searchParams] = useSearchParams();
  const nextParam = searchParams.get('next');
  const meQuery = useMe();

  // Already signed in: replace-redirect to the destination immediately.
  if (meQuery.data) {
    return <Navigate to={postAuthDestination(nextParam, meQuery.data.role)} replace />;
  }

  // Hold the shell with a skeleton while the session probe runs so the form never flashes.
  return (
    <AuthShell mode="register" next={nextParam}>
      {meQuery.isPending ? (
        <AuthFormSkeleton mode="register" />
      ) : (
        <RegisterForm nextParam={nextParam} />
      )}
    </AuthShell>
  );
}
