# Flow — Authentication: register, login, logout, session expiry

Covers US-S1, US-G4, US-S7; R1–R9, R53, R54, R56. Screen: `auth.html` (tabs: «ورود» / «ثبت‌نام»).

```mermaid
flowchart TD
  A[auth.html — tabs: ورود | ثبت‌نام] -->|submit register| R[POST /api/auth/register<br/>name, email, password]
  R -->|201| R1[Session cookie set → redirect to ?next or /tickets]
  R -->|422 fields| R2[Alert summary role=alert at top<br/>field errors aria-invalid + aria-describedby]
  R -->|409 email exists| R3[Generic message: «این ایمیل قبلاً ثبت شده است» → offer login tab]
  R -->|429 rate limit| R4[«تلاش‌های زیاد؛ چند دقیقه دیگر دوباره امتحان کنید» + Retry-After]
  A -->|submit login| L[POST /api/auth/login]
  L -->|200| L1[Redirect to ?next or /tickets]
  L -->|401 INVALID_CREDENTIALS| L2[Same generic message for unknown email & wrong password]
  L -->|429 after 5 fails| L4[Lock message + remaining minutes from Retry-After]
  L1 -->|later: any API returns 401 SESSION_EXPIRED| L5[Redirect to auth.html?next=<current> with notice<br/>«نشست شما منقضی شد؛ دوباره وارد شوید»]
  L5 -->|login success| L6[Return to original page incl. checkout step]
  H[Header user chip] -->|خروج| O[POST /api/auth/logout → 200; cookie cleared; back to event list as guest]
```

## Rules visualised
- Password field: `autocomplete="new-password"` (register) / `"current-password"` (login), paste allowed, password-manager friendly, show/hide toggle button with `aria-label="نمایش رمز عبور"` / `"پنهان کردن رمز عبور"` and `aria-pressed` (R54). No CAPTCHA, no puzzle.
- Password rule shown as helper text *before* submit: «حداقل ۸ نویسه، شامل حرف و رقم». Client validates on blur, server on submit.
- Error summary at top is `role="alert"` with anchor links to each invalid field; focus moves to the summary on failed submit (R53).
- Field order: نام و نام خانوادگی · ایمیل · رمز عبور (register); ایمیل · رمز عبور (login). `dir="ltr"` on email input (Latin email), value shown LTR, label RTL.
- Logged-in users opening `auth.html` are redirected to their destination; admin login lands on `admin.html`.
- After login: `role` decides default destination — student → «بلیت‌های من» or `?next`; admin → admin events list (with a link «مشاهده سایت»).

## Screen states
| state | display |
|---|---|
| loading | submit button shows spinner + «در حال ورود…», disabled; fields disabled |
| error (401) | inline alert above form, generic message, focus on alert |
| field errors (422) | summary + per-field messages |
| rate limited (429) | alert with wait time; button disabled until Retry-After |
| success | button «وارد شدید» briefly then redirect (announced via aria-live) |
| 401 mid-flow | notice banner «نشست شما منقضی شد» on auth page with return path |
| offline | alert «اتصال به سرور برقرار نیست» + retry |
