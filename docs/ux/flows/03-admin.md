# Flow — Admin: login → events list → create/edit → cancel → reservations

Covers US-A1–A6; R37–R43, R46. Screen: `admin.html` (tabs: «رویدادها» / «رزروها»). Access: seeded admin only; students get the 403 page «دسترسی مجاز نیست» (R42, R56).

```mermaid
flowchart TD
  A[ورود مدیر — auth.html] -->|role admin| B[admin.html — رویدادها]
  B -->|GET /api/admin/events| B1[List: title, status badge draft/published/cancelled,<br/>date, held/sold/available counts, revenue (simulated)]
  B1 -->|«رویداد جدید»| C[Create form: title, description, venue,<br/>start_at, end_at, price_toman, rows × seatsPerRow, draft/publish]
  C -->|201| B1
  C -->|422| C1[Field errors inline + summary; nothing saved]
  C -->|publish with past start| C2[Error on start_at: «زمان شروع باید در آینده باشد»]
  B1 -->|«ویرایش» on non-cancelled| D[Edit form prefilled;<br/>seats in use locked]
  D -->|PATCH 200| B1
  D -->|409 SEAT_IN_USE| D1[Alert: «این صندلی رزرو یا فروخته شده و قابل حذف نیست»]
  D -->|409 count below held+sold| D2[Alert + seats input min]
  B1 -->|«لغو رویداد»| E[Confirm dialog: consequences summary<br/>holds released · pending orders cancelled · paid orders refunded (simulated)]
  E -->|confirm| E1[POST /api/admin/events/:id/cancel → 200]
  E1 --> B2[Event badge «لغو شده»; actions disabled;<br/>reservations show refunded]
  E -->|dismiss| B1
  B1 -->|tab «رزروها»| F[GET /api/admin/reservations<br/>filters: event, status; table: student name, email,<br/>seat labels, amount, status, Jalali timestamps]
  F -->|filter changed| F1[Table updates; empty → «رزروی با این فیلتر نیست»]
  F -->|row detail| F2[Read-only panel — no status edits (R41)]
  B1 -->|student opens /admin| X[403 page: «دسترسی مجاز نیست» + link back]
```

## Rules visualised
- Create/edit form fields: عنوان (۳–۱۲۰ نویسه), توضیحات (≤ ۵۰۰۰), محل برگزاری (۲–۱۲۰), تاریخ و ساعت شروع (Jalali date picker + time, stored UTC), تاریخ و ساعت پایان, قیمت (تومان, integer ≥ 0), چیدمان صندلی: تعداد ردیف × تعداد صندلی هر ردیف (۱–۵۰۰ total, live preview «۱۵ صندلی»), وضعیت: پیش‌نویس / منتشرشده.
- Editing: title/description/venue/start/end/price editable freely; adding seats allowed; removing/relabelling held/sold seats rejected with 409 SEAT_IN_USE; shrink below held+sold rejected (R39). Existing order totals unchanged — a helper line says «مبلغ سفارش‌های ثبت‌شده تغییر نمی‌کند».
- Cancel dialog is destructive: lists counts of active holds, pending orders, paid orders that will be released/cancelled/refunded (simulated), requires explicit confirm button «بله، رویداد لغو شود».
- Reservations table: columns ردیف / دانشجو / ایمیل / صندلی‌ها / مبلغ / وضعیت / زمان ثبت; status badges: پرداخت‌شده، در انتظار پرداخت، ناموفق، لغوشده، منقضی، بازپرداخت‌شده. Read-only.
- Draft events visible only in admin; public list returns published non-cancelled only (R10, R43).

## Screen states
| state | display |
|---|---|
| loading | table skeleton rows + «در حال بارگذاری…» |
| empty | «هنوز رویدادی ثبت نشده است» + «رویداد جدید» CTA; reservations: «رزروی ثبت نشده است» |
| partial | counts show «—» where not loaded; filters keep selection |
| error | alert + «تلاش دوباره» |
| success | toast «رویداد ثبت شد» / «تغییرات ذخیره شد» / «رویداد لغو شد» (aria-live) |
| 401 | redirect to login with return path |
| 403 | «دسترسی مجاز نیست» page |
| offline | banner + retry |
| 404 | unknown event id → «رویداد پیدا نشد» |
