// Persian copy + status vocabularies for the admin area (R38–R41, R50, R51, R53).
// All user-facing strings for the admin pages live here so the pages stay JSX-only.
import type { EventStatus, EventWritableStatus, OrderStatus } from '@shared/constants';
import type { BadgeTone } from '../../components/ui';
import { formatNumber } from '../../lib/format';

// ---------------------------------------------------------------------------
// Page titles (static h1 — must render in every state, incl. 404/error)
// ---------------------------------------------------------------------------

export const ADMIN_EVENTS_TITLE = 'پنل مدیریت — رویدادها';
export const ADMIN_NEW_EVENT_TITLE = 'رویداد جدید';
export const ADMIN_EDIT_EVENT_TITLE = 'ویرایش رویداد';
export const ADMIN_RESERVATIONS_TITLE = 'رزروها';

export const ADMIN_NAV_LABEL = 'بخش‌های پنل مدیریت';
export const ADMIN_NAV_EVENTS = 'رویدادها';
export const ADMIN_NAV_RESERVATIONS = 'رزروها';

export const ADMIN_BACK_TO_EVENTS = 'بازگشت به فهرست رویدادها';
export const ADMIN_NEW_EVENT_CTA = 'رویداد جدید';
export const ADMIN_EDIT_EVENT_LABEL = 'ویرایش';
export const ADMIN_VIEW_SITE_LABEL = 'مشاهده سایت';

// ---------------------------------------------------------------------------
// Event statuses
// ---------------------------------------------------------------------------

export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  draft: 'پیش‌نویس',
  published: 'منتشرشده',
  cancelled: 'لغوشده',
};

export const EVENT_STATUS_TONES: Record<EventStatus, BadgeTone> = {
  draft: 'neutral',
  published: 'success',
  cancelled: 'danger',
};

export const WRITABLE_STATUS_LABELS: Record<EventWritableStatus, string> = {
  draft: 'پیش‌نویس',
  published: 'منتشرشده',
};

export const ALL_EVENT_STATUSES_LABEL = 'همه وضعیت‌ها';
export const ALL_ORDER_STATUSES_LABEL = 'همه وضعیت‌ها';
export const ALL_EVENTS_LABEL = 'همه رویدادها';

// ---------------------------------------------------------------------------
// Order statuses (reservations)
// ---------------------------------------------------------------------------

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending_payment: 'در انتظار پرداخت',
  paid: 'پرداخت‌شده',
  failed: 'ناموفق',
  cancelled: 'لغوشده',
  expired: 'منقضی',
  refunded: 'بازپرداخت‌شده',
};

export const ORDER_STATUS_TONES: Record<OrderStatus, BadgeTone> = {
  pending_payment: 'warning',
  paid: 'success',
  failed: 'danger',
  cancelled: 'neutral',
  expired: 'neutral',
  refunded: 'info',
};

// ---------------------------------------------------------------------------
// Events list page
// ---------------------------------------------------------------------------

export const ADMIN_EVENTS_LEDE =
  'همه رویدادها — پیش‌نویس، منتشرشده و لغوشده — با ظرفیت، آمار صندلی و درآمد شبیه‌سازی‌شده.';
