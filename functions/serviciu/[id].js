import { loadSettingsMap } from "../api/utils/email.js";
import { escapeHtml, normalizeLang, sanitizeText } from "../api/utils/http.js";
import { ensureWorksActiveColumn } from "../api/utils/schema-compat.js";

const UI_COPY = {
  ro: {
    backHome: "Înapoi la toate serviciile",
    bookNow: "Programează-te acum",
    callUs: "Sună salonul",
    duration: "Durată",
    price: "Preț",
    minutes: "min",
    mdl: "MDL",
    specialistsTitle: "Specialiști care efectuează procedura",
    noSpecialists: "Disponibil în programarea online — alege „Orice specialist disponibil”.",
    bookWithSpecialist: "Programează-te cu",
    experience: "ani experiență",
    relatedWorksTitle: "Lucrări din această categorie",
    otherServicesTitle: "Alte servicii populare",
    hygieneTitle: "Standarde europene de sterilizare",
    hygieneDesc: "Fiecare procedură respectă protocolul complet în 4 etape: dezinfectare, curățare ultrasonică, ambalare individuală și sterilizare în autoclav medical.",
    notFoundTitle: "Serviciul nu a fost găsit",
    notFoundDesc: "Este posibil ca acest serviciu să fi fost actualizat sau arhivat.",
    categoryLabels: {
      manichiura: "Manichiură",
      alungire: "Alungire",
      pedichiura: "Pedichiură",
      design: "Nail Design",
    },
    clockLabel: "CHIȘINĂU",
  },
  ru: {
    backHome: "Назад ко всем услугам",
    bookNow: "Записаться сейчас",
    callUs: "Позвонить",
    duration: "Длительность",
    price: "Цена",
    minutes: "мин",
    mdl: "MDL",
    specialistsTitle: "Мастера, выполняющие процедуру",
    noSpecialists: "Доступно при онлайн-записи — выберите «Любой свободный мастер».",
    bookWithSpecialist: "Записаться к",
    experience: "лет опыта",
    relatedWorksTitle: "Работы из этой категории",
    otherServicesTitle: "Другие популярные услуги",
    hygieneTitle: "Европейские стандарты стерилизации",
    hygieneDesc: "Каждая процедура проходит полный 4-этапный протокол: дезинфекция, ультразвуковая очистка, крафт-пакет и автоклав.",
    notFoundTitle: "Услуга не найдена",
    notFoundDesc: "Возможно, данная услуга была обновлена или перенесена.",
    categoryLabels: {
      manichiura: "Маникюр",
      alungire: "Наращивание",
      pedichiura: "Педикюр",
      design: "Дизайн ногтей",
    },
    clockLabel: "КИШИНЁВ",
  },
  en: {
    backHome: "Back to all services",
    bookNow: "Book now",
    callUs: "Call studio",
    duration: "Duration",
    price: "Price",
    minutes: "min",
    mdl: "MDL",
    specialistsTitle: "Specialists offering this treatment",
    noSpecialists: "Available in online booking — choose \"Any available specialist\".",
    bookWithSpecialist: "Book with",
    experience: "yrs experience",
    relatedWorksTitle: "Works from this category",
    otherServicesTitle: "Other signature treatments",
    hygieneTitle: "Medical-Grade Hygiene Standards",
    hygieneDesc: "Every appointment follows a 4-stage protocol: ultrasonic cleaning, medical-grade disinfection, sealed pouch, and autoclave sterilization.",
    notFoundTitle: "Service not found",
    notFoundDesc: "This service may have been updated or archived.",
    categoryLabels: {
      manichiura: "Manicure",
      alungire: "Extensions",
      pedichiura: "Pedicure",
      design: "Nail Design",
    },
    clockLabel: "CHISINAU",
  },
};

