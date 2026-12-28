import { authenticateEvolution, processEvolutionWebhook, type EvoPayload } from "@/server/webhooks/evolution";
import { withScope, SYSTEM } from "@/server/db";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let payload: EvoPayload;
  try { payload = (await req.json()) as EvoPayload; } catch { return new Response("JSON inválido.", { status: 400 }); }
  const auth = await authenticateEvolution(payload.instance, req.headers.get("x-mv-webhook-secret"));
  // sessão antiga que não existe mais no sistema: descartado (evita tentativas repetidas do servidor de conexão)
  if (auth === "unknown") return new Response("Sessão desconhecida: aviso descartado.", { status: 200 });
  if (!auth) return new Response("Não autorizado.", { status: 401 });
  const history = (payload.event ?? "").toLowerCase().replace(/_/g, ".") === "messages.set";
  const ev = await withScope(SYSTEM, async (db) => {
    // histórico ao conectar (pode ser enorme): guardado e importado pela fila, em partes — resposta imediata
    const r = await db.one<{ id: number }>(`insert into webhook_events (provider, payload, processed_at) values ('evolution', $1, ${history ? "now()" : "null"}) returning id`, [payload]);
    if (history) await db.exec(`insert into jobs (type, payload, max_attempts) values ('evolution.history', $1, 5)`, [{ eventId: r.id }]);
    return r;
  });
  if (history) return new Response("ok", { status: 200 });
  try {
    await processEvolutionWebhook(payload);
    await withScope(SYSTEM, (db) => db.exec(`update webhook_events set processed_at = now() where id = $1`, [ev.id]));
  } catch (e) {
    console.error("[webhook evolution]", e);
    await withScope(SYSTEM, (db) => db.exec(`update webhook_events set error = $2 where id = $1`, [ev.id, String((e as Error)?.message ?? e).slice(0, 1000)]));
  }
  return new Response("ok", { status: 200 });
}