export const ADMIN_EVENTS_LOADING_TEXT = 'در حال بارگذاری رویدادها…';
export const ADMIN_EVENTS_ERROR_TITLE = 'فهرست رویدادها بارگذاری نشد';
export const ADMIN_EVENTS_ERROR_FALLBACK = 'فهرست رویدادها دریافت نشد. دوباره تلاش کنید.';
export const ADMIN_EVENTS_EMPTY_TITLE = 'هنوز رویدادی ثبت نشده است';
export const ADMIN_EVENTS_EMPTY_LEDE = 'اولین رویداد را بسازید تا در سایت دانشجویی نمایش داده شود.';
export const ADMIN_EVENTS_EMPTY_FILTERED_TITLE = 'رویدادی با این وضعیت پیدا نشد';
export const ADMIN_EVENTS_EMPTY_FILTERED_LEDE = 'فیلتر وضعیت را پاک کنید تا همه رویدادها دیده شوند.';
export const ADMIN_EVENTS_FILTER_INVALID_TITLE = 'فیلترها معتبر نیستند';
export const ADMIN_EVENTS_FILTER_INVALID_LEDE = 'فیلتر وضعیت را پاک کنید و دوباره تلاش کنید.';
export const ADMIN_STATUS_FILTER_LABEL = 'فیلتر وضعیت رویداد';
export const ADMIN_EVENTS_CAPTION = 'فهرست رویدادها';
export const ADMIN_EVENTS_TABLE_LABEL = 'جدول رویدادها';
export const ADMIN_EVENTS_COUNT_PREFIX = 'رویداد';
export const ADMIN_EVENTS_UPDATING = 'در حال به‌روزرسانی فهرست…';
export const ADMIN_PREV_PAGE_LABEL = 'صفحه قبل';
export const ADMIN_NEXT_PAGE_LABEL = 'صفحه بعد';
export const ADMIN_PAGINATION_LABEL = 'صفحه‌بندی رویدادها';

export const ADMIN_COL_EVENT = 'رویداد';
export const ADMIN_COL_START = 'شروع';
export const ADMIN_COL_STATUS = 'وضعیت';
export const ADMIN_COL_SEATS = 'صندلی‌ها';
export const ADMIN_COL_REVENUE = 'درآمد شبیه‌سازی‌شده';
export const ADMIN_COL_ACTIONS = 'عملیات';

export const SEAT_STAT_LABELS = {
  total: 'ظرفیت کل',
  held: 'رزرو موقت',
  sold: 'فروخته‌شده',
  available: 'آزاد',
} as const;

export const REVENUE_NOTE = 'فقط سفارش‌های پرداخت‌شده';

// ---------------------------------------------------------------------------
// Cancel dialog (R40)
// ---------------------------------------------------------------------------

export const CANCEL_DIALOG_TITLE = 'لغو رویداد';
export const CANCEL_CONFIRM_LABEL = 'بله، رویداد لغو شود';
export const CANCEL_CONFIRM_BUSY_LABEL = 'در حال لغو…';
export const CANCEL_DISMISS_LABEL = 'انصراف';
export const CANCEL_ERROR_TITLE = 'رویداد لغو نشد';
export const CANCEL_PENDING_LABEL = 'در حال لغو رویداد…';

export const CANCEL_DIALOG_INTRO_PREFIX = 'آیا از لغو رویداد «';
export const CANCEL_DIALOG_INTRO_SUFFIX = '» مطمئن هستید؟ با تأیید، این کارها انجام می‌شود:';

export const CANCEL_CONSEQUENCES: readonly string[] = [
  'وضعیت رویداد «لغوشده» می‌شود و از سایت دانشجویی حذف می‌شود.',
  'همه رزروهای موقت فعال آزاد و صندلی‌هایشان خالی می‌شود.',
  'سفارش‌های در انتظار پرداخت لغو می‌شوند.',
  'سفارش‌های پرداخت‌شده به‌طور کامل بازپرداخت می‌شوند (بازپرداخت شبیه‌سازی‌شده است؛ پول واقعی جابه‌جا نمی‌شود).',
  'بلیت‌های صادرشده باطل می‌شوند و دیگر برای ورود معتبر نیستند.',
  'این کار قابل بازگشت نیست.',
];

export const CANCEL_WARNING_NOTE =
  'بازپرداخت فقط در سیستم ثبت می‌شود؛ مبلغ واقعی جابه‌جا نمی‌شود و لغو برگشت‌پذیر نیست.';

export const cancelSuccessMessage = (title: string): string => `رویداد «${title}» لغو شد`;
export const newEventSuccessMessage = (title: string): string => `رویداد «${title}» ثبت شد`;
export const CANCEL_DISABLED_LABEL = 'این رویداد قبلاً لغو شده است';

