import { albumIsOpen, checkCsrf, db, json, requireSession } from "../_lib.js";

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function safeFilename(value) {
  return String(value || "photo").replace(/[\\/\0\r\n]/g, "_").slice(0, 180);
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireSession(request, env);
    if (auth.error) return auth.error;
    if (!await albumIsOpen(env)) return json({ error: "このアルバムは現在クローズしています。" }, 403);
    const url = new URL(request.url);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 40));
    const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
    const rows = await db(env, "photos?deleted_at=is.null&select=id,nickname,comment,original_filename,file_size_bytes,mime_type,created_at,uploader_role&order=created_at.desc&limit=" + limit + "&offset=" + offset);
    return json({ photos: rows });
  } catch {
    return json({ error: "写真一覧を取得できませんでした。" }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  let stage = "require_session";
  try {
    const auth = await requireSession(request, env);
    if (auth.error) return auth.error;
    stage = "check_csrf";
    if (!checkCsrf(request)) return json({ error: "リクエストを確認できませんでした。（CSRF確認）" }, 403);
    stage = "check_album";
    if (!await albumIsOpen(env)) return json({ error: "このアルバムは現在クローズしています。" }, 403);
    stage = "check_storage";
    if (!env.PHOTO_BUCKET) return json({ error: "写真ストレージが設定されていません。" }, 503);

    stage = "read_form";
    const form = await request.formData();
    const file = form.get("file");
    const nickname = String(form.get("nickname") || auth.session.display_name).trim().slice(0, 30);
    const comment = String(form.get("comment") || "").trim().slice(0, 300);
    if (!(file instanceof File)) return json({ error: "写真ファイルを選択してください。" }, 400);
    if (!ALLOWED_TYPES.has(file.type)) return json({ error: "対応形式はJPEG・PNG・WebPです。HEICは事前にJPEGへ変換してください。" }, 415);
    if (file.size <= 0 || file.size > MAX_FILE_BYTES) return json({ error: "1枚あたり25MB以下の写真を選択してください。" }, 413);
    if (!nickname) return json({ error: "ニックネームを入力してください。" }, 400);

    stage = "save_file_to_r2";
    const id = crypto.randomUUID();
    const key = "photos/" + new Date().toISOString().slice(0, 10) + "/" + id;
    await env.PHOTO_BUCKET.put(key, file.stream(), {
      httpMetadata: { contentType: file.type, cacheControl: "private, no-store" },
      customMetadata: { originalFilename: safeFilename(file.name) },
    });
    try {
      stage = "save_photo_record";
      await db(env, "photos", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify([{
          id, storage_key: key, nickname, comment: comment || null, original_filename: safeFilename(file.name),
          file_size_bytes: file.size, mime_type: file.type, uploader_role: auth.session.role,
        }]),
      });
    } catch (error) {
      await env.PHOTO_BUCKET.delete(key).catch(() => {});
      throw error;
    }
    return json({ ok: true, id }, 201);
  } catch (error) {
    console.error("[photos/upload] failed at " + stage + ":", error?.message || error);
    return json({ error: "アップロードに失敗しました。", diagnostic: { stage, message: String(error?.message || "unknown").slice(0, 220) } }, 500);
  }
}
