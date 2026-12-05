import { checkCsrf, db, json, requireSession } from "../_lib.js";

export async function onRequestDelete({ request, env, params }) {
  try {
    const auth = await requireSession(request, env);
    if (auth.error) return auth.error;
    if (auth.session.role !== "ADMIN") return json({ error: "管理者のみ削除できます。" }, 403);
    if (!checkCsrf(request)) return json({ error: "リクエストを確認できませんでした。" }, 403);

    const rows = await db(env, "photos?id=eq." + encodeURIComponent(params.id) + "&deleted_at=is.null&select=id,storage_key,thumbnail_key&limit=1");
    const photo = rows?.[0];
    if (!photo) return json({ error: "写真が見つかりません。" }, 404);
    await env.PHOTO_BUCKET.delete([photo.storage_key, photo.thumbnail_key].filter(Boolean));
    await db(env, "photos?id=eq." + encodeURIComponent(params.id), {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ deleted_at: new Date().toISOString() }),
    });
    await db(env, "audit_logs", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify([{ actor_role: "ADMIN", action: "PHOTO_DELETE", target_id: params.id }]),
    });
    return json({ ok: true });
  } catch {
    return json({ error: "写真の削除に失敗しました。" }, 500);
  }
}