// ---------------------------------------------------------------------------
// Create / edit forms (R38, R39, R53)
// ---------------------------------------------------------------------------

export const ADMIN_NEW_EVENT_LEDE =
  'زمان شمسی به وقت تهران را وارد کنید؛ تاریخ‌ها به‌صورت خودکار به وقت جهانی تبدیل و ذخیره می‌شوند. پیش‌نویس فقط در پنل مدیریت دیده می‌شود.';
export const ADMIN_EDIT_EVENT_LEDE =
  'فقط فیلدهای تغییرکرده ذخیره می‌شوند. چیدمان فعلی قابل حذف یا جابه‌جایی نیست؛ فقط می‌توانید ردیف اضافه کنید.';
export const ADMIN_FORM_BACK_LABEL = 'بازگشت به رویدادها';

export const EVENT_FORM_SECTION_DETAILS = 'مشخصات رویداد';
export const EVENT_FORM_SECTION_SCHEDULE = 'زمان برگزاری';
export const EVENT_FORM_SECTION_SEATS = 'چیدمان صندلی‌ها';
export const EVENT_FORM_SECTION_STATUS = 'وضعیت انتشار';

export const EVENT_FIELD_LABELS = {
  title: 'عنوان رویداد',
  description: 'توضیحات',
  venue: 'محل برگزاری',
  startDate: 'تاریخ شروع (شمسی)',
  startTime: 'ساعت شروع',
  endDate: 'تاریخ پایان (شمسی)',
  endTime: 'ساعت پایان',
  priceToman: 'قیمت هر صندلی (تومان)',
  rows: 'تعداد ردیف‌ها',
  seatsPerRow: 'صندلی در هر ردیف',
  addRows: 'افزودن ردیف جدید',
  status: 'وضعیت انتشار',
} as const;

export const EVENT_FIELD_HINTS = {
  description: 'خلاصه برنامه برای دانشجویان؛ حداکثر ۵۰۰۰ نویسه.',
  priceToman: 'عدد صحیح نامنفی؛ برای رویداد رایگان ۰ وارد کنید.',
  schedule: 'تاریخ‌ها شمسی و به وقت تهران هستند؛ اعداد فارسی یا انگلیسی پذیرفته می‌شوند.',
  rows: 'بین ۱ تا ۵۰۰ ردیف.',
  seatsPerRow: 'بین ۱ تا ۵۰۰ صندلی در هر ردیف؛ مجموع نباید از ۵۰۰ بیشتر شود.',
  addRows: 'ردیف‌ها فقط به انتهای چیدمان اضافه می‌شوند و مجموع صندلی‌ها نباید از ۵۰۰ بیشتر شود.',
  statusDraft: 'فقط در پنل مدیریت دیده می‌شود.',
  statusPublished: 'برای دانشجویان نمایش داده می‌شود؛ زمان شروع باید در آینده باشد.',
} as const;

