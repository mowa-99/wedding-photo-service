import { db, json, requireSession } from "../../_lib.js";

const encoder = new TextEncoder();
const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();
function crcUpdate(crc, bytes) {
  let value = crc;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  return value >>> 0;
}
function bytes(size, fill) {
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  fill(view);
  return out;
}
function localHeader(name) {
  return bytes(30 + name.length, v => {
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true);
    v.setUint16(6, 0x0808, true); v.setUint16(8, 0, true);
    v.setUint16(26, name.length, true); v.setUint16(28, 0, true);
  }).map((b, i, a) => i >= 30 ? name[i - 30] : b);
}
function descriptor(crc, size) {
  return bytes(16, v => { v.setUint32(0, 0x08074b50, true); v.setUint32(4, crc, true); v.setUint32(8, size, true); v.setUint32(12, size, true); });
}
function centralHeader(item) {
  return bytes(46 + item.name.length, v => {
    v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true);
    v.setUint16(8, 0x0808, true); v.setUint16(10, 0, true);
    v.setUint32(16, item.crc, true); v.setUint32(20, item.size, true); v.setUint32(24, item.size, true);
    v.setUint16(28, item.name.length, true); v.setUint32(42, item.offset, true);
  }).map((b, i) => i >= 46 ? item.name[i - 46] : b);
}
function endRecord(count, centralSize, centralOffset) {
  return bytes(22, v => {
    v.setUint32(0, 0x06054b50, true); v.setUint16(8, count, true); v.setUint16(10, count, true);
    v.setUint32(12, centralSize, true); v.setUint32(16, centralOffset, true);
  });
}
function safeName(value, fallback) {
  const cleaned = String(value || fallback).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim();
  return (cleaned || fallback).slice(0, 150);
}
export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireSession(request, env);
    if (auth.error) return auth.error;
    if (auth.session.role !== "ADMIN") return json({ error: "管理者のみダウンロードできます。" }, 403);
    if (!env.PHOTO_BUCKET) return json({ error: "写真ストレージが設定されていません。" }, 503);
    const photos = await db(env, "photos?deleted_at=is.null&select=id,storage_key,original_filename,mime_type,created_at,uploader_role&order=created_at.asc&limit=1000");
    if (!photos?.length) return json({ error: "バックアップする写真がありません。" }, 404);
    if (photos.length > 65535) return json({ error: "写真枚数がZIP形式の上限を超えています。" }, 413);

    const stream = new ReadableStream({
      async start(controller) {
        let offset = 0;
        const central = [];
        try {
          for (let i = 0; i < photos.length; i++) {
            const photo = photos[i];
            const object = await env.PHOTO_BUCKET.get(photo.storage_key);
            if (!object) throw new Error("写真データが見つかりません: " + photo.id);
            const original = safeName(photo.original_filename, "photo-" + (i + 1));
            const prefix = photo.uploader_role === "GUEST_SHARED" ? "みんなの写真" : "カメラマンの写真";
            const name = encoder.encode(prefix + "/" + String(i + 1).padStart(3, "0") + "_" + original);
            const start = offset;
            controller.enqueue(localHeader(name)); offset += 30 + name.length;
            let crc = 0xffffffff, size = 0;
            const reader = object.body.getReader();
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              crc = crcUpdate(crc, value); size += value.length;
              if (size > 0xffffffff || offset + size > 0xffffffff) throw new Error("ZIP64が必要なサイズです。");
              controller.enqueue(value); offset += value.length;
            }
            crc = (crc ^ 0xffffffff) >>> 0;
            controller.enqueue(descriptor(crc, size)); offset += 16;
            central.push({ name, crc, size, offset: start });
          }
          const centralOffset = offset;
          for (const item of central) { const part = centralHeader(item); controller.enqueue(part); offset += part.length; }
          controller.enqueue(endRecord(central.length, offset - centralOffset, centralOffset));
          controller.close();
        } catch (error) { controller.error(error); }
      }
    });
    return new Response(stream, {
      headers: {
        "content-type": "application/zip",
        "content-disposition": "attachment; filename=\"wedding-photo-backup.zip\"",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      }
    });
  } catch (error) {
    console.error("[photos/backup-zip] failed:", error?.message || error);
    return json({ error: "ZIPバックアップを作成できませんでした。" }, 500);
  }
}
