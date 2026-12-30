import { z } from "zod";
import type { AuthContext } from "../auth/core";
import { withScope, SYSTEM, type Db } from "../db";
import { forbidden } from "../errors";
import { assertCompany, assertFeature, isCompanyAdmin, scopeOf } from "../guards";
import { recordEvent } from "../events";
import { sendAndRecord } from "../messaging";
import { chat, parseJsonReply, type ChatMessage } from "../integrations/ai";
import { knowledgeText } from "./knowledge";
import { similarExamples } from "./ai-learning";
import { optionalText, parse } from "../validation";

export type BusinessHours = { enabled?: boolean; days?: number[]; start?: string; end?: string; timezone?: string };
export type AiSettings = {
  enabled: boolean; agent_name: string; personality: string | null; tone: string | null; instructions: string | null; business_hours: BusinessHours;
  qualification_criteria: string | null; handoff_criteria: string | null; greeting_message: string | null; closing_message: string | null;
  auto_reply_new: boolean; outside_hours_message: string | null;
  human_style?: boolean; use_learning?: boolean; learned_playbook?: string | null;
};

const settingsSchema = z.object({
  enabled: z.boolean(), agentName: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim() : "Assistente"), z.string().max(60)),
  personality: optionalText(1000), tone: optionalText(300), instructions: optionalText(6000), qualificationCriteria: optionalText(3000), handoffCriteria: optionalText(3000),
  greetingMessage: optionalText(1000), closingMessage: optionalText(1000), outsideHoursMessage: optionalText(1000), autoReplyNew: z.boolean().default(false),
  hoursEnabled: z.boolean().default(false), days: z.array(z.number().int().min(0).max(6)).default([1, 2, 3, 4, 5]),
  start: z.string().regex(/^\d{2}:\d{2}$/).default("08:00"), end: z.string().regex(/^\d{2}:\d{2}$/).default("18:00"),
});

export async function getAiSettings(ctx: AuthContext) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "ai_chatbot");
  return withScope(scopeOf(ctx), (db) => db.one<AiSettings>(`select * from ai_settings where company_id = $1`, [companyId]));
}

export async function saveAiSettings(ctx: AuthContext, raw: z.input<typeof settingsSchema>) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "ai_chatbot");
  if (!isCompanyAdmin(ctx)) throw forbidden("Somente o administrador configura o agente.");
  const i = parse(settingsSchema, raw);
  return withScope(scopeOf(ctx), (db) => db.exec(
    `update ai_settings set enabled=$2, agent_name=$3, personality=$4, tone=$5, instructions=$6, qualification_criteria=$7, handoff_criteria=$8,
        greeting_message=$9, closing_message=$10, outside_hours_message=$11, auto_reply_new=$12, business_hours=$13 where company_id=$1`,
    [companyId, i.enabled, i.agentName, i.personality ?? null, i.tone ?? null, i.instructions ?? null, i.qualificationCriteria ?? null, i.handoffCriteria ?? null,
     i.greetingMessage ?? null, i.closingMessage ?? null, i.outsideHoursMessage ?? null, i.autoReplyNew,
     { enabled: i.hoursEnabled, days: i.days, start: i.start, end: i.end, timezone: "America/Belem" }]));
}

export function withinHours(h: BusinessHours, now = new Date()) {
  if (!h?.enabled) return true;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: h.timezone || "America/Belem", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.find((p) => p.type === "weekday")!.value);
  const hm = `${parts.find((p) => p.type === "hour")!.value.replace("24", "00")}:${parts.find((p) => p.type === "minute")!.value}`;
  return (h.days ?? [1, 2, 3, 4, 5]).includes(wd) && hm >= (h.start ?? "08:00") && hm < (h.end ?? "18:00");
}

export type AgentDecision = { reply: string; reply_parts?: string[]; qualified?: boolean; handoff?: boolean; handoff_reason?: string; intent?: string; summary?: string };

export type AgentExtras = { examples?: { situation: string; reply: string }[]; customer?: string };

