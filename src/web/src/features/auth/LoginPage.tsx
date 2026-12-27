// Login page (/login) — R3, R4, R5, R53, R54, R56.
// Client validation on blur + submit, ErrorSummary focus, 401 inline alert with focus,
// 429 lock until Retry-After elapses, offline alert with retry, success announced then
// redirected to a sanitized ?next= or the role default destination.
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';

import { ERROR_MESSAGES } from '@shared/error-codes';

import {
  NETWORK_ERROR_MESSAGE,
  isInvalidCredentialsError,
  isNetworkError,
  isValidationError,
} from '../../api/client';
import type { ApiError } from '../../api/client';
import { login, queryKeys, useMe } from '../../api/queries';
import type { AuthResponse, LoginRequest } from '../../api/types.gen';
import { ERROR_SUMMARY_ID, ErrorSummary } from '../../components/ErrorSummary';
import { Button, Field, Input, PasswordInput } from '../../components/ui';
import { announce, focusById, focusFirstInvalidField } from '../../lib/a11y';
import { AuthAlert } from './AuthAlert';
import { AuthFormSkeleton, AuthShell } from './AuthShell';
import {
  LOGIN_FIELD_IDS,
  LOGIN_FIELD_ORDER,
  authHref,
  hasErrors,
  postAuthDestination,
  toLoginPayload,
  validateLogin,
  validateLoginField,
} from './authValidation';
import type { LoginField, LoginFieldErrors, LoginValues } from './authValidation';
import {
  DEFAULT_RETRY_AFTER_SECONDS,
  RATE_LIMIT_TITLE,
  createRateLimitInfo,
  rateLimitMessage,
  useRateLimitLock,
} from './rateLimit';
import type { RateLimitInfo } from './rateLimit';

export { DEFAULT_RETRY_AFTER_SECONDS, RATE_LIMIT_TITLE, rateLimitMessage } from './rateLimit';

export const LOGIN_SUBMIT_LABEL = 'ورود';
export const LOGIN_SUBMIT_BUSY_LABEL = 'در حال ورود…';
export const INVALID_CREDENTIALS_MESSAGE = 'ایمیل یا رمز عبور درست نیست';
export const LOGIN_SUCCESS_MESSAGE = 'وارد شدید';

type LoginFormError =
  | { kind: 'credentials' }
  | { kind: 'rate-limit'; limit: RateLimitInfo }
  | { kind: 'network' }
  | { kind: 'generic'; message: string };

function LoginForm({ nextParam }: { nextParam: string | null }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<LoginFieldErrors>({});
  const [formError, setFormError] = useState<LoginFormError | null>(null);
  const [summarySignal, setSummarySignal] = useState(0);
  const [alertSignal, setAlertSignal] = useState(0);

  const loginMutation = useMutation<AuthResponse, ApiError, LoginRequest>({
    mutationFn: (body) => login(body),
    onSuccess: (data) => {
      announce(LOGIN_SUCCESS_MESSAGE);
      queryClient.setQueryData(queryKeys.auth.me(), data.user);
      void queryClient.invalidateQueries({ queryKey: queryKeys.auth.me() });
      navigate(postAuthDestination(nextParam, data.user.role), { replace: true });
    },
    onError: (error) => handleError(error),
  });

  const pending = loginMutation.isPending;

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
    if (isInvalidCredentialsError(error)) {
      setFormError({ kind: 'credentials' });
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
      const mapped: LoginFieldErrors = {};
      const extras: string[] = [];
      for (const item of error.fields ?? []) {
        if (item.field === 'email' || item.field === 'password') mapped[item.field] = item.message;
        else extras.push(item.message);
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
      message: error.message || 'ورود انجام نشد. دوباره تلاش کنید.',
    });
    focusAlert();
  }

  function submit() {
    if (pending || rateLock.locked) return;
    const values: LoginValues = { email, password };
    const errors = validateLogin(values);
    if (hasErrors(errors)) {
      setFieldErrors(errors);
      setFormError(null);
      setSummarySignal((n) => n + 1);
      return;
    }
    setFieldErrors({});
    setFormError(null);
    loginMutation.mutate(toLoginPayload(values));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  function handleBlur(field: LoginField) {
    const message = validateLoginField(field, { email, password });
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (message) next[field] = message;
      else delete next[field];
      return next;
    });
  }

  function handleChange(field: LoginField, value: string) {
    if (field === 'email') setEmail(value);
    else setPassword(value);
    // Only re-validate fields that already show an error (they were validated on blur/submit).
    if (!fieldErrors[field]) return;
    const values: LoginValues = {
      email: field === 'email' ? value : email,
      password: field === 'password' ? value : password,
    };
    const message = validateLoginField(field, values);
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (message) next[field] = message;
      else delete next[field];
      return next;
    });
  }

  const summaryErrors = LOGIN_FIELD_ORDER.filter((field) => fieldErrors[field]).map((field) => ({
    field,
    fieldId: LOGIN_FIELD_IDS[field],
    message: fieldErrors[field] as string,
  }));

  const alertTitle =
    formError?.kind === 'credentials'
      ? INVALID_CREDENTIALS_MESSAGE
      : formError?.kind === 'rate-limit'
        ? RATE_LIMIT_TITLE
        : formError?.kind === 'network'
          ? 'اتصال به سرور برقرار نیست'
          : 'ورود انجام نشد';

  return (
    <>
      {formError ? (
        <AuthAlert
          variant={formError.kind === 'rate-limit' ? 'warning' : 'error'}
          role="alert"
          title={alertTitle}
          focusSignal={alertSignal}
        >
          {formError.kind === 'credentials' ? (
            <p>اگر رمز را فراموش کرده‌اید، از برگزارکننده رویداد کمک بگیرید.</p>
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
        <Field label="ایمیل" id={LOGIN_FIELD_IDS.email} error={fieldErrors.email} required>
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

        <Field label="رمز عبور" id={LOGIN_FIELD_IDS.password} error={fieldErrors.password} required>
          <PasswordInput
            name="password"
            autoComplete="current-password"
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
          {pending ? LOGIN_SUBMIT_BUSY_LABEL : LOGIN_SUBMIT_LABEL}
        </Button>

        <p className="auth-alt">
          حساب ندارید؟ <Link to={authHref('/register', nextParam)}>ثبت‌نام دانشجویی</Link>
        </p>
      </form>
    </>
  );
}

export default function LoginPage() {
  const [searchParams] = useSearchParams();
  const nextParam = searchParams.get('next');
  const meQuery = useMe();

  // Already signed in: replace-redirect to the destination immediately.
  if (meQuery.data) {
    return <Navigate to={postAuthDestination(nextParam, meQuery.data.role)} replace />;
  }

  // Hold the shell with a skeleton while the session probe runs so the form never flashes.
  return (
    <AuthShell mode="login" next={nextParam}>
      {meQuery.isPending ? <AuthFormSkeleton mode="login" /> : <LoginForm nextParam={nextParam} />}
    </AuthShell>
  );
}