export async function onRequestGet({ request, params, env }) {
  const url = new URL(request.url);
  const rawSlug = sanitizeText(params.id || "", 120);
  const lang = normalizeLang(url.searchParams.get("lang") || "ro");
  const copy = UI_COPY[lang] || UI_COPY.ro;
  const origin = url.origin;

  if (!env.DB || !rawSlug) {
    return new Response("Service unavailable", { status: 404 });
  }

  let service = null;
  if (/^\d+$/.test(rawSlug)) {
    service = await env.DB.prepare(
      "SELECT * FROM services WHERE id = ?1 AND is_active = 1 LIMIT 1"
    )
      .bind(Number(rawSlug))
      .first();
  } else {
    service = await env.DB.prepare(
      "SELECT * FROM services WHERE slug = ?1 AND is_active = 1 LIMIT 1"
    )
      .bind(rawSlug.toLowerCase())
      .first();
    if (!service) {
      const m = /^(\d+)-/.exec(rawSlug);
      if (m) {
        service = await env.DB.prepare(
          "SELECT * FROM services WHERE id = ?1 AND is_active = 1 LIMIT 1"
        )
          .bind(Number(m[1]))
          .first();
      }
    }
  }

  const settings = await loadSettingsMap(env.DB);
  await ensureWorksActiveColumn(env.DB);
  const address = settings[`address_${lang}`] || settings.address_ro || "";
  const phone = settings.phone || "";
  const phoneHref = phone ? `tel:${phone.replace(/[^\d+]/g, "")}` : "#";

  if (!service) {
    return new Response(
      `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(copy.notFoundTitle)} — Kamelia Nail Studio</title><link rel="stylesheet" href="/assets/style.css"><script src="https://cdn.tailwindcss.com"></script></head><body style="background:#F7F4EE;color:#282824" class="min-h-screen flex items-center justify-center p-6"><div class="max-w-md w-full bg-white rounded-3xl p-8 text-center border border-[#E8E0D4] shadow-sm"><h1 class="font-serif text-3xl mb-2">${escapeHtml(copy.notFoundTitle)}</h1><p class="text-sm text-[#5A5952] mb-6">${escapeHtml(copy.notFoundDesc)}</p><a href="/" class="inline-flex items-center px-6 py-3 rounded-full bg-[#244B3B] text-white font-medium text-sm">${escapeHtml(copy.backHome)}</a></div></body></html>`,
      { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }

  const name = service[`name_${lang}`] || service.name_ro;
  const description = service[`description_${lang}`] || service.description_ro || "";
  const categoryLabel = copy.categoryLabels[service.category] || service.category;
  const canonicalPath = `/serviciu/${encodeURIComponent(service.slug || String(service.id))}`;
  const canonicalUrl = `${origin}${canonicalPath}`;

  const [specRes, worksRes, otherRes] = await Promise.all([
    env.DB.prepare(
      `SELECT st.id, st.name, st.first_name, st.last_name, st.photo_url,
              st.specialty_ro, st.specialty_ru, st.specialty_en, st.experience_years
       FROM service_staff ss
       JOIN staff st ON st.id = ss.staff_id
       WHERE ss.service_id = ?1 AND st.is_active = 1 AND st.show_on_site = 1 AND COALESCE(st.status, 'active') = 'active'
       ORDER BY CASE WHEN st.role = 'owner' THEN 0 ELSE 1 END, st.id ASC`
    )
      .bind(service.id)
      .all(),
    env.DB.prepare(
      `SELECT id, title, image_url, width, height
       FROM works
       WHERE category = ?1 AND COALESCE(is_active, 1) = 1
       ORDER BY sort_order ASC, created_at DESC, id DESC
       LIMIT 6`
    )
      .bind(service.category)
      .all(),
    env.DB.prepare(
      `SELECT id, slug, category, name_ro, name_ru, name_en, duration_min, price_mdl
       FROM services
       WHERE is_active = 1 AND id != ?1
       ORDER BY sort_order ASC, id ASC
       LIMIT 4`
    )
      .bind(service.id)
      .all(),
  ]);

  const specialists = specRes.results || [];
  const works = worksRes.results || [];
  const otherServices = otherRes.results || [];
  const rawHero = service.image_url || works[0]?.image_url || "/assets/hero-luxury.jpg";
  const heroImageUrl = rawHero.startsWith("http") ? rawHero : `${origin}${rawHero}`;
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

  const schemaLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Service",
    name,
    description,
    serviceType: categoryLabel,
    url: canonicalUrl,
    image: heroImageUrl,
    provider: {
      "@type": "BeautySalon",
      name: "Kamelia Nail Studio",
      telephone: phone,
      address: {
        "@type": "PostalAddress",
        streetAddress: address,
        addressLocality: "Chișinău",
        addressCountry: "MD",
      },
    },
    offers: {
      "@type": "Offer",
      price: String(service.price_mdl),
      priceCurrency: "MDL",
      availability: "https://schema.org/InStock",
    },
  });

  const specialistsHtml =
    specialists.length > 0
      ? specialists
          .map((sp) => {
            const fullName = [sp.first_name, sp.last_name].filter(Boolean).join(" ").trim() || sp.name;
            const specText = sp[`specialty_${lang}`] || sp.specialty_ro || categoryLabel;
            const avatar = sp.photo_url
              ? `<img src="${escapeHtml(sp.photo_url)}" alt="${escapeHtml(fullName)}" class="w-14 h-14 rounded-2xl object-cover shrink-0 border border-[#E8E0D4]">`
              : `<div class="w-14 h-14 rounded-2xl bg-[#ECF2EF] text-[#244B3B] flex items-center justify-center font-serif text-xl font-semibold shrink-0">${escapeHtml((fullName || "K").charAt(0).toUpperCase())}</div>`;
            return `
              <div class="bg-white rounded-2xl p-4 border border-[#E8E0D4] shadow-sm flex items-center justify-between gap-4">
                <div class="flex items-center gap-3.5 min-w-0">
                  ${avatar}
                  <div class="min-w-0">
                    <h3 class="font-semibold text-[#282824] truncate">${escapeHtml(fullName)}</h3>
                    <p class="text-xs text-[#5A5952] truncate">${escapeHtml(specText)}${
              sp.experience_years > 0 ? ` • ${sp.experience_years} ${escapeHtml(copy.experience)}` : ""
            }</p>
                  </div>
                </div>
                <a href="/?service_id=${service.id}&staff_id=${sp.id}#booking" class="shrink-0 px-3.5 py-2 rounded-full bg-[#F7F4EE] hover:bg-[#244B3B] text-[#282824] hover:text-white text-xs font-medium transition-colors">${escapeHtml(
              copy.bookNow
            )}</a>
              </div>`;
          })
          .join("")
      : `<p class="text-sm text-[#5A5952]">${escapeHtml(copy.noSpecialists)}</p>`;

  const worksHtml =
    works.length > 0
      ? `<section class="mt-14">
          <h2 class="font-serif text-2xl sm:text-3xl text-[#282824] mb-6">${escapeHtml(copy.relatedWorksTitle)}</h2>
          <div class="grid grid-cols-2 sm:grid-cols-3 gap-4">
            ${works
              .map(
                (w) => `
              <div class="aspect-square rounded-2xl overflow-hidden bg-white border border-[#E8E0D4] shadow-sm">
                <img src="${escapeHtml(w.image_url)}" alt="${escapeHtml(w.title || name)}" loading="lazy" class="w-full h-full object-cover hover:scale-105 transition-transform duration-500">
              </div>`
              )
              .join("")}
          </div>
        </section>`
      : "";

  const otherHtml =
    otherServices.length > 0
      ? `<section class="mt-14">
          <h2 class="font-serif text-2xl sm:text-3xl text-[#282824] mb-6">${escapeHtml(copy.otherServicesTitle)}</h2>
          <div class="grid sm:grid-cols-2 gap-4">
            ${otherServices
              .map((o) => {
                const oName = o[`name_${lang}`] || o.name_ro;
                const oUrl = `/serviciu/${encodeURIComponent(o.slug || String(o.id))}?lang=${lang}`;
                return `<a href="${oUrl}" class="bg-white rounded-2xl p-5 border border-[#E8E0D4] hover:border-[#244B3B] transition-all flex items-center justify-between gap-4 shadow-sm">
                  <div class="min-w-0">
                    <h3 class="font-medium text-[#282824] truncate">${escapeHtml(oName)}</h3>
                    <p class="text-xs text-[#5A5952] mt-1">${o.duration_min} ${escapeHtml(copy.minutes)}</p>
                  </div>
                  <span class="shrink-0 font-semibold text-[#244B3B] text-sm">${o.price_mdl} ${escapeHtml(copy.mdl)}</span>
                </a>`;
              })
              .join("")}
          </div>
        </section>`
      : "";

  const html = `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(name)} — Kamelia Nail Studio Chișinău</title>
  <meta name="description" content="${escapeHtml(description || `${name} — ${service.price_mdl} MDL (${service.duration_min} min) la Kamelia Nail Studio Chișinău.`)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${escapeHtml(name)} — Kamelia Nail Studio">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:image" content="${escapeHtml(heroImageUrl)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="stylesheet" href="/assets/style.css?v=8">
  <script type="application/ld+json">${schemaLd}</script>
  <style>
    body { background-color: #F7F4EE; color: #282824; font-family: 'Plus Jakarta Sans', system-ui, sans-serif; }
    .font-serif { font-family: 'Cormorant Garamond', Georgia, serif; }
  </style>
</head>
<body class="antialiased min-h-screen flex flex-col">
  <header class="sticky top-0 z-40 bg-[#12B896]/20 backdrop-blur-md border-b border-[#12B896]/30">
    <div class="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
      <a href="/?lang=${lang}" class="flex items-center gap-2.5 min-w-0 group">
        <span class="kamelia-logo-3d-wrap w-9 h-9 shrink-0">
          <span class="kamelia-logo-3d-coin">
            <img src="/assets/logo-kamelia-3d.png?v=1" alt="Kamelia 3D Crest" class="kamelia-logo-face">
            <span class="kamelia-logo-face kamelia-logo-back" aria-hidden="true">K</span>
          </span>
        </span>
        <div class="truncate">
          <span class="font-serif text-xl font-semibold tracking-tight text-[#282824]">Kamelia</span>
          <span class="hidden sm:inline text-[11px] uppercase tracking-[0.2em] text-[#5A5952] ml-1.5">Nail Studio</span>
        </div>
      </a>
      <div class="flex items-center gap-2.5">
        <div id="chisinauClock" class="hidden md:flex flex-col items-end leading-tight text-right pr-2 border-r border-[#E8E0D4]" aria-label="Ora locală Chișinău">
          <span data-clock-city class="text-[9px] uppercase tracking-[0.2em] text-[#B69A69] font-semibold">${escapeHtml(copy.clockLabel)}</span>
          <span class="text-xs font-semibold tabular-nums text-[#282824]" data-clock-time>${escapeHtml(initialClockTime)}</span>
          <span class="text-[10px] text-[#5A5952]" data-clock-date>${escapeHtml(initialClockDate)}</span>
        </div>
        <div class="flex items-center rounded-full border border-[#E8E0D4] bg-white px-1 py-0.5 text-xs font-medium">
          <a href="${escapeHtml(canonicalPath)}?lang=ro" class="px-2 py-1 rounded-full ${lang === "ro" ? "bg-[#244B3B] text-white" : "text-[#282824]"}">RO</a>
          <a href="${escapeHtml(canonicalPath)}?lang=ru" class="px-2 py-1 rounded-full ${lang === "ru" ? "bg-[#244B3B] text-white" : "text-[#282824]"}">RU</a>
          <a href="${escapeHtml(canonicalPath)}?lang=en" class="px-2 py-1 rounded-full ${lang === "en" ? "bg-[#244B3B] text-white" : "text-[#282824]"}">EN</a>
        </div>
        <a href="/?service_id=${service.id}#booking" class="px-4 py-2 rounded-full bg-[#244B3B] hover:bg-[#19372B] text-white text-xs sm:text-sm font-medium transition-colors shadow-sm">${escapeHtml(copy.bookNow)}</a>
      </div>
    </div>
  </header>

  <main class="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12">
    <a href="/#services" class="inline-flex items-center gap-2 text-xs uppercase tracking-[0.18em] text-[#5A5952] hover:text-[#244B3B] transition-colors mb-6">
      <span>←</span><span>${escapeHtml(copy.backHome)}</span>
    </a>

    <div class="bg-white rounded-[28px] border border-[#E8E0D4] shadow-sm overflow-hidden grid lg:grid-cols-12">
      <div class="lg:col-span-5 aspect-[4/3] lg:aspect-auto bg-[#E8E0D4]">
        <img src="${escapeHtml(heroImageUrl)}" alt="${escapeHtml(name)}" class="w-full h-full object-cover">
      </div>
      <div class="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-between gap-6">
        <div>
          <span class="inline-block px-3 py-1 rounded-full text-[11px] uppercase tracking-[0.18em] font-semibold bg-[#ECF2EF] text-[#244B3B] mb-3">${escapeHtml(categoryLabel)}</span>
          <h1 class="font-serif text-3xl sm:text-4xl lg:text-5xl text-[#282824] leading-tight">${escapeHtml(name)}</h1>
          ${description ? `<p class="mt-4 text-[#5A5952] leading-relaxed">${escapeHtml(description)}</p>` : ""}

          <div class="mt-6 grid grid-cols-2 gap-3">
            <div class="rounded-2xl bg-[#F7F4EE] p-4">
              <div class="text-[11px] uppercase tracking-[0.16em] text-[#7B6B54]">${escapeHtml(copy.price)}</div>
              <div class="font-serif text-2xl sm:text-3xl font-semibold text-[#244B3B] mt-0.5">${service.price_mdl} ${escapeHtml(copy.mdl)}</div>
            </div>
            <div class="rounded-2xl bg-[#F7F4EE] p-4">
              <div class="text-[11px] uppercase tracking-[0.16em] text-[#7B6B54]">${escapeHtml(copy.duration)}</div>
              <div class="font-serif text-2xl sm:text-3xl font-semibold text-[#282824] mt-0.5">${service.duration_min} ${escapeHtml(copy.minutes)}</div>
            </div>
          </div>

          <div class="mt-6 rounded-2xl border border-[#E8E0D4] bg-[#FCFBF8] p-4">
            <div class="text-xs font-semibold text-[#282824] flex items-center gap-2">
              <span class="text-[#B69A69]">✦</span>${escapeHtml(copy.hygieneTitle)}
            </div>
            <p class="text-xs text-[#5A5952] mt-1 leading-relaxed">${escapeHtml(copy.hygieneDesc)}</p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-3 pt-2">
          <a href="/?service_id=${service.id}#booking" class="flex-1 sm:flex-none inline-flex items-center justify-center px-7 py-3.5 rounded-full bg-[#244B3B] hover:bg-[#19372B] text-white font-medium text-sm transition-all shadow-sm">${escapeHtml(copy.bookNow)}</a>
          ${phone ? `<a href="${escapeHtml(phoneHref)}" class="inline-flex items-center justify-center px-5 py-3.5 rounded-full border border-[#E8E0D4] hover:border-[#244B3B] text-[#282824] font-medium text-sm transition-colors">${escapeHtml(copy.callUs)}</a>` : ""}
        </div>
      </div>
    </div>

    <section class="mt-12">
      <h2 class="font-serif text-2xl sm:text-3xl text-[#282824] mb-4">${escapeHtml(copy.specialistsTitle)}</h2>
      <div class="grid sm:grid-cols-2 gap-3.5">${specialistsHtml}</div>
    </section>

    ${worksHtml}
    ${otherHtml}
  </main>

  <footer class="border-t border-[#E8E0D4] bg-white/60 py-6 mt-12">
    <div class="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#5A5952]">
      <span>© Kamelia Nail Studio • ${escapeHtml(address)}</span>
      <span>${escapeHtml(phone)}</span>
    </div>
  </footer>

  <script src="/assets/utils.js?v=7"></script>
  <script src="/assets/snowflakes.js?v=2" defer></script>
  <script>
    if (window.KameliaUtils && window.KameliaUtils.initChisinauClock) {
      window.KameliaUtils.initChisinauClock(document.getElementById('chisinauClock'), '${lang}');
    }
  </script>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=120",
    },
  });
}