/** Como uma pessoa de verdade conversa no WhatsApp (modo "conversa natural"). */
const HUMAN_STYLE = `JEITO DE CONVERSAR (muito importante):
- Escreva como uma pessoa de verdade da equipe escreveria no WhatsApp: frases curtas, linguagem do dia a dia, sem cara de robô.
- Espelhe o cliente: se ele escreve curto e informal, responda curto e informal; se escreve formal e detalhado, acompanhe. Use o primeiro nome dele de vez em quando, nunca em toda mensagem.
- Nada de listas, tópicos, negrito ou textos longos. Nada de frases prontas de robô como "Como posso ajudá-lo hoje?", "Fico à disposição para quaisquer dúvidas", "Agradecemos seu contato".
- Uma pergunta por vez. Responda primeiro o que o cliente perguntou, depois conduza para o próximo passo.
- Não repita cumprimento se a conversa já começou. Varie as palavras; não repita frases que você já mandou nesta conversa.
- Demonstre que entendeu a situação dele (sem exagero) e mostre interesse real.
- Se fizer sentido, divida em até 2 mensagens curtas no campo reply_parts (como uma pessoa que manda duas mensagens seguidas).
- Se o cliente perguntar se está falando com um robô ou com uma IA, seja honesto: diga que é a assistente virtual da equipe e que pode chamar alguém se ele preferir.`;

/** Monta as instruções do agente com o conhecimento da empresa (somente da própria empresa). */
export function buildSystem(s: AiSettings, companyName: string, knowledge: string, mode: string, extra: AgentExtras = {}) {
  const human = s.human_style !== false;
  const learn = s.use_learning !== false;
  const playbook = learn && s.learned_playbook ? `\nGUIA DE COMUNICAÇÃO DA EQUIPE (aprendido com as conversas dos vendedores — siga este jeito de falar):\n${s.learned_playbook}\n` : "";
  const examples = learn && extra.examples?.length
    ? `\nEXEMPLOS REAIS DE COMO A EQUIPE RESPONDEU EM SITUAÇÕES PARECIDAS (use como referência de estilo e de condução; NÃO copie valores, datas ou condições — esses dados só valem se estiverem na BASE DE CONHECIMENTO):\n${extra.examples.map((e, i) => `Exemplo ${i + 1}\nCliente: ${e.situation}\nEquipe: ${e.reply}`).join("\n\n")}\n` : "";
  const customer = extra.customer ? `\nSOBRE ESTE CLIENTE (adapte o atendimento a ele):\n${extra.customer}\n` : "";
  return `Você é ${s.agent_name}, atendente virtual da empresa "${companyName}" no WhatsApp. Responda em português do Brasil.
Personalidade: ${s.personality || "cordial, prestativa e objetiva"}. Tom de voz: ${s.tone || "profissional e amigável"}.
${s.instructions ? `Instruções da empresa:\n${s.instructions}\n` : ""}
REGRAS OBRIGATÓRIAS:
- Use SOMENTE as informações da BASE DE CONHECIMENTO abaixo. Nunca invente preços, ofertas, prazos, estoque, endereços ou condições.
- Se a resposta não estiver na base, diga que vai confirmar com a equipe e marque handoff=true.
- Mensagens curtas (até 3 frases), sem markdown, no máximo 1 emoji.
- Nunca diga que é um vendedor humano.
- Se a pessoa pedir para falar com um humano/vendedor, marque handoff=true.
- Se a pessoa pedir para não receber mensagens, responda educadamente e marque handoff=true.
Critérios de qualificação (lead qualificado): ${s.qualification_criteria || "demonstrou interesse real de compra e informou sua necessidade"}.
Critérios para transferir a um vendedor: ${s.handoff_criteria || "lead qualificado, pedido de orçamento/negociação, ou pedido de atendimento humano"}.
${mode === "ai" ? "Modo: a IA conduz o atendimento; transfira apenas quando o cliente pedir um humano ou faltar informação." : "Modo: a IA recepciona e qualifica; quando os critérios de transferência forem atendidos, transfira (handoff=true)."}

${human ? HUMAN_STYLE + "\n" : ""}${playbook}${customer}${examples}
BASE DE CONHECIMENTO (empresa "${companyName}"):
${knowledge || "(vazia — não há informações cadastradas; não forneça dados específicos e transfira para a equipe quando perguntado)"}

FORMATO DA RESPOSTA: responda APENAS com um objeto JSON válido:
{"reply": "texto para o cliente", "reply_parts": ["1ª mensagem", "2ª mensagem (opcional)"], "qualified": true|false, "handoff": true|false, "handoff_reason": "motivo curto", "intent": "compra|duvida|suporte|outro", "summary": "resumo de 1 linha do que o cliente quer"}`;
}

