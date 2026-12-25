const CANONICAL_HOST = "nails.kamelia.md";

/**
 * Enforce single canonical domain (`nails.kamelia.md`) in production.
 * Blocks `/admin` and `/api` access on `*.pages.dev` preview/default hosts to prevent
 * bypassing domain-scoped Cloudflare Zero Trust Access policies, and redirects public
 * requests on alternate hosts cleanly to `https://nails.kamelia.md`.
 */
export async function onRequest(context) {
  const url = new URL(context.request.url);
  const host = url.hostname.toLowerCase();

  if (host === CANONICAL_HOST || host === "localhost" || host === "127.0.0.1") {
    return context.next();
  }

  if (host === `www.${CANONICAL_HOST}`) {
    return new Response(null, {
      status: 301,
      headers: {
        Location: `https://${CANONICAL_HOST}${url.pathname}${url.search}`,
        "Cache-Control": "no-store",
      },
    });
  }

  if (url.pathname === "/robots.txt") {
    return new Response("User-agent: *\nDisallow: /\n", {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  }

  if (url.pathname === "/admin" || url.pathname.startsWith("/admin/") || url.pathname.startsWith("/api/")) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: "Acces dezactivat pe acest domeniu. Folosește exclusiv https://nails.kamelia.md.",
      }),
      {
        status: 403,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Robots-Tag": "noindex, nofollow",
        },
      }
    );
  }

  return new Response(null, {
    status: 301,
    headers: {
      Location: `https://${CANONICAL_HOST}${url.pathname}${url.search}`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
