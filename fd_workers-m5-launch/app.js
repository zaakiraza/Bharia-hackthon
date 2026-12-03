// Rider Ledger — a cash book for cash-on-delivery riders. Vanilla JS, no build, data in localStorage.
// Money is kept in whole paisa (integers) so totals never drift: 1 PKR = 100 paisa.
// English and Urdu (right to left); the language is a saved setting.
(function () {
  'use strict';

  const STORE = 'riderLedger.v1';
  const KEYS = { delivery: 'd', failed: 'f', expense: 'e', handover: 'h' };
  // Stored values stay in English (so CSV and history are stable); only labels are translated.
  const EXPENSES = ['Fuel', 'Food', 'Repair', 'Mobile data', 'Other'];
  const REASONS = ['Nobody home', 'Wrong address', 'Refused', 'No cash', 'Other'];

  // ---------- language ----------
  const L = {
    en: {
      tag: 'The cash book for cash-on-delivery riders.',
      tab_today: 'Today', tab_history: 'History', tab_settings: 'Settings', lang_btn: 'اردو',
      t_delivery: 'Delivery', h_delivery: 'COD collected',
      t_failed: 'Failed stop', h_failed: 'Nobody home',
      t_expense: 'Expense', h_expense: 'Fuel, food, repair',
      t_handover: 'Handover', h_handover: 'Cash to depot',
      'Nobody home': 'Nobody home', 'Wrong address': 'Wrong address', Refused: 'Refused', 'No cash': 'No cash', Other: 'Other',
      Fuel: 'Fuel', Food: 'Food', Repair: 'Repair', 'Mobile data': 'Mobile data',
      how_h: 'How it works',
      how: 'Record each <strong>delivery</strong> and the cash you collected. Record each <strong>handover</strong> at the depot. Rider Ledger keeps the running total, so you know <strong>before you reach the counter</strong> whether your cash matches to the last rupee, and what you earned today.',
      add_to: (d) => `Add to ${d}`, today_l: 'today', add_sub: 'Pick what happened, fill it in, press Enter.',
      f_ref: 'Order / parcel no.', f_cod: 'COD collected (Rs)', f_cod_ph: '0 if prepaid', f_tip: 'Tip (Rs, optional)',
      f_reason: 'Reason', f_what: 'What', f_amount: 'Amount (Rs)', f_handed: 'Amount handed over (Rs)', f_recv: 'Received by (optional)', f_recv_ph: 'e.g. Depot cashier',
      add_btn: (t) => `Add ${t.toLowerCase()}`,
      slip_h: (d) => `${d} · cash slip`, today_cap: 'Today',
      counts: (d, f) => `${d} delivered · ${f} failed`,
      owed: 'Owed to depot', cod: 'COD collected', handed: 'Handed over', tips: 'Tips', expenses: 'Expenses paid', pocket: 'Cash in pocket',
      pay: (d, r, f, fr) => `Pay (${d} × ${r} + ${f} × ${fr})`, earn_today: 'Your earnings today', earn: 'Your earnings',
      st_idle_any: 'No cash collected yet.', st_idle_today: 'Nothing recorded yet today.', st_idle_day: 'Nothing recorded on this day.',
      st_ok: 'Cash matches. Everything collected has been handed over.',
      st_short: (x, today) => `Hand over ${x} more to the depot${today ? ' before you finish' : ''}.`,
      st_over: (x) => `You handed over ${x} more than you collected. Check your entries or ask for it back.`,
      share: 'Share day slip', print: 'Print', end: 'End shift', reopen: 'Reopen day',
      end_block: (x) => `To end the shift, hand over ${x} first.`,
      ended: (t) => `Shift ended at ${t}. The day is locked.`,
      locked_form: 'This day is closed. Reopen it to add or change entries.',
      entries: (n) => `Entries (${n})`, entries_h: 'Entries',
      empty_today: 'No entries yet today.', empty_day: 'No entries on this day.',
      empty_hint: 'Add your first delivery on the left', or_sample: ', or try the app with a week of sample data', sample: 'Load sample week',
      editing: (d) => `Editing <b>${d}</b>.`, back: 'Back to today',
      week_h: 'Last 7 days', week_sub: (d, c, n) => `${d} deliveries · ${c} COD collected · earnings ${n}`,
      days_h: 'Every day', th_day: 'Day', th_d: 'Deliv.', th_cod: 'COD', th_handed: 'Handed', th_cash: 'Cash', th_earn: 'Earned',
      s_ok: 'matched', s_short: 'short', s_over: 'over', s_closed: 'closed',
      export: 'Export all as CSV', no_hist: 'No history yet.', no_hist_sub: 'Days you record show up here.',
      rates_h: 'Pay rates', rates_sub: 'What your company pays you. Used for "Your earnings".',
      rate: 'Per delivered stop (Rs)', rate_f: 'Per failed stop (Rs)', save_rates: 'Save rates',
      data_h: 'Your data', data_sub: 'Everything is stored only in this browser. Export it to keep a copy.',
      clear: 'Delete all data', clear2: 'Click again to delete everything',
      help_h: 'Help',
      help: [
        '<b>Delivery</b>: the cash (COD) you collected for one parcel. Use 0 for prepaid parcels.',
        '<b>Handover</b>: cash you gave to the depot. "Owed to depot" is COD collected minus handed over.',
        '<b>Cash matches</b> when owed is exactly Rs 0. Short means you still have depot money; over means you gave too much.',
        '<b>End shift</b> locks the day once the cash matches, so nothing changes by accident. You can reopen it.',
        'The same order number cannot be recorded twice on a day, so nothing is counted twice.',
        'Keys: <kbd>D</kbd> <kbd>F</kbd> <kbd>E</kbd> <kbd>H</kbd> pick the entry type, <kbd>Enter</kbd> adds it, <kbd>?</kbd> toggles this help.',
      ],
      foot: 'Data stays on this device (browser storage). Keys: <kbd>D</kbd> delivery · <kbd>F</kbd> failed stop · <kbd>E</kbd> expense · <kbd>H</kbd> handover · <kbd>?</kbd> help',
      e_ref_long: 'Keep it under 40 characters.', e_ref_dup: (r) => `${r} is already recorded on this day.`,
      e_cod: 'Enter an amount like 2500 or 2500.50.', e_tip: 'Enter an amount like 100, or leave it empty.', e_amount: 'Enter an amount above 0, like 500 or 500.50.',
      e_rate: 'Enter an amount like 120.', e_rate_f: 'Enter an amount like 60.',
      m_delivery: (c, o) => `Delivery added${c ? `: ${c} collected` : ' (prepaid)'}. Owed to depot: ${o}.`,
      m_failed: 'Failed stop added.', m_expense: (w, a) => `${w} ${a} added.`,
      m_hand_ok: 'Handover added. Your cash matches.', m_hand: (s) => `Handover added. ${s}.`, still: (x) => `Still owed: ${x}`, overby: (x) => `Over by ${x}`,
      m_deleted: (t) => `${t} deleted.`, m_sample: 'Sample week loaded: one day is short, today still has cash to hand over.',
      m_export: (n) => `Exported ${n} entries.`, m_nothing: 'Nothing to export yet.', m_rates: 'Pay rates saved.', m_cleared: 'All data deleted.',
      m_copied: 'Day slip copied. Paste it into WhatsApp or SMS.', m_copyfail: 'Could not copy automatically. Use Print instead.',
      m_ended: 'Shift ended. Well done, the cash matches.', m_reopened: 'Day reopened.', undo: 'Undo',
      m_save_fail: 'Could not save: browser storage is full or blocked. Export a CSV to keep your data.',
      del_label: (t) => `Delete ${t}`, handed_to: (n) => `to ${n}`, handed_l: 'Handed over', tip_l: 'tip',
      slip: { title: 'Rider Ledger', delivered: 'Delivered', failed: 'Failed', cod: 'COD collected', handed: 'Handed over', cash: 'Cash', earn: 'Earnings', ok: 'MATCHED', short: 'SHORT by', over: 'OVER by', none: 'no cash', pay: 'pay', tips: 'tips', exp: 'expenses' },
      chart_aria: 'Earnings over the last 7 days',
    },
    ur: {
      tag: 'کیش آن ڈیلیوری رائیڈرز کی کیش بک',
      tab_today: 'آج', tab_history: 'ریکارڈ', tab_settings: 'ترتیبات', lang_btn: 'English',
      t_delivery: 'ڈیلیوری', h_delivery: 'وصول شدہ کیش',
      t_failed: 'ناکام اسٹاپ', h_failed: 'کوئی گھر پر نہیں',
      t_expense: 'خرچہ', h_expense: 'پیٹرول، کھانا، مرمت',
      t_handover: 'جمع کروائی', h_handover: 'ڈپو کو کیش',
      'Nobody home': 'کوئی گھر پر نہیں', 'Wrong address': 'غلط پتہ', Refused: 'انکار', 'No cash': 'کیش نہیں تھا', Other: 'دیگر',
      Fuel: 'پیٹرول', Food: 'کھانا', Repair: 'مرمت', 'Mobile data': 'موبائل ڈیٹا',
      how_h: 'یہ کیسے کام کرتا ہے',
      how: 'ہر <strong>ڈیلیوری</strong> اور وصول شدہ کیش درج کریں۔ ڈپو پر ہر <strong>جمع کروائی گئی رقم</strong> درج کریں۔ رائیڈر لیجر حساب ساتھ ساتھ رکھتا ہے، تاکہ <strong>کاؤنٹر پر پہنچنے سے پہلے</strong> آپ کو پتا ہو کہ آپ کا کیش پورا ہے یا نہیں، اور آج آپ نے کتنا کمایا۔',
      add_to: (d) => `${d} میں شامل کریں`, today_l: 'آج', add_sub: 'کیا ہوا منتخب کریں، تفصیل لکھیں، Enter دبائیں۔',
      f_ref: 'آرڈر / پارسل نمبر', f_cod: 'وصول شدہ کیش (روپے)', f_cod_ph: 'پری پیڈ ہو تو 0', f_tip: 'ٹپ (روپے، اختیاری)',
      f_reason: 'وجہ', f_what: 'کس چیز پر', f_amount: 'رقم (روپے)', f_handed: 'جمع کروائی گئی رقم (روپے)', f_recv: 'وصول کنندہ (اختیاری)', f_recv_ph: 'مثلاً ڈپو کیشیئر',
      add_btn: (t) => `${t} شامل کریں`,
      slip_h: (d) => `${d} · کیش رسید`, today_cap: 'آج',
      counts: (d, f) => `${d} ڈیلیور · ${f} ناکام`,
      owed: 'ڈپو کا بقایا', cod: 'وصول شدہ کیش', handed: 'جمع کروایا', tips: 'ٹپس', expenses: 'اخراجات', pocket: 'جیب میں کیش',
      pay: (d, r, f, fr) => `اجرت (${d} × ${r} + ${f} × ${fr})`, earn_today: 'آج کی کمائی', earn: 'کمائی',
      st_idle_any: 'ابھی کوئی کیش وصول نہیں ہوا۔', st_idle_today: 'آج ابھی کچھ درج نہیں ہوا۔', st_idle_day: 'اس دن کچھ درج نہیں ہوا۔',
      st_ok: 'کیش پورا ہے۔ سب کچھ جمع ہو چکا ہے۔',
      st_short: (x, today) => `ڈپو کو مزید ${x} جمع کروائیں${today ? '، شفٹ ختم کرنے سے پہلے' : ''}۔`,
      st_over: (x) => `آپ نے وصولی سے ${x} زیادہ جمع کروائے ہیں۔ اندراجات چیک کریں یا رقم واپس لیں۔`,
      share: 'دن کی رسید بھیجیں', print: 'پرنٹ', end: 'شفٹ ختم کریں', reopen: 'دن دوبارہ کھولیں',
      end_block: (x) => `شفٹ ختم کرنے کے لیے پہلے ${x} جمع کروائیں۔`,
      ended: (t) => `شفٹ ${t} پر ختم ہوئی۔ دن بند ہے۔`,
      locked_form: 'یہ دن بند ہے۔ اندراج بدلنے کے لیے دوبارہ کھولیں۔',
      entries: (n) => `اندراجات (${n})`, entries_h: 'اندراجات',
      empty_today: 'آج ابھی کوئی اندراج نہیں۔', empty_day: 'اس دن کوئی اندراج نہیں۔',
      empty_hint: 'اپنی پہلی ڈیلیوری درج کریں', or_sample: '، یا نمونے کے ہفتے سے ایپ آزمائیں', sample: 'نمونہ ہفتہ لوڈ کریں',
      editing: (d) => `<b>${d}</b> میں تبدیلی ہو رہی ہے۔`, back: 'آج پر واپس',
      week_h: 'پچھلے 7 دن', week_sub: (d, c, n) => `${d} ڈیلیوریاں · ${c} کیش وصول · کمائی ${n}`,
      days_h: 'ہر دن', th_day: 'دن', th_d: 'ڈیلیوری', th_cod: 'کیش', th_handed: 'جمع', th_cash: 'حساب', th_earn: 'کمائی',
      s_ok: 'پورا', s_short: 'کم', s_over: 'زیادہ', s_closed: 'بند',
      export: 'سب CSV میں محفوظ کریں', no_hist: 'ابھی کوئی ریکارڈ نہیں۔', no_hist_sub: 'جو دن آپ درج کریں گے وہ یہاں نظر آئیں گے۔',
      rates_h: 'اجرت کی شرح', rates_sub: 'کمپنی آپ کو کتنا دیتی ہے۔ "کمائی" کے لیے استعمال ہوتا ہے۔',
      rate: 'فی ڈیلیوری (روپے)', rate_f: 'فی ناکام اسٹاپ (روپے)', save_rates: 'شرح محفوظ کریں',
      data_h: 'آپ کا ڈیٹا', data_sub: 'سب کچھ صرف اسی براؤزر میں محفوظ ہے۔ کاپی رکھنے کے لیے ایکسپورٹ کریں۔',
      clear: 'سارا ڈیٹا مٹائیں', clear2: 'سب کچھ مٹانے کے لیے دوبارہ کلک کریں',
      help_h: 'مدد',
      help: [
        '<b>ڈیلیوری</b>: ایک پارسل پر وصول شدہ کیش۔ پری پیڈ پارسل کے لیے 0 لکھیں۔',
        '<b>جمع کروائی</b>: ڈپو کو دیا گیا کیش۔ "ڈپو کا بقایا" = وصول شدہ کیش منفی جمع کروایا گیا۔',
        '<b>کیش پورا</b> تب ہے جب بقایا بالکل 0 روپے ہو۔',
        '<b>شفٹ ختم کریں</b> کیش پورا ہونے پر دن بند کر دیتا ہے، تاکہ غلطی سے کچھ نہ بدلے۔ آپ اسے دوبارہ کھول سکتے ہیں۔',
        'ایک ہی آرڈر نمبر ایک دن میں دو بار درج نہیں ہو سکتا۔',
        'کیز: <kbd>D</kbd> <kbd>F</kbd> <kbd>E</kbd> <kbd>H</kbd> اندراج کی قسم، <kbd>Enter</kbd> شامل کریں، <kbd>?</kbd> مدد۔',
      ],
      foot: 'ڈیٹا صرف اسی ڈیوائس پر رہتا ہے۔ کیز: <kbd>D</kbd> ڈیلیوری · <kbd>F</kbd> ناکام اسٹاپ · <kbd>E</kbd> خرچہ · <kbd>H</kbd> جمع کروائی · <kbd>?</kbd> مدد',
      e_ref_long: '40 حروف سے کم رکھیں۔', e_ref_dup: (r) => `${r} اس دن پہلے سے درج ہے۔`,
      e_cod: 'رقم ایسے لکھیں: 2500 یا 2500.50', e_tip: 'رقم ایسے لکھیں: 100، یا خالی چھوڑ دیں۔', e_amount: '0 سے زیادہ رقم لکھیں، مثلاً 500 یا 500.50',
      e_rate: 'رقم ایسے لکھیں: 120', e_rate_f: 'رقم ایسے لکھیں: 60',
      m_delivery: (c, o) => `ڈیلیوری شامل${c ? `: ${c} وصول` : ' (پری پیڈ)'}۔ ڈپو کا بقایا: ${o}`,
      m_failed: 'ناکام اسٹاپ شامل۔', m_expense: (w, a) => `${w} ${a} شامل۔`,
      m_hand_ok: 'رقم جمع۔ آپ کا کیش پورا ہے۔', m_hand: (s) => `رقم جمع۔ ${s}۔`, still: (x) => `باقی: ${x}`, overby: (x) => `${x} زیادہ`,
      m_deleted: (t) => `${t} مٹا دیا گیا۔`, m_sample: 'نمونہ ہفتہ لوڈ ہو گیا: ایک دن کیش کم ہے، آج کا کیش ابھی جمع کروانا ہے۔',
      m_export: (n) => `${n} اندراجات ایکسپورٹ ہوئے۔`, m_nothing: 'ابھی ایکسپورٹ کے لیے کچھ نہیں۔', m_rates: 'شرح محفوظ ہو گئی۔', m_cleared: 'سارا ڈیٹا مٹ گیا۔',
      m_copied: 'دن کی رسید کاپی ہو گئی۔ واٹس ایپ یا SMS میں پیسٹ کریں۔', m_copyfail: 'خودکار کاپی نہیں ہو سکی۔ پرنٹ استعمال کریں۔',
      m_ended: 'شفٹ ختم۔ شاباش، کیش پورا ہے۔', m_reopened: 'دن دوبارہ کھل گیا۔', undo: 'واپس',
      m_save_fail: 'محفوظ نہیں ہو سکا: براؤزر اسٹوریج بھری ہوئی ہے۔ ڈیٹا بچانے کے لیے CSV ایکسپورٹ کریں۔',
      del_label: (t) => `${t} مٹائیں`, handed_to: (n) => `${n} کو`, handed_l: 'جمع کروایا', tip_l: 'ٹپ',
      slip: { title: 'رائیڈر لیجر', delivered: 'ڈیلیور', failed: 'ناکام', cod: 'وصول شدہ کیش', handed: 'جمع کروایا', cash: 'حساب', earn: 'کمائی', ok: 'پورا', short: 'کم:', over: 'زیادہ:', none: 'کیش نہیں', pay: 'اجرت', tips: 'ٹپس', exp: 'اخراجات' },
      chart_aria: 'پچھلے 7 دن کی کمائی',
    },
  };
  const lang = () => (state.settings.lang === 'ur' ? 'ur' : 'en');
  const tr = (k, ...a) => {
    const v = L[lang()][k] ?? L.en[k] ?? k;
    return typeof v === 'function' ? v(...a) : v;
  };
  const typeLabel = (t) => tr(`t_${t}`);

  // ---------- money ----------
  function parseRupees(v, { allowEmpty = false } = {}) {
    const s = String(v ?? '').replace(/,/g, '').trim();
    if (s === '') return allowEmpty ? 0 : null;
    const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(s);
    if (!m) return null;
    return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  }
  function rs(paisa) {
    const neg = paisa < 0;
    const a = Math.abs(Math.round(paisa));
    const whole = Math.floor(a / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const frac = String(a % 100).padStart(2, '0');
    return `${neg ? '−' : ''}Rs ${whole}${frac === '00' ? '' : `.${frac}`}`;
  }
  // Money inside HTML: isolated left-to-right so it reads correctly inside Urdu text.
  const money = (p) => `<bdi dir="ltr">${rs(p)}</bdi>`;

  // ---------- dates (device local time) ----------
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (key, n) => {
    const [y, m, d] = key.split('-').map(Number);
    return dayKey(new Date(y, m - 1, d + n));
  };
  const niceDay = (key, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(lang() === 'ur' ? 'ur-PK' : undefined, opts);
  };
  const clock = (iso) => {
    const d = new Date(iso);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  // ---------- state ----------
  function blank(keepLang) {
    return { settings: { ratePaisa: 12000, failedPaisa: 6000, lang: keepLang ?? 'en' }, days: {} };
  }
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE));
      if (s && s.days && s.settings) return s;
    } catch {
      /* corrupted storage: start fresh below */
    }
    return blank();
  }
  let state = load();
  function save() {
    try {
      localStorage.setItem(STORE, JSON.stringify(state));
    } catch {
      toast(tr('m_save_fail'));
    }
  }
  const ui = { view: 'today', day: dayKey(), form: 'delivery', errors: {}, confirmClear: false, help: false };

  const dayOf = (key) => (state.days[key] ??= { entries: [] });
  const isClosed = (key) => !!state.days[key]?.closedAt;
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const hasData = () => Object.keys(state.days).some((k) => state.days[k].entries.length);

  function totals(key) {
    const e = state.days[key]?.entries ?? [];
    const t = { deliveries: 0, failed: 0, cod: 0, tips: 0, handed: 0, expenses: 0 };
    for (const x of e) {
      if (x.type === 'delivery') { t.deliveries++; t.cod += x.cod; t.tips += x.tip ?? 0; }
      if (x.type === 'failed') t.failed++;
      if (x.type === 'handover') t.handed += x.amount;
      if (x.type === 'expense') t.expenses += x.amount;
    }
    const s = state.settings;
    t.owed = t.cod - t.handed; // cash that still belongs to the depot
    t.pay = t.deliveries * s.ratePaisa + t.failed * s.failedPaisa;
    t.net = t.pay + t.tips - t.expenses;
    t.pocket = t.cod + t.tips - t.handed - t.expenses; // cash from today's work in the rider's pocket
    t.any = e.length > 0;
    t.status = !t.cod && !t.handed ? 'idle' : t.owed === 0 ? 'ok' : t.owed > 0 ? 'short' : 'over';
    return t;
  }

  // ---------- rendering helpers ----------
  const $app = document.getElementById('app');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const row = (k, v, cls = '') => `<div class="row ${cls}"><span class="k">${k}</span><span>${v}</span></div>`;

  function statusBox(t, key) {
    const today = key === dayKey();
    if (t.status === 'idle')
      return `<div class="status idle"><span class="dot"></span>${t.any ? tr('st_idle_any') : today ? tr('st_idle_today') : tr('st_idle_day')}</div>`;
    if (t.status === 'ok') return `<div class="status ok"><span class="dot"></span>${tr('st_ok')}</div>`;
    if (t.status === 'short') return `<div class="status short"><span class="dot"></span>${tr('st_short', money(t.owed), today)}</div>`;
    return `<div class="status over"><span class="dot"></span>${tr('st_over', money(-t.owed))}</div>`;
  }

  function shiftControls(key, t) {
    if (!t.any) return '';
    const closed = state.days[key]?.closedAt;
    const canEnd = t.status === 'ok' || t.status === 'idle';
    return `
      ${closed ? `<div class="status ok" style="margin-top:16px"><span class="dot"></span>${tr('ended', clock(closed))}</div>` : ''}
      ${!closed && !canEnd && t.status === 'short' ? `<p class="sub" style="margin:16px 0 0">${tr('end_block', money(t.owed))}</p>` : ''}
      <div class="btnrow noprint" style="margin-top:16px">
        ${closed
          ? `<button class="btn ghost" data-reopen>${tr('reopen')}</button>`
          : `<button class="btn accent" data-end ${canEnd ? '' : 'disabled aria-disabled="true"'}>${tr('end')}</button>`}
        <button class="btn" data-share>${tr('share')}</button>
        <button class="btn ghost" data-print>${tr('print')}</button>
      </div>`;
  }

  function summary(key) {
    const t = totals(key);
    const s = state.settings;
    return `
      <section class="slip" aria-labelledby="sum-h">
        <h2 id="sum-h">${tr('slip_h', key === dayKey() ? tr('today_cap') : niceDay(key))}</h2>
        <p class="sub">${niceDay(key)} · ${tr('counts', t.deliveries, t.failed)}</p>
        ${statusBox(t, key)}
        <div class="rows">
          ${row(tr('owed'), `<span class="${t.owed > 0 ? 'neg' : ''}">${money(Math.max(t.owed, 0))}</span>`, 'big')}
          <hr class="dash" />
          ${row(tr('cod'), money(t.cod))}
          ${row(tr('handed'), money(t.handed))}
          ${row(tr('tips'), money(t.tips))}
          ${row(tr('expenses'), money(t.expenses))}
          ${row(tr('pocket'), money(t.pocket))}
          <hr class="dash" />
          ${row(tr('pay', t.deliveries, `<bdi dir="ltr">${rs(s.ratePaisa)}</bdi>`, t.failed, `<bdi dir="ltr">${rs(s.failedPaisa)}</bdi>`), money(t.pay))}
          ${row(key === dayKey() ? tr('earn_today') : tr('earn'), `<span class="${t.net < 0 ? 'neg' : 'pos'}">${money(t.net)}</span>`, 'big')}
        </div>
        ${shiftControls(key, t)}
      </section>`;
  }

  function entryForm() {
    const f = ui.form;
    if (isClosed(ui.day))
      return `<section class="slip"><h2>${tr('add_to', ui.day === dayKey() ? tr('today_l') : niceDay(ui.day))}</h2>
        <div class="empty"><b>${tr('locked_form')}</b><div class="btnrow" style="justify-content:center;margin-top:12px"><button class="btn ghost" data-reopen>${tr('reopen')}</button></div></div></section>`;
    const err = (k) => `<span class="err" id="err-${k}">${esc(ui.errors[k] ?? '')}</span>`;
    const inv = (k) => (ui.errors[k] ? 'aria-invalid="true" aria-describedby="err-' + k + '"' : '');
    const opts = (list) => list.map((x) => `<option value="${x}">${esc(tr(x))}</option>`).join('');
    let fields = '';
    if (f === 'delivery')
      fields = `
        <label>${tr('f_ref')}<input name="ref" dir="ltr" autocomplete="off" placeholder="SHP-000123" ${inv('ref')} />${err('ref')}</label>
        <label>${tr('f_cod')}<input name="cod" dir="ltr" class="money" inputmode="decimal" placeholder="${tr('f_cod_ph')}" ${inv('cod')} />${err('cod')}</label>
        <label>${tr('f_tip')}<input name="tip" dir="ltr" class="money" inputmode="decimal" placeholder="0" ${inv('tip')} />${err('tip')}</label>`;
    if (f === 'failed')
      fields = `
        <label>${tr('f_ref')}<input name="ref" dir="ltr" autocomplete="off" placeholder="SHP-000123" ${inv('ref')} />${err('ref')}</label>
        <label>${tr('f_reason')}<select name="note">${opts(REASONS)}</select></label>`;
    if (f === 'expense')
      fields = `
        <label>${tr('f_what')}<select name="note">${opts(EXPENSES)}</select></label>
        <label>${tr('f_amount')}<input name="amount" dir="ltr" class="money" inputmode="decimal" placeholder="500" ${inv('amount')} />${err('amount')}</label>`;
    if (f === 'handover')
      fields = `
        <label>${tr('f_handed')}<input name="amount" dir="ltr" class="money" inputmode="decimal" placeholder="12,500" ${inv('amount')} />${err('amount')}</label>
        <label>${tr('f_recv')}<input name="note" autocomplete="off" placeholder="${tr('f_recv_ph')}" /></label>`;
    return `
      <section class="slip" aria-labelledby="add-h">
        <h2 id="add-h">${tr('add_to', ui.day === dayKey() ? tr('today_l') : niceDay(ui.day))}</h2>
        <p class="sub">${tr('add_sub')}</p>
        <div class="actions" role="group" aria-label="Entry type">
          ${Object.keys(KEYS).map((k) => `
            <button type="button" class="act" data-form="${k}" aria-pressed="${k === f}">
              <b>${typeLabel(k)} <kbd>${KEYS[k].toUpperCase()}</kbd></b><small>${tr(`h_${k}`)}</small>
            </button>`).join('')}
        </div>
        <form class="entry" novalidate>
          <div class="fields">${fields}</div>
          <div class="btnrow"><button class="btn accent" type="submit">${tr('add_btn', typeLabel(f))}</button></div>
        </form>
      </section>`;
  }

  function entryLog(key) {
    const e = [...(state.days[key]?.entries ?? [])].sort((a, b) => b.at.localeCompare(a.at));
    const closed = isClosed(key);
    if (!e.length)
      return `<section class="slip"><h2>${tr('entries_h')}</h2>
        <div class="empty"><b>${key === dayKey() ? tr('empty_today') : tr('empty_day')}</b>
        ${tr('empty_hint')}${hasData() ? '' : tr('or_sample')}.
        ${hasData() ? '' : `<div class="btnrow" style="justify-content:center;margin-top:12px"><button class="btn ghost" data-sample>${tr('sample')}</button></div>`}
        </div></section>`;
    return `
      <section class="slip" aria-labelledby="log-h">
        <h2 id="log-h">${tr('entries', e.length)}</h2>
        <ul class="log">
          ${e.map((x) => {
            let what = '', amt = '';
            if (x.type === 'delivery') { what = `<bdi dir="ltr">${esc(x.ref || typeLabel('delivery'))}</bdi>`; amt = money(x.cod) + (x.tip ? `<small>${tr('tip_l')} ${money(x.tip)}</small>` : ''); }
            if (x.type === 'failed') { what = `<bdi dir="ltr">${esc(x.ref || '—')}</bdi><small>${esc(tr(x.note))}</small>`; amt = '—'; }
            if (x.type === 'expense') { what = esc(tr(x.note)); amt = `<span class="neg">${money(-x.amount)}</span>`; }
            if (x.type === 'handover') { what = `${tr('handed_l')}${x.note ? `<small>${esc(tr('handed_to', x.note))}</small>` : ''}`; amt = money(x.amount); }
            return `<li><span class="t">${clock(x.at)}</span><span class="what"><span class="pill ${x.type}">${typeLabel(x.type)}</span>${what}</span><span>${amt}</span>
              ${closed ? '<span></span>' : `<button class="x" data-del="${x.id}" aria-label="${esc(tr('del_label', `${typeLabel(x.type)} ${x.ref ?? ''}`))}" title="${esc(tr('del_label', ''))}">×</button>`}</li>`;
          }).join('')}
        </ul>
      </section>`;
  }

  function helpBox() {
    return `<section class="slip help"><h2>${tr('help_h')}</h2><ul>${L[lang()].help.map((h) => `<li>${h}</li>`).join('')}</ul></section>`;
  }

  function todayView() {
    const viewingPast = ui.day !== dayKey();
    return `
      ${viewingPast ? `<div class="slip" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap"><span>${tr('editing', niceDay(ui.day))}</span><button class="btn ghost" data-today>${tr('back')}</button></div>` : ''}
      ${!hasData() ? `<section class="slip hero"><h2>${tr('how_h')}</h2><p>${tr('how')}</p></section>` : ''}
      <div class="grid">
        <div>${entryForm()}${ui.help ? helpBox() : ''}</div>
        <div>${summary(ui.day)}${entryLog(ui.day)}</div>
      </div>`;
  }

  function chart(keys) {
    const vals = keys.map((k) => totals(k).net);
    const max = Math.max(1, ...vals.map((v) => Math.abs(v)));
    const w = 600, h = 180, pb = 28, bw = w / keys.length;
    const bars = keys.map((k, i) => {
      const v = vals[i];
      const bh = Math.round((Math.abs(v) / max) * (h - pb - 24));
      const x = i * bw + bw * 0.2, y = h - pb - (v >= 0 ? bh : 0);
      return `<rect x="${x}" y="${y}" width="${bw * 0.6}" height="${Math.max(bh, v ? 2 : 0)}" fill="${v >= 0 ? (k === dayKey() ? '#e8590c' : '#1d1d1b') : '#c92a2a'}" rx="2"><title>${niceDay(k)}: ${rs(v)}</title></rect>
        <text x="${x + bw * 0.3}" y="${h - 10}" text-anchor="middle">${niceDay(k, { weekday: 'short' })}</text>
        ${v ? `<text x="${x + bw * 0.3}" y="${y - 4}" text-anchor="middle">${Math.round(v / 100)}</text>` : ''}`;
    });
    return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${tr('chart_aria')}" direction="ltr">${bars.join('')}</svg>`;
  }

  function historyView() {
    const keys = Object.keys(state.days).filter((k) => state.days[k].entries.length).sort().reverse();
    const week = Array.from({ length: 7 }, (_, i) => addDays(dayKey(), i - 6));
    const wk = week.reduce((a, k) => { const t = totals(k); a.net += t.net; a.d += t.deliveries; a.cod += t.cod; return a; }, { net: 0, d: 0, cod: 0 });
    const label = (k, s) => {
      const base = { ok: `<span class="pos">${tr('s_ok')}</span>`, short: `<span class="neg">${tr('s_short')}</span>`, over: `<span style="color:var(--warn)">${tr('s_over')}</span>`, idle: '—' }[s];
      return isClosed(k) ? `${base} · ${tr('s_closed')}` : base;
    };
    return `
      <section class="slip"><h2>${tr('week_h')}</h2>
        <p class="sub">${tr('week_sub', wk.d, money(wk.cod), money(wk.net))}</p>
        ${chart(week)}
      </section>
      <section class="slip"><h2>${tr('days_h')}</h2>
        ${keys.length ? `
        <div style="overflow-x:auto"><table class="days">
          <thead><tr><th>${tr('th_day')}</th><th class="n">${tr('th_d')}</th><th class="n">${tr('th_cod')}</th><th class="n">${tr('th_handed')}</th><th>${tr('th_cash')}</th><th class="n">${tr('th_earn')}</th></tr></thead>
          <tbody>${keys.map((k) => { const t = totals(k); return `<tr class="click" data-open="${k}" tabindex="0"><td>${niceDay(k)}</td><td class="n">${t.deliveries}</td><td class="n">${money(t.cod)}</td><td class="n">${money(t.handed)}</td><td>${label(k, t.status)}</td><td class="n">${money(t.net)}</td></tr>`; }).join('')}</tbody>
        </table></div>
        <div class="btnrow" style="margin-top:16px"><button class="btn ghost" data-export>${tr('export')}</button></div>`
        : `<div class="empty"><b>${tr('no_hist')}</b>${tr('no_hist_sub')} <div class="btnrow" style="justify-content:center;margin-top:12px"><button class="btn ghost" data-sample>${tr('sample')}</button></div></div>`}
      </section>`;
  }

  function settingsView() {
    const s = state.settings;
    return `
      <section class="slip" style="max-width:560px"><h2>${tr('rates_h')}</h2>
        <p class="sub">${tr('rates_sub')}</p>
        <form class="entry" data-settings novalidate>
          <div class="fields">
            <label>${tr('rate')}<input name="rate" dir="ltr" class="money" inputmode="decimal" value="${(s.ratePaisa / 100).toFixed(2)}" ${ui.errors.rate ? 'aria-invalid="true"' : ''} /><span class="err">${esc(ui.errors.rate ?? '')}</span></label>
            <label>${tr('rate_f')}<input name="failed" dir="ltr" class="money" inputmode="decimal" value="${(s.failedPaisa / 100).toFixed(2)}" ${ui.errors.failed ? 'aria-invalid="true"' : ''} /><span class="err">${esc(ui.errors.failed ?? '')}</span></label>
          </div>
          <div class="btnrow"><button class="btn" type="submit">${tr('save_rates')}</button></div>
        </form>
      </section>
      <section class="slip" style="max-width:560px"><h2>${tr('data_h')}</h2>
        <p class="sub">${tr('data_sub')}</p>
        <div class="btnrow">
          <button class="btn ghost" data-export>${tr('export')}</button>
          <button class="btn ghost" data-sample>${tr('sample')}</button>
          <button class="btn danger" data-clear>${ui.confirmClear ? tr('clear2') : tr('clear')}</button>
        </div>
      </section>`;
  }

  function chrome() {
    const ur = lang() === 'ur';
    document.documentElement.lang = ur ? 'ur' : 'en';
    document.documentElement.dir = ur ? 'rtl' : 'ltr';
    document.querySelector('.tag').textContent = tr('tag');
    document.querySelectorAll('.tabs button[data-view]').forEach((b) => {
      b.textContent = tr(`tab_${b.dataset.view}`);
      b.setAttribute('aria-selected', String(b.dataset.view === ui.view));
    });
    const lb = document.querySelector('[data-lang]');
    lb.textContent = tr('lang_btn');
    lb.setAttribute('lang', ur ? 'en' : 'ur');
    document.querySelector('.foot').innerHTML = tr('foot');
  }

  function render({ focus } = {}) {
    chrome();
    $app.innerHTML = ui.view === 'today' ? todayView() : ui.view === 'history' ? historyView() : settingsView();
    if (focus) $app.querySelector('form.entry input, form.entry select')?.focus();
  }

  // ---------- toast with undo ----------
  const $toast = document.getElementById('toast');
  let toastTimer = null;
  function toast(msg, undo) {
    $toast.innerHTML = `<span>${esc(msg)}</span>${undo ? `<button type="button">${tr('undo')}</button>` : ''}`;
    $toast.hidden = false;
    if (undo) $toast.querySelector('button').onclick = () => { undo(); $toast.hidden = true; };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ($toast.hidden = true), undo ? 6000 : 3000);
  }

  // ---------- actions ----------
  function addEntry(form) {
    if (isClosed(ui.day)) return;
    const fd = Object.fromEntries(new FormData(form).entries());
    const f = ui.form;
    const errors = {};
    const entry = { id: uid(), type: f, at: new Date().toISOString() };
    if (ui.day !== dayKey()) {
      const [y, m, d] = ui.day.split('-').map(Number);
      entry.at = new Date(y, m - 1, d, 18, 0).toISOString();
    }
    const day = dayOf(ui.day);
    if (f === 'delivery' || f === 'failed') {
      entry.ref = String(fd.ref ?? '').trim().toUpperCase();
      if (entry.ref.length > 40) errors.ref = tr('e_ref_long');
      if (entry.ref && day.entries.some((x) => (x.type === 'delivery' || x.type === 'failed') && x.ref === entry.ref))
        errors.ref = tr('e_ref_dup', entry.ref);
    }
    if (f === 'delivery') {
      entry.cod = parseRupees(fd.cod, { allowEmpty: true });
      if (entry.cod === null) errors.cod = tr('e_cod');
      entry.tip = parseRupees(fd.tip, { allowEmpty: true });
      if (entry.tip === null) errors.tip = tr('e_tip');
    }
    if (f === 'failed') entry.note = REASONS.includes(fd.note) ? fd.note : 'Other';
    if (f === 'expense') entry.note = EXPENSES.includes(fd.note) ? fd.note : 'Other';
    if (f === 'expense' || f === 'handover') {
      entry.amount = parseRupees(fd.amount);
      if (entry.amount === null || entry.amount === 0) errors.amount = tr('e_amount');
    }
    if (f === 'handover') entry.note = String(fd.note ?? '').trim().slice(0, 60);
    ui.errors = errors;
    if (Object.keys(errors).length) {
      render();
      $app.querySelector('[aria-invalid="true"]')?.focus();
      return;
    }
    day.entries.push(entry);
    save();
    render({ focus: true });
    const t = totals(ui.day);
    const msg = {
      delivery: () => tr('m_delivery', entry.cod ? rs(entry.cod) : '', rs(Math.max(t.owed, 0))),
      failed: () => tr('m_failed'),
      expense: () => tr('m_expense', tr(entry.note), rs(entry.amount)),
      handover: () => (t.status === 'ok' ? tr('m_hand_ok') : tr('m_hand', t.owed > 0 ? tr('still', rs(t.owed)) : tr('overby', rs(-t.owed)))),
    }[f]();
    toast(msg, () => {
      day.entries = day.entries.filter((x) => x.id !== entry.id);
      save();
      render();
    });
  }

  function del(id) {
    if (isClosed(ui.day)) return;
    const day = state.days[ui.day];
    const i = day.entries.findIndex((x) => x.id === id);
    if (i < 0) return;
    const [removed] = day.entries.splice(i, 1);
    save();
    render();
    toast(tr('m_deleted', typeLabel(removed.type)), () => {
      day.entries.splice(i, 0, removed);
      save();
      render();
    });
  }

  function endShift() {
    const t = totals(ui.day);
    if (!t.any || !(t.status === 'ok' || t.status === 'idle')) return;
    dayOf(ui.day).closedAt = new Date().toISOString();
    save();
    render();
    toast(tr('m_ended'), () => { delete state.days[ui.day].closedAt; save(); render(); });
  }

  function reopen() {
    const day = state.days[ui.day];
    if (!day?.closedAt) return;
    const was = day.closedAt;
    delete day.closedAt;
    save();
    render();
    toast(tr('m_reopened'), () => { day.closedAt = was; save(); render(); });
  }

  function sampleWeek() {
    const before = JSON.stringify(state);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let back = 6; back >= 0; back--) {
      const key = addDays(dayKey(), -back);
      const [y, m, d] = key.split('-').map(Number);
      if (new Date(y, m - 1, d).getDay() === 0) continue; // Sunday off
      const day = dayOf(key);
      if (day.entries.length) continue;
      let hour = 9, cod = 0;
      const n = 10 + Math.floor(rnd() * 8);
      for (let i = 0; i < n; i++) {
        hour += 0.4 + rnd() * 0.3;
        const at = new Date(y, m - 1, d, Math.floor(hour), Math.floor((hour % 1) * 60)).toISOString();
        const ref = `SHP-${String(400000 + back * 100 + i).padStart(6, '0')}`;
        if (rnd() < 0.1) { day.entries.push({ id: uid(), type: 'failed', at, ref, note: rnd() < 0.5 ? 'Nobody home' : 'Wrong address' }); continue; }
        const c = rnd() < 0.25 ? 0 : Math.round((800 + rnd() * 6000) / 10) * 1000;
        cod += c;
        day.entries.push({ id: uid(), type: 'delivery', at, ref, cod: c, tip: rnd() < 0.2 ? 5000 : 0 });
      }
      day.entries.push({ id: uid(), type: 'expense', at: new Date(y, m - 1, d, 13, 5).toISOString(), note: 'Fuel', amount: 60000 });
      day.entries.push({ id: uid(), type: 'expense', at: new Date(y, m - 1, d, 14, 0).toISOString(), note: 'Food', amount: 25000 });
      // Most days match and are closed; one past day is short and today is still open, so every state is visible.
      const handed = back === 0 ? Math.round((cod * 0.6) / 100) * 100 : back === 3 ? cod - 50000 : cod;
      const endAt = new Date(y, m - 1, d, Math.min(Math.floor(hour) + 1, 21), 10);
      day.entries.push({ id: uid(), type: 'handover', at: endAt.toISOString(), note: 'Depot cashier', amount: handed });
      if (back !== 0 && handed === cod) day.closedAt = new Date(endAt.getTime() + 5 * 60000).toISOString();
    }
    save();
    ui.day = dayKey();
    render();
    toast(tr('m_sample'), () => {
      state = JSON.parse(before);
      save();
      render();
    });
  }

  /** Plain-text day slip for WhatsApp / SMS to the depot supervisor. */
  function slipText(key) {
    const t = totals(key);
    const s = L[lang()].slip;
    const st = { ok: s.ok, short: `${s.short} ${rs(t.owed)}`, over: `${s.over} ${rs(-t.owed)}`, idle: s.none }[t.status];
    return [
      `${s.title} · ${niceDay(key)}`,
      `${s.delivered}: ${t.deliveries} · ${s.failed}: ${t.failed}`,
      `${s.cod}: ${rs(t.cod)}`,
      `${s.handed}: ${rs(t.handed)}`,
      `${s.cash}: ${st}`,
      `${s.earn}: ${rs(t.net)} (${s.pay} ${rs(t.pay)} + ${s.tips} ${rs(t.tips)} − ${s.exp} ${rs(t.expenses)})`,
    ].join('\n');
  }

  async function shareSlip() {
    const text = slipText(ui.day);
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ title: L[lang()].slip.title, text });
        return;
      }
      await navigator.clipboard.writeText(text);
      toast(tr('m_copied'));
    } catch (e) {
      if (e?.name === 'AbortError') return; // user closed the share sheet
      toast(tr('m_copyfail'));
    }
  }

  function exportCsv() {
    const q = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [['date', 'time', 'type', 'order', 'cod_rs', 'tip_rs', 'amount_rs', 'note', 'day_closed'].join(',')];
    for (const key of Object.keys(state.days).sort())
      for (const x of [...state.days[key].entries].sort((a, b) => a.at.localeCompare(b.at)))
        lines.push([key, clock(x.at), x.type, x.ref ?? '', x.cod != null ? (x.cod / 100).toFixed(2) : '', x.tip ? (x.tip / 100).toFixed(2) : '', x.amount != null ? (x.amount / 100).toFixed(2) : '', x.note ?? '', isClosed(key) ? 'yes' : 'no'].map(q).join(','));
    if (lines.length === 1) return toast(tr('m_nothing'));
    const blob = new Blob(['﻿' + lines.join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `rider-ledger-${dayKey()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(tr('m_export', lines.length - 1));
  }

  function saveSettings(form) {
    const fd = Object.fromEntries(new FormData(form).entries());
    const rate = parseRupees(fd.rate), failed = parseRupees(fd.failed);
    ui.errors = {};
    if (rate === null) ui.errors.rate = tr('e_rate');
    if (failed === null) ui.errors.failed = tr('e_rate_f');
    if (Object.keys(ui.errors).length) return render();
    state.settings.ratePaisa = rate;
    state.settings.failedPaisa = failed;
    save();
    render();
    toast(tr('m_rates'));
  }

  // ---------- events ----------
  document.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-lang')) {
      state.settings.lang = lang() === 'ur' ? 'en' : 'ur';
      save();
      ui.errors = {};
      return render();
    }
    ui.view = b.dataset.view;
    ui.errors = {};
    ui.confirmClear = false;
    render();
  });
  $app.addEventListener('click', (e) => {
    const t = e.target.closest('button, tr[data-open]');
    if (!t || t.disabled) return;
    if (t.dataset.form) { ui.form = t.dataset.form; ui.errors = {}; render({ focus: true }); }
    else if (t.dataset.del) del(t.dataset.del);
    else if (t.hasAttribute('data-sample')) sampleWeek();
    else if (t.hasAttribute('data-export')) exportCsv();
    else if (t.hasAttribute('data-today')) { ui.day = dayKey(); render(); }
    else if (t.hasAttribute('data-share')) shareSlip();
    else if (t.hasAttribute('data-print')) window.print();
    else if (t.hasAttribute('data-end')) endShift();
    else if (t.hasAttribute('data-reopen')) reopen();
    else if (t.dataset.open) { ui.day = t.dataset.open; ui.view = 'today'; render(); window.scrollTo(0, 0); }
    else if (t.hasAttribute('data-clear')) {
      if (!ui.confirmClear) { ui.confirmClear = true; render(); return; }
      const before = JSON.stringify(state);
      state = blank(lang()); save(); ui.confirmClear = false; ui.day = dayKey(); render();
      toast(tr('m_cleared'), () => { state = JSON.parse(before); save(); render(); });
    }
  });
  $app.addEventListener('keydown', (e) => {
    const row = e.target.closest('tr[data-open]');
    if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); row.click(); }
  });
  $app.addEventListener('submit', (e) => {
    e.preventDefault();
    if (e.target.hasAttribute('data-settings')) saveSettings(e.target);
    else addEntry(e.target);
  });
  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
    if (e.key === 'Escape' && typing) { e.target.blur(); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const type = Object.keys(KEYS).find((t) => KEYS[t] === k);
    if (type) { e.preventDefault(); ui.view = 'today'; ui.form = type; ui.errors = {}; render({ focus: true }); }
    if (e.key === '?') { ui.help = !ui.help; ui.view = 'today'; render(); }
  });
  window.addEventListener('storage', (e) => { if (e.key === STORE) { state = load(); render(); } });

  render();
})();
