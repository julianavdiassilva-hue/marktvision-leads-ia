import { cookies } from "next/headers";
import { resolveSession, SESSION_COOKIE } from "@/server/auth/core";
import { noticesSince } from "@/server/services/assignments";

export const dynamic = "force-dynamic";

/** Avisos de leads distribuídos (consultado periodicamente pela tela). ?apos=<id> devolve só os novos. */
export async function GET(req: Request) {
  const ctx = await resolveSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!ctx) return Response.json({ error: "Sessão expirada." }, { status: 401 });
  if (!ctx.company || !ctx.features.includes("conversations")) return Response.json({ last: 0, items: [] });
  const raw = new URL(req.url).searchParams.get("apos");
  const after = raw && /^\d{1,18}$/.test(raw) ? Number(raw) : null;
  try {
    return Response.json(await noticesSince(ctx, after), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ last: after ?? 0, items: [] });
  }
}
