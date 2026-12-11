import { json } from "../_lib.js";

// Temporary diagnostic. Tests Supabase connectivity and a short-lived session insert/delete.
export async function onRequestGet({ env }) {
  const hasSupabaseUrl = Boolean(env.SUPABASE_URL);
  const hasSupabaseSecretKey = Boolean(env.SUPABASE_SECRET_KEY);
  const hash = (value) => {
    if (typeof value !== "string") return false;
    const parts = value.split("$");
    const iterations = Number(parts[1]);
    return parts.length === 4 && parts[0] === "pbkdf2" && Number.isInteger(iterations) && iterations >= 100000 && iterations <= 1000000 && Boolean(parts[2]) && Boolean(parts[3]);
  };
  const hashChecks = {
    hasAdminPasswordHash: Boolean(env.ADMIN_PASSWORD_HASH),
    adminPasswordHashFormatValid: hash(env.ADMIN_PASSWORD_HASH),
    hasCameramanPasswordHash: Boolean(env.CAMERAMAN_PASSWORD_HASH),
    cameramanPasswordHashFormatValid: hash(env.CAMERAMAN_PASSWORD_HASH),
    hasGuestSharedPasswordHash: Boolean(env.GUEST_SHARED_PASSWORD_HASH),
    guestSharedPasswordHashFormatValid: hash(env.GUEST_SHARED_PASSWORD_HASH),
  };

  if (!hasSupabaseUrl || !hasSupabaseSecretKey) {
    return json({ configured: false, hasSupabaseUrl, hasSupabaseSecretKey, databaseReachable: false, hashChecks, reason: "missing_configuration" }, 200);
  }

  const rawUrl = String(env.SUPABASE_URL);\n  const baseUrl = rawUrl.endsWith("/") ? rawUrl.slice(0, -1) : rawUrl;
  const headers = { apikey: env.SUPABASE_SECRET_KEY, "content-type": "application/json" };
  const safeError = async (response) => {
    const raw = await response.text();
    try {
      const parsed = JSON.parse(raw);
      return {
        code: typeof parsed.code === "string" ? parsed.code.slice(0, 100) : null,
        message: typeof parsed.message === "string" ? parsed.message.slice(0, 300) : null,
        hint: typeof parsed.hint === "string" ? parsed.hint.slice(0, 200) : null,
        details: typeof parsed.details === "string" ? parsed.details.slice(0, 200) : null,
      };
    } catch {
      return { message: raw.slice(0, 300) };
    }
  };

  try {
    const readResponse = await fetch(baseUrl + "/rest/v1/app_sessions?select=id&limit=1", { headers });
    if (!readResponse.ok) {
      return json({ configured: true, hasSupabaseUrl, hasSupabaseSecretKey, databaseReachable: false, supabaseHttpStatus: readResponse.status, supabaseError: await safeError(readResponse), hashChecks, reason: "read_rejected" }, 200);
    }

    const sessionHash = Array.from(crypto.getRandomValues(new Uint8Array(32))).map((b) => b.toString(16).padStart(2, "0")).join("");
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const insertResponse = await fetch(baseUrl + "/rest/v1/app_sessions", {
      method: "POST",
      headers: { ...headers, Prefer: "return=minimal" },
      body: JSON.stringify([{ session_hash: sessionHash, role: "ADMIN", display_name: "diagnostic", expires_at: expiresAt }]),
    });

    if (!insertResponse.ok) {
      return json({ configured: true, hasSupabaseUrl, hasSupabaseSecretKey, databaseReachable: true, sessionInsertSucceeded: false, supabaseHttpStatus: insertResponse.status, supabaseError: await safeError(insertResponse), hashChecks, reason: "session_insert_rejected" }, 200);
    }

    const deleteResponse = await fetch(baseUrl + "/rest/v1/app_sessions?session_hash=eq." + sessionHash, {
      method: "DELETE",
      headers: { ...headers, Prefer: "return=minimal" },
    });

    return json({
      configured: true,
      hasSupabaseUrl,
      hasSupabaseSecretKey,
      databaseReachable: true,
      sessionInsertSucceeded: true,
      diagnosticRowDeleted: deleteResponse.ok,
      diagnosticDeleteStatus: deleteResponse.status,
      hashChecks,
      reason: deleteResponse.ok ? "ok" : "insert_ok_delete_failed",
    }, 200);
  } catch {
    return json({ configured: true, hasSupabaseUrl, hasSupabaseSecretKey, databaseReachable: false, hashChecks, reason: "network_error" }, 200);
  }
}