export const EVENT_FORM_TEXT = {
  priceLegend: 'قیمت بلیت',
  startLegend: 'زمان شروع',
  endLegend: 'زمان پایان',
  datePlaceholder: '۱۴۰۵/۱۰/۱۲',
  startTimePlaceholder: '۱۹:۰۰',
  endTimePlaceholder: '۲۱:۰۰',
  pricePlaceholder: '۱۲۰۰۰۰',
  rowsPlaceholder: '۱۰',
  seatsPerRowPlaceholder: '۱۰',
  addRowsPlaceholder: '۰',
  titlePlaceholder: 'مثلاً همایش سالانه هوش مصنوعی',
  venuePlaceholder: 'تالار اجتماعات دانشگاه',
  descriptionPlaceholder: 'برنامه رویداد، سخنرانان و نکته‌هایی که دانشجو پیش از رزرو باید بداند.',
  seatPreviewLabel: 'پیش‌نمایش ظرفیت',
  seatPreviewEmpty: 'با واردکردن تعداد ردیف‌ها و صندلی هر ردیف، ظرفیت کل اینجا نمایش داده می‌شود.',
  seatPreviewWarn: 'تعداد کل صندلی‌ها باید بین ۱ تا ۵۰۰ باشد و هر ردیف بین ۱ تا ۵۰۰ صندلی داشته باشد.',
  statusError: 'وضعیت انتشار را انتخاب کنید.',
  submitNew: 'ثبت رویداد',
  submitNewBusy: 'در حال ذخیره…',
  submitEdit: 'ذخیره تغییرات',
  submitEditBusy: 'در حال ذخیره…',
  cancel: 'انصراف',
  newErrorTitle: 'رویداد ثبت نشد',
  newErrorFallback: 'ثبت رویداد انجام نشد. دوباره تلاش کنید.',
  editErrorTitle: 'تغییرات ذخیره نشد',
  editErrorFallback: 'ذخیره تغییرات انجام نشد. دوباره تلاش کنید.',
  editSaved: 'تغییرات ذخیره شد',
  editNoChanges: 'هنوز تغییری ایجاد نشده است؛ برای فعال‌شدن دکمه ذخیره، حداقل یک فیلد را تغییر دهید.',
  editEmptyPatch: 'حداقل یک فیلد را تغییر دهید تا بتوانید ذخیره کنید.',
  editSavedHint: 'تغییرات با موفقیت ذخیره شد.',
} as const;

export const EVENT_LOADING_TEXT = 'در حال بارگذاری رویداد…';
export const EVENT_LOAD_ERROR_TITLE = 'اطلاعات رویداد دریافت نشد';
export const EVENT_LOAD_ERROR_FALLBACK = 'رویداد دریافت نشد. دوباره تلاش کنید.';
export const EVENT_NOT_FOUND_TITLE = 'رویداد پیدا نشد';
export const EVENT_NOT_FOUND_LEDE = 'رویدادی با این شناسه وجود ندارد یا آدرس اشتباه است.';

export const CANCELLED_EVENT_TITLE = 'این رویداد لغو شده است';
export const CANCELLED_EVENT_NOTE =
  'رویداد لغوشده قابل ویرایش نیست. برای دیدن وضعیت، فهرست رویدادها را باز کنید.';
export const CANCELLED_EVENT_READONLY_LABEL = 'فقط خواندنی';
/** Shown under the read-only status line on a cancelled event (radios are hidden). */
export const CANCELLED_STATUS_LOCKED_NOTE = 'وضعیت رویداد لغوشده قابل تغییر نیست.';

export const LAYOUT_READONLY_TITLE = 'چیدمان فعلی صندلی‌ها';
export const LAYOUT_READONLY_NOTE =
  'ردیف‌ها و صندلی‌های فعلی قابل حذف یا تغییر برچسب نیستند؛ می‌توانید ردیف‌های تازه به انتهای چیدمان اضافه کنید.';
export const EDIT_PRICE_NOTE = 'مبلغ سفارش‌های ثبت‌شده تغییر نمی‌کند.';

export const SEAT_IN_USE_TITLE = 'این صندلی در دسترس نیست';
export const SEAT_IN_USE_MESSAGE =
  'این صندلی رزرو یا فروخته شده و قابل حذف یا تغییر نیست. چیدمان فعلی را دست‌نخورده بگذارید یا فقط ردیف اضافه کنید.';
export const EVENT_CANCELLED_TITLE = 'این رویداد لغو شده است';
export const EVENT_CANCELLED_MESSAGE =
  'رویداد لغوشده دیگر قابل ویرایش نیست. به فهرست رویدادها برگردید.';
export const EVENT_NOT_FOUND_ALERT_TITLE = 'رویداد پیدا نشد';
export const EVENT_NOT_FOUND_ALERT_MESSAGE = 'این رویداد وجود ندارد یا حذف شده است.';
export const EDIT_NETWORK_ERROR_TITLE = 'اتصال به سرور برقرار نیست';

