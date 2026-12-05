import { getSession, json } from "../_lib.js";

export async function onRequestGet({ request, env }) {
  try {
    const session = await getSession(request, env);
    if (!session) return json({ authenticated: false }, 200);
    return json({ authenticated: true, user: { role: session.role, displayName: session.display_name } });
  } catch {
    return json({ error: "セッションを確認できませんでした。" }, 500);
  }
}
