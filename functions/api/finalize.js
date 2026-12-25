// Finalize a raw video upload: triggers the GitHub Actions shrink
// workflow (repository_dispatch "shrink-video"), which downloads the
// chunks from KV, transcodes with ffmpeg, updates content.json, commits.
// Auth: admin login cookie. Secrets only from env.

const COOKIE_NAME = "brizzle_admin";
const SESSION_MSG = "brizzle-admin-session";
const REPO = "lordibzzyfresh2-source/brizzle-creative-portfolio";
const ALLOWED_EXTS = ["mov", "mp4", "webm", "mkv", "avi", "m4v"];
const CATEGORIES = ["AI Ads", "Brand", "Short-Form", "Football", "Wedding"];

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

function cleanString(value, max) {
  return typeof value === "string" ? value.slice(0, max) : null;
}

export async function onRequestPost(context) {
  const secret = context.env.ADMIN_PASSWORD;
  if (!secret || !context.env.GITHUB_TOKEN) {
    return json({ error: "Editor not set up yet. Tell Muse." }, 500);
  }
  const expected = await sessionCookieValue(secret);
  if (!safeEqual(readCookie(context.request, COOKIE_NAME), expected)) {
    return json({ error: "Please login again." }, 401);
  }

  let body;
  try {
    body = await context.request.json();
  } catch (e) {
    return json({ error: "Could not read what you sent. Try again." }, 400);
  }
  const uploadId = body && body.uploadId;
  const total = body && body.total;
  const ext = body && typeof body.ext === "string" ? body.ext.toLowerCase() : "";
  const mode = body && body.mode;
  const oldVideo = cleanString(body && body.oldVideo, 300);
  const rawItem = (body && body.item) || {};
  const item = {
    title: cleanString(rawItem.title, 200),
    category: cleanString(rawItem.category, 60),
    tag: cleanString(rawItem.tag, 60),
    description: cleanString(rawItem.description, 1000),
    visible: rawItem.visible !== false,
  };
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(uploadId || "") ||
      !Number.isInteger(total) || total < 1 || total > 200 ||
      ALLOWED_EXTS.indexOf(ext) === -1 ||
      (mode !== "add" && mode !== "replace") ||
      oldVideo === null ||
      item.title === null || item.tag === null || item.description === null ||
      CATEGORIES.indexOf(item.category) === -1) {
    return json({ error: "That video info look wrong. Try again." }, 400);
  }
  if (!item.title.trim()) item.title = "New Video";

  const res = await fetch("https://api.github.com/repos/" + REPO + "/dispatches", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + context.env.GITHUB_TOKEN,
      Accept: "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "brizzle-admin",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    body: JSON.stringify({
      event_type: "shrink-video",
      client_payload: {
        uploadId: uploadId,
        total: total,
        ext: ext,
        mode: mode,
        oldVideo: oldVideo,
        item: item,
      },
    }),
  });
  if (!res.ok) {
    return json(
      { error: "Could not start the shrink (GitHub " + res.status + "). Try again, or tell Muse." },
      502
    );
  }
  return json({ ok: true });
}
