import { db, json, verifyPassword, sha256, setSessionCookies } from "../_lib.js";

const encoder = new TextEncoder();
function randomToken(bytes = 32) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...data)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();
    const role = String(body.role || "GUEST_SHARED").toUpperCase();
    const password = String(body.password || "");
    const nickname = String(body.nickname || "").trim().slice(0, 30);
    const loginId = String(body.loginId || "").trim();

    if (!password || password.length > 256) return json({ error: "パスワードを確認してください。" }, 400);
    if (!["GUEST_SHARED", "CAMERAMAN", "ADMIN"].includes(role)) return json({ error: "ログイン区分が正しくありません。" }, 400);

    let valid = false;
    let displayName = nickname;
    if (role === "GUEST_SHARED") {
      valid = await verifyPassword(password, env.GUEST_SHARED_PASSWORD_HASH);
      if (!displayName) return json({ error: "ニックネームを入力してください。" }, 400);
    } else if (role === "CAMERAMAN") {
      valid = loginId === env.CAMERAMAN_LOGIN_ID && await verifyPassword(password, env.CAMERAMAN_PASSWORD_HASH);
      displayName = "CAMERAMAN";
    } else {
      valid = loginId === env.ADMIN_LOGIN_ID && await verifyPassword(password, env.ADMIN_PASSWORD_HASH);
      displayName = "ADMIN";
    }

    if (!valid) {
      await db(env, "audit_logs", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify([{ actor_role: role, action: "LOGIN_FAILED", target_id: null }]) }).catch(() => {});
      return json({ error: "ログイン情報が正しくありません。" }, 401);
    }

    const token = randomToken();
    const csrf = randomToken(24);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    await db(env, "app_sessions", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify([{ session_hash: await sha256(token), role, display_name: displayName, expires_at: expiresAt }]),
    });
    return json({ ok: true, user: { role, displayName } }, 200, { "set-cookie": setSessionCookies(token, csrf) });
  } catch (error) {
    console.error("[auth/login] failed:", error?.message || error);
    return json({ error: "ログイン処理を完了できませんでした。設定を確認してください。" }, 500);
  }
}
