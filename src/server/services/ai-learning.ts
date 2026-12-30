/**
 * Aprendizado do agente de IA com a comunicação dos vendedores.
 * 1) Lê as conversas reais da empresa (cliente → resposta do vendedor), dá mais peso às que viraram venda/negociação
 *    e às respostas rápidas, e guarda os melhores pares como EXEMPLOS (anonimizados) — sem custo de IA.
 * 2) Com um provedor de IA configurado, gera um GUIA DE COMUNICAÇÃO (como a equipe cumprimenta, descobre a necessidade,
 *    responde preço/objeções e fecha), editável pelo administrador.
 * No atendimento, o agente usa o guia + os exemplos mais parecidos com a mensagem do cliente.
 * Tudo isolado por empresa (filtro company_id + RLS).
 */
import { z } from "zod";
import type { AuthContext } from "../auth/core";
import { withScope, SYSTEM, type Db } from "../db";
import { forbidden, invalid, notFound } from "../errors";
import { assertCompany, assertFeature, isCompanyAdmin, scopeOf } from "../guards";
import { recordEvent } from "../events";
import { chat, isAiConfigured } from "../integrations/ai";
import { parse } from "../validation";

export type LearningStats = { conversations?: number; pairs?: number; saved?: number; sales?: number; sellers?: number; playbook?: "ok" | "sem_ia" | "erro"; days?: number; error?: string };
export type AiExample = { id: string; situation: string; reply: string; source: "learned" | "manual"; outcome: string | null; score: number; enabled: boolean; seller_name: string | null; created_at: string };

const MAX_EXAMPLES = 300;

/** Remove dados pessoais antes de guardar ou enviar à IA: telefones, e-mails, documentos e nomes conhecidos. */
export function anonymize(text: string, names: { client?: string[]; seller?: string[] } = {}) {
  let t = text
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[e-mail]")
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[documento]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[telefone]");
  const swap = (list: string[] | undefined, tag: string) => {
    for (const n of list ?? []) {
      const first = (n ?? "").trim().split(/\s+/)[0];
      if (!first || first.length < 3 || /\d/.test(first)) continue;
      t = t.replace(new RegExp(`(^|[^\\p{L}])${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}])`, "giu"), `$1${tag}`);
    }
  };
  swap(names.client, "[cliente]");
  swap(names.seller, "[vendedor]");
  return t.trim();
}

type Row = { conversation_id: string; contact_id: string; contact_name: string | null; direction: string; sender_type: string; sender_user_id: string | null;
  seller_name: string | null; body: string | null; created_at: string };
type Pair = { situation: string; reply: string; seller: string | null; conversation: string; score: number; outcome: "sale" | "opportunity" | "replied" | null };

/** Monta os pares "o que o cliente disse → como o vendedor respondeu" de cada conversa. */
export function buildPairs(rows: Row[], outcomes: Map<string, "sale" | "opportunity">): Pair[] {
  const pairs: Pair[] = [];
  const byConv = new Map<string, Row[]>();
  for (const r of rows) { const l = byConv.get(r.conversation_id) ?? []; l.push(r); byConv.set(r.conversation_id, l); }
  const useful = (b: string | null) => !!b && !/^\[[^\]]*\]$/.test(b.trim()) && b.trim().length > 1;
  for (const [conv, list] of byConv) {
    let ask: Row[] = []; let ans: Row[] = [];
    const flush = (customerAnsweredBack: boolean) => {
      if (ask.length && ans.length) {
        const situation = ask.map((r) => r.body!.trim()).join("\n").slice(-1200);
        const reply = ans.map((r) => r.body!.trim()).join("\n").slice(0, 1500);
        const words = reply.split(/\s+/).length;
        if (reply.length >= 8 && words >= 2) {
          const contactId = list[0].contact_id;
          const outcome = outcomes.get(contactId) ?? (customerAnsweredBack ? "replied" : null);
          const minutes = (new Date(ans[0].created_at).getTime() - new Date(ask[ask.length - 1].created_at).getTime()) / 60_000;
          const score = (outcome === "sale" ? 3 : outcome === "opportunity" ? 2 : outcome === "replied" ? 1 : 0) + (minutes <= 5 ? 1 : 0);
          const names = { client: [list[0].contact_name ?? ""], seller: [ans[0].seller_name ?? ""] };
          pairs.push({ situation: anonymize(situation, names), reply: anonymize(reply, names), seller: ans[0].sender_user_id, conversation: conv, score, outcome });
        }
      }
      ask = []; ans = [];
    };
    for (const r of list) {
      if (!useful(r.body)) continue;
      if (r.direction === "inbound") { if (ans.length) flush(true); ask.push(r); }
      else if (r.sender_type === "user" && ask.length) ans.push(r);
      else if (r.direction === "outbound") { if (ans.length) flush(false); else ask = []; } // disparo/IA no meio: recomeça
    }
    flush(false);
  }
  return pairs;
}

