# Kamelia Nails (`nails.kamelia.md`)

Platformă web completă pentru programări la manichiură, portofoliu foto optimizat în WebP, concursuri/oferte distribuibile cu Open Graph și administrare multi-meșter cu dublă confirmare pe Telegram, găzduită pe **Cloudflare Pages + Functions + D1 + R2**.

---

## Structura proiectului

```text
nails-kamelia/
├── wrangler.toml                  # Configurare Cloudflare Pages, D1, R2 și [vars]
├── schema.sql                     # 8 tabele relaționale, indecși keyset și date inițiale
├── README.md                      # Ghid complet de instalare și deploy
├── public/                        # Frontend static (HTML + Tailwind CSS + Vanilla JS)
│   ├── _headers                   # Headere de securitate HTTP & politici CSP pentru Cal.com
│   ├── index.html                 # Site public (RO / RU / EN)
│   ├── recenzie.html              # Formular public recenzii cu poză WebP și Turnstile
│   ├── admin/
│   │   └── index.html             # Panou admin (6 tab-uri, protejat prin Zero Trust)
│   └── assets/
│       ├── i18n.js                # Dicționar complet RO / RU / EN (o singură limbă afișată)
│       ├── utils.js               # Compresie client WebP (max 1400px), API helper, XSS escape
│       ├── brand-mark.svg
│       ├── favicon.svg
│       └── hero-manicure.svg
└── functions/                     # Cloudflare Pages Functions (Backend API & SSR)
    ├── oferta/
    │   └── [slug].js              # SSR pagină promo/concurs cu meta tag-uri Open Graph
    └── api/
        ├── settings.js            # GET/PUT setări salon (whitelist 11 chei)
        ├── services.js            # CRUD servicii multilingve & prețuri MDL
        ├── staff.js               # Echipă & dezactivare logică sigură (is_active = 0)
        ├── works.js               # Upload WebP în R2 (max 10/batch) + paginare keyset
        ├── reviews.js             # Recenzii + Turnstile + notificare Telegram
        ├── promotions.js          # Concursuri/oferte, înscrieri publice, extragere & export CSV
        ├── cal-webhook.js         # Webhook Cal.com semnat HMAC-SHA256
        ├── telegram.js            # Webhook Telegram cu dublă confirmare și atomic email claim
        └── utils/
            ├── http.js            # JSON helpers, magic-bytes MIME check, R2 upload, Turnstile
            ├── auth.js            # Verificare Cloudflare Zero Trust + D1 staff.is_active
            ├── email.js           # Email HTML multilingv (RO/RU/EN) prin ZeptoMail / Zoho Mail
            └── telegram.js        # Mesaje HTML Telegram și inline keyboards
```

---

## 1. Creare bază de date Cloudflare D1 și bucket R2

Autentifică-te cu Wrangler CLI:

```bash
npx wrangler login
```

### 1.1 Creare D1 (`nails-kamelia-db`)
```bash
npx wrangler d1 create nails-kamelia-db
```
Copiază `database_id` din output și înlocuiește `"REPLACE_WITH_D1_DATABASE_ID"` în `wrangler.toml`.

Rulează schema și datele inițiale în producție:
```bash
npx wrangler d1 execute nails-kamelia-db --remote --file=./schema.sql
```

Actualizează email-ul și `telegram_user_id` pentru contul `owner` inițial (exemplu):
```bash
npx wrangler d1 execute nails-kamelia-db --remote --command="UPDATE staff SET email='emailul.tau@gmail.com', telegram_user_id='123456789', cal_link='kamelia/manichiura' WHERE id=1;"
```

### 1.2 Creare R2 (`nails-kamelia-media`)
```bash
npx wrangler r2 bucket create nails-kamelia-media
```
În **Cloudflare Dashboard → R2 → `nails-kamelia-media` → Settings → Custom Domains**:
- Adaugă domeniul `media.kamelia.md` (pentru servire publică rapidă prin CDN la `https://media.kamelia.md/...`).

---

## 2. Configurare Cloudflare Zero Trust Access (protecție `/admin`)

1. Intră în **Cloudflare Dashboard → Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. Application domain: `nails.kamelia.md`, Path: `admin` (creează o aplicație/politici care să acopere `/admin` și `/admin/*`, iar opțional și mutațiile administrative sau lasă zero trust pe `/admin` + verificare email în `/api/*`).
   - **Important:** Nu bloca rutele publice din `/api/*` (`GET /api/services`, `GET /api/works`, `GET /api/settings`, `GET /api/reviews`, `GET /api/promotions`, `GET /api/staff?public=1`, `POST /api/reviews`, `POST /api/promotions`, `POST /api/cal-webhook`, `POST /api/telegram`) prin Cloudflare Access Login Redirect, deoarece clientele și webhook-urile nu au sesiune Access. Toate endpoint-urile admin din `functions/api/*.js` verifică server-side header-ul `Cf-Access-Authenticated-User-Email` (+ opțional semnătura criptografică JWT `Cf-Access-Jwt-Assertion`) și `staff.is_active = 1` în D1.
   - Recomandare optimă în Cloudflare Access: protejează `/admin`, `/admin/*` și dacă dorești poți folosi `Bypass` pentru `/api/cal-webhook`, `/api/telegram`, `/api/reviews`, `/api/promotions`, `/api/services`, `/api/works`, `/api/settings` sau aplică Zero Trust Access direct pe `/admin*` (browserul primește cookie-ul `CF_Authorization`, pe care îl trimite automat către `/api/*` pe aceeași origine!).
