const MIME_BY_EXT = {
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};

/**
 * Fallback media server during the ~15-20s Cloudflare Pages rebuild window right after upload.
 * Once Pages finishes deploying `public/uploads/...`, Cloudflare CDN serves the static file directly.
 */
export async function onRequestGet({ env, params }) {
  const rawSegments = Array.isArray(params?.path) ? params.path : [];
  if (rawSegments.length < 2 || rawSegments.length > 5) {
    return new Response("Not found", { status: 404 });
  }

  const safeSegments = [];
  for (const seg of rawSegments) {
    const cleaned = String(seg || "").trim();
    if (!cleaned || cleaned === "." || cleaned === ".." || !/^[a-z0-9._-]+$/i.test(cleaned)) {
      return new Response("Invalid path", { status: 400 });
    }
    safeSegments.push(cleaned);
  }

  const last = safeSegments[safeSegments.length - 1];
  const extMatch = /\.([a-z0-9]+)$/i.exec(last);
  const ext = extMatch ? extMatch[1].toLowerCase() : "";
  const contentType = MIME_BY_EXT[ext];
  if (!contentType) {
    return new Response("Unsupported media type", { status: 404 });
  }

  const owner = encodeURIComponent(String(env?.GITHUB_OWNER || "me0x860795").trim());
  const repo = encodeURIComponent(String(env?.GITHUB_REPO || "nails-kamelia").trim());
  const branch = encodeURIComponent(String(env?.GITHUB_BRANCH || "main").trim());
  const repoPath = `public/uploads/${safeSegments.join("/")}`;

  const headers = new Headers({
    Accept: "application/vnd.github.raw+json",
    "User-Agent": "Kamelia-Nails-Pages",
    "X-GitHub-Api-Version": "2022-11-28",
  });
  if (env?.GITHUB_TOKEN) {
    headers.set("Authorization", `Bearer ${String(env.GITHUB_TOKEN).trim()}`);
  }

  try {
    let ghRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/contents/${repoPath}?ref=${branch}`,
      { headers, signal: AbortSignal.timeout(10000) }
    );

    if (!ghRes.ok && ghRes.status !== 404) {
      ghRes = await fetch(
        `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${repoPath}`,
        { headers: { "User-Agent": "Kamelia-Nails-Pages" }, signal: AbortSignal.timeout(10000) }
      );
    }

    if (!ghRes.ok) {
      return new Response("Not found", { status: ghRes.status === 404 ? 404 : 502 });
    }

    return new Response(ghRes.body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "public, max-age=120",
      },
    });
  } catch {
    return new Response("Upstream timeout", { status: 504 });
  }
}
