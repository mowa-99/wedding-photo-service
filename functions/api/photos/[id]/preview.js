import { albumIsOpen, db, json, requireSession } from "../../_lib.js";

export async function onRequestGet({ request, env, params }) {
  try {
    const auth = await requireSession(request, env);
    if (auth.error) return auth.error;
    if (!await albumIsOpen(env)) return json({ error: "このアルバムは現在クローズしています。" }, 403);
    const rows = await db(env, "photos?id=eq." + encodeURIComponent(params.id) + "&deleted_at=is.null&select=storage_key,mime_type&limit=1");
    const photo = rows?.[0];
    if (!photo) return json({ error: "写真が見つかりません。" }, 404);
    const object = await env.PHOTO_BUCKET.get(photo.storage_key);
    if (!object) return json({ error: "写真データが見つかりません。" }, 404);
    return new Response(object.body, { headers: {
      "content-type": photo.mime_type,
      "content-length": String(object.size),
      "content-disposition": "inline",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    }});
  } catch {
    return json({ error: "写真を表示できませんでした。" }, 500);
  }
}
