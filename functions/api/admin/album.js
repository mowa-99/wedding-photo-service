import { checkCsrf, db, json, requireSession } from "../_lib.js";

export async function onRequestPatch({ request, env }) {
  try {
    const auth = await requireSession(request, env);
    if (auth.error) return auth.error;
    if (auth.session.role !== "ADMIN") return json({ error: "管理者のみ変更できます。" }, 403);
    if (!checkCsrf(request)) return json({ error: "リクエストを確認できませんでした。" }, 403);
    const body = await request.json();
    if (typeof body.isOpen !== "boolean") return json({ error: "アルバムの状態が正しくありません。" }, 400);
    const now = new Date().toISOString();
    await db(env, "album_settings?id=eq.1", {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ is_open: body.isOpen, closed_at: body.isOpen ? null : now, updated_at: now }),
    });
    await db(env, "audit_logs", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify([{ actor_role: "ADMIN", action: body.isOpen ? "ALBUM_REOPEN" : "ALBUM_CLOSE", target_id: null }]),
    });
    return json({ ok: true, isOpen: body.isOpen });
  } catch {
    return json({ error: "アルバムの状態を更新できませんでした。" }, 500);
  }
}