/** Junta pares repetidos e escolhe os melhores (mais peso a vendas, variedade de vendedores). */
export function selectBest(pairs: Pair[], max = MAX_EXAMPLES) {
  const seen = new Set<string>();
  const sorted = [...pairs].sort((a, b) => b.score - a.score);
  const perSeller = new Map<string, number>();
  const out: Pair[] = [];
  for (const p of sorted) {
    const key = p.reply.toLowerCase().replace(/\W+/g, " ").trim().slice(0, 120);
    if (seen.has(key)) continue;
    const n = perSeller.get(p.seller ?? "-") ?? 0;
    if (n >= Math.ceil(max * 0.6) && perSeller.size > 1) continue; // um vendedor não domina sozinho
    seen.add(key); perSeller.set(p.seller ?? "-", n + 1); out.push(p);
    if (out.length >= max) break;
  }
  return out;
}

const startSchema = z.object({ days: z.coerce.number().int().min(7).max(365).default(90), sellerIds: z.array(z.string().uuid()).max(50).default([]) });

/** Botão "Aprender com os vendedores": agenda o estudo das conversas (fila). */
export async function startLearning(ctx: AuthContext, raw: z.input<typeof startSchema>) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "ai_chatbot");
  if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador ensina o agente.");
  const i = parse(startSchema, raw);
  return withScope(scopeOf(ctx), async (db) => {
    const s = await db.one<{ learning_status: string; learned_at: string | null }>(`select learning_status, learned_at from ai_settings where company_id = $1`, [companyId]);
    if (s.learning_status === "running") throw invalid("O agente já está aprendendo. Aguarde terminar.");
    await db.exec(`update ai_settings set learning_status = 'running', learning_error = null where company_id = $1`, [companyId]);
    await db.exec(`insert into jobs (company_id, type, payload, dedupe_key, max_attempts) values ($1,'ai.learn',$2,$3,2) on conflict do nothing`,
      [companyId, { companyId, days: i.days, sellerIds: i.sellerIds }, `ai.learn:${companyId}`]);
    await recordEvent(db, ctx, companyId, "ai.learning_started", {}, { days: i.days, sellers: i.sellerIds.length });
  });
}

const PLAYBOOK_SYSTEM = `Você é um especialista em atendimento comercial pelo WhatsApp. Vai analisar conversas reais entre clientes e os vendedores de uma empresa
(dados pessoais já removidos) e escrever um GUIA DE COMUNICAÇÃO para um atendente virtual que deve conversar exatamente como os melhores vendedores dessa empresa — natural, humano, nada robotizado.
Escreva em português do Brasil, texto simples (sem markdown, sem tabelas), com estas seções em letras maiúsculas:
JEITO DE FALAR (tom, formalidade, tamanho das mensagens, expressões e gírias típicas, uso de emoji)
COMO COMEÇAM A CONVERSA
COMO DESCOBREM O QUE O CLIENTE PRECISA (perguntas que funcionam)
COMO FALAM DE PREÇO E CONDIÇÕES (a forma, não os valores)
OBJEÇÕES COMUNS E COMO RESPONDEM
COMO CONDUZEM PARA O FECHAMENTO / PRÓXIMO PASSO
FRASES QUE FUNCIONAM (até 12, curtas, reaproveitáveis)
O QUE EVITAR
Regras: baseie-se só nas conversas; dê mais peso às marcadas como VENDA; NÃO inclua nomes, telefones, valores, datas ou dados de clientes; máximo de 900 palavras.`;

