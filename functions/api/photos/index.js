import { albumIsOpen, checkCsrf, db, json, requireSession } from "../_lib.js";

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

function safeFilename(value) {
  return String(value || "photo").replace(/[\\/\0\r\n]/g, "_").slice(0, 180);
}

async function readCapturedAt(file) {
  if (file.type !== "image/jpeg") return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0) !== 0xffd8) return null;
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (view.getUint8(offset) !== 0xff) break;
    const marker = view.getUint8(offset + 1);
    const length = view.getUint16(offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) break;
    if (marker === 0xe1 && length >= 14 &&
        String.fromCharCode(...bytes.slice(offset + 4, offset + 10)) === "Exif\0\0") {
      const tiff = offset + 10;
      const little = view.getUint16(tiff) === 0x4949;
      const u16 = p => view.getUint16(p, little);
      const u32 = p => view.getUint32(p, little);
      if (u16(tiff + 2) !== 42) return null;
      const readAscii = (ifd, tag) => {
        const count = u16(ifd);
        for (let i = 0; i < count; i++) {
          const entry = ifd + 2 + i * 12;
          if (u16(entry) !== tag) continue;
          const n = u32(entry + 4);
          const pos = n <= 4 ? entry + 8 : tiff + u32(entry + 8);
          if (n < 19 || pos < tiff || pos + 19 > bytes.length) return null;
          return String.fromCharCode(...bytes.slice(pos, pos + 19)).trim().replace(/\0.*$/, "");
        }
        return null;
      };
      const firstIfd = tiff + u32(tiff + 4);
      const exifPointer = (() => {
        for (let i = 0, n = u16(firstIfd); i < n; i++) {
          const entry = firstIfd + 2 + i * 12;
          if (u16(entry) === 0x8769) return tiff + u32(entry + 8);
        }
        return null;
      })();
      const raw = (exifPointer && readAscii(exifPointer, 0x9003)) ||
                  readAscii(firstIfd, 0x0132);
      const match = raw && raw.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
      return match ? match.slice(1).join("-").replace(/^(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})$/, "$1-$2-$3T$4:$5:$6") : null;
    }
    offset += 2 + length;
  }
  return null;
}

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireSession(request, env);
    if (auth.error) return auth.error;
    if (!await albumIsOpen(env)) return json({ error: "このアルバムは現在クローズしています。" }, 403);
    const url = new URL(request.url);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit")) || 40));
    const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
    const rows = await db(env, "photos?deleted_at=is.null&select=id,nickname,comment,original_filename,file_size_bytes,mime_type,created_at,captured_at,uploader_role&order=created_at.desc&limit=" + limit + "&offset=" + offset);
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

    stage = "read_capture_time";
    const capturedAt = auth.session.role === "GUEST_SHARED" ? null : await readCapturedAt(file).catch(() => null);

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
          file_size_bytes: file.size, mime_type: file.type, uploader_role: auth.session.role, captured_at: capturedAt,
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
