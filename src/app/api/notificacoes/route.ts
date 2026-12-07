import { cookies } from "next/headers";
import { resolveSession, SESSION_COOKIE } from "@/server/auth/core";
import { noticesSince } from "@/server/services/assignments";
import { markNotificationsRead, myNotifications } from "@/server/services/crm-automations";

export const dynamic = "force-dynamic";
const num = (v: string | null) => (v && /^\d{1,18}$/.test(v) ? Number(v) : null);
const session = async () => resolveSession((await cookies()).get(SESSION_COOKIE)?.value);

/**
 * Avisos em tempo real (consultado periodicamente pela tela):
 *  ?apos=<id>          leads distribuídos depois do id
 *  ?alertas_apos=<id>  alertas das automações do CRM depois do id
 *  ?central=1          últimos alertas + não lidos (sino do cabeçalho)
 */
export async function GET(req: Request) {
  const ctx = await session();
  if (!ctx) return Response.json({ error: "Sessão expirada." }, { status: 401 });
  if (!ctx.company) return Response.json({ last: 0, items: [], alerts: { last: 0, items: [], unread: 0 } });
  const sp = new URL(req.url).searchParams;
  const headers = { "Cache-Control": "no-store" };
  try {
    if (sp.get("central")) return Response.json(await myNotifications(ctx), { headers });
    const leads = ctx.features.includes("conversations") ? await noticesSince(ctx, num(sp.get("apos"))).catch(() => ({ last: 0, items: [] })) : { last: 0, items: [] };
    const after = num(sp.get("alertas_apos"));
    const a = await myNotifications(ctx, after ?? 0);
    const alerts = { last: a.last, unread: a.unread, items: after == null ? [] : a.items };
    return Response.json({ ...leads, alerts }, { headers });
  } catch {
    return Response.json({ last: 0, items: [], alerts: { last: 0, items: [], unread: 0 } }, { headers });
  }
}

/** Marca alertas como lidos: { id } ou { todos: true }. */
export async function POST(req: Request) {
  const ctx = await session();
  if (!ctx?.company) return Response.json({ error: "Sessão expirada." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { id?: string; todos?: boolean };
  await markNotificationsRead(ctx, body.todos ? null : body.id ?? null);
  return Response.json({ ok: true });
}