/** Executado pela fila: extrai os exemplos e gera o guia. */
export async function learnJob(payload: { companyId: string; days?: number; sellerIds?: string[] }) {
  const companyId = payload.companyId;
  const days = Math.min(365, Math.max(7, Number(payload.days ?? 90)));
  const sellers = (payload.sellerIds ?? []).filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  try {
    const { best, stats } = await withScope(SYSTEM, async (db) => {
      const rows = await db.query<Row>(
        `select m.conversation_id, m.contact_id, ct.name as contact_name, m.direction, m.sender_type, m.sender_user_id, u.name as seller_name, m.body, m.created_at
           from messages m join contacts ct on ct.id = m.contact_id left join users u on u.id = m.sender_user_id
          where m.company_id = $1 and m.created_at > now() - make_interval(days => $2) and m.deleted_at is null and m.status <> 'failed'
            and m.conversation_id in (select distinct x.conversation_id from messages x where x.company_id = $1 and x.sender_type = 'user'
                                       and x.created_at > now() - make_interval(days => $2) and (cardinality($3::uuid[]) = 0 or x.sender_user_id = any($3::uuid[])) limit 3000)
          order by m.conversation_id, m.created_at limit 80000`, [companyId, days, sellers]);
      const contactIds = [...new Set(rows.map((r) => r.contact_id))];
      const outcomes = new Map<string, "sale" | "opportunity">();
      if (contactIds.length) {
        for (const o of await db.query<{ contact_id: string; kind: string }>(
          `select contact_id, 'sale' as kind from sales where company_id = $1 and contact_id = any($2::uuid[])
           union all select o.contact_id, 'opportunity' from opportunities o join pipeline_stages s on s.id = o.stage_id
            where o.company_id = $1 and o.contact_id = any($2::uuid[]) and s.kind <> 'lost'`, [companyId, contactIds]))
          if (o.kind === "sale" || !outcomes.has(o.contact_id)) outcomes.set(o.contact_id, o.kind as "sale" | "opportunity");
      }
      let pairs = buildPairs(rows, outcomes);
      if (sellers.length) pairs = pairs.filter((p) => p.seller && sellers.includes(p.seller));
      const best = selectBest(pairs);
      await db.exec(`delete from ai_examples where company_id = $1 and source = 'learned'`, [companyId]);
      for (const p of best)
        await db.exec(`insert into ai_examples (company_id, situation, reply, source, outcome, score, seller_user_id, conversation_id) values ($1,$2,$3,'learned',$4,$5,$6,$7)`,
          [companyId, p.situation, p.reply, p.outcome, p.score, p.seller, p.conversation]);
      const stats: LearningStats = { days, conversations: new Set(rows.map((r) => r.conversation_id)).size, pairs: pairs.length, saved: best.length,
        sales: best.filter((p) => p.outcome === "sale").length, sellers: new Set(best.map((p) => p.seller)).size };
      return { best, stats };
    });

    let playbook: string | null = null;
    if (!best.length) stats.playbook = undefined;
    else if (!isAiConfigured()) stats.playbook = "sem_ia";
    else {
      // amostra variada para a IA (vendas primeiro), sem dados pessoais
      const sample = best.slice(0, 60).map((p, i) => `#${i + 1}${p.outcome === "sale" ? " (VENDA)" : p.outcome === "opportunity" ? " (NEGOCIAÇÃO)" : ""}\nCLIENTE: ${p.situation.slice(0, 500)}\nVENDEDOR: ${p.reply.slice(0, 600)}`).join("\n\n");
      try {
        playbook = (await chat(PLAYBOOK_SYSTEM, [{ role: "user", content: `Conversas da empresa:\n\n${sample}` }], { effort: "medium", maxTokens: 6000 })).slice(0, 12000);
        stats.playbook = "ok";
      } catch (e) { stats.playbook = "erro"; stats.error = String((e as Error)?.message ?? e).slice(0, 300); }
    }
    await withScope(SYSTEM, async (db) => {
      await db.exec(`update ai_settings set learning_status = 'done', learning_error = $3, learning_stats = $2, learned_at = now(),
                       learned_playbook = coalesce($4, learned_playbook) where company_id = $1`, [companyId, stats, stats.error ?? null, playbook]);
      await recordEvent(db, null, companyId, "ai.learning_done", {}, stats);
    });
    return stats;
  } catch (e) {
    await withScope(SYSTEM, (db) => db.exec(`update ai_settings set learning_status = 'failed', learning_error = $2 where company_id = $1`,
      [companyId, String((e as Error)?.message ?? e).slice(0, 500)]));
    throw e;
  }
}

