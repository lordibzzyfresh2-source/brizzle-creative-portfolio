// Save endpoint for the Brizzle Creative editor.
// Verifies the login cookie, then commits changed files + content.json to
// GitHub via the Contents API. Cloudflare Pages then redeploys the site.
// Secrets come only from env: ADMIN_PASSWORD ("salt:hash") and GITHUB_TOKEN.

const COOKIE_NAME = "brizzle_admin";
const SESSION_MSG = "brizzle-admin-session";
const REPO = "lordibzzyfresh2-source/brizzle-creative-portfolio";
const ALLOWED_PREFIXES = ["media/", "posters/", "videos/"];
const ALLOWED_EXTENSIONS = ["mp4", "webm", "mov", "jpg", "jpeg", "png", "webp"];

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sessionCookieValue(secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(SESSION_MSG));
  return hex(sig);
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function readCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return "";
}

function isValidPath(path) {
  if (typeof path !== "string" || !path || path.length > 200) return false;
  if (path.indexOf("..") !== -1 || path.indexOf("\\") !== -1) return false;
  if (path.charAt(0) === "/" || path.indexOf("//") !== -1) return false;
  if (!/^[A-Za-z0-9._\/-]+$/.test(path)) return false;
  const hasPrefix = ALLOWED_PREFIXES.some((p) => path.indexOf(p) === 0);
  if (!hasPrefix) return false;
  const dot = path.lastIndexOf(".");
  if (dot < 1) return false;
  const ext = path.slice(dot + 1).toLowerCase();
  return ALLOWED_EXTENSIONS.indexOf(ext) !== -1;
}

function isValidContent(content) {
  return (
    content !== null &&
    typeof content === "object" &&
    !Array.isArray(content) &&
    content.settings !== null &&
    typeof content.settings === "object" &&
    Array.isArray(content.work) &&
    content.work.length <= 40 &&
    content.work.every(
      (w) => w !== null && typeof w === "object" && typeof w.title === "string"
    )
  );
}

// UTF-8 safe base64 for text (content.json may contain — ’ • etc.).
function textToBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function githubPut(env, path, base64, message) {
  const url =
    "https://api.github.com/repos/" + REPO + "/contents/" +
    path.split("/").map(encodeURIComponent).join("/");
  const headers = {
    Authorization: "Bearer " + env.GITHUB_TOKEN,
    Accept: "application/vnd.github+json",
    "User-Agent": "brizzle-admin",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  // Get current sha if the file already exists (404 = new file).
  let sha = null;
  const getRes = await fetch(url, { headers: headers });
  if (getRes.ok) {
    const existing = await getRes.json();
    if (existing && typeof existing.sha === "string") sha = existing.sha;
  } else if (getRes.status !== 404) {
    return { ok: false, status: getRes.status };
  }
  const payload = { message: message, content: base64, branch: "main" };
  if (sha) payload.sha = sha;
  const putRes = await fetch(url, {
    method: "PUT",
    headers: Object.assign({ "Content-Type": "application/json" }, headers),
    body: JSON.stringify(payload),
  });
  if (!putRes.ok) return { ok: false, status: putRes.status };
  return { ok: true };
}

export async function onRequestPost(context) {
  const secret = context.env.ADMIN_PASSWORD;
  if (!secret || !context.env.GITHUB_TOKEN) {
    return json({ error: "Editor not set up yet. Tell Muse." }, 500);
  }
  const expected = await sessionCookieValue(secret);
  const actual = readCookie(context.request, COOKIE_NAME);
  if (!safeEqual(actual, expected)) {
    return json({ error: "Please login again." }, 401);
  }

  let body;
  try {
    body = await context.request.json();
  } catch (e) {
    return json({ error: "Could not read what you sent. Try again." }, 400);
  }

  const files = body && Array.isArray(body.files) ? body.files : [];
  const content = body ? body.content : null;
  if (files.length > 10) return json({ error: "Too many files at once." }, 400);
  if (content !== null && content !== undefined && !isValidContent(content)) {
    return json({ error: "Your changes look wrong. Refresh and try again." }, 400);
  }
  if (!files.length && (content === null || content === undefined)) {
    return json({ error: "Nothing to save." }, 400);
  }
  for (const file of files) {
    if (!file || !isValidPath(file.path) ||
        typeof file.base64 !== "string" || !file.base64) {
      return json({ error: "That file is not allowed." }, 400);
    }
    // ~28 MB of base64 ≈ 21 MB file headroom above the editor's own limit
    // check is unnecessary; reject anything clearly oversized.
    if (file.base64.length > 40 * 1024 * 1024) {
      return json({ error: "This video too big — must be under 25 MB. Send am to Muse make e shrink am for you." }, 413);
    }
  }

  const saved = [];
  for (const file of files) {
    const result = await githubPut(
      context.env, file.path, file.base64, "Admin: update " + file.path
    );
    if (!result.ok) {
      return json(
        { error: "Save failed (GitHub " + result.status + "). Try again, or tell Muse.", saved: saved },
        502
      );
    }
    saved.push(file.path);
  }

  // content.json goes last so the live site never points at a missing file.
  if (content !== null && content !== undefined) {
    const pretty = JSON.stringify(content, null, 2) + "\n";
    const result = await githubPut(
      context.env, "content.json", textToBase64(pretty), "Admin: update content"
    );
    if (!result.ok) {
      return json(
        { error: "Save failed (GitHub " + result.status + "). Try again, or tell Muse.", saved: saved },
        502
      );
    }
    saved.push("content.json");
  }

  return json({ ok: true, saved: saved });
}