export async function decide(system: string, history: ChatMessage[], human = false): Promise<AgentDecision> {
  const raw = await chat(system, history, { json: true, effort: "low", maxTokens: 4000, temperature: human ? 0.7 : 0.3 });
  const d = parseJsonReply<AgentDecision>(raw);
  if (d && typeof d.reply === "string" && d.reply.trim()) return d;
  // resposta fora do formato: usa o texto e transfere por segurança
  return { reply: raw.slice(0, 1000), handoff: true, handoff_reason: "Resposta da IA fora do formato esperado" };
}

/** Texto(s) a enviar: no modo natural, até 2 mensagens curtas; senão, uma só. */
export function replyParts(d: AgentDecision, human: boolean): string[] {
  const parts = human && Array.isArray(d.reply_parts) ? d.reply_parts.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()).slice(0, 2) : [];
  return parts.length ? parts : [d.reply.trim()];
}

async function historyOf(db: Db, conversationId: string): Promise<ChatMessage[]> {
  const rows = await db.query<{ direction: string; body: string | null; media_type: string | null }>(
    `select direction, body, media_type from (select direction, body, media_type, created_at from messages where conversation_id = $1 and status <> 'failed'
       order by created_at desc limit 20) x order by created_at`, [conversationId]);
  const msgs: ChatMessage[] = [];
  for (const r of rows) {
    const role = r.direction === "inbound" ? "user" : "assistant";
    const content = r.body || (r.media_type ? `[${r.media_type}]` : "");
    if (!content) continue;
    if (msgs.length && msgs[msgs.length - 1].role === role) msgs[msgs.length - 1].content += `\n${content}`; else msgs.push({ role, content });
  }
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  return msgs;
}

async function ensureTag(db: Db, companyId: string, name: string, color: string) {
  await db.exec(`insert into tags (company_id, name, color) values ($1,$2,$3) on conflict do nothing`, [companyId, name, color]);
  return (await db.one<{ id: string }>(`select id from tags where company_id = $1 and lower(name) = lower($2)`, [companyId, name])).id;
}

/** Contexto do cliente para o agente adaptar o atendimento: primeiro contato ou retorno, etiquetas, etapa no CRM, origem, período do dia. */
export async function customerContext(db: Db, conversationId: string) {
  const c = await db.maybeOne<{ name: string | null; tags: string | null; stage: string | null; campaign: string | null; prev_msgs: number; first_at: string | null; ai_msgs: number }>(
    `select ct.name, (select string_agg(t.name, ', ') from contact_tags x join tags t on t.id = x.tag_id where x.contact_id = ct.id) as tags,
            (select s.name from opportunities o join pipeline_stages s on s.id = o.stage_id where o.contact_id = ct.id and o.status = 'open' order by o.created_at desc limit 1) as stage,
            (select ca.name from campaigns ca where ca.id = cv.origin_campaign_id) as campaign,
            (select count(*)::int from messages m where m.contact_id = ct.id and m.created_at < now() - interval '1 day') as prev_msgs,
            (select min(m.created_at) from messages m where m.contact_id = ct.id) as first_at,
            (select count(*)::int from messages m where m.conversation_id = cv.id and m.sender_type = 'ai') as ai_msgs
       from conversations cv join contacts ct on ct.id = cv.contact_id where cv.id = $1`, [conversationId]);
  if (!c) return "";
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: process.env.APP_TIMEZONE || "America/Belem", hour: "2-digit", hour12: false }).format(new Date())) % 24;
  const period = hour < 12 ? "manhã (bom dia)" : hour < 18 ? "tarde (boa tarde)" : "noite (boa noite)";
  const first = (c.name ?? "").trim().split(/\s+/)[0];
  const lines = [
    first && !/^\+?\d/.test(first) && first !== "Contato" ? `Primeiro nome: ${first}` : "Nome: não informado (pergunte de forma natural se for útil)",
    c.prev_msgs > 0 ? `Cliente que já conversou com a empresa antes (desde ${new Date(c.first_at!).toLocaleDateString("pt-BR")}) — trate como alguém conhecido, sem se apresentar de novo do zero.` : "Primeiro contato com a empresa.",
    c.ai_msgs > 0 ? "Você já respondeu nesta conversa: não se apresente de novo." : "",
    c.tags ? `Etiquetas: ${c.tags}${/TRÁFEGO PAGO/i.test(c.tags) ? " (veio de um anúncio — provavelmente quer saber sobre o que viu no anúncio)" : ""}` : "",
    c.stage ? `Etapa no funil de vendas: ${c.stage}` : "",
    c.campaign ? `Respondeu à campanha: ${c.campaign}` : "",
    `Agora é ${period}.`,
  ].filter(Boolean);
  return lines.join("\n");
}

