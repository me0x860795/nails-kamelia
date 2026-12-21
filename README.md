# Kamelia Nails (`nails.kamelia.md`)

Platformă web completă pentru programări la manichiură, portofoliu foto optimizat în WebP, concursuri/oferte distribuibile cu Open Graph și administrare multi-meșter cu dublă confirmare pe Telegram, găzduită pe **Cloudflare Pages + Functions + D1** (**100% gratuit, fără R2 și fără card bancar**).

---

## Arhitectură & Stocare Media (\$0 garantat)

- **Frontend static (`./public`) & CDN:** Servit prin Cloudflare Pages CDN cu lățime de bandă nelimitată gratuită (până la `20.000` fișiere pe planul Free).
- **Poze portofoliu, recenzii & promoții (`public/uploads/...`):**
  1. Browserul redimensionează imaginea la max `1400px` și o comprimă în **WebP** (`<= 2 MB`).
  2. Backend-ul validează formatul binar (magic bytes JPEG/PNG/WebP) și salvează pozele într-un singur commit atomic în GitHub prin Git Data API (`functions/api/utils/github.js`).
  3. În timpul reconstrucției Cloudflare Pages (~15–20 secunde), ruta `functions/uploads/[[path]].js` servește imaginea instant din GitHub; imediat ce build-ul se termină, Cloudflare Pages CDN o preia definitiv ca asset static (`0` costuri).
- **Bază de date Cloudflare D1 (`nails-kamelia-db`):** `5 GB` stocare gratuită pe cont, `5 milioane` citiri/zi și `100.000` scrieri/zi pe planul gratuit (fără card și fără facturare automată).

```text
nails-kamelia/
├── wrangler.toml                  # Configurare Cloudflare Pages, D1 și [vars] publice
├── schema.sql                     # 8 tabele relaționale, indecși keyset și date inițiale
├── README.md                      # Ghid complet de instalare și configurare secrete
├── public/                        # Frontend static (HTML + Tailwind CSS + Vanilla JS)
│   ├── _headers                   # Headere de securitate HTTP & politici CSP pentru Cal.com
│   ├── index.html                 # Site public (RO / RU / EN) în stil Stilio
│   ├── recenzie.html              # Formular public recenzii cu poză WebP și Turnstile
│   ├── uploads/                   # Poze optimizate WebP servite prin Cloudflare Pages CDN
│   ├── admin/
│   │   └── index.html             # Panou admin (6 tab-uri, protejat prin Zero Trust)
│   └── assets/
│       ├── i18n.js                # Dicționar complet RO / RU / EN (105 chei sincronizate)
│       ├── utils.js               # Compresie client WebP (max 1400px), API helper, XSS escape
│       ├── brand-mark.svg
│       ├── favicon.svg
│       └── hero-manicure.svg
└── functions/                     # Cloudflare Pages Functions (Backend API & SSR)
    ├── oferta/
    │   └── [slug].js              # SSR pagină promo/concurs cu meta tag-uri Open Graph
    ├── uploads/
    │   └── [[path]].js            # Fallback instant din GitHub în timpul deploy-ului CDN
    └── api/
        ├── settings.js            # GET/PUT setări salon (whitelist 11 chei)
        ├── services.js            # CRUD servicii multilingve & prețuri MDL
        ├── staff.js               # Echipă & dezactivare logică sigură (is_active = 0)
        ├── works.js               # Upload atomic WebP în GitHub CDN (max 10/batch) + paginare keyset
        ├── reviews.js             # Recenzii + Turnstile + poză opțională + notificare Telegram
        ├── promotions.js          # Concursuri/oferte, înscrieri publice, extragere & export CSV
        ├── cal-webhook.js         # Webhook Cal.com semnat HMAC-SHA256
        ├── telegram.js            # Webhook Telegram cu dublă confirmare și atomic email claim
        └── utils/
            ├── http.js            # JSON helpers, validare magic-bytes MIME, Turnstile
            ├── github.js          # Commit atomic GitHub Trees API (upload + ștergere imagini)
            ├── auth.js            # Verificare Cloudflare Zero Trust (header + cookie JWT) & D1
            ├── email.js           # Email HTML multilingv (RO/RU/EN) prin ZeptoMail / Zoho Mail
            └── telegram.js        # Mesaje HTML Telegram și inline keyboards
```