3. La **Policies**: `Allow` → `Emails` → adaugă adresele Gmail ale proprietarului și meșterilor activi (sau `Emails ending in` / lista exactă de Gmail-uri).
4. Pentru verificare criptografică strictă a tokenului JWT Zero Trust pe backend, adaugă în Cloudflare Pages Variables:
   - `ACCESS_TEAM_DOMAIN` = `numele-echipei.cloudflareaccess.com`
   - `ACCESS_AUD` = tag-ul **Application Audience (AUD)** din setările aplicației Access.

---

## 3. Configurare Telegram Bot & Webhook

1. Creează botul prin **@BotFather** → `/newbot` → salvează `TELEGRAM_BOT_TOKEN`.
2. Creează un grup privat Telegram pentru salon, adaugă botul ca **Administrator** și află `chat_id`-ul grupului (ex: `-1001234567890`, prin `@userinfobot` sau `getUpdates`). Salvează ca `TELEGRAM_CHAT_ID`.
3. Generează un secret lung aleatoriu (32+ caractere) pentru `TELEGRAM_WEBHOOK_SECRET`.
4. Înregistrează webhook-ul Telegram (o singură dată după deploy):

```bash
curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://nails.kamelia.md/api/telegram",
    "secret_token": "<TELEGRAM_WEBHOOK_SECRET>",
    "allowed_updates": ["callback_query"]
  }'
```

---

## 4. Configurare Cal.com & Webhook

1. În Cal.com, creează tipurile de evenimente (ex. `kamelia/manichiura`) și adaugă câmpul `phone` dacă vrei telefonul în Telegram.
2. Activează Webhook în **Cal.com → Settings → Developer → Webhooks**:
   - **Subscriber URL**: `https://nails.kamelia.md/api/cal-webhook`
   - **Triggers**: `BOOKING_CREATED`, `BOOKING_RESCHEDULED`, `BOOKING_CANCELLED`
   - **Secret**: generează o cheie puternică și salveaz-o ca `CAL_WEBHOOK_SECRET` în Cloudflare Pages.
3. În `/admin` → **Tab 5 Echipă**, setează pentru fiecare meșter câmpul `cal_link` (ex: `kamelia/manichiura` sau `elena/unghii`).

---

## 5. Configurare Zoho Mail / ZeptoMail (`programari@kamelia.md`)

1. Verifică domeniul `kamelia.md` (SPF, DKIM, DMARC) în **ZeptoMail** (recomandat pentru emailuri tranzacționale) sau **Zoho Mail**.
2. Dacă folosești **ZeptoMail EU**:
   - Setează `ZOHO_API_TOKEN` cu cheia `Zoho-enczapikey ...` din Mail Agent-ul tău.
   - Implicit trimite la `https://api.zeptomail.eu/v1.1/email` (poți suprascrie cu `ZEPTOMAIL_API_URL` pentru altă regiune).
3. Dacă folosești **Zoho Mail REST API**:
   - Setează `ZOHO_API_TOKEN` (`Zoho-oauthtoken ...`) și `ZOHO_ACCOUNT_ID`.
   - Implicit folosește `mail.zoho.eu` (poți suprascrie cu `ZOHO_API_DOMAIN`, ex: `mail.zoho.com`).

---

## 6. Configurare Cloudflare Turnstile (Anti-spam)

1. În **Cloudflare Dashboard → Turnstile → Add widget**:
   - Hostnames: `nails.kamelia.md`
   - Mode: `Managed`
2. Salvează **Secret Key** ca secret criptat `TURNSTILE_SECRET_KEY`.
3. Adaugă **Site Key** ca variabilă publică `TURNSTILE_SITE_KEY` în **Cloudflare Pages → Settings → Environment variables** (sau în `[vars]` din `wrangler.toml`).

---

## 7. Variabile, Secrete și Deploy pe Cloudflare Pages

### Secrete criptate (Cloudflare Pages → Settings → Environment variables → Encrypt)
Niciodată să nu le scrii în cod sau în Git:
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_CHAT_ID`
- `TELEGRAM_WEBHOOK_SECRET`
- `CAL_WEBHOOK_SECRET`
- `ZOHO_API_TOKEN`
- `ZOHO_ACCOUNT_ID` *(necesar doar pentru Zoho Mail REST API; opțional pentru ZeptoMail)*
- `TURNSTILE_SECRET_KEY`

### Variabile publice (`[vars]` în `wrangler.toml` sau Pages Variables)
- `MEDIA_PUBLIC_URL` = `"https://media.kamelia.md"`
- `MAX_UPLOAD_SIZE_MB` = `"2"`
- `SENDER_EMAIL` = `"programari@kamelia.md"`
- Opțional în Pages Variables: `TURNSTILE_SITE_KEY`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`

### Deploy manual sau din Git
1. În **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git** (sau `wrangler pages deploy`):
   - **Project name**: `nails-kamelia`
   - **Build command**: *(lăsat gol)*
   - **Build output directory**: `public`
   - **Custom domain**: adaugă `nails.kamelia.md`
   - **Bindings**: conectează D1 `DB -> nails-kamelia-db` și R2 `MEDIA_BUCKET -> nails-kamelia-media` pentru Production și Preview.

Deploy direct din terminal:
```bash
npx wrangler pages deploy ./public --project-name=nails-kamelia
```
