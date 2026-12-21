import { validateImageFile } from "./http.js";

const GITHUB_API_BASE = "https://api.github.com";

function getGitHubConfig(env) {
  const token = String(env?.GITHUB_TOKEN || "").trim();
  const owner = String(env?.GITHUB_OWNER || "me0x860795").trim();
  const repo = String(env?.GITHUB_REPO || "nails-kamelia").trim();
  const branch = String(env?.GITHUB_BRANCH || "main").trim();
  return { token, owner, repo, branch };
}

function uint8ToBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function sanitizeKeyForRepo(rawKey) {
  const cleaned = String(rawKey || "").trim().replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("..")) return null;
  if (!/^[a-z0-9/_-]+\.(webp|jpg|jpeg|png)$/i.test(cleaned)) return null;
  if (cleaned.startsWith("public/uploads/")) return cleaned;
  if (cleaned.startsWith("uploads/")) return `public/${cleaned}`;
  return null;
}

async function ghFetch(token, path, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set("Accept", "application/vnd.github+json");
  headers.set("User-Agent", "Kamelia-Nails-Pages");
  headers.set("X-GitHub-Api-Version", "2022-11-28");
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (options.json !== undefined) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${GITHUB_API_BASE}${path}`, {
    method: options.method || "GET",
    headers,
    signal: AbortSignal.timeout(15000),
    body: options.json !== undefined ? JSON.stringify(options.json) : options.body,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    const err = new Error(`GitHub API HTTP ${res.status}: ${errText.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }

  if (res.status === 204) return null;
  return res.json();
}

function triggerDeployHook(env, context) {
  const hookUrl = String(env?.CF_DEPLOY_HOOK_URL || "").trim();
  if (!hookUrl || !hookUrl.startsWith("https://")) return;

  const task = fetch(hookUrl, {
    method: "POST",
    signal: AbortSignal.timeout(8000),
  }).catch((err) => {
    console.error(JSON.stringify({ route: "github", action: "DEPLOY_HOOK", error: err?.message }));
  });

  if (context && typeof context.waitUntil === "function") {
    context.waitUntil(task);
  }
}

/**
 * Atomically upserts/deletes static files on GitHub in ONE commit using Git Data API.
 */
async function commitTreeChanges(env, { upserts = [], deletes = [], message }, context = null) {
  const cfg = getGitHubConfig(env);
  if (!cfg.token) {
    return { ok: false, status: 503, error: "Secretul GITHUB_TOKEN nu este configurat." };
  }

  const baseRepoPath = `/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;

  try {
    const blobEntries = await Promise.all(
      upserts.map(async (item) => {
        const blobRes = await ghFetch(cfg.token, `${baseRepoPath}/git/blobs`, {
          method: "POST",
          json: {
            content: uint8ToBase64(item.bytes),
            encoding: "base64",
          },
        });
        return {
          path: item.repoPath,
          mode: "100644",
          type: "blob",
          sha: blobRes.sha,
        };
      })
    );

    const deleteEntries = deletes.map((repoPath) => ({
      path: repoPath,
      mode: "100644",
      type: "blob",
      sha: null,
    }));

    const treeEntries = [...blobEntries, ...deleteEntries];
    if (treeEntries.length === 0) {
      return { ok: true, commitSha: null };
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const refRes = await ghFetch(cfg.token, `${baseRepoPath}/git/ref/heads/${encodeURIComponent(cfg.branch)}`);
      const headSha = refRes.object?.sha;
      const commitRes = await ghFetch(cfg.token, `${baseRepoPath}/git/commits/${headSha}`);
      const baseTreeSha = commitRes.tree?.sha;

      const treeRes = await ghFetch(cfg.token, `${baseRepoPath}/git/trees`, {
        method: "POST",
        json: {
          base_tree: baseTreeSha,
          tree: treeEntries,
        },
      });

      const newCommit = await ghFetch(cfg.token, `${baseRepoPath}/git/commits`, {
        method: "POST",
        json: {
          message: String(message || "chore: update studio media").slice(0, 200),
          tree: treeRes.sha,
          parents: [headSha],
        },
      });

      try {
        await ghFetch(cfg.token, `${baseRepoPath}/git/refs/heads/${encodeURIComponent(cfg.branch)}`, {
          method: "PATCH",
          json: {
            sha: newCommit.sha,
            force: false,
          },
        });
        triggerDeployHook(env, context);
        return { ok: true, commitSha: newCommit.sha };
      } catch (err) {
        if (err.status === 422 && attempt === 0) {
          continue;
        }
        throw err;
      }
    }

    return { ok: false, status: 409, error: "Conflict concurent la salvarea în GitHub." };
  } catch (err) {
    console.error(JSON.stringify({ route: "github", action: "COMMIT_TREE", error: err?.message }));
    return {
      ok: false,
      status: err.status === 401 || err.status === 403 ? 502 : 500,
      error: "Nu s-au putut salva imaginile în GitHub CDN.",
    };
  }
}

export async function uploadImagesToGitHub(env, files, prefix, commitMessage, context = null) {
  const cfg = getGitHubConfig(env);
  if (!cfg.token) {
    return { ok: false, status: 503, error: "Secretul GITHUB_TOKEN nu este configurat în Cloudflare Pages." };
  }

  const safePrefix =
    typeof prefix === "string" && /^[a-z0-9_-]+$/.test(prefix) ? prefix : "general";
  const monthTag = new Date().toISOString().slice(0, 7);

  const validItems = [];
  const errors = [];

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    const check = await validateImageFile(env, file);
    if (!check.ok) {
      errors.push({ index: i, name: String(file?.name || `file_${i}`).slice(0, 80), error: check.error });
      continue;
    }

    const relKey = `uploads/${safePrefix}/${monthTag}/${crypto.randomUUID()}.${check.ext}`;
    validItems.push({
      index: i,
      key: relKey,
      repoPath: `public/${relKey}`,
      url: `/${relKey}`,
      bytes: check.bytes,
      mime: check.mime,
      sizeBytes: check.sizeBytes,
    });
  }

  if (validItems.length === 0) {
    return {
      ok: false,
      status: 400,
      error: errors[0]?.error || "Nicio imagine validă de încărcat.",
      errors,
    };
  }

  const committed = await commitTreeChanges(
    env,
    {
      upserts: validItems,
      message: commitMessage || `media(${safePrefix}): upload ${validItems.length} image(s)`,
    },
    context
  );

  if (!committed.ok) {
    return { ok: false, status: committed.status || 500, error: committed.error, errors };
  }

  return {
    ok: true,
    commitSha: committed.commitSha,
    items: validItems.map(({ index, key, url, mime, sizeBytes }) => ({
      index,
      key,
      url,
      mime,
      sizeBytes,
    })),
    errors,
  };
}

export async function uploadSingleImageToGitHub(env, file, prefix, commitMessage, context = null) {
  const res = await uploadImagesToGitHub(env, [file], prefix, commitMessage, context);
  if (!res.ok) return res;
  const first = res.items[0];
  return {
    ok: true,
    commitSha: res.commitSha,
    key: first.key,
    url: first.url,
    mime: first.mime,
    sizeBytes: first.sizeBytes,
  };
}

export async function deleteImagesFromGitHub(env, keys, commitMessage, context = null) {
  const list = (Array.isArray(keys) ? keys : [keys])
    .map(sanitizeKeyForRepo)
    .filter(Boolean);

  if (list.length === 0) {
    return { ok: true, skipped: true };
  }

  return commitTreeChanges(
    env,
    {
      deletes: list,
      message: commitMessage || `media: remove ${list.length} image(s)`,
    },
    context
  );
}
