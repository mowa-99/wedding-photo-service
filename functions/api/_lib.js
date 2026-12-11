const SESSION_COOKIE = "wedding_session";
const CSRF_COOKIE = "wedding_csrf";
const SESSION_SECONDS = 60 * 60 * 24 * 7;

export function json(data, status = 200, headers = {}) {
  const responseHeaders = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "set-cookie" && Array.isArray(value)) {
      for (const cookie of value) responseHeaders.append("set-cookie", cookie);
    } else {
      responseHeaders.set(key, value);
    }
  }
  return new Response(JSON.stringify(data), { status, headers: responseHeaders });
}

export function fail(message, status = 400) {
  return json({ error: message }, status);
}

export function readCookie(request, name) {
  const source = request.headers.get("Cookie") || "";
  for (const part of source.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return "";
}

export async function sha256(value) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function base64ToBytes(value) {
  const binary = atob(value);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

export async function verifyPassword(password, encoded) {
  if (!encoded || typeof encoded !== "string") return false;
  const [scheme, iterationsText, saltText, expectedText] = encoded.split("$");
  const iterations = Number(iterationsText);
  if (scheme !== "pbkdf2" || !Number.isInteger(iterations) || iterations < 100000 || iterations > 1000000 || !saltText || !expectedText) return false;
  let key;
  try {
    key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveBits"],
    );
  } catch (error) {
    const wrapped = new Error(error?.message || "PBKDF2 import failed");
    wrapped.name = error?.name || "Error";
    wrapped.passwordVerificationStep = "pbkdf2_import_key";
    throw wrapped;
  }
  let bits;
  try {
    bits = await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: { name: "SHA-256" }, salt: base64ToBytes(saltText), iterations },
      key,
      256,
    );
  } catch (error) {
    const wrapped = new Error(error?.message || "PBKDF2 deriveBits failed");
    wrapped.name = error?.name || "Error";
    wrapped.passwordVerificationStep = "pbkdf2_derive_bits";
    throw wrapped;
  }
  const actual = new Uint8Array(bits);
  const expected = base64ToBytes(expectedText);
  if (actual.length !== expected.length) return false;
  let mismatch = 0;
  for (let i = 0; i < actual.length; i++) mismatch |= actual[i] ^ expected[i];
  return mismatch === 0;
}

export async function db(env, path, options = {}) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) throw new Error("Database is not configured");
  const url = env.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/" + path;
  const response = await fetch(url, {
    ...options,
    headers: {
      apikey: env.SUPABASE_SECRET_KEY,
      "content-type": "application/json",
      ...(options.headers || {}),
    },
  });
  const body = await response.text();
  if (!response.ok) throw new Error("Database request failed (" + response.status + "): " + body.slice(0, 300));
  return body ? JSON.parse(body) : null;
}

export async function getSession(request, env) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;
  const sessionHash = await sha256(token);
  const rows = await db(env, "app_sessions?session_hash=eq." + encodeURIComponent(sessionHash) + "&expires_at=gt." + encodeURIComponent(new Date().toISOString()) + "&select=id,role,display_name,expires_at&limit=1");
  return rows?.[0] || null;
}

export function setSessionCookies(token, csrf) {
  const secure = "Secure; ";
  return [
    SESSION_COOKIE + "=" + token + "; " + secure + "HttpOnly; SameSite=Lax; Path=/; Max-Age=" + SESSION_SECONDS,
    CSRF_COOKIE + "=" + csrf + "; " + secure + "SameSite=Lax; Path=/; Max-Age=" + SESSION_SECONDS,
  ];
}

export function clearSessionCookies() {
  return [
    SESSION_COOKIE + "=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0",
    CSRF_COOKIE + "=; Secure; SameSite=Lax; Path=/; Max-Age=0",
  ];
}

export function checkCsrf(request) {
  const cookie = readCookie(request, CSRF_COOKIE);
  const header = request.headers.get("X-CSRF-Token") || "";
  return Boolean(cookie && header && cookie === header);
}

export async function requireSession(request, env) {
  const session = await getSession(request, env);
  if (!session) return { error: fail("ログインしてください。", 401) };
  return { session };
}

export async function albumIsOpen(env) {
  const rows = await db(env, "album_settings?id=eq.1&select=is_open&limit=1");
  return rows?.[0]?.is_open === true;
}
