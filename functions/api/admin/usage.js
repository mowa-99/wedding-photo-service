import { db, json, requireSession } from "../_lib.js";

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireSession(request, env);
    if (auth.error) return auth.error;
    if (auth.session.role !== "ADMIN") return json({ error: "管理者のみ確認できます。" }, 403);
    const rows = await db(env, "photos?deleted_at=is.null&select=file_size_bytes");
    const photoCount = rows.length;
    const bytes = rows.reduce((sum, row) => sum + Number(row.file_size_bytes || 0), 0);
    return json({ photoCount, bytes, megabytes: Math.round(bytes / 1024 / 1024 * 10) / 10, gigabytes: Math.round(bytes / 1024 / 1024 / 1024 * 100) / 100 });
  } catch {
    return json({ error: "使用量を取得できませんでした。" }, 500);
  }
}