// ---------------------------------------------------------------------------
// Reservations page (R41)
// ---------------------------------------------------------------------------

export const ADMIN_RESERVATIONS_LEDE =
  'همه سفارش‌ها و رزروهای دانشجویان؛ این صفحه فقط برای مشاهده است و وضعیت سفارش‌ها از اینجا تغییر نمی‌کند.';
export const ADMIN_RESERVATIONS_LOADING_TEXT = 'در حال بارگذاری رزروها…';
export const ADMIN_RESERVATIONS_ERROR_TITLE = 'فهرست رزروها بارگذاری نشد';
export const ADMIN_RESERVATIONS_ERROR_FALLBACK = 'فهرست رزروها دریافت نشد. دوباره تلاش کنید.';
export const ADMIN_RESERVATIONS_EMPTY_TITLE = 'هنوز رزروی ثبت نشده است';
export const ADMIN_RESERVATIONS_EMPTY_LEDE = 'به‌محض رزرو دانشجویان، سفارش‌ها اینجا نمایش داده می‌شوند.';
export const ADMIN_RESERVATIONS_EMPTY_CTA = 'رفتن به رویدادها';
export const ADMIN_RESERVATIONS_EMPTY_FILTERED_TITLE = 'رزروی با این فیلترها پیدا نشد';
export const ADMIN_RESERVATIONS_EMPTY_FILTERED_LEDE = 'فیلترها را پاک کنید تا همه رزروها دیده شوند.';
export const ADMIN_RESERVATIONS_FILTER_INVALID_TITLE = 'فیلترها معتبر نیستند';
export const ADMIN_RESERVATIONS_FILTER_INVALID_LEDE =
  'شناسه رویداد یا وضعیت سفارش در آدرس معتبر نیست؛ فیلترها را پاک کنید.';
export const ADMIN_RESERVATIONS_CAPTION = 'فهرست رزروها';
export const ADMIN_RESERVATIONS_TABLE_LABEL = 'جدول رزروها';
export const ADMIN_CLEAR_FILTERS_LABEL = 'پاک‌کردن فیلترها';
export const ADMIN_RESERVATIONS_UPDATING = 'در حال به‌روزرسانی فهرست…';
export const ADMIN_RESERVATIONS_PAGINATION_LABEL = 'صفحه‌بندی رزروها';
export const ADMIN_RESERVATIONS_READONLY_NOTE = 'فقط مشاهده — امکان تغییر وضعیت وجود ندارد.';

export const RESERVATION_FILTER_EVENT_LABEL = 'فیلتر رویداد';
export const RESERVATION_FILTER_STATUS_LABEL = 'فیلتر وضعیت سفارش';
export const RESERVATION_SELECTED_EVENT_FALLBACK = 'رویداد انتخاب‌شده';
export const RESERVATION_COUNT_PREFIX = 'رزرو';

export const RESERVATION_COL_STUDENT = 'دانشجو';
export const RESERVATION_COL_EVENT = 'رویداد';
export const RESERVATION_COL_SEATS = 'صندلی‌ها';
export const RESERVATION_COL_AMOUNT = 'مبلغ';
export const RESERVATION_COL_STATUS = 'وضعیت';
export const RESERVATION_COL_CREATED = 'زمان ثبت';
export const RESERVATION_COL_PAID = 'زمان پرداخت';
export const RESERVATION_EMPTY_VALUE = '—';
export const RESERVATION_REFUND_PREFIX = 'بازپرداخت: ';
export const RESERVATION_SEAT_SEPARATOR = '، ';

export const reservationCountMessage = (count: number): string =>
  `${formatNumber(count)} رزرو پیدا شد`;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export const ADMIN_NETWORK_MESSAGE = 'اتصال به سرور برقرار نیست. اتصال خود را بررسی کنید.';
export const ADMIN_FORBIDDEN_MESSAGE = 'دسترسی مجاز نیست.';
export const ADMIN_SESSION_MESSAGE = 'نشست شما منقضی شده است؛ دوباره وارد شوید.';
