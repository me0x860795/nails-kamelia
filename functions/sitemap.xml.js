function escXml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export async function onRequestGet({ request, env }) {
  const origin = new URL(request.url).origin;
  const urls = [
    { loc: `${origin}/`, changefreq: "daily", priority: "1.0" },
    { loc: `${origin}/recenzie`, changefreq: "weekly", priority: "0.6" },
    { loc: `${origin}/termeni`, changefreq: "monthly", priority: "0.4" },
    { loc: `${origin}/confidentialitate`, changefreq: "monthly", priority: "0.4" },
  ];

  if (env.DB) {
    try {
      const [servicesRes, promosRes] = await Promise.all([
        env.DB.prepare("SELECT id, slug FROM services WHERE is_active = 1 ORDER BY sort_order ASC, id ASC").all(),
        env.DB.prepare(
          `SELECT slug FROM promotions
           WHERE is_active = 1 AND datetime(starts_at) <= datetime('now') AND datetime(ends_at) > datetime('now')
           ORDER BY created_at DESC LIMIT 20`
        ).all(),
      ]);

      for (const s of servicesRes.results || []) {
        const segment = s.slug ? s.slug : String(s.id);
        urls.push({
          loc: `${origin}/serviciu/${encodeURIComponent(segment)}`,
          changefreq: "weekly",
          priority: "0.8",
        });
      }
      for (const p of promosRes.results || []) {
        if (p.slug) {
          urls.push({
            loc: `${origin}/oferta/${encodeURIComponent(p.slug)}`,
            changefreq: "daily",
            priority: "0.7",
          });
        }
      }
    } catch (err) {
      console.error(JSON.stringify({ route: "sitemap.xml", error: err?.message }));
    }
  }

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls
  .map(
    (u) => `  <url>
    <loc>${escXml(u.loc)}</loc>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
  )
  .join("\n")}
</urlset>`;

  return new Response(xml, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=1800",
    },
  });
}
