// Raw video chunk store for the Brizzle Creative editor.
// When the browser cannot decode a video (e.g. HEVC MOV in Chrome), the
// editor uploads the raw file here in 8 MB binary chunks (4 at a time);
// a GitHub Actions
// workflow downloads the chunks, shrinks the video with ffmpeg, and
// commits the result. Chunks live in Cloudflare KV (binding: UPLOADS)
// with a 1-day TTL so nothing lingers.
// Auth: POST needs the admin login cookie; GET/DELETE (workflow only)
// need header x-shrink-secret == env.SHRINK_SECRET.

const COOKIE_NAME = "brizzle_admin";
const SESSION_MSG = "brizzle-admin-session";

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

async function isAdmin(context) {
  const secret = context.env.ADMIN_PASSWORD;
  if (!secret) return false;
  const expected = await sessionCookieValue(secret);
  return safeEqual(readCookie(context.request, COOKIE_NAME), expected);
}

function isWorkflow(context) {
  const secret = context.env.SHRINK_SECRET;
  if (!secret) return false;
  return safeEqual(context.request.headers.get("x-shrink-secret") || "", secret);
}

function validId(id) {
  return typeof id === "string" && /^[a-zA-Z0-9-]{8,64}$/.test(id);
}
function validIndex(index, total) {
  return Number.isInteger(index) && index >= 0 && index < 200 &&
    (total === undefined || (Number.isInteger(total) && total >= 1 && total <= 200 && index < total));
}

export async function onRequestPost(context) {
  if (!context.env.UPLOADS) return json({ error: "Editor not set up yet. Tell Muse." }, 500);
  if (!(await isAdmin(context))) return json({ error: "Please login again." }, 401);

  // Fast path: binary body, ids in query string. No base64 overhead.
  const contentType = context.request.headers.get("Content-Type") || "";
  if (contentType.indexOf("application/octet-stream") !== -1) {
    const url = new URL(context.request.url);
    const uploadId = url.searchParams.get("id") || "";
    const index = Number(url.searchParams.get("index"));
    const total = Number(url.searchParams.get("total"));
    if (!validId(uploadId) || !validIndex(index, total)) {
      return json({ error: "That upload piece look wrong. Try again." }, 400);
    }
    const bytes = await context.request.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > 12 * 1024 * 1024) {
      return json({ error: "That upload piece look wrong. Try again." }, 400);
    }
    await context.env.UPLOADS.put("up/" + uploadId + "/" + index, bytes, {
      expirationTtl: 86400,
    });
    return json({ ok: true });
  }

  // Backward-compatible JSON base64 path for older editor versions.
  let body;
  try {
    body = await context.request.json();
  } catch (e) {
    return json({ error: "Could not read what you sent. Try again." }, 400);
  }
  const uploadId = body && body.uploadId;
  const index = body && body.index;
  const total = body && body.total;
  const base64 = body && body.base64;
  if (!validId(uploadId) || !validIndex(index, total) ||
      typeof base64 !== "string" || !base64 || base64.length > 9000000) {
    return json({ error: "That upload piece look wrong. Try again." }, 400);
  }
  let bytes;
  try {
    const binary = atob(base64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  } catch (e) {
    return json({ error: "That upload piece look wrong. Try again." }, 400);
  }
  await context.env.UPLOADS.put("up/" + uploadId + "/" + index, bytes.buffer, {
    expirationTtl: 86400,
  });
  return json({ ok: true });
}

export async function onRequestGet(context) {
  if (!context.env.UPLOADS) return json({ error: "Not set up." }, 500);
  if (!isWorkflow(context)) return json({ error: "No access." }, 401);
  const url = new URL(context.request.url);
  const id = url.searchParams.get("id") || "";
  const index = Number(url.searchParams.get("index"));
  if (!validId(id) || !validIndex(index)) return json({ error: "Bad request." }, 400);
  const value = await context.env.UPLOADS.get("up/" + id + "/" + index, "arrayBuffer");
  if (!value) return json({ error: "Chunk not found." }, 404);
  return new Response(value, {
    headers: { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" },
  });
}

export async function onRequestDelete(context) {
  if (!context.env.UPLOADS) return json({ error: "Not set up." }, 500);
  if (!isWorkflow(context)) return json({ error: "No access." }, 401);
  const url = new URL(context.request.url);
  const id = url.searchParams.get("id") || "";
  const index = Number(url.searchParams.get("index"));
  if (!validId(id) || !validIndex(index)) return json({ error: "Bad request." }, 400);
  await context.env.UPLOADS.delete("up/" + id + "/" + index);
  return json({ ok: true });
}
