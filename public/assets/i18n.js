(function (window) {
  "use strict";

  var SUPPORTED = ["ro", "ru", "en"];
  var STORAGE_KEY = "kamelia_lang";

  var DICT = {
    ro: {
      page_title_home: "Kamelia Nail Studio — Manichiură, Alungire & Pedichiură în Chișinău",
      page_title_review: "Lasă recenzie — Kamelia Nail Studio",
      nav_about: "Despre noi",
      nav_services: "Servicii",
      nav_gallery: "Portofoliu",
      nav_team: "Echipa",
      nav_booking: "Programare",
      nav_reviews: "Recenzii",
      nav_contact: "Contact",
      nav_admin: "Logare salon",
      cta_book: "Programează-te",
      badge_partner: "PARTENER",
      badge_studio: "Chișinău · Studio Oficial",
      pay_card: "Card & terminal",
      pay_cash: "Bani cash",
      gallery_view_all: "Vezi toate pozele",
      about_title: "Despre noi",
      about_body:
        "Kamelia Nail Studio este un salon specializat în manichiură combinată și arhitecturală, alungire cu gel și pedichiură estetică în Chișinău. Lucrăm cu sterilizare medicală la autoclav, instrumente sigilate individual pentru fiecare clientă și materiale hypoalergenice premium.",
      about_more: "Afișați mai multe",
      about_less: "Ascunde",
      sidebar_contacts: "Contacte",
      sidebar_show_phone: "Arată",
      sidebar_hours: "Program de lucru",
      sidebar_request_maps: "Deschide în Google Maps",
      sidebar_leave_review: "Lasă recenzie",
      promo_pill_contest: "CONCURS ACTIV",
      promo_pill_offer: "OFERTĂ BOMBĂ",
      promo_ends_in: "Expiră în",
      promo_days: "Z",
      promo_hours: "O",
      promo_mins: "M",
      promo_secs: "S",
      promo_enter_title: "Înscrie-te în 10 secunde",
      promo_name_ph: "Numele tău",
      promo_contact_ph: "Telefon sau @instagram",
      promo_submit: "Participă acum",
      promo_submitting: "Se trimite...",
      promo_success: "Ești înscrisă la concurs! Mult succes!",
      promo_duplicate: "Acest contact este deja înscris.",
      promo_error: "Verifică datele și încearcă din nou.",
      promo_book_offer: "Programează-te cu reducere",
      promo_code_label: "Cod promoțional",
      promo_share: "Distribuie",
      promo_copy_link: "Copiază link",
      promo_download: "Descarcă foto",
      promo_view_page: "Deschide oferta",
      promo_copied: "Copiat!",
      services_title: "Servicii",
      services_search_ph: "Caută servicii...",
      cat_all: "Toate serviciile",
      cat_manichiura: "Manichiură",
      cat_alungire: "Alungire",
      cat_pedichiura: "Pedichiură",
      cat_design: "Design",
      service_women_tag: "Doar pentru Femei",
      duration_min: "min",
      currency_mdl: "MDL",
      services_empty: "Nu au fost găsite servicii conform filtrului ales.",
      service_book_btn: "Programează-te",
      services_show_all: "Vezi toate serviciile",
      services_hide: "Ascunde",
      team_title: "Echipa",
      team_owner: "Fondator & Top Meșter",
      team_staff: "Meșter Manichiură",
      gallery_title: "Lucrări recente",
      gallery_results_word: "rezultate",
      gallery_search_ph: "Filtrează lucrări...",
      gallery_filter_title: "Filtre",
      gallery_reset_filter: "Resetează",
      gallery_load_more: "Încarcă mai multe lucrări",
      gallery_loading: "Se încarcă...",
      gallery_empty: "Lucrările noi vor apărea aici în curând.",
      gallery_by: "Meșter",
      booking_title: "Programare online",
      booking_subtitle: "Alege meșterul și intervalul disponibil — confirmarea ajunge direct pe email.",
      booking_master_label: "Alege meșterul",
      booking_no_cal: "Calendarul acestui meșter este în curs de configurare. Folosește numărul de telefon din bara de contacte.",
      booking_empty: "Nu sunt meșteri disponibili momentan.",
      reviews_title: "Recenzii",
      reviews_count_label: "recenzii",
      reviews_leave_cta: "Lasă recenzie",
      reviews_empty: "Fii prima care lasă o recenzie pentru Kamelia Nail Studio.",
      reviews_show_all: "Vezi toate recenziile",
      location_map_title: "Locația pe hartă",
      footer_tagline: "Studio specializat de manichiură, alungire și pedichiură în Chișinău. Programări online simple și rapide.",
      footer_cta_pill: "Programează-te online",
      footer_col_salon: "Kamelia Studio",
      footer_col_services: "Categorii",
      footer_col_contact: "Informații",
      footer_rights: "Kamelia Nail Studio. Toate drepturile rezervate.",
      review_back: "Mergi înapoi",
      review_page_title: "Lasă o recenzie",
      review_page_sub: "Opinia ta ajută alte cliente să aleagă cu încredere Kamelia Nail Studio.",
      review_rating_label: "Evaluarea ta",
      review_name_label: "Numele tău",
      review_name_ph: "ex: Maria Rusu",
      review_master_label: "Meșter (opțional)",
      review_master_any: "Oricare meșter / Studio",
      review_comment_label: "Recenzia ta",
      review_comment_ph: "Povestește-ne despre manichiură, rezistență și atmosferă...",
      review_photo_label: "Poză cu rezultatul (opțional, max 2 MB WebP)",
      review_photo_pick: "Alege fotografia",
      review_submit_btn: "Trimite recenzia",
      review_sending_btn: "Se optimizează și se trimite...",
      review_success_msg: "Mulțumim! Recenzia a fost trimisă și așteaptă aprobare.",
      review_err_msg: "Nu s-a putut trimite recenzia. Verifică datele și încearcă din nou.",
      nav_home: "Acasă",
      nav_salon_login: "Salon",
      hero_eyebrow: "Chișinău · Atelier Luxury de Manichiură & Pedichiură",
      hero_headline: "Eleganță impecabilă în fiecare detaliu",
      hero_subtext: "Arhitectură fină a unghiilor, manichiură combinată și pedichiură SMART într-un spațiu calm, cu sterilizare medicală la autoclav.",
      hero_cta_services: "Descoperă serviciile",
      hero_certified_pill: "Autoclav clasa B · Pachete sigilate",
      hero_rating_verified: "evaluare verificată",
      about_eyebrow: "Povestea & Standardul Kamelia",
      about_headline: "Un atelier construit pe rafinament, igienă și liniște",
      about_story_2: "Fiecare vizită la Kamelia Nail Studio este gândită ca un ritual de răsfăț fără grabă: consultanță personalizată pentru forma și rezistența unghiei naturale, nuanțe europene curate și execuție de finețe.",
      adv_1_title: "Sterilizare medicală",
      adv_1_desc: "Fiecare set de instrumente trece prin baie cu ultrasunete, dezinfectare și autoclavizare la 134 °C în plic individual.",
      adv_2_title: "Materiale hipoalergenice",
      adv_2_desc: "Baze și geluri certificate european, selectate pentru sănătatea unghiei și rezistență impecabilă 3–4 săptămâni.",
      adv_3_title: "Estetică curată & punctualitate",
      adv_3_desc: "Respectăm timpul tău: programări organizate exact, fără suprapuneri și fără compromisuri la finisaj.",
      steril_title: "Protocol în 3 etape · Siguranță garantată",
      steril_step1: "01. Dezinfectare & Ultrasunete",
      steril_step2: "02. Uscare & Plic Sigilat Kraft",
      steril_step3: "03. Autoclav 134 °C (deschis la tine)",
      studio_gallery_title: "Detalii și atmosferă din atelier",
      services_eyebrow: "Meniu de proceduri",
      services_subtitle: "Fiecare procedură include pregătire delicată, arhitectură personalizată și îngrijire hidratantă.",
      gallery_eyebrow: "Portofoliu selectat",
      gallery_book_similar: "Programează un stil similar",
      team_eyebrow: "Specialiști",
      team_subtitle: "Alege specialistul potrivit stilului tău — fiecare lucrează la același standard exigent Kamelia.",
      team_exp_suffix: "ani experiență",
      team_services_label: "Specializări & servicii",
      team_works_label: "lucrări publicate",
      team_book_with: "Programează-te",
      booking_eyebrow: "Rezervare online",
      booking_step_1: "1. Serviciu",
      booking_step_2: "2. Specialist",
      booking_step_3: "3. Dată, oră & datele tale",
      booking_step1_hint: "Selectează procedura dorită sau continuă direct cu alegerea specialistului.",
      booking_selected_service: "Serviciu ales",
      booking_selected_master: "Specialist",
      booking_general_consultation: "Manichiură / Consultanță în studio",
      booking_next_step: "Continuă la alegerea orei",
      booking_change: "Schimbă",
      booking_step3_note: "Selectează ziua, ora, introdu datele tale și confirmă programarea în calendarul securizat mai jos.",
      reviews_eyebrow: "Impresii autentice",
      reviews_based_on: "Bazat pe",
      contact_eyebrow: "Vizitează-ne în centrul Chișinăului",
      contact_title: "Contact & Locație",
      contact_call_now: "Sună acum",
      contact_navigate: "Navighează către salon",
      contact_social: "Rețele sociale",
      contact_address_label: "Adresa studioului",
      mobile_quick_call: "Sună",
      any_specialist: "Orice specialist disponibil",
      any_specialist_desc: "Îți alocăm automat specialistul liber la ora aleasă.",
      step_date: "3. Dată",
      step_time: "4. Oră",
      step_details: "5. Datele tale",
      booking_choose_service: "Alege serviciul dorit",
      booking_choose_specialist: "Alege specialistul",
      booking_choose_date: "Selectează data (ora Chișinău)",
      booking_choose_time: "Ore disponibile",
      booking_chisinau_tz_note: "Fus orar afișat: Europe/Chisinau (trecere automată vară/iarnă).",
      booking_loading_slots: "Se verifică orele disponibile...",
      booking_no_slots: "Nu mai sunt intervale libere pentru această zi. Alege altă dată din calendar.",
      booking_closed_day: "Zi nelucrătoare sau indisponibilă pentru acest specialist.",
      booking_name_label: "Nume complet *",
      booking_name_ph: "ex: Elena Moraru",
      booking_phone_label: "Telefon *",
      booking_phone_ph: "ex: +373 60 000 000",
      booking_email_label: "Email (opțional, pentru confirmare)",
      booking_email_ph: "elena@exemplu.md",
      booking_notes_label: "Observații / preferințe (opțional)",
      booking_notes_ph: "ex: formă migdală, french discret",
      booking_confirm_btn: "Confirmă programarea",
      booking_submitting: "Se înregistrează programarea...",
      booking_success_title: "Programare înregistrată cu succes!",
      booking_success_sub: "Detaliile rezervării tale în fusul orar Europe/Chisinau:",
      booking_conflict_err: "Acest interval tocmai a fost rezervat. Am actualizat orele disponibile — alege te rog altă oră.",
      booking_another_btn: "Fă o altă programare",
      booking_assigned_specialist: "Specialist alocat",
      booking_cal_fallback: "Sau programează prin link extern Cal.com",
      service_details: "Detalii serviciu",
      service_specialists: "Specialiști",
      no_reviews_yet: "Încă nu există recenzii publicate.",
      whatsapp_btn: "Scrie pe WhatsApp",
      faq_eyebrow: "Întrebări frecvente",
      faq_title: "Tot ce trebuie să știi înainte de vizită",
      faq_subtitle: "Răspunsuri clare despre programări, locație și procedurile Kamelia Nail Studio.",
      footer_terms: "Termeni și condiții",
      footer_privacy: "Politica de confidențialitate",
      terms_title: "Termeni și Condiții",
      terms_body: "1. Programări și confirmări\nProgramările online sunt înregistrate în fusul orar Europe/Chisinau.\n\n2. Reprogramări și anulări\nVă rugăm să ne anunțați telefonic sau pe WhatsApp cât mai devreme dacă doriți modificarea orei.\n\n3. Tarife și igienă\nToate procedurile respectă protocolul complet de sterilizare la autoclav medical.",
      privacy_title: "Politica de Confidențialitate",
      privacy_body: "Colectăm datele de contact exclusiv pentru organizarea programărilor la Kamelia Nail Studio. Datele nu sunt vândute către terți.",
      booking_style_label: "Model / stil dorit (opțional)",
      booking_style_tab_ref: "Galerie / Fără",
      booking_style_tab_upload: "Încarcă poză",
      booking_style_tab_canvas: "Desenează pe mână",
      booking_style_upload_hint: "Alege o poză de inspirație de pe telefon sau PC (optimizată automat).",
      booking_style_upload_btn: "Selectează poză model",
      booking_style_note_label: "Preferințe formă, lungime sau culori",
      booking_style_note_ph: "ex: migdală scurtă, fără sclipici, nuanță caldă",
      booking_style_clear: "Șterge",
      booking_style_src_work: "Din portofoliu",
      booking_style_src_review: "Din recenzie",
      booking_style_src_custom: "Poză proprie",
      booking_style_src_canvas: "Studio Mână",
      nd_title: "Colorează modelul direct pe mână",
      nd_subtitle: "Alege culoarea și atinge oricare unghie pentru a previzualiza stilul dorit.",
      nd_mode_all: "Toate",
      nd_mode_single: "Pe rând",
      nd_shape_label: "Formă",
      nd_finish_label: "Finisaj",
      nd_shape_almond: "Migdală",
      nd_shape_oval: "Oval",
      nd_shape_square: "Pătrat",
      nd_finish_glossy: "Lucios",
      nd_finish_matte: "Mat",
      nd_finish_french: "French",
      nd_finish_ombre: "Ombré",
      nd_finish_aura: "Aura Glow",
      nd_finish_marble: "Marmură",
      nd_finish_sparkle: "Sclipici",
      nd_shape_stiletto: "Stiletto",
      nd_accent_label: "Culoare accent / vârf French",
      nd_skin_label: "Ton piele",
      nd_ring_label: "Inel aur",
      nd_custom_color: "Altă nuanță",
      nd_reset_btn: "Resetează",
      nd_apply_btn: "Aplică modelul desenat",
      nd_applied_badge: "Model aplicat!",
      nd_fingers: "Mare,Arătător,Mijlociu,Inelar,Mic",
      weather_title: "Prognoza Meteo Chișinău · Următoarele 7 zile",
      weather_today: "Astăzi",
      weather_clear: "Senin",
      weather_partly: "Parțial noros",
      weather_cloudy: "Înnorat",
      weather_fog: "Ceață",
      weather_drizzle: "Burniță",
      weather_rain: "Ploaie",
      weather_snow: "Ninsoare",
      weather_storm: "Furtună",
      maint_badge: "În curs de remediere",
      maint_title: "Actualizăm experiența Kamelia Nail Studio",
      maint_default_msg: "Efectuăm în acest moment lucrări tehnice și îmbunătățiri. Vom reveni online foarte curând!",
      maint_eta_label: "Revenire estimată:",
      maint_retry: "Reîncarcă site-ul",
      maint_direct_contact: "Pentru programări urgente ne poți contacta direct",
    },
    ru: {
      page_title_home: "Kamelia Nail Studio — Маникюр, наращивание и педикюр в Кишинёве",
      page_title_review: "Оставить отзыв — Kamelia Nail Studio",
      nav_about: "О нас",
      nav_services: "Услуги",
      nav_gallery: "Портфолио",
      nav_team: "Команда",
      nav_booking: "Запись",
      nav_reviews: "Отзывы",
      nav_contact: "Контакты",
      nav_admin: "Вход для салона",
      cta_book: "Записаться",
      badge_partner: "ПАРТНЁР",
      badge_studio: "Кишинёв · Официальная студия",
      pay_card: "Карта и терминал",
      pay_cash: "Наличные",
      gallery_view_all: "Смотреть все фото",
      about_title: "О нас",
      about_body:
        "Kamelia Nail Studio — студия комбинированного и архитектурного маникюра, моделирования гелем и эстетического педикюра в Кишинёве. Мы обеспечиваем медицинскую стерилизацию в автоклаве, индивидуальные крафт-пакеты и гипоаллергенные материалы.",
      about_more: "Показать больше",
      about_less: "Скрыть",
      sidebar_contacts: "Контакты",
      sidebar_show_phone: "Показать",
      sidebar_hours: "График работы",
      sidebar_request_maps: "Открыть в Google Maps",
      sidebar_leave_review: "Оставить отзыв",
      promo_pill_contest: "АКТИВНЫЙ КОНКУРС",
      promo_pill_offer: "ГОРЯЧАЯ АКЦИЯ",
      promo_ends_in: "До конца",
      promo_days: "Д",
      promo_hours: "Ч",
      promo_mins: "М",
      promo_secs: "С",
      promo_enter_title: "Участие за 10 секунд",
      promo_name_ph: "Ваше имя",
      promo_contact_ph: "Телефон или @instagram",
      promo_submit: "Участвовать",
      promo_submitting: "Отправка...",
      promo_success: "Вы участвуете в конкурсе! Желаем удачи!",
      promo_duplicate: "Этот контакт уже зарегистрирован.",
      promo_error: "Проверьте данные и попробуйте снова.",
      promo_book_offer: "Записаться со скидкой",
      promo_code_label: "Промокод",
      promo_share: "Поделиться",
      promo_copy_link: "Копировать ссылку",
      promo_download: "Скачать фото",
      promo_view_page: "Открыть акцию",
      promo_copied: "Скопировано!",
      services_title: "Услуги",
      services_search_ph: "Поиск услуг...",
      cat_all: "Все услуги",
      cat_manichiura: "Маникюр",
      cat_alungire: "Наращивание",
      cat_pedichiura: "Педикюр",
      cat_design: "Дизайн",
      service_women_tag: "Только для женщин",
      duration_min: "мин",
      currency_mdl: "MDL",
      services_empty: "По выбранному фильтру услуги не найдены.",
      service_book_btn: "Записаться",
      services_show_all: "Показать все услуги",
      services_hide: "Скрыть",
      team_title: "Команда",
      team_owner: "Основатель и Топ-мастер",
      team_staff: "Мастер маникюра",
      gallery_title: "Свежие работы",
      gallery_results_word: "результатов",
      gallery_search_ph: "Фильтр работ...",
      gallery_filter_title: "Фильтры",
      gallery_reset_filter: "Сбросить",
      gallery_load_more: "Загрузить ещё работы",
      gallery_loading: "Загрузка...",
      gallery_empty: "Новые работы скоро появятся здесь.",
      gallery_by: "Мастер",
      booking_title: "Онлайн-запись",
      booking_subtitle: "Выберите мастера и свободное время — подтверждение придёт на ваш email.",
      booking_master_label: "Выберите мастера",
      booking_no_cal: "Календарь мастера настраивается. Используйте телефон в блоке контактов.",
      booking_empty: "Сейчас нет доступных мастеров.",
      reviews_title: "Отзывы",
      reviews_count_label: "отзывов",
      reviews_leave_cta: "Оставить отзыв",
      reviews_empty: "Станьте первой, кто оставит отзыв о Kamelia Nail Studio.",
      reviews_show_all: "Смотреть все отзывы",
      location_map_title: "Мы на карте",
      footer_tagline: "Студия маникюра, наращивания и педикюра в Кишинёве. Удобная и быстрая онлайн-запись.",
      footer_cta_pill: "Записаться онлайн",
      footer_col_salon: "Kamelia Studio",
      footer_col_services: "Категории",
      footer_col_contact: "Информация",
      footer_rights: "Kamelia Nail Studio. Все права защищены.",
      review_back: "Назад",
      review_page_title: "Оставить отзыв",
      review_page_sub: "Ваш отзыв помогает клиенткам с уверенностью выбирать Kamelia Nail Studio.",
      review_rating_label: "Ваша оценка",
      review_name_label: "Ваше имя",
      review_name_ph: "напр.: Мария Русу",
      review_master_label: "Мастер (необязательно)",
      review_master_any: "Любой мастер / Студия",
      review_comment_label: "Ваш отзыв",
      review_comment_ph: "Расскажите о качестве маникюра, стойкости и атмосфере...",
      review_photo_label: "Фото работы (необязательно, до 2 МБ WebP)",
      review_photo_pick: "Выбрать фото",
      review_submit_btn: "Отправить отзыв",
      review_sending_btn: "Оптимизация и отправка...",
      review_success_msg: "Спасибо! Отзыв отправлен на модерацию.",
      review_err_msg: "Не удалось отправить отзыв. Проверьте поля и попробуйте ещё раз.",
      nav_home: "Главная",
      nav_salon_login: "Салон",
      hero_eyebrow: "Кишинёв · Luxury-студия маникюра и педикюра",
      hero_headline: "Безупречная элегантность в каждой детали",
      hero_subtext: "Тонкая архитектура ногтей, комбинированный маникюр и SMART-педикюр в спокойной атмосфере с медицинской стерилизацией в автоклаве.",
      hero_cta_services: "Смотреть услуги",
      hero_certified_pill: "Автоклав класса B · Крафт-пакеты",
      hero_rating_verified: "подтверждённый рейтинг",
      about_eyebrow: "История и стандарты Kamelia",
      about_headline: "Студия, созданная вокруг эстетики, гигиены и уюта",
      about_story_2: "Каждый визит в Kamelia Nail Studio — это спокойный ритуал ухода без спешки: подбор архитектуры под тип ногтей, благородные европейские оттенки и ювелирная точность.",
      adv_1_title: "Медицинская стерилизация",
      adv_1_desc: "Каждый набор инструментов проходит ультразвуковую очистку, дезинфекцию и стерилизацию в автоклаве при 134 °C в крафт-пакете.",
      adv_2_title: "Гипоаллергенные материалы",
      adv_2_desc: "Сертифицированные европейские базы и гели для здоровья ногтей и стойкого глянца 3–4 недели.",
      adv_3_title: "Чистая эстетика и пунктуальность",
      adv_3_desc: "Мы ценим ваше время: точная запись без ожидания и безупречное покрытие под кутикулу.",
      steril_title: "Протокол в 3 этапа · Гарантия безопасности",
      steril_step1: "01. Дезинфекция и УЗ-ванна",
      steril_step2: "02. Сушка и крафт-пакет",
      steril_step3: "03. Автоклав 134 °C при вас",
      studio_gallery_title: "Детали и атмосфера студии",
      services_eyebrow: "Меню процедур",
      services_subtitle: "Каждая процедура включает бережную подготовку, выравнивание архитектуры и финальный уход.",
      gallery_eyebrow: "Избранное портфолио",
      gallery_book_similar: "Записаться на такой стиль",
      team_eyebrow: "Мастера студии",
      team_subtitle: "Выберите мастера по душе — каждый работает по единым высоким стандартам качества Kamelia.",
      team_exp_suffix: "лет опыта",
      team_services_label: "Услуги и специализация",
      team_works_label: "опубликованных работ",
      team_book_with: "Записаться",
      booking_eyebrow: "Онлайн-запись",
      booking_step_1: "1. Услуга",
      booking_step_2: "2. Мастер",
      booking_step_3: "3. Дата, время и контакты",
      booking_step1_hint: "Выберите желаемую процедуру или сразу перейдите к выбору мастера.",
      booking_selected_service: "Выбранная услуга",
      booking_selected_master: "Мастер",
      booking_general_consultation: "Маникюр / Консультация в студии",
      booking_next_step: "Перейти к выбору времени",
      booking_change: "Изменить",
      booking_step3_note: "Выберите удобный день и время, введите свои данные и подтвердите запись в календаре ниже.",
      reviews_eyebrow: "Реальные отзывы",
      reviews_based_on: "На основе",
      contact_eyebrow: "Ждём вас в центре Кишинёва",
      contact_title: "Контакты и расположение",
      contact_call_now: "Позвонить",
      contact_navigate: "Проложить маршрут",
      contact_social: "Социальные сети",
      contact_address_label: "Адрес студии",
      mobile_quick_call: "Звонок",
      any_specialist: "Любой свободный мастер",
      any_specialist_desc: "Мы автоматически подберём свободного мастера на выбранное время.",
      step_date: "3. Дата",
      step_time: "4. Время",
      step_details: "5. Контакты",
      booking_choose_service: "Выберите услугу",
      booking_choose_specialist: "Выберите мастера",
      booking_choose_date: "Выберите дату (время Кишинёва)",
      booking_choose_time: "Свободное время",
      booking_chisinau_tz_note: "Часовой пояс: Europe/Chisinau (автоперевод летнее/зимнее время).",
      booking_loading_slots: "Проверяем свободные слоты...",
      booking_no_slots: "На этот день свободных окон нет. Выберите другую дату в календаре.",
      booking_closed_day: "Выходной день или мастер недоступен в эту дату.",
      booking_name_label: "Ваше имя *",
      booking_name_ph: "напр: Елена Морару",
      booking_phone_label: "Телефон *",
      booking_phone_ph: "напр: +373 60 000 000",
      booking_email_label: "Email (необязательно, для подтверждения)",
      booking_email_ph: "elena@example.md",
      booking_notes_label: "Пожелания к визиту (необязательно)",
      booking_notes_ph: "напр: форма миндаль, нежный френч",
      booking_confirm_btn: "Подтвердить запись",
      booking_submitting: "Сохраняем запись...",
      booking_success_title: "Запись успешно оформлена!",
      booking_success_sub: "Детали вашей записи по времени Europe/Chisinau:",
      booking_conflict_err: "Это время только что заняли. Мы обновили доступные слоты — выберите другой интервал.",
      booking_another_btn: "Оформить ещё одну запись",
      booking_assigned_specialist: "Назначенный мастер",
      booking_cal_fallback: "Или откройте внешнюю запись Cal.com",
      service_details: "Подробнее",
      service_specialists: "Мастера",
      no_reviews_yet: "Опубликованных отзывов пока нет.",
      whatsapp_btn: "Написать в WhatsApp",
      faq_eyebrow: "Частые вопросы",
      faq_title: "Полезная информация перед визитом",
      faq_subtitle: "Ответы на частые вопросы о записи, адресе и процедурах Kamelia Nail Studio.",
      footer_terms: "Условия использования",
      footer_privacy: "Политика конфиденциальности",
      terms_title: "Условия использования",
      terms_body: "1. Онлайн-запись ведётся по времени Кишинёва (Europe/Chisinau).\n\n2. При изменении планов просим заранее сообщить по телефону или в WhatsApp.\n\n3. Все инструменты стерилизуются в медицинском автоклаве класса B.",
      privacy_title: "Политика конфиденциальности",
      privacy_body: "Мы используем указанные контактные данные исключительно для записи в студию Kamelia Nail Studio и не передаём их третьим лицам.",
      booking_style_label: "Желаемый дизайн / стиль (необязательно)",
      booking_style_tab_ref: "Из галереи",
      booking_style_tab_upload: "Загрузить фото",
      booking_style_tab_canvas: "Нарисовать на руке",
      booking_style_upload_hint: "Выберите фото примера с телефона или ПК (сжатие автоматически).",
      booking_style_upload_btn: "Выбрать фото дизайна",
      booking_style_note_label: "Пожелания по форме, длине или цвету",
      booking_style_note_ph: "напр: короткий миндаль, без блёсток, тёплый оттенок",
      booking_style_clear: "Удалить",
      booking_style_src_work: "Из портфолио",
      booking_style_src_review: "Из отзыва",
      booking_style_src_custom: "Своё фото",
      booking_style_src_canvas: "Дизайн на руке",
      nd_title: "Раскрасьте дизайн прямо на руке",
      nd_subtitle: "Выберите оттенок и нажмите на ногти, чтобы создать желаемый стиль.",
      nd_mode_all: "Все",
      nd_mode_single: "По одному",
      nd_shape_label: "Форма",
      nd_finish_label: "Покрытие",
      nd_shape_almond: "Миндаль",
      nd_shape_oval: "Овал",
      nd_shape_square: "Квадрат",
      nd_finish_glossy: "Глянец",
      nd_finish_matte: "Матовый",
      nd_finish_french: "Френч",
      nd_finish_ombre: "Омбре",
      nd_finish_aura: "Аура Glow",
      nd_finish_marble: "Мрамор",
      nd_finish_sparkle: "Блёстки",
      nd_shape_stiletto: "Стилет",
      nd_accent_label: "Цвет акцента / кончик френча",
      nd_skin_label: "Оттенок кожи",
      nd_ring_label: "Кольцо",
      nd_custom_color: "Свой цвет",
      nd_reset_btn: "Сброс",
      nd_apply_btn: "Применить дизайн к записи",
      nd_applied_badge: "Дизайн применён!",
      nd_fingers: "Большой,Указат.,Средний,Безым.,Мизинец",
      weather_title: "Погода в Кишинёве · На 7 дней",
      weather_today: "Сегодня",
      weather_clear: "Ясно",
      weather_partly: "Малооблачно",
      weather_cloudy: "Облачно",
      weather_fog: "Туман",
      weather_drizzle: "Морось",
      weather_rain: "Дождь",
      weather_snow: "Снег",
      weather_storm: "Гроза",
      maint_badge: "Технические работы",
      maint_title: "Обновляем сайт Kamelia Nail Studio",
      maint_default_msg: "В данный момент проводятся технические работы. Мы вернёмся онлайн в ближайшее время!",
      maint_eta_label: "Ориентировочное возвращение:",
      maint_retry: "Обновить страницу",
      maint_direct_contact: "Для срочной записи свяжитесь с нами напрямую",
    },
    en: {
      page_title_home: "Kamelia Nail Studio — Manicure, Extensions & Pedicure in Chișinău",
      page_title_review: "Leave a Review — Kamelia Nail Studio",
      nav_about: "About",
      nav_services: "Services",
      nav_gallery: "Portfolio",
      nav_team: "Team",
      nav_booking: "Booking",
      nav_reviews: "Reviews",
      nav_contact: "Contacts",
      nav_admin: "Salon login",
      cta_book: "Book Now",
      badge_partner: "PARTNER",
      badge_studio: "Chișinău · Official Studio",
      pay_card: "Card & terminal",
      pay_cash: "Cash accepted",
      gallery_view_all: "View all photos",
      about_title: "About us",
      about_body:
        "Kamelia Nail Studio specializes in architectural manicure, structured gel extensions, and aesthetic pedicure in Chișinău. We use medical autoclave sterilization, sealed instrument pouches for every guest, and hypoallergenic materials.",
      about_more: "Show more",
      about_less: "Show less",
      sidebar_contacts: "Contacts",
      sidebar_show_phone: "Show",
      sidebar_hours: "Working hours",
      sidebar_request_maps: "Open in Google Maps",
      sidebar_leave_review: "Leave a review",
      promo_pill_contest: "ACTIVE GIVEAWAY",
      promo_pill_offer: "HOT OFFER",
      promo_ends_in: "Ends in",
      promo_days: "D",
      promo_hours: "H",
      promo_mins: "M",
      promo_secs: "S",
      promo_enter_title: "Enter in 10 seconds",
      promo_name_ph: "Your name",
      promo_contact_ph: "Phone or @instagram",
      promo_submit: "Enter now",
      promo_submitting: "Submitting...",
      promo_success: "You're entered in the giveaway! Good luck!",
      promo_duplicate: "This contact is already entered.",
      promo_error: "Please check your details and try again.",
      promo_book_offer: "Book with discount",
      promo_code_label: "Promo code",
      promo_share: "Share",
      promo_copy_link: "Copy link",
      promo_download: "Download photo",
      promo_view_page: "Open offer",
      promo_copied: "Copied!",
      services_title: "Services",
      services_search_ph: "Search services...",
      cat_all: "All services",
      cat_manichiura: "Manicure",
      cat_alungire: "Extensions",
      cat_pedichiura: "Pedicure",
      cat_design: "Nail Art",
      service_women_tag: "Women only",
      duration_min: "min",
      currency_mdl: "MDL",
      services_empty: "No services match your current filter.",
      service_book_btn: "Book now",
      services_show_all: "View all services",
      services_hide: "Hide",
      team_title: "Team",
      team_owner: "Founder & Top Artist",
      team_staff: "Nail Specialist",
      gallery_title: "Recent works",
      gallery_results_word: "results",
      gallery_search_ph: "Filter works...",
      gallery_filter_title: "Filters",
      gallery_reset_filter: "Reset",
      gallery_load_more: "Load more works",
      gallery_loading: "Loading...",
      gallery_empty: "Fresh studio work will appear here shortly.",
      gallery_by: "Artist",
      booking_title: "Online booking",
      booking_subtitle: "Choose your artist and preferred time slot — confirmation arrives straight to your inbox.",
      booking_master_label: "Select specialist",
      booking_no_cal: "This specialist's calendar is being set up. Please use the studio phone in the contact card.",
      booking_empty: "No specialists are currently available.",
      reviews_title: "Reviews",
      reviews_count_label: "reviews",
      reviews_leave_cta: "Leave a review",
      reviews_empty: "Be the first to review Kamelia Nail Studio.",
      reviews_show_all: "View all reviews",
      location_map_title: "Studio location map",
      footer_tagline: "Specialized nail studio for manicure, extensions, and pedicure in Chișinău. Simple & fast online booking.",
      footer_cta_pill: "Book online",
      footer_col_salon: "Kamelia Studio",
      footer_col_services: "Categories",
      footer_col_contact: "Information",
      footer_rights: "Kamelia Nail Studio. All rights reserved.",
      review_back: "Go back",
      review_page_title: "Leave a review",
      review_page_sub: "Your feedback helps new guests choose Kamelia Nail Studio with confidence.",
      review_rating_label: "Your rating",
      review_name_label: "Your name",
      review_name_ph: "e.g., Maria Rusu",
      review_master_label: "Specialist (optional)",
      review_master_any: "Any specialist / Studio",
      review_comment_label: "Your review",
      review_comment_ph: "Share how the manicure, longevity, and atmosphere felt...",
      review_photo_label: "Nail photo (optional, max 2 MB WebP)",
      review_photo_pick: "Choose photo",
      review_submit_btn: "Submit review",
      review_sending_btn: "Optimizing & sending...",
      review_success_msg: "Thank you! Your review has been sent for moderation.",
      review_err_msg: "Could not submit review. Please check fields and try again.",
      nav_home: "Home",
      nav_salon_login: "Studio",
      hero_eyebrow: "Chișinău · Luxury Manicure & Pedicure Studio",
      hero_headline: "Impeccable elegance in every detail",
      hero_subtext: "Refined nail architecture, combined manicure, and SMART pedicure in a serene setting with medical autoclave sterilization.",
      hero_cta_services: "Explore services",
      hero_certified_pill: "Class B Autoclave · Sealed pouches",
      hero_rating_verified: "verified rating",
      about_eyebrow: "Kamelia Story & Standards",
      about_headline: "A studio crafted around poise, hygiene, and calm",
      about_story_2: "Every visit to Kamelia Nail Studio is an unhurried self-care ritual: tailored nail architecture, curated European palettes, and meticulous finishing.",
      adv_1_title: "Medical sterilization",
      adv_1_desc: "Each tool set passes ultrasonic bathing, disinfection, and 134 °C autoclave sterilization in individual sealed pouches.",
      adv_2_title: "Hypoallergenic formulas",
      adv_2_desc: "Certified European bases and gels selected for natural nail health and lasting 3–4 week brilliance.",
      adv_3_title: "Clean craft & punctuality",
      adv_3_desc: "We respect your schedule: zero overbooking, attentive one-on-one care, and clean under-cuticle lines.",
      steril_title: "3-Step Protocol · Guaranteed Hygiene",
      steril_step1: "01. Ultrasonic Disinfection",
      steril_step2: "02. Kraft Pouch Sealing",
      steril_step3: "03. 134 °C Autoclave",
      studio_gallery_title: "Atmosphere & studio details",
      services_eyebrow: "Treatment Menu",
      services_subtitle: "Every procedure includes gentle prep, bespoke architecture, and nourishing finishing care.",
      gallery_eyebrow: "Selected Portfolio",
      gallery_book_similar: "Book a similar style",
      team_eyebrow: "Specialists",
      team_subtitle: "Choose the artist aligned with your style — each maintains the exact Kamelia quality standard.",
      team_exp_suffix: "years experience",
      team_services_label: "Offered treatments",
      team_works_label: "published works",
      team_book_with: "Book now",
      booking_eyebrow: "Online Concierge",
      booking_step_1: "1. Service",
      booking_step_2: "2. Specialist",
      booking_step_3: "3. Date, time & details",
      booking_step1_hint: "Select your desired service or continue straight to selecting your specialist.",
      booking_selected_service: "Selected service",
      booking_selected_master: "Specialist",
      booking_general_consultation: "Manicure / In-studio consultation",
      booking_next_step: "Choose date & time",
      booking_change: "Change",
      booking_step3_note: "Choose your preferred date and slot, fill in your contact details, and confirm below.",
      reviews_eyebrow: "Verified Impressions",
      reviews_based_on: "Based on",
      contact_eyebrow: "Visit Us in Central Chișinău",
      contact_title: "Contact & Location",
      contact_call_now: "Call now",
      contact_navigate: "Get directions",
      contact_social: "Social channels",
      contact_address_label: "Studio address",
      mobile_quick_call: "Call",
      any_specialist: "Any available specialist",
      any_specialist_desc: "We automatically assign an available specialist at your chosen time.",
      step_date: "3. Date",
      step_time: "4. Time",
      step_details: "5. Details",
      booking_choose_service: "Select treatment",
      booking_choose_specialist: "Select specialist",
      booking_choose_date: "Choose date (Chișinău time)",
      booking_choose_time: "Available times",
      booking_chisinau_tz_note: "Time zone: Europe/Chisinau (automatic daylight saving time).",
      booking_loading_slots: "Checking available time slots...",
      booking_no_slots: "No open intervals remain on this day. Please choose another date.",
      booking_closed_day: "Studio closed or specialist unavailable on this date.",
      booking_name_label: "Full name *",
      booking_name_ph: "e.g. Elena Moraru",
      booking_phone_label: "Phone *",
      booking_phone_ph: "e.g. +373 60 000 000",
      booking_email_label: "Email (optional, for confirmation)",
      booking_email_ph: "elena@example.com",
      booking_notes_label: "Preferences / notes (optional)",
      booking_notes_ph: "e.g. almond shape, subtle French",
      booking_confirm_btn: "Confirm booking",
      booking_submitting: "Booking your appointment...",
      booking_success_title: "Appointment registered!",
      booking_success_sub: "Your booking details in Europe/Chisinau local time:",
      booking_conflict_err: "This slot was just reserved. We refreshed available times — please select another slot.",
      booking_another_btn: "Book another appointment",
      booking_assigned_specialist: "Assigned specialist",
      booking_cal_fallback: "Or book via external Cal.com link",
      service_details: "Service details",
      service_specialists: "Specialists",
      no_reviews_yet: "No published reviews yet.",
      whatsapp_btn: "Message on WhatsApp",
      faq_eyebrow: "Frequently Asked",
      faq_title: "Everything to know before your visit",
      faq_subtitle: "Clear answers regarding booking, location, and treatments at Kamelia Nail Studio.",
      footer_terms: "Terms & Conditions",
      footer_privacy: "Privacy Policy",
      terms_title: "Terms & Conditions",
      terms_body: "1. Online bookings operate in Europe/Chisinau time.\n\n2. Please inform us by phone or WhatsApp ahead of time if you need to reschedule.\n\n3. All treatments follow strict medical Class B autoclave sterilization.",
      privacy_title: "Privacy Policy",
      privacy_body: "We collect contact information strictly to manage appointments at Kamelia Nail Studio and never sell guest data to third parties.",
      booking_style_label: "Desired nail design / style (optional)",
      booking_style_tab_ref: "Gallery / None",
      booking_style_tab_upload: "Upload photo",
      booking_style_tab_canvas: "Paint on hand",
      booking_style_upload_hint: "Pick a reference photo from your phone or PC (auto-optimized).",
      booking_style_upload_btn: "Select design photo",
      booking_style_note_label: "Shape, length or color preferences",
      booking_style_note_ph: "e.g. short almond, no glitter, warm shade",
      booking_style_clear: "Remove",
      booking_style_src_work: "From portfolio",
      booking_style_src_review: "From review",
      booking_style_src_custom: "Custom photo",
      booking_style_src_canvas: "Hand Studio",
      nd_title: "Paint your nail design on the hand",
      nd_subtitle: "Choose a shade and tap any nail to preview your custom style.",
      nd_mode_all: "All",
      nd_mode_single: "Single",
      nd_shape_label: "Shape",
      nd_finish_label: "Finish",
      nd_shape_almond: "Almond",
      nd_shape_oval: "Oval",
      nd_shape_square: "Square",
      nd_finish_glossy: "Glossy",
      nd_finish_matte: "Matte",
      nd_finish_french: "French",
      nd_finish_ombre: "Ombré",
      nd_finish_aura: "Aura Glow",
      nd_finish_marble: "Marble",
      nd_finish_sparkle: "Sparkle",
      nd_shape_stiletto: "Stiletto",
      nd_accent_label: "Accent / French tip color",
      nd_skin_label: "Skin tone",
      nd_ring_label: "Gold ring",
      nd_custom_color: "Custom shade",
      nd_reset_btn: "Reset",
      nd_apply_btn: "Apply design to booking",
      nd_applied_badge: "Design applied!",
      nd_fingers: "Thumb,Index,Middle,Ring,Pinky",
      weather_title: "Chișinău 7-Day Weather Forecast",
      weather_today: "Today",
      weather_clear: "Clear",
      weather_partly: "Partly cloudy",
      weather_cloudy: "Cloudy",
      weather_fog: "Fog",
      weather_drizzle: "Drizzle",
      weather_rain: "Rain",
      weather_snow: "Snow",
      weather_storm: "Thunderstorm",
      maint_badge: "Site Maintenance",
      maint_title: "Updating Kamelia Nail Studio",
      maint_default_msg: "We are currently performing scheduled maintenance and improvements. We will be back online very shortly!",
      maint_eta_label: "Estimated return:",
      maint_retry: "Reload website",
      maint_direct_contact: "For urgent appointments reach us directly",
    },
  };

  var INLINE_FLAGS = {
    ro: '<svg viewBox="0 0 24 24" class="w-full h-full block" aria-hidden="true"><rect width="8" height="24" x="0" y="0" fill="#002B7F"/><rect width="8" height="24" x="8" y="0" fill="#FCD116"/><rect width="8" height="24" x="16" y="0" fill="#CE1126"/></svg>',
    ru: '<svg viewBox="0 0 24 24" class="w-full h-full block" aria-hidden="true"><rect width="24" height="8" x="0" y="0" fill="#FFFFFF"/><rect width="24" height="8" x="0" y="8" fill="#0039A6"/><rect width="24" height="8" x="0" y="16" fill="#D52B1E"/></svg>',
    en: '<svg viewBox="0 0 24 24" class="w-full h-full block" aria-hidden="true"><rect width="24" height="24" fill="#012169"/><path d="M0 0L24 24M24 0L0 24" stroke="#FFFFFF" stroke-width="4.2"/><path d="M0 0L24 24M24 0L0 24" stroke="#C8102E" stroke-width="2.1"/><path d="M12 0V24M0 12H24" stroke="#FFFFFF" stroke-width="6"/><path d="M12 0V24M0 12H24" stroke="#C8102E" stroke-width="3.6"/></svg>',
  };

  var LANG_COLORS = {
    ro: "#fc7171",
    ru: "#3a87bc",
    en: "#ffc140",
  };

  function normalize(lang) {
    var l = String(lang || "").trim().toLowerCase().slice(0, 2);
    return SUPPORTED.indexOf(l) !== -1 ? l : "ro";
  }

  function getLang() {
    try {
      return normalize(window.localStorage.getItem(STORAGE_KEY) || document.documentElement.lang || "ro");
    } catch (_) {
      return normalize(document.documentElement.lang || "ro");
    }
  }

  function t(key, langOverride) {
    var lang = normalize(langOverride || getLang());
    return (DICT[lang] && DICT[lang][key]) || DICT.ro[key] || key;
  }

  function pick(record, fieldPrefix, fallback) {
    if (!record) return fallback || "";
    var lang = getLang();
    var primary = record[fieldPrefix + "_" + lang];
    if (primary !== undefined && primary !== null && String(primary).trim() !== "") {
      return String(primary);
    }
    var roVal = record[fieldPrefix + "_ro"];
    if (roVal !== undefined && roVal !== null && String(roVal).trim() !== "") {
      return String(roVal);
    }
    return fallback || "";
  }

  function applyDom(lang) {
    var active = normalize(lang);
    document.documentElement.lang = active;

    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var key = el.getAttribute("data-i18n");
      if (key && ((DICT[active] && DICT[active][key]) || DICT.ro[key])) {
        el.textContent = t(key, active);
      }
    });

    document.querySelectorAll("[data-i18n-placeholder]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-placeholder");
      if (key) el.setAttribute("placeholder", t(key, active));
    });

    var titleKey = document.body ? document.body.getAttribute("data-i18n-title") : "";
    if (titleKey) {
      document.title = t(titleKey, active);
    }

    document.querySelectorAll("[data-lang-code]").forEach(function (el) {
      el.textContent = active.toUpperCase();
    });

    document.querySelectorAll("[data-lang-flag]").forEach(function (el) {
      el.innerHTML = (window.KameliaUtils && window.KameliaUtils.getFlagSvg) ? window.KameliaUtils.getFlagSvg(active) : (INLINE_FLAGS[active] || INLINE_FLAGS.ro);
    });

    document.querySelectorAll("[data-flag-icon]").forEach(function (el) {
      var code = el.getAttribute("data-flag-icon") || "ro";
      el.innerHTML = (window.KameliaUtils && window.KameliaUtils.getFlagSvg) ? window.KameliaUtils.getFlagSvg(code) : (INLINE_FLAGS[code] || INLINE_FLAGS.ro);
    });

    document.querySelectorAll("[data-lang-pill]").forEach(function (el) {
      el.style.backgroundColor = LANG_COLORS[active] || LANG_COLORS.ro;
    });

    document.querySelectorAll("[data-lang-option]").forEach(function (btn) {
      var opt = btn.getAttribute("data-lang-option");
      var isCurrent = opt === active;
      btn.setAttribute("aria-selected", isCurrent ? "true" : "false");
      btn.classList.toggle("bg-[#F7F4EE]", isCurrent);
      btn.classList.toggle("font-semibold", isCurrent);
      btn.classList.toggle("text-[#244B3B]", isCurrent);
    });
  }

  function setLang(lang) {
    var next = normalize(lang);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch (_) {}
    applyDom(next);
    window.dispatchEvent(new CustomEvent("kamelia:langchange", { detail: { lang: next } }));
    return next;
  }

  function initSwitcher() {
    var urlLang = new URLSearchParams(window.location.search).get("lang");
    var initial = urlLang ? normalize(urlLang) : getLang();
    try {
      if (urlLang) window.localStorage.setItem(STORAGE_KEY, initial);
    } catch (_) {}
    applyDom(initial);

    document.querySelectorAll("[data-lang-trigger]").forEach(function (trigger) {
      var menuId = trigger.getAttribute("data-lang-trigger");
      var menu = menuId ? document.getElementById(menuId) : null;
      if (!menu) return;

      trigger.addEventListener("click", function (ev) {
        ev.stopPropagation();
        var hidden = menu.classList.contains("hidden");
        menu.classList.toggle("hidden", !hidden);
        trigger.setAttribute("aria-expanded", hidden ? "true" : "false");
      });

      document.addEventListener("click", function (ev) {
        if (!menu.contains(ev.target) && !trigger.contains(ev.target)) {
          menu.classList.add("hidden");
          trigger.setAttribute("aria-expanded", "false");
        }
      });
    });

    document.querySelectorAll("[data-lang-option]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var chosen = btn.getAttribute("data-lang-option");
        setLang(chosen);
        var menu = btn.closest("[role='listbox']");
        if (menu) menu.classList.add("hidden");
      });
    });

    return initial;
  }

  var DYNAMIC_FAQS = [];

  function loadDynamicTranslations() {
    if (!window.fetch) return Promise.resolve();
    return window
      .fetch("/api/translations", { credentials: "same-origin" })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (json) {
        if (!json || !json.ok) return;
        var payload = json.data || json;
        var ov = payload.overrides || {};
        SUPPORTED.forEach(function (l) {
          if (ov[l] && typeof ov[l] === "object") {
            Object.keys(ov[l]).forEach(function (k) {
              if (ov[l][k]) DICT[l][k] = String(ov[l][k]);
            });
          }
        });
        if (Array.isArray(payload.faqs)) {
          DYNAMIC_FAQS = payload.faqs;
        }
        applyDom(getLang());
        window.dispatchEvent(new CustomEvent("kamelia:translationsloaded", { detail: { faqs: DYNAMIC_FAQS } }));
      })
      .catch(function () {});
  }

  function getFaqs(langOverride) {
    var active = normalize(langOverride || getLang());
    return DYNAMIC_FAQS.map(function (row) {
      var raw = String(row[active] || row.ro || "").trim();
      if (!raw) return null;
      var parts = raw.split("::");
      if (parts.length >= 2) {
        return {
          key: row.key,
          q: parts[0].trim(),
          a: parts.slice(1).join("::").trim(),
        };
      }
      return { key: row.key, q: raw, a: "" };
    }).filter(Boolean);
  }

  window.KameliaI18n = {
    SUPPORTED: SUPPORTED,
    getLang: getLang,
    setLang: setLang,
    applyDom: applyDom,
    t: t,
    pick: pick,
    initSwitcher: initSwitcher,
    loadDynamicTranslations: loadDynamicTranslations,
    getFaqs: getFaqs,
  };
})(window);
