# Integrare Zabbix 7.0+ — Monitorizare Cloudflare & Kamelia (`kamelia.md` + `nails.kamelia.md`)

Acest pachet adaugă monitorizare completă în **Zabbix 7.0 LTS / 7.2 / 7.4** fără niciun cost suplimentar (100% compatibil cu **Cloudflare Free Plan**, fără erorile GraphQL specifice template-ului generic Zabbix pentru planuri Pro/Business).

---

## Ce monitorizează

1. **Sănătate Internă Aplicație (`https://nails.kamelia.md/api/health`)**
   - Disponibilitatea și latența reală (ms) a bazei de date **Cloudflare D1 (`nails-kamelia-db`)** (cu prag mediu pe 5m)
   - Starea **Modului Mentenanță** (evită alarmele false HTTP `503` când site-ul este pus intenționat în mentenanță!)
   - Heartbeat **Cron Worker Telegram (`kamelia-telegram-cron`)** — alertă dacă nu a rulat de >60 min
   - Starea integrărilor (`Telegram Bot`, `Email Studio`, `Cal.com API`), mesaje Telegram eșuate (24h), erori email/Cal.com, **SLA programări în așteptare >30 min** și contor programări active următoarele 24h (zero date personale!)
2. **Uptime & Timp de Răspuns Site-uri & API-uri Publice**
   - `https://kamelia.md` (domeniul principal — cod HTTP, latență medie 5m, disponibilitate)
   - `https://nails.kamelia.md/` + `/api/services`, `/api/works`, `/api/reviews`, `/sitemap.xml`
3. **DNS & Email Deliverability (Cloudflare / Google DoH — fără permisiuni extra pe token)**
   - Verificare înregistrări `A`/`CNAME` pentru `kamelia.md` și `nails.kamelia.md`
   - Verificare `MX`, `SPF` (`v=spf1`) și `DMARC` (`v=DMARC1`) pentru prevenirea intrării emailurilor în Spam
4. **Cloudflare Zone, SSL & Pages (`kamelia.md` + `nails-kamelia`)**
   - Starea zonei DNS (`active`, `paused`, plan) + detectare explicită erori API (`cloudflare.infra.error`)
   - **Zile rămase până la expirarea certificatului SSL Edge** (alertă < `14` zile)
   - Starea ultimului deploy **Cloudflare Pages (`nails-kamelia`)** (`success` / `failure`)
5. **Cloudflare Traffic Analytics (`24h`, Free Plan GraphQL) & Dashboard Integrat**
   - Cereri totale, cereri din Cache, rată `Cache Hit %`, trafic total (MB), vizualizări, amenințări blocate și coduri `2xx` / `4xx` (cu alertă spike `4xx`) / `5xx`, plus captare erori GraphQL (`cloudflare.analytics.error`).
   - Include dashboard nativ **`Kamelia Cloudflare Overview`** direct în **Monitoring → Hosts → Dashboards**.

---

## Pasul 1 — Creează un API Token Read-Only în Cloudflare (1 minut)

1. Deschide [Cloudflare Profile → API Tokens](https://dash.cloudflare.com/profile/api-tokens) și apasă **Create Token**.
2. Alege jos **Create Custom Token → Get started**.
3. Completează:
   - **Token name:** `Zabbix Kamelia Monitor`
   - **Permissions** (toate exclusiv **Read**):
     - `Zone` → `Zone` → **Read**
     - `Zone` → `Analytics` → **Read**
     - `Zone` → `SSL and Certificates` → **Read**
     - `Account` → `Cloudflare Pages` → **Read**
   - **Account Resources:** `Include` → contul tău
   - **Zone Resources:** `Include` → `Specific zone` → **`kamelia.md`**
4. Apasă **Continue to summary → Create Token** și **copiază tokenul** (se afișează o singură dată).
5. Copiază și **`Zone ID`** pentru `kamelia.md`: intră pe `dash.cloudflare.com` → selectează site-ul **`kamelia.md`** → în dreapta jos la secțiunea **API** copiază **`Zone ID`**.

---

## Pasul 2 — Importă / Actualizează Template-ul în Zabbix 7.0+

1. În Zabbix Web UI intră în **Data collection → Templates** → apasă **Import** (dreapta-sus).
2. Alege fișierul: `zabbix/kamelia-cloudflare-zabbix-7.0.yaml`.
3. Dacă template-ul există deja (actualizare), bifează **Update existing** pentru **Templates / Items / Triggers / Value mappings / Template dashboards** (istoricul și macro-urile configurate pe host rămân intacte!).
4. Confirmă importul (se va crea/actualiza template-ul **`Cloudflare Kamelia Monitor by HTTP`** în grupul `Templates/Cloud`, împreună cu dashboard-ul **`Kamelia Cloudflare Overview`**).

---

## Pasul 3 — Creează Host-ul în Zabbix

1. Intră în **Data collection → Hosts → Create host**:
   - **Host name:** `Cloudflare - Kamelia.md`
   - **Templates:** selectează **`Cloudflare Kamelia Monitor by HTTP`**
   - **Host groups:** ex. `Cloud / Websites` (sau `Virtual machines` / grupul tău existent)
   - *(Nu este necesară nicio interfață IP/Agent dacă nu folosești agent pe el.)*
2. Deschide tab-ul **Macros** (pe acel host) și completează cele 2 macro-uri obligatorii (restul sunt deja precompletate cu datele tale din `nails-kamelia` și `db9ebe0de017cf61f1aabfe6f22fd78d`):
   - **`{$CF.API.TOKEN}`** → lipește API Token-ul creat la Pasul 1 *(recomandat schimbă tipul pe **Secret text**)*
   - **`{$CF.ZONE.ID}`** → lipește `Zone ID` al domeniului `kamelia.md`
3. Apasă **Add**.

În 1–5 minute, deschide **Monitoring → Latest data** pentru host-ul `Cloudflare - Kamelia.md` și vei vedea toate metricile populate automat (iar notificările vor pleca pe grupul tău Telegram conectat la Zabbix dacă apare o problemă!).

---

## Opțional: Protejare `/api/health` cu token secret

Endpoint-ul `https://nails.kamelia.md/api/health` nu expune date personale (zero nume cliente, zero telefoane/emailuri, zero secrete). Dacă dorești totuși restricționare suplimentară:
1. În **Cloudflare Pages → `nails-kamelia` → Settings → Variables and Secrets**, adaugă secretul **`HEALTH_CHECK_TOKEN`** cu un șir aleatoriu lung.
2. În Zabbix, pe host-ul `Cloudflare - Kamelia.md → Macros`, completează **`{$KAMELIA.HEALTH.TOKEN}`** cu același șir.
