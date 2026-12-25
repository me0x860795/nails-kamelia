let worksColChecked = false;
let promoColsChecked = false;
let pagesSeeded = false;

export async function ensureWorksActiveColumn(db) {
  if (worksColChecked || !db) return;
  try {
    await db.prepare("SELECT is_active FROM works LIMIT 1").first();
    worksColChecked = true;
  } catch {
    try {
      await db.prepare("ALTER TABLE works ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1").run();
      worksColChecked = true;
    } catch {
      worksColChecked = true;
    }
  }
}

export async function ensurePromoPriceColumns(db) {
  if (promoColsChecked || !db) return;
  try {
    await db.prepare("SELECT original_price_mdl, promo_price_mdl FROM promotions LIMIT 1").first();
    promoColsChecked = true;
  } catch {
    try {
      await db.prepare("ALTER TABLE promotions ADD COLUMN original_price_mdl INTEGER NOT NULL DEFAULT 0").run();
    } catch {}
    try {
      await db.prepare("ALTER TABLE promotions ADD COLUMN promo_price_mdl INTEGER NOT NULL DEFAULT 0").run();
    } catch {}
    promoColsChecked = true;
  }
}

const DEFAULT_PAGE_TRANSLATIONS = [
  [
    "about_title",
    "page",
    "Despre Kamelia Nail Studio",
    "О студии Kamelia Nail Studio",
    "About Kamelia Nail Studio",
  ],
  [
    "about_body",
    "page",
    "Kamelia Nail Studio este un atelier dedicat manichiurii arhitecturale, alungirii cu gel și pedichiurii estetice în inima Chișinăului. Lucrăm exclusiv cu instrumente sterilizate la autoclav medical clasa B, materiale certificate europene și o atenție desăvârșită pentru sănătatea și eleganța unghiilor tale.",
    "Kamelia Nail Studio — студия архитектурного маникюра, моделирования гелем и эстетического педикюра в центре Кишинёва. Мы работаем по строгим европейским стандартам стерилизации в медицинском автоклаве класса B с заботой о здоровье и красоте ваших ногтей.",
    "Kamelia Nail Studio is a boutique nail studio dedicated to architectural manicure, structured gel extensions, and aesthetic pedicure in central Chișinău. We follow medical-grade Class B autoclave sterilization and European hygiene standards for lasting beauty and nail health.",
  ],
  [
    "terms_title",
    "page",
    "Termeni și Condiții",
    "Условия использования",
    "Terms & Conditions",
  ],
  [
    "terms_body",
    "page",
    "1. Programări și confirmări\nProgramările online sunt înregistrate în fusul orar Europe/Chisinau. Studioul confirmă disponibilitatea finală și vă notifică conform datelor furnizate.\n\n2. Reprogramări și anulări\nDacă planurile se schimbă, vă rugăm să ne anunțați telefonic sau pe WhatsApp cât mai curând posibil pentru a elibera intervalul către alte cliente.\n\n3. Tarife și durată\nPrețurile și duratele afișate pe site reflectă meniul activ al studioului și sunt actualizate direct de administrator.\n\n4. Igienă și siguranță\nToate procedurile respectă protocolul de sterilizare în pachete sigilate individuale, deschise în prezența clientei.",
    "1. Онлайн-запись и подтверждение\nЗапись на сайте ведётся по местному времени Кишинёва (Europe/Chisinau). Студия подтверждает визит по указанным контактным данным.\n\n2. Перенос и отмена записи\nПри изменении планов просим заранее сообщить нам по телефону или в WhatsApp, чтобы освободить время для других гостей.\n\n3. Цены и длительность\nАктуальная стоимость и длительность процедур указаны в разделе Услуги и обновляются администрацией студии.\n\n4. Гигиена и безопасность\nВсе инструменты проходят многоэтапную стерилизацию и хранятся в индивидуальных крафт-пакетах, вскрываемых при госте.",
    "1. Appointments & Confirmation\nOnline bookings operate in Europe/Chisinau local time. Final confirmation is managed by Kamelia Nail Studio using the contact details provided.\n\n2. Rescheduling & Cancellations\nIf your plans change, please contact us by phone or WhatsApp as early as possible so another guest can take the time slot.\n\n3. Pricing & Duration\nListed prices and treatment durations reflect the active studio menu and are updated directly by studio management.\n\n4. Hygiene & Safety\nAll tools undergo medical-grade multi-stage sterilization and remain in sealed individual pouches opened in front of each guest.",
  ],
  [
    "privacy_title",
    "page",
    "Politica de Confidențialitate",
    "Политика конфиденциальности",
    "Privacy Policy",
  ],
  [
    "privacy_body",
    "page",
    "1. Date colectate la programare\nPentru efectuarea programărilor online solicităm numele, numărul de telefon și, opțional, adresa de email exclusiv pentru organizarea și confirmarea vizitei la salon.\n\n2. Recenzii publice\nRecenziile sunt publicate doar după aprobarea administratorului. Studioul poate afișa numele clientei abreviat (ex. prenume + inițială) conform setării de confidențialitate active.\n\n3. Păstrarea și protecția datelor\nDatele nu sunt vândute sau transmise către terți în scopuri publicitare. Accesul administrativ la evidența programărilor aparține exclusiv proprietarului studioului.\n\n4. Drepturile tale\nPoți solicita oricând actualizarea sau ștergerea datelor de contact printr-un mesaj către datele din secțiunea Contact.",
    "1. Данные при записи\nПри оформлении онлайн-записи мы собираем имя, номер телефона и (по желанию) email исключительно для организации и подтверждения вашего визита.\n\n2. Публичные отзывы\nОтзывы публикуются только после модерации администратором. Имя может отображаться в сокращённом формате (имя и инициал фамилии) согласно настройкам приватности.\n\n3. Хранение и защита данных\nВаши данные не передаются третьим лицам в рекламных целях. Доступ к базе записей имеет только владелец студии.\n\n4. Ваши права\nВы можете в любой момент запросить обновление или удаление своих контактных данных через раздел Контакты.",
    "1. Data Collected for Bookings\nWhen booking online, we collect your name, phone number, and optional email solely to schedule and confirm your studio appointment.\n\n2. Public Reviews\nSubmitted reviews are published only after owner moderation. Display names may be shortened to first name and last initial based on studio privacy settings.\n\n3. Data Protection\nGuest details are never sold or shared with third-party marketers. Administrative access is strictly restricted to the studio owner.\n\n4. Your Rights\nYou may request correction or deletion of your contact information at any time via our Contact details.",
  ],
];

export async function ensureDefaultPagesSeeded(db) {
  if (pagesSeeded || !db) return;
  try {
    const stmts = DEFAULT_PAGE_TRANSLATIONS.map(([key, cat, ro, ru, en]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO translations (key, category, ro, ru, en)
           VALUES (?1, ?2, ?3, ?4, ?5)`
        )
        .bind(key, cat, ro, ru, en)
    );
    await db.batch(stmts);
    pagesSeeded = true;
  } catch {
    pagesSeeded = true;
  }
}
