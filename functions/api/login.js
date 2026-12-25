// Simple password login for the Brizzle Creative editor.
// env.ADMIN_PASSWORD is stored in Cloudflare as "salt:sha256hex(salt + ':' + password)".
// No password, hash or token is stored in this file.

const COOKIE_NAME = "brizzle_admin";
const SESSION_MSG = "brizzle-admin-session";

function json(data, status, extraHeaders) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign(
      { "Content-Type": "application/json", "Cache-Control": "no-store" },
      extraHeaders || {}
    ),
  });
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return hex(digest);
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

// Constant-time-ish comparison for equal-length hex strings.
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

export async function onRequestPost(context) {
  const secret = context.env.ADMIN_PASSWORD;
  if (!secret || secret.indexOf(":") < 1) {
    return json({ error: "Editor not set up yet. Tell Muse." }, 500);
  }
  let body;
  try {
    body = await context.request.json();
  } catch (e) {
    return json({ error: "Wrong password" }, 401);
  }
  const password = body && typeof body.password === "string" ? body.password : "";
  const sep = secret.indexOf(":");
  const salt = secret.slice(0, sep);
  const expectedHash = secret.slice(sep + 1).toLowerCase();
  const actualHash = await sha256Hex(salt + ":" + password);
  if (!password || !safeEqual(actualHash, expectedHash)) {
    return json({ error: "Wrong password" }, 401);
  }
  const value = await sessionCookieValue(secret);
  const cookie =
    COOKIE_NAME + "=" + value +
    "; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=" + 30 * 24 * 60 * 60;
  return json({ ok: true }, 200, { "Set-Cookie": cookie });
}

// Lets the editor skip the login screen while the 30-day cookie is valid.
export async function onRequestGet(context) {
  const secret = context.env.ADMIN_PASSWORD;
  if (!secret) return json({ ok: false }, 401);
  const expected = await sessionCookieValue(secret);
  const actual = readCookie(context.request, COOKIE_NAME);
  if (!safeEqual(actual, expected)) return json({ ok: false }, 401);
  return json({ ok: true });
}

export async function onRequestDelete() {
  const cookie = COOKIE_NAME + "=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0";
  return json({ ok: true }, 200, { "Set-Cookie": cookie });
}
