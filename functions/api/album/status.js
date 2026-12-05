import { albumIsOpen, json, requireSession } from "../_lib.js";

export async function onRequestGet({ request, env }) {
  try {
    const auth = await requireSession(request, env);
    if (auth.error) return auth.error;
    const isOpen = await albumIsOpen(env);
    return json({ isOpen });
  } catch {
    return json({ error: "アルバムの状態を取得できませんでした。" }, 500);
  }
}