// ------------------------------------------------------------------ uso no atendimento

/** Exemplos mais parecidos com o que o cliente acabou de dizer (busca por palavras em português). */
export async function similarExamples(db: Db, companyId: string, text: string, limit = 4) {
  const words = [...new Set((text.toLowerCase().normalize("NFC").match(/\p{L}{3,}/gu) ?? []))].slice(0, 14);
  let rows: { situation: string; reply: string }[] = [];
  if (words.length)
    rows = await db.query<{ situation: string; reply: string }>(
      `select situation, reply from ai_examples, to_tsquery('portuguese', $2) q
        where company_id = $1 and enabled and tsv @@ q order by ts_rank(tsv, q) * (1 + score * 0.25) desc, created_at desc limit $3`,
      [companyId, words.map((w) => w.replace(/[^\p{L}]/gu, "")).filter(Boolean).join(" | "), limit]);
  if (rows.length < 2) {
    const extra = await db.query<{ situation: string; reply: string }>(
      `select situation, reply from ai_examples where company_id = $1 and enabled order by (source = 'manual') desc, score desc, created_at desc limit $2`, [companyId, limit]);
    for (const r of extra) if (rows.length < limit && !rows.some((x) => x.reply === r.reply)) rows.push(r);
  }
  return rows;
}

// ------------------------------------------------------------------ tela

export async function getLearning(ctx: AuthContext) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "ai_chatbot");
  if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador acessa o aprendizado do agente.");
  return withScope(scopeOf(ctx), async (db) => {
    const s = await db.one<{ learned_playbook: string | null; learning_status: string; learning_error: string | null; learning_stats: LearningStats; learned_at: string | null; human_style: boolean; use_learning: boolean }>(
      `select learned_playbook, learning_status, learning_error, learning_stats, learned_at, human_style, use_learning from ai_settings where company_id = $1`, [companyId]);
    const examples = await db.query<AiExample>(
      `select e.id, e.situation, e.reply, e.source, e.outcome, e.score, e.enabled, u.name as seller_name, e.created_at
         from ai_examples e left join users u on u.id = e.seller_user_id where e.company_id = $1
        order by (e.source = 'manual') desc, e.score desc, e.created_at desc limit 300`, [companyId]);
    const sellers = await db.query<{ id: string; name: string; replies: number }>(
      `select u.id, u.name, (select count(*)::int from messages m where m.company_id = $1 and m.sender_user_id = u.id and m.sender_type = 'user' and m.created_at > now() - interval '90 days') as replies
         from company_memberships cm join users u on u.id = cm.user_id where cm.company_id = $1 and cm.is_active order by u.name`, [companyId]);
    return { ...s, examples, sellers };
  });
}

const playbookSchema = z.object({ playbook: z.string().max(12000), humanStyle: z.boolean(), useLearning: z.boolean() });
export async function saveLearningPrefs(ctx: AuthContext, raw: z.input<typeof playbookSchema>) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "ai_chatbot");
  if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador ensina o agente.");
  const i = parse(playbookSchema, raw);
  await withScope(scopeOf(ctx), (db) => db.exec(`update ai_settings set learned_playbook = $2, human_style = $3, use_learning = $4 where company_id = $1`,
    [companyId, i.playbook.trim() || null, i.humanStyle, i.useLearning]));
}

