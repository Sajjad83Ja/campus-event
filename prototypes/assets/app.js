/* ==========================================================================
   رویداد کالج — prototype behaviour (throwaway, stage 2)
   No build step, no external dependencies.
   ========================================================================== */
(function () {
  "use strict";

  var FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
  var LTR_DIGITS = "0123456789";

  function faDigits(value) {
    return String(value).replace(/[0-9]/g, function (d) { return FA_DIGITS[Number(d)]; });
  }
  function latDigits(value) {
    return String(value).replace(/[۰-۹]/g, function (d) { return String(FA_DIGITS.indexOf(d)); });
  }
  function formatToman(amount) {
    var s = String(Math.round(amount)).replace(/\B(?=(\d{3})+(?!\d))/g, "٬");
    return faDigits(s) + " تومان";
  }
  window.RK = { faDigits: faDigits, latDigits: latDigits, formatToman: formatToman };

  /* ---------- Toast ---------- */
  var toastEl = null;
  var toastTimer = null;
  function toast(message) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "toast";
      toastEl.setAttribute("role", "status");
      toastEl.setAttribute("aria-live", "polite");
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = message;
    toastEl.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("is-visible"); }, 3200);
  }
  window.RK.toast = toast;

  /* ---------- Query helpers ---------- */
  var params = new URLSearchParams(window.location.search);
  function q(name) { return params.get(name); }

  /* ---------- Offline banner (demo state) ---------- */
  function initOffline() {
    var banner = document.createElement("div");
    banner.className = "offline-banner";
    banner.setAttribute("role", "status");
    banner.innerHTML =
      '<div class="container"><span>اتصال به سرور برقرار نیست. اتصال خود را بررسی کنید.</span>' +
      '<button type="button" data-retry>تلاش دوباره</button></div>';
    var header = document.querySelector(".site-header");
    if (header && header.parentNode) header.parentNode.insertBefore(banner, header.nextSibling);
    else document.body.insertBefore(banner, document.body.firstChild);
    if (q("offline") === "1") banner.classList.add("is-visible");
    banner.querySelector("[data-retry]").addEventListener("click", function () {
      banner.classList.remove("is-visible");
      toast("اتصال دوباره برقرار شد.");
    });
  }

  /* ---------- Discovery: search & date filter ---------- */
  function initDiscovery() {
    var form = document.getElementById("filter-form");
    if (!form) return;
    var filterPanel = document.getElementById("filter-panel");
    if (filterPanel && window.matchMedia("(max-width: 860px)").matches) filterPanel.removeAttribute("open");
    var rows = Array.prototype.slice.call(document.querySelectorAll(".programme__row"));
    var search = form.querySelector("#q");
    var dateSel = form.querySelector("#date-range");
    var catBoxes = Array.prototype.slice.call(form.querySelectorAll('input[name="cat"]'));
    var count = document.getElementById("result-count");
    var empty = document.getElementById("programme-empty");
    var clearBtns = Array.prototype.slice.call(form.querySelectorAll("[data-clear]"));

    function apply() {
      var term = (search.value || "").trim().toLowerCase();
      var range = dateSel.value;
      var cats = catBoxes.filter(function (c) { return c.checked; }).map(function (c) { return c.value; });
      var shown = 0;
      rows.forEach(function (row) {
        var hay = (row.dataset.title + " " + row.dataset.venue).toLowerCase();
        var ok = !term || hay.indexOf(term) !== -1;
        if (ok && range) {
          var day = Number(row.dataset.day);
          var min = range === "week1" ? 1 : (range === "week2" ? 16 : 1);
          var max = range === "week1" ? 15 : (range === "week2" ? 31 : 31);
          ok = day >= min && day <= max;
        }
        if (ok && cats.length) ok = cats.indexOf(row.dataset.cat) !== -1;
        row.hidden = !ok;
        if (ok) shown++;
      });
      empty.hidden = shown !== 0;
      if (count) count.textContent = faDigits(shown) + " رویداد";
      var isFiltered = !!(term || range || cats.length);
      var clearEmpty = empty.querySelector("[data-clear-empty]");
      if (clearEmpty) clearEmpty.hidden = !isFiltered;
    }

    form.addEventListener("submit", function (e) { e.preventDefault(); apply(); });
    search.addEventListener("input", apply);
    dateSel.addEventListener("change", apply);
    catBoxes.forEach(function (c) { c.addEventListener("change", apply); });
    clearBtns.forEach(function (b) {
      b.addEventListener("click", function () {
        form.reset();
        apply();
        search.focus();
      });
    });
    var clearEmpty = empty.querySelector("[data-clear-empty]");
    if (clearEmpty) {
      clearEmpty.addEventListener("click", function () {
        form.reset();
        apply();
        search.focus();
      });
    }
    if (q("q")) { search.value = q("q"); }
    apply();
  }

  /* ---------- Seat map ---------- */
  function initSeatMap() {
    var root = document.getElementById("seatmap");
    if (!root) return;
    var ROWS = 6, COLS = 10, MAX = 6;
    var PRICE = Number(root.dataset.price || 120000);
    // deterministic layout: sold & held positions (row-seat keys)
    var SOLD = ["1-3", "1-4", "2-8", "3-1", "4-9", "5-5", "6-2", "3-7"];
    var HELD = ["2-5", "4-2"];
    var state = {}; // key -> status
    var selected = [];

    var grid = document.createElement("div");
    grid.className = "seat-grid";
    grid.setAttribute("role", "grid");
    grid.setAttribute("aria-label", "نقشه صندلی‌ها");

    var allButtons = [];

    for (var r = 1; r <= ROWS; r++) {
      var rowEl = document.createElement("div");
      rowEl.className = "seat-row" + (r === 3 ? " row-gap" : "");
      rowEl.setAttribute("role", "row");
      var lab = document.createElement("span");
      lab.className = "row-label";
      lab.setAttribute("role", "rowheader");
      lab.textContent = "ردیف " + faDigits(r);
      rowEl.appendChild(lab);

      for (var c = 1; c <= COLS; c++) {
        // In RTL, seat 1 sits on the right. Seats are numbered down the row: 1..COLS
        var key = r + "-" + c;
        var st = SOLD.indexOf(key) !== -1 ? "sold" : (HELD.indexOf(key) !== -1 ? "held" : "available");
        state[key] = st;
        var b = document.createElement("button");
        b.type = "button";
        b.className = "seat seat--" + st;
        b.setAttribute("role", "gridcell");
        b.dataset.row = r; b.dataset.seat = c; b.dataset.key = key;
        b.textContent = faDigits(c);
        b.tabIndex = (r === 1 && c === 1) ? 0 : -1;
        if (st === "sold" || st === "held") b.setAttribute("aria-disabled", "true");
        else b.setAttribute("aria-pressed", "false");
        rowEl.appendChild(b);
        allButtons.push(b);
      }
      grid.appendChild(rowEl);
    }
    root.appendChild(grid);

    var statusLive = document.getElementById("seatmap-status");
    var pickedEl = document.getElementById("picked");
    var pickedEmpty = document.getElementById("picked-empty");
    var sumCount = document.getElementById("sum-count");
    var sumTotal = document.getElementById("sum-total");
    var sumRow = document.getElementById("sum-row");
    var holdBtn = document.getElementById("hold-btn");
    var maxMsg = document.getElementById("seat-max-msg");
    var liveRegion = document.getElementById("seat-live");

    var statusWord = { available: "در دسترس", held: "رزرو موقت", sold: "فروخته‌شده", selected: "انتخاب‌شده" };

    function labelOf(b, st) {
      return "ردیف " + faDigits(b.dataset.row) + "، صندلی " + faDigits(b.dataset.seat) + "، " + statusWord[st];
    }

    function renderSelection() {
      // picked list
      pickedEl.querySelectorAll(".picked__item").forEach(function (n) { n.remove(); });
      pickedEmpty.hidden = selected.length !== 0;
      selected.forEach(function (key) {
        var parts = key.split("-");
        var item = document.createElement("div");
        item.className = "picked__item";
        var span = document.createElement("span");
        span.textContent = "ردیف " + faDigits(parts[0]) + "، صندلی " + faDigits(parts[1]);
        var rm = document.createElement("button");
        rm.type = "button";
        rm.className = "picked__remove";
        rm.setAttribute("aria-label", "حذف صندلی ردیف " + faDigits(parts[0]) + " شماره " + faDigits(parts[1]));
        rm.innerHTML = '<svg class="icon icon--sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
        rm.addEventListener("click", function () { toggle(key, true); });
        item.appendChild(span); item.appendChild(rm);
        pickedEl.appendChild(item);
      });
      sumCount.textContent = faDigits(selected.length) + " صندلی";
      sumTotal.textContent = formatToman(selected.length * PRICE);
      sumRow.hidden = selected.length === 0;
      holdBtn.disabled = selected.length === 0;
      holdBtn.setAttribute("aria-disabled", selected.length === 0 ? "true" : "false");
      holdBtn.textContent = selected.length === 0 ? "ابتدا صندلی انتخاب کنید" :
        "نگه‌داشتن " + faDigits(selected.length) + " صندلی";
    }

    function toggle(key, fromRemove) {
      var b = grid.querySelector('[data-key="' + key + '"]');
      var idx = selected.indexOf(key);
      if (idx !== -1) {
        selected.splice(idx, 1);
        state[key] = "available";
        b.classList.remove("seat--selected"); b.classList.add("seat--available");
        b.setAttribute("aria-pressed", "false");
        b.setAttribute("aria-label", labelOf(b, "available"));
      } else {
        if (state[key] === "sold" || state[key] === "held") return;
        if (selected.length >= MAX) {
          maxMsg.hidden = false;
          if (statusLive) statusLive.textContent = "حداکثر ۶ صندلی در هر رزرو می‌توانید انتخاب کنید.";
          return;
        }
        selected.push(key);
        state[key] = "selected";
        b.classList.remove("seat--available"); b.classList.add("seat--selected");
        b.setAttribute("aria-pressed", "true");
        b.setAttribute("aria-label", labelOf(b, "selected"));
      }
      if (liveRegion) {
        liveRegion.textContent = selected.length
          ? "تعداد صندلی‌های انتخاب‌شده: " + faDigits(selected.length) + ". جمع: " + formatToman(selected.length * PRICE)
          : "هیچ صندلی‌ای انتخاب نشده است.";
      }
      renderSelection();
      if (!fromRemove) {
        var parts = key.split("-");
        if (statusLive) {
          statusLive.textContent = "صندلی ردیف " + faDigits(parts[0]) + " شماره " + faDigits(parts[1]) + " " +
            (state[key] === "selected" ? "انتخاب شد." : "از انتخاب خارج شد.");
        }
      }
    }

    allButtons.forEach(function (b) {
      b.setAttribute("aria-label", labelOf(b, state[b.dataset.key]));
      b.addEventListener("click", function () {
        if (b.getAttribute("aria-disabled") === "true") return;
        toggle(b.dataset.key, false);
      });
    });

    // Roving tabindex + arrow keys (RTL-aware)
    grid.addEventListener("keydown", function (e) {
      var b = document.activeElement;
      if (!b || !b.classList.contains("seat")) return;
      var r = Number(b.dataset.row), c = Number(b.dataset.seat), nr = r, nc = c;
      // RTL: ArrowRight moves towards seat 1 direction (start), ArrowLeft towards higher seat numbers
      if (e.key === "ArrowLeft") nc = Math.min(COLS, c + 1);
      else if (e.key === "ArrowRight") nc = Math.max(1, c - 1);
      else if (e.key === "ArrowUp") nr = Math.max(1, r - 1);
      else if (e.key === "ArrowDown") nr = Math.min(ROWS, r + 1);
      else if (e.key === "Home") nc = 1;
      else if (e.key === "End") nc = COLS;
      else return;
      e.preventDefault();
      var target = grid.querySelector('[data-key="' + nr + "-" + nc + '"]');
      if (target) {
        allButtons.forEach(function (x) { x.tabIndex = -1; });
        target.tabIndex = 0;
        target.focus();
      }
    });

    // Hold button → hold-checkout page with selection in query (demo)
    holdBtn.addEventListener("click", function () {
      if (holdBtn.disabled) return;
      var seats = selected.map(function (k) { return k.replace("-", ":"); }).join(",");
      window.location.href = "hold-checkout.html?seats=" + encodeURIComponent(seats);
    });

    renderSelection();
    // demo: preselect via ?seats=3:4,3:5
    if (q("preselect")) {
      q("preselect").split(",").forEach(function (k) {
        k = k.replace(":", "-");
        if (state[k] === "available") toggle(k, true);
      });
    }
  }

  /* ---------- Countdown ---------- */
  function initCountdown() {
    var el = document.getElementById("countdown");
    if (!el) return;
    var banner = document.getElementById("countdown-banner");
    var live = document.getElementById("countdown-live");
    var total = Number(el.dataset.seconds || 592); // 09:52 remaining for demo
    if (q("expired") === "1") total = 0; // demo state: hold just expired
    var announced2 = false, announced30 = false, expired = false;

    function paint() {
      var m = Math.floor(total / 60), s = total % 60;
      el.textContent = faDigits((m < 10 ? "0" : "") + m) + ":" + faDigits((s < 10 ? "0" : "") + s);
      el.setAttribute("aria-label", "زمان باقی‌مانده: " + faDigits(m) + " دقیقه و " + faDigits(s) + " ثانیه");
      if (total <= 60) el.classList.add("countdown--warn");
      if (total <= 120 && !announced2) {
        announced2 = true;
        if (live) live.textContent = "دو دقیقه تا پایان زمان نگه‌داری صندلی‌ها باقی مانده است.";
      }
      if (total <= 30 && !announced30) {
        announced30 = true;
        if (live) live.textContent = "سی ثانیه تا پایان زمان نگه‌داری باقی مانده است.";
      }
      if (total <= 0 && !expired) {
        expired = true;
        el.textContent = "۰۰:۰۰";
        if (banner) {
          banner.classList.add("is-expired");
          var t = banner.querySelector(".countdown-banner__label span");
          var sub = banner.querySelector(".countdown-banner__sub");
          if (t) t.textContent = "زمان نگه‌داری تمام شد";
          if (sub) sub.textContent = "صندلی‌ها آزاد شدند. برای انتخاب دوباره به صفحه رویداد برگردید.";
        }
        var pay = document.getElementById("pay-btn");
        if (pay) {
          pay.disabled = true;
          pay.setAttribute("aria-disabled", "true");
          pay.removeAttribute("href");
          pay.innerHTML = "زمان نگه‌داری تمام شد";
        }
        var cancelHold = document.getElementById("cancel-hold");
        if (cancelHold) cancelHold.hidden = true;
        var backToEvent = document.getElementById("back-to-event");
        if (backToEvent) backToEvent.hidden = false;
        var note = document.getElementById("hold-alert");
        if (note) {
          note.hidden = false;
          note.querySelector("[data-alert-text]").textContent = "زمان نگه‌داری تمام شد. صندلی‌ها آزاد شدند؛ می‌توانید دوباره انتخاب کنید.";
        }
        if (live) live.textContent = "زمان نگه‌داری تمام شد. صندلی‌ها آزاد شدند.";
        clearInterval(timer);
      }
    }
    paint();
    var timer = setInterval(function () { total -= 1; paint(); }, 1000);
  }

  /* ---------- Gateway ---------- */
  function initGateway() {
    var form = document.getElementById("card-form");
    if (!form) return;
    var resultHost = document.getElementById("gateway-result");
    var formHost = document.getElementById("gateway-form-host");
    var cardInput = document.getElementById("card-number");
    var expiryInput = document.getElementById("card-expiry");
    var cvvInput = document.getElementById("card-cvv");
    var nameInput = document.getElementById("card-name");
    var amount = 240000;

    function showResult(kind) {
      var data = {
        success: {
          cls: "success", title: "پرداخت موفق بود",
          text: "بلیت شما صادر شد. کد بلیت را نگه دارید تا در ورودی رویداد ارائه کنید.",
          rows: [["شماره سفارش", "سفارش ۱۰۴۸"], ["مبلغ پرداخت‌شده", formatToman(amount)], ["کد بلیت", '<span class="ltr-token">CE-7K2M-9QX4</span>'], ["وضعیت", "پرداخت‌شده"]],
          actions: [["دیدن بلیت‌های من", "tickets.html", "btn--primary"], ["بازگشت به رویدادها", "index.html", "btn--secondary"]]
        },
        declined: {
          cls: "declined", title: "پرداخت ناموفق بود",
          text: "بانک کارت را نپذیرفت. مبلغی کم نشده و صندلی‌ها آزاد شدند. برای رزرو دوباره به صفحه رویداد برگردید و کارت دیگری امتحان کنید.",
          rows: [["شماره سفارش", "سفارش ۱۰۴۸"], ["مبلغ", formatToman(amount)], ["وضعیت", "ناموفق — کارت رد شد"]],
          actions: [["بازگشت به رویداد", "event.html", "btn--primary"], ["تلاش دوباره با کارت دیگر", "gateway.html", "btn--secondary"]]
        },
        cancelled: {
          cls: "cancelled", title: "پرداخت لغو شد",
          text: "پرداخت را خودتان لغو کردید. مبلغی کم نشده و صندلی‌ها آزاد شدند.",
          rows: [["شماره سفارش", "سفارش ۱۰۴۸"], ["وضعیت", "لغوشده"]],
          actions: [["بازگشت به رویداد", "event.html", "btn--primary"]]
        },
        timeout: {
          cls: "timeout", title: "پاسخ درگاه نرسید",
          text: "درگاه در زمان مقرر پاسخ نداد. سفارش ناموفق ثبت شد و صندلی‌ها آزاد شدند. لطفاً دوباره تلاش کنید.",
          rows: [["شماره سفارش", "سفارش ۱۰۴۸"], ["وضعیت", "ناموفق — پایان زمان درگاه"]],
          actions: [["بازگشت به رویداد", "event.html", "btn--primary"], ["تلاش دوباره", "gateway.html", "btn--secondary"]]
        },
        expired: {
          cls: "expired", title: "زمان رزرو تمام شد",
          text: "زمان نگه‌داری صندلی‌ها پیش از تأیید پرداخت تمام شد؛ بنابراین بلیتی صادر نشد و مبلغی کم نشد. صندلی‌ها آزاد شدند.",
          rows: [["شماره سفارش", "سفارش ۱۰۴۸"], ["وضعیت", "منقضی"]],
          actions: [["انتخاب دوباره صندلی", "event.html", "btn--primary"]]
        }
      }[kind];
      if (!data) return;
      var icons = {
        success: '<path d="M20 6 9 17l-5-5"/>',
        declined: '<path d="M18 6 6 18M6 6l12 12"/>',
        cancelled: '<path d="M5 12h14"/>',
        timeout: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
        expired: '<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>'
      }[kind];
      var html =
        '<div class="result result--' + data.cls + '" role="' + (kind === "success" ? "status" : "alert") + '">' +
          '<span class="result__icon" aria-hidden="true"><svg class="icon" viewBox="0 0 24 24">' + icons + '</svg></span>' +
          '<h2>' + data.title + '</h2>' +
          '<p>' + data.text + '</p>' +
          '<dl class="result__detail">' +
            data.rows.map(function (r) { return "<div><dt>" + r[0] + "</dt><dd>" + r[1] + "</dd></div>"; }).join("") +
          '</dl>' +
          '<div class="result__actions">' +
            data.actions.map(function (a) { return '<a class="btn ' + a[2] + '" href="' + a[1] + '">' + a[0] + '</a>'; }).join("") +
          '</div>' +
        '</div>';
      resultHost.innerHTML = html;
      resultHost.hidden = false;
      formHost.hidden = true;
      resultHost.querySelector("h2").setAttribute("tabindex", "-1");
      resultHost.querySelector("h2").focus();
    }

    // formatting behaviours
    cardInput.addEventListener("input", function () {
      var v = latDigits(cardInput.value).replace(/\D/g, "").slice(0, 16);
      cardInput.value = v.replace(/(.{4})/g, "$1 ").trim();
    });
    expiryInput.addEventListener("input", function () {
      var v = latDigits(expiryInput.value).replace(/\D/g, "").slice(0, 4);
      expiryInput.value = v.length > 2 ? v.slice(0, 2) + "/" + v.slice(2) : v;
    });
    cvvInput.addEventListener("input", function () {
      cvvInput.value = latDigits(cvvInput.value).replace(/\D/g, "").slice(0, 4);
    });

    function fieldError(id, msg) {
      var field = document.getElementById(id).closest(".field");
      var err = field.querySelector(".field__error");
      var input = document.getElementById(id);
      if (msg) {
        input.setAttribute("aria-invalid", "true");
        input.setAttribute("aria-describedby", id + "-err");
        err.id = id + "-err";
        err.querySelector("span").textContent = msg;
        err.hidden = false;
      } else {
        input.removeAttribute("aria-invalid");
        err.hidden = true;
      }
    }

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var errs = [];
      var num = cardInput.value.replace(/\s/g, "");
      var exp = expiryInput.value;
      var cvv = cvvInput.value;
      var nm = nameInput.value.trim();
      if (num.length < 16) { fieldError("card-number", "شماره کارت باید ۱۶ رقم باشد."); errs.push("card-number"); } else fieldError("card-number", "");
      if (!/^\d{2}\/\d{2}$/.test(exp) || Number(exp.slice(0, 2)) < 1 || Number(exp.slice(0, 2)) > 12) {
        fieldError("card-expiry", "تاریخ انقضا را به شکل ماه/سال وارد کنید."); errs.push("card-expiry");
      } else fieldError("card-expiry", "");
      if (cvv.length < 3) { fieldError("card-cvv", "CVV2 باید ۳ یا ۴ رقم باشد."); errs.push("card-cvv"); } else fieldError("card-cvv", "");
      if (nm.length < 2) { fieldError("card-name", "نام دارنده کارت را وارد کنید."); errs.push("card-name"); } else fieldError("card-name", "");
      var summary = document.getElementById("gateway-error-summary");
      if (errs.length) {
        summary.hidden = false;
        summary.querySelector("strong").textContent = "لطفاً " + faDigits(errs.length) + " مورد را اصلاح کنید:";
        document.getElementById(errs[0]).focus();
        return;
      }
      summary.hidden = true;
      // Test-card table (spec R24)
      var outcome;
      if (num === "4242424242424242") outcome = "success";
      else if (num === "4000000000009995") outcome = "timeout";
      else outcome = "declined";
      showResult(outcome);
    });

    document.getElementById("cancel-pay").addEventListener("click", function () { showResult("cancelled"); });

    // demo helper buttons inside the test-cards panel
    document.querySelectorAll("[data-fill]").forEach(function (b) {
      b.addEventListener("click", function () {
        var v = b.dataset.fill;
        if (v === "declined") { cardInput.value = "4000 0000 0000 0002"; }
        else if (v === "timeout") { cardInput.value = "4000 0000 0000 9995"; }
        else { cardInput.value = "4242 4242 4242 4242"; }
        expiryInput.value = "08/09"; cvvInput.value = "123"; nameInput.value = "SARA MOHAMMADI";
        cardInput.focus();
      });
    });

    if (q("state")) showResult(q("state"));
  }

  /* ---------- Auth ---------- */
  function initAuth() {
    var tabs = document.querySelectorAll('[role="tab"][data-tab]');
    var panels = document.querySelectorAll("[data-panel]");
    if (tabs.length) {
      function select(name) {
        tabs.forEach(function (t) {
          var on = t.dataset.tab === name;
          t.setAttribute("aria-selected", on ? "true" : "false");
          t.tabIndex = on ? 0 : -1;
        });
        panels.forEach(function (p) { p.hidden = p.dataset.panel !== name; });
        var h = document.getElementById("auth-heading");
        if (h) h.textContent = name === "login" ? "ورود به حساب" : "ساخت حساب دانشجویی";
      }
      tabs.forEach(function (t) {
        t.addEventListener("click", function () { select(t.dataset.tab); });
        t.addEventListener("keydown", function (e) {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            var next = t.dataset.tab === "login" ? "register" : "login";
            select(next);
            document.querySelector('[data-tab="' + next + '"]').focus();
          }
        });
      });
      select(q("tab") === "register" ? "register" : "login");
    }
    document.querySelectorAll(".toggle-pw").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var input = document.getElementById(btn.dataset.for);
        var show = input.type === "password";
        input.type = show ? "text" : "password";
        btn.setAttribute("aria-pressed", show ? "true" : "false");
        btn.setAttribute("aria-label", show ? "پنهان کردن رمز عبور" : "نمایش رمز عبور");
        btn.querySelector(".icon-eye").hidden = show;
        btn.querySelector(".icon-eye-off").hidden = !show;
      });
    });
    if (q("expired") === "1") {
      var notice = document.getElementById("expired-notice");
      if (notice) notice.hidden = false;
    }

    function validate(form, fields, summaryId) {
      var errs = [];
      fields.forEach(function (f) {
        var el = document.getElementById(f.id);
        var msg = f.rule(el.value);
        var err = document.getElementById(f.id + "-err");
        if (msg) {
          el.setAttribute("aria-invalid", "true");
          el.setAttribute("aria-describedby", f.id + "-err");
          err.querySelector("span").textContent = msg;
          err.hidden = false;
          errs.push({ id: f.id, label: f.label, msg: msg });
        } else {
          el.removeAttribute("aria-invalid");
          err.hidden = true;
        }
      });
      var summary = document.getElementById(summaryId);
      if (errs.length) {
        summary.hidden = false;
        summary.querySelector("strong").textContent = "برای ادامه، " + faDigits(errs.length) + " مورد را اصلاح کنید:";
        summary.querySelector("ul").innerHTML = errs.map(function (e) {
          return '<li><a href="#' + e.id + '">' + e.label + ": " + e.msg + "</a></li>";
        }).join("");
        summary.focus();
      } else {
        summary.hidden = true;
      }
      return errs.length === 0;
    }

    var loginForm = document.getElementById("login-form");
    if (loginForm) {
      loginForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var ok = validate(loginForm, [
          { id: "login-email", label: "ایمیل", rule: function (v) { if (!v.trim()) return "ایمیل را وارد کنید."; if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())) return "ایمیل معتبر نیست."; return ""; } },
          { id: "login-password", label: "رمز عبور", rule: function (v) { return v ? "" : "رمز عبور را وارد کنید."; } }
        ], "login-summary");
        if (!ok) return;
        var alert = document.getElementById("login-generic-alert");
        if (q("fail") === "1" || document.getElementById("login-email").value.indexOf("wrong") !== -1) {
          alert.hidden = false;
          document.getElementById("login-password").setAttribute("aria-invalid", "true");
          document.getElementById("login-password").focus();
          return;
        }
        alert.hidden = true;
        toast("وارد شدید. در حال انتقال به بلیت‌های من…");
      });
    }
    var regForm = document.getElementById("register-form");
    if (regForm) {
      regForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var ok = validate(regForm, [
          { id: "reg-name", label: "نام و نام خانوادگی", rule: function (v) { return v.trim().length >= 2 && v.trim().length <= 60 ? "" : "نام باید بین ۲ تا ۶۰ نویسه باشد."; } },
          { id: "reg-email", label: "ایمیل", rule: function (v) { if (!v.trim()) return "ایمیل را وارد کنید."; if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim())) return "ایمیل معتبر نیست."; return ""; } },
          { id: "reg-password", label: "رمز عبور", rule: function (v) { return v.length >= 8 && /[A-Za-z]/.test(v) && /\d/.test(v) ? "" : "رمز عبور باید حداقل ۸ نویسه و شامل حرف و رقم باشد."; } }
        ], "register-summary");
        if (!ok) return;
        toast("حساب شما ساخته شد. در حال انتقال…");
      });
    }
    if (q("state") === "errors") {
      var form = document.getElementById(q("tab") === "register" ? "register-form" : "login-form");
      if (form) form.dispatchEvent(new Event("submit", { cancelable: true }));
    }
  }

  /* ---------- Admin ---------- */
  function initAdmin() {
    var tabs = document.querySelectorAll(".admin-tab");
    if (!tabs.length) return;
    var panels = document.querySelectorAll(".admin-tabs-panel");
    tabs.forEach(function (t) {
      t.addEventListener("click", function () {
        tabs.forEach(function (x) { x.setAttribute("aria-selected", x === t ? "true" : "false"); });
        panels.forEach(function (p) { p.hidden = p.id !== t.dataset.panel; });
      });
    });

    // seat count preview
    var rowsIn = document.getElementById("ev-rows");
    var colsIn = document.getElementById("ev-cols");
    var preview = document.getElementById("seat-count-preview");
    function updatePreview() {
      if (!rowsIn || !colsIn || !preview) return;
      var n = Math.max(0, Number(latDigits(rowsIn.value) || 0)) * Math.max(0, Number(latDigits(colsIn.value) || 0));
      preview.textContent = formatToman(0).replace(" تومان", "").replace("۰", "۰"); // noop guard
      preview.textContent = faDigits(n) + " صندلی";
    }
    if (rowsIn) { rowsIn.addEventListener("input", updatePreview); colsIn.addEventListener("input", updatePreview); updatePreview(); }

    // cancel dialog
    var dlg = document.getElementById("cancel-dialog");
    if (dlg && typeof dlg.showModal === "function") {
      document.querySelectorAll("[data-open-cancel]").forEach(function (b) {
        b.addEventListener("click", function () {
          var name = b.dataset.eventName || "این رویداد";
          var target = dlg.querySelector("[data-dialog-event]");
          if (target) target.textContent = name;
          dlg.showModal();
        });
      });
      var confirmBtn = dlg.querySelector("[data-confirm-cancel]");
      if (confirmBtn) confirmBtn.addEventListener("click", function () {
        dlg.close();
        toast("رویداد لغو شد؛ رزروهای فعال آزاد و پرداخت‌ها بازپرداخت (شبیه‌سازی) شدند.");
      });
      dlg.querySelectorAll("[data-close-dialog]").forEach(function (b) {
        b.addEventListener("click", function () { dlg.close(); });
      });
    }

    // create form
    var createForm = document.getElementById("event-form");
    if (createForm) {
      createForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var errs = [];
        ["ev-title", "ev-venue", "ev-start", "ev-end", "ev-price", "ev-rows", "ev-cols"].forEach(function (id) {
          var el = document.getElementById(id);
          if (!el) return;
          var bad = !String(el.value).trim();
          if (id === "ev-title" && el.value.trim().length < 3) bad = true;
          if (id === "ev-venue" && el.value.trim().length < 2) bad = true;
          var err = document.getElementById(id + "-err");
          if (err) err.hidden = !bad;
          if (bad) { el.setAttribute("aria-invalid", "true"); errs.push(id); } else el.removeAttribute("aria-invalid");
        });
        var summary = document.getElementById("event-form-summary");
        if (errs.length) {
          summary.hidden = false;
          document.getElementById(errs[0]).focus();
        } else {
          summary.hidden = true;
          toast("رویداد ثبت شد و در فهرست رویدادها قرار گرفت.");
        }
      });
      createForm.addEventListener("reset", function () {
        setTimeout(function () {
          createForm.querySelectorAll("[aria-invalid]").forEach(function (el) { el.removeAttribute("aria-invalid"); });
          createForm.querySelectorAll(".field__error").forEach(function (el) { el.hidden = true; });
          var s = document.getElementById("event-form-summary"); if (s) s.hidden = true;
          updatePreview();
        }, 0);
      });
    }
  }

  /* ---------- Init ---------- */
  document.addEventListener("DOMContentLoaded", function () {
    initOffline();
    initDiscovery();
    initSeatMap();
    initCountdown();
    initGateway();
    initAuth();
    initAdmin();
  });
})();
