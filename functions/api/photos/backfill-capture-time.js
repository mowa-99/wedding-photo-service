import { checkCsrf, db, json, requireSession } from "../_lib.js";

function exifCaptureTime(bytes) {
  if (bytes.length < 12) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(0) !== 0xffd8) return null;
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (view.getUint8(offset) !== 0xff) break;
    const marker = view.getUint8(offset + 1);
    const length = view.getUint16(offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) break;
    if (marker === 0xe1 && length >= 14 &&
        String.fromCharCode(...bytes.subarray(offset + 4, offset + 10)) === "Exif\0\0") {
      const tiff = offset + 10;
      const little = view.getUint16(tiff) === 0x4949;
      const u16 = p => view.getUint16(p, little);
      const u32 = p => view.getUint32(p, little);
      if (u16(tiff + 2) !== 42) return null;
      const firstIfd = tiff + u32(tiff + 4);
      const readAscii = (ifd, tag) => {
        if (ifd < tiff || ifd + 2 > bytes.length) return null;
        const count = u16(ifd);
        for (let i = 0; i < count; i++) {
          const entry = ifd + 2 + i * 12;
          if (entry + 12 > bytes.length) return null;
          if (u16(entry) !== tag) continue;
          const n = u32(entry + 4);
          const pos = n <= 4 ? entry + 8 : tiff + u32(entry + 8);
          if (n < 19 || pos < tiff || pos + 19 > bytes.length) return null;
          return String.fromCharCode(...bytes.subarray(pos, pos + 19)).trim().replace(/\0.*$/, "");
        }
        return null;
      };
      let exifIfd = null;
      if (firstIfd + 2 <= bytes.length) {
        for (let i = 0, n = u16(firstIfd); i < n; i++) {
          const entry = firstIfd + 2 + i * 12;
          if (entry + 12 > bytes.length) break;
          if (u16(entry) === 0x8769) {
            exifIfd = tiff + u32(entry + 8);
            break;
          }
        }
      }
      const raw = (exifIfd && readAscii(exifIfd, 0x9003)) || readAscii(firstIfd, 0x0132);
      const match = raw && raw.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
      return match ? match[1]+"-"+match[2]+"-"+match[3]+"T"+match[4]+":"+match[5]+":"+match[6] : null;
    }
    offset += 2 + length;
  }
  return null;
}

export async function onRequestPost({ request, env }) {
  try {
    const auth = await requireSession(request, env);
    if (auth.error) return auth.error;
    if (auth.session.role !== "ADMIN") return json({ error: "管理者のみ実行できます。" }, 403);
    if (!checkCsrf(request)) return json({ error: "リクエストを確認できませんでした。（CSRF確認）" }, 403);
    if (!env.PHOTO_BUCKET) return json({ error: "写真ストレージが設定されていません。" }, 503);

    const rows = await db(env, "photos?deleted_at=is.null&uploader_role=neq.GUEST_SHARED&captured_at=is.null&select=id,storage_key,created_at,mime_type&order=created_at.asc&limit=8");
    let updated = 0;
    let missing = 0;
    for (const photo of rows || []) {
      let capturedAt = null;
      if (photo.mime_type === "image/jpeg") {
        const object = await env.PHOTO_BUCKET.get(photo.storage_key);
        if (object) {
          try {
            capturedAt = exifCaptureTime(new Uint8Array(await object.arrayBuffer()));
          } catch {}
        }
      }
      // No EXIF or unsupported format: persist upload time as the fallback,
      // so this record is not repeatedly scanned by subsequent batches.
      const value = capturedAt || (photo.created_at ? photo.created_at.replace(/Z$/, "") : null);
      if (!value) { missing++; continue; }
      await db(env, "photos?id=eq." + encodeURIComponent(photo.id), {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ captured_at: value }),
      });
      updated++;
    }
    return json({ ok: true, scanned: (rows || []).length, updated, missing, hasMore: (rows || []).length === 8 });
  } catch (error) {
    console.error("[photos/backfill-capture-time] failed:", error?.message || error);
    return json({ error: "既存写真の撮影日時を補完できませんでした。", detail: String(error?.message || "unknown").slice(0, 180) }, 500);
  }
}
