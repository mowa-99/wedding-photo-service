import { json } from "../_lib.js";

// Temporary, read-only diagnostic endpoint. It never returns secret values or database rows.
export async function onRequestGet({ env }) {
  const hasSupabaseUrl = Boolean(env.SUPABASE_URL);
  const hasSupabaseSecretKey = Boolean(env.SUPABASE_SECRET_KEY);

  if (!hasSupabaseUrl || !hasSupabaseSecretKey) {
    return json({
      configured: false,
      hasSupabaseUrl,
      hasSupabaseSecretKey,
      databaseReachable: false,
      reason: "missing_configuration",
    }, 200);
  }

  try {
    const rawUrl = String(env.SUPABASE_URL);
    const baseUrl = rawUrl.endsWith("/") ? rawUrl.slice(0, -1) : rawUrl;
    const response = await fetch(
      baseUrl + "/rest/v1/app_sessions?select=id&limit=1",
      {
        method: "GET",
        headers: {
          apikey: env.SUPABASE_SECRET_KEY,
          "content-type": "application/json",
        },
      },
    );

    const responseText = await response.text();
    let supabaseError = null;
    if (!response.ok) {
      try {
        const parsed = JSON.parse(responseText);
        supabaseError = {
          code: typeof parsed.code === "string" ? parsed.code.slice(0, 100) : null,
          message: typeof parsed.message === "string" ? parsed.message.slice(0, 300) : null,
          hint: typeof parsed.hint === "string" ? parsed.hint.slice(0, 200) : null,
          details: typeof parsed.details === "string" ? parsed.details.slice(0, 200) : null,
        };
      } catch {
        supabaseError = { message: responseText.slice(0, 300) };
      }
    }

    return json({
      configured: true,
      hasSupabaseUrl: true,
      hasSupabaseSecretKey: true,
      databaseReachable: response.ok,
      supabaseHttpStatus: response.status,
      supabaseRequestId: response.headers.get("sb-request-id"),
      supabaseError,
      reason: response.ok ? "ok" : "supabase_rejected_request",
    }, 200);
  } catch {
    return json({
      configured: true,
      hasSupabaseUrl: true,
      hasSupabaseSecretKey: true,
      databaseReachable: false,
      reason: "network_error",
    }, 200);
  }
}
