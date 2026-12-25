import { loadSettingsMap } from "../api/utils/email.js";
import { NO_STORE_HEADERS, escapeHtml, normalizeLang, sanitizeUrl } from "../api/utils/http.js";
import { ensurePromoPriceColumns } from "../api/utils/schema-compat.js";

const OFFER_TEXT = {
  ro: {
    back: "Mergi înapoi",
    contestBadge: "CONCURS ACTIV",
    offerBadge: "OFERTĂ BOMBĂ",
    endedBadge: "CAMPANIE ÎNCHEIATĂ",
    upcomingBadge: "ÎNCEPE ÎN CURÂND",
    days: "Z",
    hours: "O",
    mins: "M",
    secs: "S",
    startsIn: "Începe în",
    endsIn: "Expiră în",
    formTitle: "Înscrie-te rapid la concurs",
    nameLabel: "Numele tău",
    namePh: "ex: Elena Popescu",
    contactLabel: "Telefon sau Instagram (@user)",
    contactPh: "ex: +37369123456 sau @elena.nails",
    submitBtn: "Participă acum",
    sendingBtn: "Se trimite...",
    successMsg: "Felicitări! Ești înscrisă la concurs. Mult succes!",
    duplicateMsg: "Acest contact este deja înscris la concurs.",
    genericErr: "A apărut o eroare. Verifică datele și încearcă din nou.",
    codeLabel: "Cod promoțional",
    copyCode: "Copiază codul",
    copied: "Copiat!",
    bookCta: "Programează-te acum",
    shareTitle: "Distribuie instant",
    shareBtn: "Share pe rețele",
    copyLinkBtn: "Copiază link-ul",
    downloadImgBtn: "Descarcă foto",
    notFoundTitle: "Ofertă indisponibilă — Kamelia Nail Studio",
    notFoundBody: "Această ofertă nu există sau a fost dezactivată.",
    entriesSoFar: "Participanți înscriși",
  },
  ru: {
    back: "Назад",
    contestBadge: "АКТИВНЫЙ КОНКУРС",
    offerBadge: "ГОРЯЧАЯ АКЦИЯ",
    endedBadge: "АКЦИЯ ЗАВЕРШЕНА",
    upcomingBadge: "СКОРО СТАРТ",
    days: "Д",
    hours: "Ч",
    mins: "М",
    secs: "С",
    startsIn: "Старт через",
    endsIn: "До конца",
    formTitle: "Быстрая регистрация в конкурсе",
    nameLabel: "Ваше имя",
    namePh: "напр.: Елена Попеску",
    contactLabel: "Телефон или Instagram (@user)",
    contactPh: "напр.: +37369123456 или @elena.nails",
    submitBtn: "Участвовать",
    sendingBtn: "Отправка...",
    successMsg: "Поздравляем! Вы участвуете в конкурсе. Желаем удачи!",
    duplicateMsg: "Этот контакт уже зарегистрирован в конкурсе.",
    genericErr: "Произошла ошибка. Проверьте данные и попробуйте снова.",
    codeLabel: "Промокод",
    copyCode: "Копировать код",
    copied: "Скопировано!",
    bookCta: "Записаться онлайн",
    shareTitle: "Поделиться сразу",
    shareBtn: "Поделиться",
    copyLinkBtn: "Копировать ссылку",
    downloadImgBtn: "Скачать фото",
    notFoundTitle: "Предложение недоступно — Kamelia Nail Studio",
    notFoundBody: "Эта акция не найдена или больше не активна.",
    entriesSoFar: "Участников уже",
  },
  en: {
    back: "Go back",
    contestBadge: "ACTIVE GIVEAWAY",
    offerBadge: "HOT OFFER",
    endedBadge: "CAMPAIGN ENDED",
    upcomingBadge: "STARTING SOON",
    days: "D",
    hours: "H",
    mins: "M",
    secs: "S",
    startsIn: "Starts in",
    endsIn: "Ends in",
    formTitle: "Quick Giveaway Entry",
    nameLabel: "Your name",
    namePh: "e.g., Elena Popescu",
    contactLabel: "Phone or Instagram (@handle)",
    contactPh: "e.g., +37369123456 or @elena.nails",
    submitBtn: "Enter giveaway",
    sendingBtn: "Submitting...",
    successMsg: "You're entered in the giveaway. Best of luck!",
    duplicateMsg: "This contact is already entered in this giveaway.",
    genericErr: "Something went wrong. Please check your details and try again.",
    codeLabel: "Promo code",
    copyCode: "Copy code",
    copied: "Copied!",
    bookCta: "Book appointment",
    shareTitle: "Instant share",
    shareBtn: "Share",
    copyLinkBtn: "Copy link",
    downloadImgBtn: "Download photo",
    notFoundTitle: "Offer Unavailable — Kamelia Nail Studio",
    notFoundBody: "This promotion does not exist or has been deactivated.",
    entriesSoFar: "Participants entered",
  },
};

