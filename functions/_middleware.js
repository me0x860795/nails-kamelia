import { isAuthenticatedOwner } from "./api/utils/auth.js";

const CANONICAL_HOST = "nails.kamelia.md";

function isMaintenanceBypassPath(pathname) {
  if (
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/uploads/") ||
    pathname === "/mentenanta" ||
    pathname === "/mentenanta.html" ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname.startsWith("/favicon")
  ) {
    return true;
  }
  return false;
}

/**
 * Enforce single canonical domain (`nails.kamelia.md`) in production AND
 * serve `/mentenanta.html` (HTTP 503) on public routes when `maintenance_mode === '1'`.
 * `/admin` and `/api` are always reachable so the owner can never lock themselves out.
 */
export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();

  if (host === CANONICAL_HOST || host === "localhost" || host === "127.0.0.1") {
    if (
      (request.method === "GET" || request.method === "HEAD") &&
      !isMaintenanceBypassPath(url.pathname) &&
      env?.DB &&
      env?.ASSETS
    ) {
      try {
        const row = await env.DB.prepare(
          "SELECT value FROM settings WHERE key = 'maintenance_mode' LIMIT 1"
        ).first();
        if (row && String(row.value) === "1") {
          const ownerBypass =
            url.searchParams.get("preview_maint") !== "1" &&
            (await isAuthenticatedOwner(env, request));
          if (ownerBypass) {
            return context.next();
          }
          const assetRes = await env.ASSETS.fetch(new URL("/mentenanta.html", url.origin));
          if (assetRes && assetRes.ok) {
            return new Response(request.method === "HEAD" ? null : assetRes.body, {
              status: 503,
              headers: {
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
                "Retry-After": "300",
                "X-Robots-Tag": "noindex, nofollow",
              },
            });
          }
        }
      } catch {
        // Fail open cleanly if D1 is briefly unreachable so normal traffic continues
      }
    }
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