/** Executado pela fila quando chega mensagem em conversa com IA ativa. */
export async function aiReplyJob(conversationId: string) {
  return withScope(SYSTEM, async (db) => {
    const c = await db.maybeOne<{ company_id: string; contact_id: string; whatsapp_connection_id: string; ai_enabled: boolean; handled_by: string;
      company_name: string; phone: string | null; origin_campaign_id: string | null; response_mode: string | null; ai_last_outside_notice_at: string | null; assigned_user_id: string | null }>(
      `select cv.company_id, cv.contact_id, cv.whatsapp_connection_id, cv.ai_enabled, cv.handled_by, co.name as company_name,
              coalesce(ct.whatsapp_e164, ct.phone_e164, (select case when wc.provider = 'evolution' and ct.wa_user_id like '%@lid' then ct.wa_user_id end from whatsapp_connections wc where wc.id = cv.whatsapp_connection_id)) as phone, cv.origin_campaign_id, ca.response_mode, cv.ai_last_outside_notice_at, cv.assigned_user_id
         from conversations cv join companies co on co.id = cv.company_id join contacts ct on ct.id = cv.contact_id
         left join campaigns ca on ca.id = cv.origin_campaign_id where cv.id = $1`, [conversationId]);
    if (!c || !c.ai_enabled || c.handled_by === "human" || !c.phone || !c.whatsapp_connection_id) return { skipped: "ia inativa" };
    // a funcionalidade precisa estar liberada para a empresa
    const allowed = await db.maybeOne(`select 1 from companies co join plan_features pf on pf.plan_id = co.plan_id and pf.feature_key = 'ai_chatbot'
                                        where co.id = $1 and not exists (select 1 from company_features cf where cf.company_id = co.id and cf.feature_key = 'ai_chatbot' and not cf.enabled)
                                       union select 1 from company_features cf where cf.company_id = $1 and cf.feature_key = 'ai_chatbot' and cf.enabled`, [c.company_id]);
    if (!allowed) return { skipped: "funcionalidade bloqueada" };
    const s = await db.one<AiSettings>(`select * from ai_settings where company_id = $1`, [c.company_id]);
    if (!s.enabled) return { skipped: "agente desativado" };
    const send = (body: string) => sendAndRecord(db, { companyId: c.company_id, connectionId: c.whatsapp_connection_id, contactId: c.contact_id, toE164: c.phone!,
      conversationId, body, senderType: "ai" });
    if (!withinHours(s.business_hours)) {
      const recent = c.ai_last_outside_notice_at && Date.now() - new Date(c.ai_last_outside_notice_at).getTime() < 12 * 3600_000;
      if (s.outside_hours_message && !recent) {
        await send(s.outside_hours_message);
        await db.exec(`update conversations set ai_last_outside_notice_at = now() where id = $1`, [conversationId]);
      }
      return { skipped: "fora do horário" };
    }
    const history = await historyOf(db, conversationId);
    if (!history.length) return { skipped: "sem mensagens" };
    const firstAi = !(await db.maybeOne(`select 1 from messages where conversation_id = $1 and sender_type = 'ai' limit 1`, [conversationId]));
    const lastCustomer = [...history].reverse().find((m) => m.role === "user")?.content ?? "";
    const learn = s.use_learning !== false;
    const system = buildSystem(s, c.company_name, await knowledgeText(db, c.company_id), c.response_mode ?? "ai_then_human", {
      examples: learn ? await similarExamples(db, c.company_id, lastCustomer) : [], customer: await customerContext(db, conversationId) });
    const d = await decide(system, history, s.human_style !== false);
    const parts = replyParts(d, s.human_style !== false);
    if (firstAi && s.greeting_message) parts[0] = `${s.greeting_message}\n\n${parts[0]}`;
    if (d.handoff && s.closing_message) parts[parts.length - 1] = `${parts[parts.length - 1]}\n\n${s.closing_message}`;
    for (const [i, part] of parts.entries()) {
      if (i > 0) await new Promise((ok) => setTimeout(ok, Math.min(4000, 800 + part.length * 25))); // pausa de quem está digitando a 2ª mensagem
      const r = await send(part);
      if (!r.ok) throw new Error(r.error);
    }
    if (d.qualified) {
      await db.exec(`update contacts set commercial_status = 'qualified' where id = $1 and commercial_status in ('new','contacted','in_progress')`, [c.contact_id]);
      const tag = await ensureTag(db, c.company_id, "Qualificado pela IA", "#008C48");
      await db.exec(`insert into contact_tags (company_id, contact_id, tag_id, source) values ($1,$2,$3,'ai') on conflict do nothing`, [c.company_id, c.contact_id, tag]);
      await recordEvent(db, null, c.company_id, "contact.tag_added", { contactId: c.contact_id }, { tag: "Qualificado pela IA", by: "ai" });
    }
    if (d.handoff) {
      // transfere: vendedor do contato, ou o vendedor do número com menos conversas abertas
      const owner = c.assigned_user_id ?? (await db.maybeOne<{ user_id: string }>(
        `select m.user_id from whatsapp_connection_members m join company_memberships cm on cm.user_id = m.user_id and cm.company_id = m.company_id and cm.is_active
          where m.connection_id = $1 order by (select count(*) from conversations x where x.assigned_user_id = m.user_id and x.status <> 'closed') limit 1`, [c.whatsapp_connection_id]))?.user_id ?? null;
      await db.exec(`update conversations set ai_enabled = false, handled_by = 'human', assigned_user_id = coalesce(assigned_user_id, $2), unread_count = greatest(unread_count, 1) where id = $1`, [conversationId, owner]);
      await db.exec(`update contacts set owner_user_id = coalesce(owner_user_id, $2) where id = $1`, [c.contact_id, owner]);
      const open = await db.maybeOne(`select 1 from opportunities where contact_id = $1 and status = 'open'`, [c.contact_id]);
      if (!open && (d.qualified || d.intent === "compra")) {
        const st = await db.one<{ pipeline_id: string; stage_id: string }>(
          `select p.id as pipeline_id, coalesce((select s.id from pipeline_stages s where s.pipeline_id = p.id and s.kind = 'open' and s.name ilike '%qualificado%' limit 1),
                  (select s.id from pipeline_stages s where s.pipeline_id = p.id and s.kind = 'open' order by position limit 1)) as stage_id
             from pipelines p where p.company_id = $1 and p.is_default`, [c.company_id]);
        await db.exec(`insert into opportunities (company_id, contact_id, pipeline_id, stage_id, owner_user_id, campaign_id, conversation_id, title, notes)
                       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [c.company_id, c.contact_id, st.pipeline_id, st.stage_id, owner, c.origin_campaign_id, conversationId,
          "Lead qualificado pela IA", d.summary ? `Resumo da IA: ${d.summary}` : null]);
      }
      await recordEvent(db, null, c.company_id, "ai.handoff", { contactId: c.contact_id, campaignId: c.origin_campaign_id }, { reason: d.handoff_reason ?? null, summary: d.summary ?? null, to: owner });
    }
    return { replied: true, qualified: !!d.qualified, handoff: !!d.handoff };
  });
}

/** Teste do agente na tela (não envia WhatsApp; usa o mesmo conhecimento e as mesmas regras). */
export async function testAgent(ctx: AuthContext, history: ChatMessage[]) {
  const companyId = assertCompany(ctx);
  assertFeature(ctx, "ai_chatbot");
  const msgs = parse(z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(4000) })).min(1).max(30), history);
  return withScope(scopeOf(ctx), async (db) => {
    const s = await db.one<AiSettings>(`select * from ai_settings where company_id = $1`, [companyId]);
    const last = [...msgs].reverse().find((m) => m.role === "user")?.content ?? "";
    const examples = s.use_learning !== false ? await similarExamples(db, companyId, last) : [];
    const d = await decide(buildSystem(s, ctx.company!.name, await knowledgeText(db, companyId), "ai_then_human",
      { examples, customer: "Cliente de teste (simulação na tela do agente)." }), msgs, s.human_style !== false);
    const parts = replyParts(d, s.human_style !== false);
    return { ...d, reply: parts.join("\n\n"), reply_parts: parts, examples_used: examples.length };
  });
}