function renderNotFoundHtml(urlOrigin, lang) {
  const t = OFFER_TEXT[lang] || OFFER_TEXT.ro;
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(t.notFoundTitle)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
  <script src="https://cdn.tailwindcss.com"></script>
</head>
<body class="bg-[#F7F4EE] text-[#282824] min-h-screen flex items-center justify-center p-6" style="font-family:'Plus Jakarta Sans',sans-serif;">
  <div class="max-w-md w-full bg-white border border-[#E8E0D4]/65 rounded-[24px] p-8 text-center shadow-sm">
    <span class="inline-flex px-3.5 py-1 rounded-full bg-[#282824] text-white text-[11px] font-bold uppercase tracking-wider mb-4">Kamelia Studio</span>
    <h1 class="text-3xl font-bold text-[#282824] mb-2" style="font-family:'Cormorant Garamond',Georgia,serif;">${escapeHtml(t.notFoundTitle)}</h1>
    <p class="text-sm text-[#282824]/70 mb-6">${escapeHtml(t.notFoundBody)}</p>
    <a href="${escapeHtml(urlOrigin)}/" class="inline-flex items-center justify-center px-6 py-2.5 rounded-full bg-[#244B3B] text-white text-sm font-semibold hover:bg-[#19372B] transition">
      ${escapeHtml(t.back)}
    </a>
  </div>
</body>
</html>`;
}

export async function onRequestGet({ request, env, params }) {
  const url = new URL(request.url);
  const lang = normalizeLang(url.searchParams.get("lang") || "ro");
  const slug = String(params?.slug || "").trim().toLowerCase();

  if (!env.DB || !/^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$/.test(slug)) {
    return new Response(renderNotFoundHtml(url.origin, lang), {
      status: 404,
      headers: { "Content-Type": "text/html; charset=utf-8", ...NO_STORE_HEADERS },
    });
  }

  try {
    await ensurePromoPriceColumns(env.DB);
    const [promo, settings] = await Promise.all([
      env.DB.prepare(
        `SELECT p.*,
                (SELECT COUNT(*) FROM promotion_entries pe WHERE pe.promotion_id = p.id) AS entries_count
         FROM promotions p
         WHERE p.slug = ?1 AND p.is_active = 1`
      )
        .bind(slug)
        .first(),
      loadSettingsMap(env.DB),
    ]);

    if (!promo) {
      return new Response(renderNotFoundHtml(url.origin, lang), {
        status: 404,
        headers: { "Content-Type": "text/html; charset=utf-8", ...NO_STORE_HEADERS },
      });
    }

    const localized = {
      ro: {
        title: promo.title_ro,
        desc: promo.description_ro || "",
        address: settings.address_ro || "",
        hours: settings.work_hours_ro || "",
      },
      ru: {
        title: promo.title_ru,
        desc: promo.description_ru || "",
        address: settings.address_ru || "",
        hours: settings.work_hours_ru || "",
      },
      en: {
        title: promo.title_en,
        desc: promo.description_en || "",
        address: settings.address_en || "",
        hours: settings.work_hours_en || "",
      },
    };

    const metaLoc = localized[lang] || localized.ro;
    const ogTitle = `${metaLoc.title}${promo.discount_text ? ` — ${promo.discount_text}` : ""} | Kamelia Nail Studio`;
    const ogDesc = metaLoc.desc || "Salon de manichiură, alungire cu gel și pedichiură în Chișinău.";
    const rawOgImage = promo.image_url ? sanitizeUrl(promo.image_url, `${url.origin}/assets/hero-luxury.jpg`) : `${url.origin}/assets/hero-luxury.jpg`;
    const ogImage = rawOgImage.startsWith("/") ? `${url.origin}${rawOgImage}` : rawOgImage;
    const pageUrl = `${url.origin}/oferta/${encodeURIComponent(promo.slug)}`;
    const now = new Date();
    const initialClockTime = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Chisinau",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(now);
    const dateLoc = lang === "ru" ? "ru-RU" : lang === "en" ? "en-GB" : "ro-RO";
    const initialClockDate = new Intl.DateTimeFormat(dateLoc, {
      timeZone: "Europe/Chisinau",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(now);

    const safePayload = {
      id: promo.id,
      slug: promo.slug,
      type: promo.type,
      promo_code: promo.promo_code || "",
      discount_text: promo.discount_text || "",
      image_url: promo.image_url ? sanitizeUrl(promo.image_url, "") : "",
      starts_at: promo.starts_at,
      ends_at: promo.ends_at,
      entries_count: Number(promo.entries_count || 0),
      turnstile_site_key: env.TURNSTILE_SITE_KEY || "",
      localized,
      text: OFFER_TEXT,
    };

    const jsonForScript = JSON.stringify(safePayload).replace(/</g, "\\u003c");
    const t = OFFER_TEXT[lang] || OFFER_TEXT.ro;

    const html = `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(ogTitle)}</title>
  <meta name="description" content="${escapeHtml(ogDesc)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Kamelia Nail Studio">
  <meta property="og:title" content="${escapeHtml(ogTitle)}">
  <meta property="og:description" content="${escapeHtml(ogDesc)}">
  <meta property="og:image" content="${escapeHtml(ogImage)}">
  <meta property="og:url" content="${escapeHtml(pageUrl)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(ogTitle)}">
  <meta name="twitter:description" content="${escapeHtml(ogDesc)}">
  <meta name="twitter:image" content="${escapeHtml(ogImage)}">
  <link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="/assets/style.css?v=8">
  <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
  <style>
    body { font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif; background-color: #F7F4EE; color: #282824; }
    .font-editorial { font-family: 'Cormorant Garamond', Georgia, serif; }
  </style>
</head>
<body class="min-h-screen antialiased">
  <header class="sticky top-0 z-30 bg-[#12B896]/20 backdrop-blur-md border-b border-[#12B896]/30">
    <div class="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
      <div class="flex items-center gap-3">
        <a href="/" class="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white border border-[#E8E0D4]/70 text-[13px] font-semibold text-[#282824] hover:border-[#244B3B] hover:text-[#244B3B] transition">
          <span>&larr;</span>
          <span data-lbl="back">${escapeHtml(t.back)}</span>
        </a>
        <a href="/" class="hidden sm:inline-flex items-center gap-2.5 group">
          <span class="kamelia-logo-3d-wrap w-9 h-9 shrink-0">
            <span class="kamelia-logo-3d-coin">
              <img src="/assets/logo-kamelia-3d.png?v=1" alt="Kamelia 3D Crest" class="kamelia-logo-face">
              <span class="kamelia-logo-face kamelia-logo-back" aria-hidden="true">K</span>
            </span>
          </span>
          <span class="font-editorial text-[21px] font-bold tracking-[0.08em] text-[#282824]">KAMELIA</span>
        </a>
      </div>
      <div class="flex items-center gap-2.5 sm:gap-3">
        <div id="chisinauClock" class="flex flex-col items-end leading-tight text-right pr-2 border-r border-[#E8E0D4]" aria-label="Ora locală Chișinău">
          <span data-clock-city class="text-[9px] uppercase tracking-[0.18em] text-[#B69A69] font-bold">${escapeHtml(lang === "ru" ? "КИШИНЁВ" : lang === "en" ? "CHISINAU" : "CHIȘINĂU")}</span>
          <span data-clock-time class="text-[12px] sm:text-[13px] font-bold tabular-nums text-[#282824]">${escapeHtml(initialClockTime)}</span>
          <span data-clock-date class="hidden sm:block text-[10px] text-[#5A5952]">${escapeHtml(initialClockDate)}</span>
        </div>
        <select id="langSelect" aria-label="Language" class="bg-white border border-[#E8E0D4]/70 rounded-full px-3.5 py-1.5 text-xs font-bold text-[#282824] focus:outline-none focus:border-[#244B3B]">
          <option value="ro"${lang === "ro" ? " selected" : ""}>RO · Română</option>
          <option value="ru"${lang === "ru" ? " selected" : ""}>RU · Русский</option>
          <option value="en"${lang === "en" ? " selected" : ""}>EN · English</option>
        </select>
      </div>
    </div>
  </header>

  <main class="max-w-5xl mx-auto px-4 sm:px-6 py-8 sm:py-14">
    <div class="bg-white border border-[#E8E0D4]/65 rounded-[24px] shadow-[0_18px_48px_-22px_rgba(40,40,36,0.18)] overflow-hidden grid lg:grid-cols-12">
      <div class="lg:col-span-5 bg-[#FCFBF8] flex items-center justify-center p-6 sm:p-8 relative">
        <img id="promoImg" src="${escapeHtml(ogImage)}" alt="${escapeHtml(metaLoc.title)}" class="w-full max-h-[420px] object-cover rounded-2xl shadow-sm bg-white border border-[#E8E0D4]/45">
        ${promo.discount_text ? `<span id="discountBadge" class="absolute top-8 left-8 px-3.5 py-1.5 rounded-full bg-[#B69A69] text-[#282824] text-xs font-bold tracking-wide shadow">${escapeHtml(promo.discount_text)}</span>` : ""}
      </div>

      <div class="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-between gap-6">
        <div>
          <span id="typeBadge" class="inline-flex items-center px-3.5 py-1 rounded-full bg-[#ECF2EF] text-[#244B3B] text-xs font-bold tracking-wider uppercase mb-3">
            ${escapeHtml(promo.type === "contest" ? t.contestBadge : t.offerBadge)}
          </span>
          <h1 id="promoTitle" class="font-editorial text-[32px] sm:text-[42px] font-semibold text-[#282824] leading-tight mb-3">
            ${escapeHtml(metaLoc.title)}
          </h1>
          ${Number(promo.promo_price_mdl || 0) > 0 ? `<div class="inline-flex items-baseline gap-2.5 px-4 py-1.5 rounded-full bg-[#FCFBF8] border border-[#B69A69]/60 mb-4">${Number(promo.original_price_mdl || 0) > Number(promo.promo_price_mdl || 0) ? `<span class="text-sm line-through text-[#5A5952] tabular-nums">${Number(promo.original_price_mdl)} MDL</span>` : ""}<span class="text-lg font-bold text-[#244B3B] tabular-nums">${Number(promo.promo_price_mdl)} MDL</span></div>` : ""}
          <p id="promoDesc" class="text-[#282824]/80 text-[14px] sm:text-[15px] leading-relaxed whitespace-pre-line mb-6">${escapeHtml(metaLoc.desc)}</p>

          <div id="countdownWrap" class="mb-6 p-4 rounded-2xl bg-[#FCFBF8] border border-[#E8E0D4]/55">
            <p id="countdownLabel" class="text-[11px] uppercase tracking-wider text-[#282824]/60 font-bold mb-2">${escapeHtml(t.endsIn)}</p>
            <div id="countdownGrid" class="grid grid-cols-4 gap-2 text-center">
              <div class="bg-white rounded-xl py-2.5 border border-[#E8E0D4]/50"><div id="cdDays" class="text-xl sm:text-2xl font-bold text-[#282824]">00</div><div data-lbl="days" class="text-[11px] text-[#282824]/60">${escapeHtml(t.days)}</div></div>
              <div class="bg-white rounded-xl py-2.5 border border-[#E8E0D4]/50"><div id="cdHours" class="text-xl sm:text-2xl font-bold text-[#282824]">00</div><div data-lbl="hours" class="text-[11px] text-[#282824]/60">${escapeHtml(t.hours)}</div></div>
              <div class="bg-white rounded-xl py-2.5 border border-[#E8E0D4]/50"><div id="cdMins" class="text-xl sm:text-2xl font-bold text-[#282824]">00</div><div data-lbl="mins" class="text-[11px] text-[#282824]/60">${escapeHtml(t.mins)}</div></div>
              <div class="bg-white rounded-xl py-2.5 border border-[#E8E0D4]/50"><div id="cdSecs" class="text-xl sm:text-2xl font-bold text-[#282824]">00</div><div data-lbl="secs" class="text-[11px] text-[#282824]/60">${escapeHtml(t.secs)}</div></div>
            </div>
          </div>

          <div id="contestSection" class="${promo.type === "contest" ? "" : "hidden"} bg-[#FCFBF8] border border-[#E8E0D4]/55 rounded-2xl p-5 mb-6">
            <div class="flex items-center justify-between gap-2 mb-4">
              <h2 data-lbl="formTitle" class="font-bold text-[15px] text-[#282824]">${escapeHtml(t.formTitle)}</h2>
              <span class="text-xs font-bold text-[#244B3B]"><span id="entriesCount">${Number(promo.entries_count || 0)}</span> · <span data-lbl="entriesSoFar">${escapeHtml(t.entriesSoFar)}</span></span>
            </div>
            <form id="contestForm" class="space-y-3">
              <div>
                <label data-lbl="nameLabel" for="clientName" class="block text-xs font-semibold text-[#282824] mb-1">${escapeHtml(t.nameLabel)}</label>
                <input id="clientName" name="client_name" required minlength="2" maxlength="100" placeholder="${escapeHtml(t.namePh)}" class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E8E0D4]/70 text-sm focus:outline-none focus:border-[#244B3B]">
              </div>
              <div>
                <label data-lbl="contactLabel" for="clientContact" class="block text-xs font-semibold text-[#282824] mb-1">${escapeHtml(t.contactLabel)}</label>
                <input id="clientContact" name="client_contact" required minlength="3" maxlength="120" placeholder="${escapeHtml(t.contactPh)}" class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-[#E8E0D4]/70 text-sm focus:outline-none focus:border-[#244B3B]">
              </div>
              <div id="turnstileBox"></div>
              <button id="contestSubmit" type="submit" class="w-full py-3 rounded-full bg-[#244B3B] hover:bg-[#19372B] text-white text-sm font-semibold transition">
                ${escapeHtml(t.submitBtn)}
              </button>
              <p id="contestStatus" class="text-xs font-semibold hidden"></p>
            </form>
          </div>

          <div id="offerSection" class="${promo.type === "offer" ? "" : "hidden"} mb-6 space-y-3">
            ${promo.promo_code ? `<div class="flex items-center justify-between gap-3 p-4 rounded-2xl bg-[#FCFBF8] border border-dashed border-[#244B3B]">
              <div>
                <div data-lbl="codeLabel" class="text-[11px] uppercase tracking-wider text-[#282824]/60 font-bold">${escapeHtml(t.codeLabel)}</div>
                <div id="promoCodeVal" class="text-lg font-bold tracking-widest text-[#282824]">${escapeHtml(promo.promo_code)}</div>
              </div>
              <button id="copyCodeBtn" type="button" class="px-4 py-2 rounded-full bg-white border border-[#E8E0D4] text-xs font-semibold text-[#282824] hover:border-[#244B3B] transition">
                ${escapeHtml(t.copyCode)}
              </button>
            </div>` : ""}
            <a href="/#booking" data-lbl="bookCta" class="block w-full text-center py-3 rounded-full bg-[#244B3B] hover:bg-[#19372B] text-white text-sm font-semibold transition">
              ${escapeHtml(t.bookCta)}
            </a>
          </div>
        </div>

        <div class="pt-4 border-t border-[#E8E0D4]/50 space-y-3">
          <div class="flex flex-wrap items-center gap-2">
            <span data-lbl="shareTitle" class="text-xs font-semibold text-[#282824]/60 mr-1">${escapeHtml(t.shareTitle)}:</span>
            <button id="webShareBtn" type="button" data-lbl="shareBtn" class="px-4 py-2 rounded-full bg-[#282824] text-white text-xs font-semibold transition">${escapeHtml(t.shareBtn)}</button>
            <button id="copyLinkBtn" type="button" data-lbl="copyLinkBtn" class="px-4 py-2 rounded-full bg-white border border-[#E8E0D4] text-[#282824] text-xs font-semibold hover:border-[#244B3B] transition">${escapeHtml(t.copyLinkBtn)}</button>
            ${promo.image_url ? `<a id="downloadImgBtn" href="${escapeHtml(sanitizeUrl(promo.image_url, "#"))}" download="kamelia-oferta.webp" data-lbl="downloadImgBtn" class="px-4 py-2 rounded-full bg-white border border-[#E8E0D4] text-[#282824] text-xs font-semibold hover:border-[#244B3B] transition">${escapeHtml(t.downloadImgBtn)}</a>` : ""}
          </div>
          <div class="text-xs text-[#2d394c]/65 flex flex-wrap gap-x-5 gap-y-1">
            <span id="studioAddr">${escapeHtml(metaLoc.address)}</span>
            <span id="studioHours">${escapeHtml(metaLoc.hours)}</span>
          </div>
        </div>
      </div>
    </div>
  </main>

  <script src="/assets/utils.js?v=7"></script>
  <script src="/assets/snowflakes.js?v=2" defer></script>
  <script>
    (function () {
      var DATA = ${jsonForScript};
      var clockCtl = window.KameliaUtils && window.KameliaUtils.initChisinauClock
        ? window.KameliaUtils.initChisinauClock(document.getElementById("chisinauClock"), "${escapeHtml(lang)}")
        : null;
      var langSelect = document.getElementById("langSelect");
      var activeLang = localStorage.getItem("kamelia_lang") || "${escapeHtml(lang)}";
      if (!DATA.text[activeLang]) activeLang = "ro";

      function applyLang(l) {
        activeLang = DATA.text[l] ? l : "ro";
        localStorage.setItem("kamelia_lang", activeLang);
        document.documentElement.lang = activeLang;
        if (langSelect) langSelect.value = activeLang;
        if (clockCtl) clockCtl.setLang(activeLang);
        var tr = DATA.text[activeLang];
        var loc = DATA.localized[activeLang] || DATA.localized.ro;

        document.querySelectorAll("[data-lbl]").forEach(function (el) {
          var k = el.getAttribute("data-lbl");
          if (tr[k]) el.textContent = tr[k];
        });
        document.getElementById("promoTitle").textContent = loc.title;
        document.getElementById("promoDesc").textContent = loc.desc;
        document.getElementById("studioAddr").textContent = loc.address;
        document.getElementById("studioHours").textContent = loc.hours;
        document.getElementById("clientName").placeholder = tr.namePh;
        document.getElementById("clientContact").placeholder = tr.contactPh;
        document.getElementById("contestSubmit").textContent = tr.submitBtn;
        var copyCodeBtn = document.getElementById("copyCodeBtn");
        if (copyCodeBtn) copyCodeBtn.textContent = tr.copyCode;
      }

      if (langSelect) {
        langSelect.addEventListener("change", function () { applyLang(langSelect.value); });
      }
      applyLang(activeLang);

      var startMs = Date.parse(String(DATA.starts_at).replace(" ", "T") + "Z");
      var endMs = Date.parse(String(DATA.ends_at).replace(" ", "T") + "Z");
      var cdTimer = null;
      function tickCountdown() {
        var now = Date.now();
        var tr = DATA.text[activeLang] || DATA.text.ro;
        var target = now < startMs ? startMs : endMs;
        var diff = Math.max(0, target - now);
        var isExpired = !Number.isFinite(endMs) || now >= endMs;
        var cdGrid = document.getElementById("countdownGrid");
        document.getElementById("countdownLabel").textContent = now < startMs ? tr.startsIn : (isExpired ? tr.endedBadge : tr.endsIn);
        document.getElementById("typeBadge").textContent = isExpired ? tr.endedBadge : (DATA.type === "contest" ? tr.contestBadge : tr.offerBadge);
        if (isExpired) {
          if (cdGrid) cdGrid.classList.add("hidden");
          if (cdTimer) { clearInterval(cdTimer); cdTimer = null; }
          return;
        }
        if (cdGrid) cdGrid.classList.remove("hidden");
        var s = Math.floor(diff / 1000);
        document.getElementById("cdDays").textContent = String(Math.floor(s / 86400)).padStart(2, "0");
        document.getElementById("cdHours").textContent = String(Math.floor((s % 86400) / 3600)).padStart(2, "0");
        document.getElementById("cdMins").textContent = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
        document.getElementById("cdSecs").textContent = String(s % 60).padStart(2, "0");
      }
      tickCountdown();
      cdTimer = setInterval(tickCountdown, 1000);

      var form = document.getElementById("contestForm");
      var turnstileWidgetId = null;
      if (DATA.turnstile_site_key) {
        var mountTs = function () {
          var box = document.getElementById("turnstileBox");
          if (box && window.turnstile && turnstileWidgetId === null) {
            turnstileWidgetId = window.turnstile.render(box, {
              sitekey: DATA.turnstile_site_key,
              action: "contest",
              theme: "light"
            });
            return true;
          }
          return false;
        };
        if (!mountTs()) {
          var tsTimer = setInterval(function () { if (mountTs()) clearInterval(tsTimer); }, 250);
          setTimeout(function () { clearInterval(tsTimer); }, 8000);
        }
      }
      if (form) {
        form.addEventListener("submit", async function (e) {
          e.preventDefault();
          var tr = DATA.text[activeLang] || DATA.text.ro;
          var btn = document.getElementById("contestSubmit");
          var statusEl = document.getElementById("contestStatus");
          var tsToken = form.querySelector("[name='cf-turnstile-response']")?.value || "";
          btn.disabled = true;
          btn.textContent = tr.sendingBtn;
          statusEl.className = "text-xs font-semibold hidden";
          try {
            var res = await fetch("/api/promotions", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "enter",
                promotion_id: DATA.id,
                client_name: document.getElementById("clientName").value,
                client_contact: document.getElementById("clientContact").value,
                client_lang: activeLang,
                "cf-turnstile-response": tsToken
              })
            });
            var json = await res.json();
            statusEl.classList.remove("hidden");
            if (res.ok && json.ok) {
              statusEl.className = "text-xs font-semibold text-[#244B3B]";
              statusEl.textContent = tr.successMsg;
              form.reset();
              var countEl = document.getElementById("entriesCount");
              countEl.textContent = String(Number(countEl.textContent || "0") + 1);
            } else {
              statusEl.className = "text-xs font-semibold text-[#e02424]";
              statusEl.textContent = res.status === 409 ? tr.duplicateMsg : (json.error || tr.genericErr);
            }
          } catch (_) {
            statusEl.classList.remove("hidden");
            statusEl.className = "text-xs font-semibold text-[#e02424]";
            statusEl.textContent = tr.genericErr;
          } finally {
            if (turnstileWidgetId !== null && window.turnstile) window.turnstile.reset(turnstileWidgetId);
            btn.disabled = false;
            btn.textContent = tr.submitBtn;
          }
        });
      }

      var copyCodeBtn = document.getElementById("copyCodeBtn");
      if (copyCodeBtn && DATA.promo_code) {
        copyCodeBtn.addEventListener("click", function () {
          navigator.clipboard?.writeText(DATA.promo_code);
          copyCodeBtn.textContent = (DATA.text[activeLang] || DATA.text.ro).copied;
          setTimeout(function () { copyCodeBtn.textContent = (DATA.text[activeLang] || DATA.text.ro).copyCode; }, 1600);
        });
      }

      document.getElementById("copyLinkBtn")?.addEventListener("click", function () {
        var btn = this;
        navigator.clipboard?.writeText(window.location.href);
        btn.textContent = (DATA.text[activeLang] || DATA.text.ro).copied;
        setTimeout(function () { btn.textContent = (DATA.text[activeLang] || DATA.text.ro).copyLinkBtn; }, 1600);
      });

      document.getElementById("webShareBtn")?.addEventListener("click", async function () {
        var loc = DATA.localized[activeLang] || DATA.localized.ro;
        if (navigator.share) {
          try { await navigator.share({ title: loc.title, text: loc.desc, url: window.location.href }); return; } catch (_) {}
        }
        navigator.clipboard?.writeText(window.location.href);
      });
    })();
  </script>
</body>
</html>`;

    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        ...NO_STORE_HEADERS,
      },
    });
  } catch (err) {
    console.error(JSON.stringify({ route: "oferta/[slug]", error: err?.message }));
    return new Response(renderNotFoundHtml(url.origin, lang), {
      status: 500,
      headers: { "Content-Type": "text/html; charset=utf-8", ...NO_STORE_HEADERS },
    });
  }
}