---

## 1. Configurare Token GitHub pentru Upload Poze din `/admin/` (`GITHUB_TOKEN`)

Pentru ca upload-ul pozelor din `/admin/` și `/recenzie` să funcționeze automat fără R2:

1. Intră pe GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. Alege:
   - **Token name:** `nails-kamelia-media`
   - **Expiration:** 90 zile / 1 an (reînnoire după expirare)
   - **Repository access:** *Only select repositories* → **`me0x860795/nails-kamelia`**
   - **Repository permissions:** **`Contents` → Read and write** *(nimic altceva)*
3. Copiază token-ul și adaugă-l în **Cloudflare Dashboard → Workers & Pages → `nails-kamelia` → Settings → Environment variables** (Production + Preview) ca **Encrypted Secret**:
   - **`GITHUB_TOKEN`** = token-ul creat.
4. *(Opțional, recomandat dacă repo-ul nu declanșează auto-deploy la commit din GitHub App)*:
   - În Cloudflare Pages → `nails-kamelia` → **Settings → Builds & deployments → Deploy hooks → Add deploy hook** (branch `main`, nume `media-upload`).
   - Copiază URL-ul webhook și salvează-l în Environment variables ca **Encrypted Secret**: **`CF_DEPLOY_HOOK_URL`**.
   - Astfel, la fiecare upload sau ștergere de poză, backend-ul declanșează automat rebuild-ul CDN în ~15–20 secunde!

---

## 2. Bază de date Cloudflare D1 & Zero Trust (deja create)

- **D1 Database:** `nails-kamelia-db` (UUID în `wrangler.toml`, 8 tabele din `schema.sql`).
- **Zero Trust Access:** protejează `nails.kamelia.md/admin*` pentru `mamolea.igor@gmail.com`. Poți adăuga noi meșteri din `/admin/` Tab 5 (**Echipă**) și în lista de email-uri permise din **Cloudflare Zero Trust → Access → Applications → Nails Kamelia Admin**.

---

## 3. Configurare Telegram Bot, Cal.com și Zoho Mail (`programari@kamelia.md`)

Adaugă următoarele **Encrypted Secrets** în **Cloudflare Pages → `nails-kamelia` → Settings → Environment variables**:

- `TELEGRAM_BOT_TOKEN` — token de la `@BotFather`
- `TELEGRAM_CHAT_ID` — ID-ul grupului privat al salonului
- `TELEGRAM_WEBHOOK_SECRET` — secret aleatoriu (32+ caractere)
- `CAL_WEBHOOK_SECRET` — secretul webhook din Cal.com (`https://nails.kamelia.md/api/cal-webhook`)
- `ZOHO_API_TOKEN` și `ZOHO_ACCOUNT_ID` — pentru trimiterea confirmărilor de pe `programari@kamelia.md` (Zoho Mail EU / ZeptoMail)

Înregistrează webhook-ul Telegram o singură dată:

```bash
curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://nails.kamelia.md/api/telegram",
    "secret_token": "<TELEGRAM_WEBHOOK_SECRET>",
    "allowed_updates": ["callback_query"]
  }'
```

### Variabile publice configurate deja pe Cloudflare Pages
- `GITHUB_OWNER` = `me0x860795`
- `GITHUB_REPO` = `nails-kamelia`
- `GITHUB_BRANCH` = `main`
- `MAX_UPLOAD_SIZE_MB` = `2`
- `SENDER_EMAIL` = `programari@kamelia.md`
- `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`
