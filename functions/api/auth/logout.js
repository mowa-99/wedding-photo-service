import { clearSessionCookies, db, getSession, json, readCookie, sha256, checkCsrf } from "../_lib.js";

export async function onRequestPost({ request, env }) {
  try {
    if (!checkCsrf(request)) return json({ error: "リクエストを確認できませんでした。" }, 403);
    const session = await getSession(request, env);
    const token = readCookie(request, "wedding_session");
    if (session && token) {
      await db(env, "app_sessions?session_hash=eq." + encodeURIComponent(await sha256(token)), {
        method: "DELETE",
        headers: { Prefer: "return=minimal" },
      });
    }
    return json({ ok: true }, 200, { "set-cookie": clearSessionCookies() });
  } catch {
    return json({ error: "ログアウト処理に失敗しました。" }, 500);
  }
}
