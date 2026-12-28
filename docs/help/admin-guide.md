# Admin guide — Campus Event

Plain-language guide for the organiser (admin). Short Persian labels below are quoted exactly as
they appear in the interface. Admin accounts are created only by the operator with the seed
command — there is no admin sign-up on the site.

## 1. Sign in

- Open the site and click «ورود», then enter the admin «ایمیل» and «رمز عبور» and press «ورود».
- When signed in as an admin, the top bar shows a «مدیر» badge and a «پنل مدیریت» link. Click it
  to open the admin panel «پنل مدیریت — رویدادها».
- Student accounts do not see «پنل مدیریت»; if a student opens an admin address directly they
  get the 403 page.
- Sign out with «خروج» when you are done.

## 2. Admin panel navigation

- The panel has two tabs: «رویدادها» (events) and «رزروها» (reservations).
- On the events tab, the filter «فیلتر وضعیت رویداد» narrows the list by status:
  «پیش‌نویس» (draft), «منتشرشده» (published) or «لغوشده» (cancelled); «همه وضعیت‌ها» shows all.
- Use «مشاهده سایت» to open the public site.

## 3. Create an event

- Click «رویداد جدید» to open the form «رویداد جدید».
- Fill in the «مشخصات رویداد» section: «عنوان رویداد», «توضیحات», «محل برگزاری».
- Fill in «زمان برگزاری»: «تاریخ شروع (شمسی)», «ساعت شروع», «تاریخ پایان (شمسی)», «ساعت پایان».
  Dates are Jalali.
- Fill in «چیدمان صندلی‌ها»: «قیمت هر صندلی (تومان)», «تعداد ردیف‌ها», «صندلی در هر ردیف».
  The total number of seats must be between 1 and 500. Use «افزودن ردیف جدید» if you need more
  rows. A price of 0 makes the event free.
- Choose the «وضعیت انتشار»: «پیش‌نویس» keeps the event hidden from students; «منتشرشده» makes it
  visible on the site.
- Click «ثبت رویداد». Validation problems are shown next to the fields; fix them and submit again.

## 4. Edit an event

- In the events table, click «ویرایش» on the row of the event you want to change.
- Change the fields you need and click «ذخیره تغییرات». As the note on the page says:
  «فقط فیلدهای تغییرکرده ذخیره می‌شوند. چیدمان فعلی قابل حذف یا جابه‌جایی نیست؛ فقط می‌توانید
  ردیف اضافه کنید.»
- A cancelled event cannot be edited or re-published.

## 5. Cancel an event and refunds

- Click «لغو رویداد» on the event row. A confirmation dialog «لغو رویداد» explains what will
  happen before you confirm; close it with «انصراف» if you change your mind.
- Read the consequences carefully. Cancelling an event:
  - hides the event from students and marks it «لغوشده»;
  - releases all active holds on its seats;
  - cancels all orders that are still waiting for payment;
  - records a simulated full refund for every paid order (no real money moves);
  - marks all issued tickets as refunded (they are no longer valid).
- **This cannot be undone.** To go ahead, click «بله، رویداد لغو شود». A success message
  «رویداد «…» لغو شد» appears when it is done.

## 6. View reservations

- Open the «رزروها» tab to see all student orders and reservations. This page is read-only:
  «فقط مشاهده — امکان تغییر وضعیت وجود ندارد.»
- You can filter by event and by order status. Statuses shown: «در انتظار پرداخت» (awaiting
  payment), «پرداخت‌شده» (paid), «ناموفق» (failed), «لغوشده» (cancelled), «منقضی» (expired),
  «بازپرداخت‌شده» (refunded).
- Columns: «دانشجو», «رویداد», «صندلی‌ها», «مبلغ», «وضعیت», «زمان ثبت», «زمان پرداخت».
- The seat summary shows «ظرفیت کل» (total), «رزرو موقت» (held), «فروخته‌شده» (sold) and «آزاد»
  (free); «درآمد شبیه‌سازی‌شده» counts paid orders only (simulated revenue).

## 7. Troubleshooting

| What you see | What it means | What to do |
|---|---|---|
| No «پنل مدیریت» link | You are signed in with a student account | Sign out and sign in with the admin account |
| 403 page on an admin address | The account is not an admin | Use the admin account created by the operator |
| Event not visible on the public site | The event is still «پیش‌نویس», already started, or «لغوشده» | Edit the event and set «وضعیت انتشار» to «منتشرشده» (if it has not started) |
| «لغو رویداد» button disabled | The event is already cancelled | Nothing to do — cancellation is final |
| Validation error on save | A field is missing or out of range (e.g. more than 500 seats) | Fix the highlighted field and save again |
| Signed out unexpectedly | Session expired after a long idle period | Sign in again |