const exampleSchema = z.object({ situation: z.string().trim().min(2, "Escreva o que o cliente disse.").max(1200), reply: z.string().trim().min(2, "Escreva a resposta ideal.").max(1500) });
export async function addExample(ctx: AuthContext, raw: z.input<typeof exampleSchema>) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "ai_chatbot");
  if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador ensina o agente.");
  const i = parse(exampleSchema, raw);
  await withScope(scopeOf(ctx), (db) => db.exec(`insert into ai_examples (company_id, situation, reply, source, score, created_by) values ($1,$2,$3,'manual',5,$4)`,
    [companyId, anonymize(i.situation), anonymize(i.reply), ctx.user.id]));
}

export async function updateExample(ctx: AuthContext, id: string, action: "enable" | "disable" | "delete") {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "ai_chatbot");
  if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador ensina o agente.");
  await withScope(scopeOf(ctx), async (db) => {
    const n = action === "delete" ? await db.exec(`delete from ai_examples where id = $1 and company_id = $2`, [id, companyId])
      : await db.exec(`update ai_examples set enabled = $3 where id = $1 and company_id = $2`, [id, companyId, action === "enable"]);
    if (!n) throw notFound("Exemplo não encontrado.");
  });
}

/** Resultados: IA x vendedores nos últimos N dias (consultas reais ao banco). */
export async function aiResults(ctx: AuthContext, days = 30) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "ai_chatbot");
  if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador vê os resultados do agente.");
  const d = Math.min(365, Math.max(1, Math.trunc(days)));
  return withScope(scopeOf(ctx), (db) => db.one<{ ai_conversations: number; ai_messages: number; handoffs: number; qualified: number; ai_sales: number; ai_sales_amount: string;
    human_conversations: number; human_sales: number; ai_first_minutes: string | null; human_first_minutes: string | null }>(
    `with conv as (
       select cv.id, cv.contact_id,
              exists (select 1 from messages m where m.conversation_id = cv.id and m.sender_type = 'ai' and m.created_at > now() - make_interval(days => $2)) as with_ai,
              exists (select 1 from messages m where m.conversation_id = cv.id and m.sender_type = 'user' and m.created_at > now() - make_interval(days => $2)) as with_human,
              (select min(m.created_at) from messages m where m.conversation_id = cv.id and m.direction = 'inbound' and m.created_at > now() - make_interval(days => $2)) as first_in
         from conversations cv where cv.company_id = $1 and cv.last_message_at > now() - make_interval(days => $2)),
     first_reply as (
       select c.*, (select min(m.created_at) from messages m where m.conversation_id = c.id and m.sender_type = 'ai' and m.created_at >= c.first_in) as ai_at,
                   (select min(m.created_at) from messages m where m.conversation_id = c.id and m.sender_type = 'user' and m.created_at >= c.first_in) as human_at
         from conv c where c.first_in is not null)
     select (select count(*)::int from conv where with_ai) as ai_conversations,
            (select count(*)::int from messages where company_id = $1 and sender_type = 'ai' and created_at > now() - make_interval(days => $2)) as ai_messages,
            (select count(*)::int from domain_events where company_id = $1 and type = 'ai.handoff' and created_at > now() - make_interval(days => $2)) as handoffs,
            (select count(*)::int from contact_tags ct join tags t on t.id = ct.tag_id where ct.company_id = $1 and t.name = 'Qualificado pela IA' and ct.created_at > now() - make_interval(days => $2)) as qualified,
            (select count(*)::int from sales s where s.company_id = $1 and s.sold_at > now() - make_interval(days => $2) and s.contact_id in (select contact_id from conv where with_ai)) as ai_sales,
            (select coalesce(sum(s.amount),0)::text from sales s where s.company_id = $1 and s.sold_at > now() - make_interval(days => $2) and s.contact_id in (select contact_id from conv where with_ai)) as ai_sales_amount,
            (select count(*)::int from conv where with_human and not with_ai) as human_conversations,
            (select count(*)::int from sales s where s.company_id = $1 and s.sold_at > now() - make_interval(days => $2) and s.contact_id in (select contact_id from conv where with_human and not with_ai)) as human_sales,
            (select round(avg(extract(epoch from ai_at - first_in)) / 60, 1)::text from first_reply where ai_at is not null) as ai_first_minutes,
            (select round(avg(extract(epoch from human_at - first_in)) / 60, 1)::text from first_reply where human_at is not null and ai_at is null) as human_first_minutes`,
    [companyId, d]));
}
