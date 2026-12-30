"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { GraduationCap, Loader2, Plus, Trash2 } from "lucide-react";
import { Alert, Badge, Panel } from "@/components/ui";
import { addExampleAction, saveLearningPrefsAction, startLearningAction, updateExampleAction } from "@/app/actions/ai";
import type { AiExample, LearningStats } from "@/server/services/ai-learning";

type Data = { learned_playbook: string | null; learning_status: string; learning_error: string | null; learning_stats: LearningStats; learned_at: string | null;
  human_style: boolean; use_learning: boolean; examples: AiExample[]; sellers: { id: string; name: string; replies: number }[] };

function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (fn: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>) => start(async () => {
    const r = await fn(); setMsg(r.ok ? { ok: true, text: r.message ?? "Pronto." } : { ok: false, text: r.error }); if (r.ok) router.refresh();
  });
  const note = msg && <span role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-[14.5px] text-brand-dark" : "text-[14.5px] text-danger"}>{msg.text}</span>;
  return { pending, run, note };
}

export function LearningPanel({ data, aiReady, providerLabel }: { data: Data; aiReady: boolean; providerLabel: string | null }) {
  const [days, setDays] = useState(90);
  const [sellerIds, setSellerIds] = useState<string[]>([]);
  const [prefs, setPrefs] = useState({ playbook: data.learned_playbook ?? "", humanStyle: data.human_style, useLearning: data.use_learning });
  const learn = useAction(); const save = useAction();
  const st = data.learning_stats ?? {};
  const running = data.learning_status === "running";
  return (
    <div className="space-y-6" data-testid="agente-aprendizado">
      <Panel title="Como o agente aprende" description="Ele estuda as conversas reais da sua equipe no WhatsApp: o que o cliente perguntou e como o vendedor respondeu. As conversas que viraram venda ou negociação e as respostas rápidas valem mais.">
        <ol className="mb-5 grid gap-3 text-[15px] md:grid-cols-3">
          <li className="rounded-xl bg-brand-50 p-4"><b>1. Escolha de quem aprender</b><br />Todos os vendedores ou só os que mais vendem.</li>
          <li className="rounded-xl bg-brand-50 p-4"><b>2. O agente estuda</b><br />Guarda os melhores exemplos (sem telefones, e-mails nem nomes) e escreve o guia de comunicação da equipe.</li>
          <li className="rounded-xl bg-brand-50 p-4"><b>3. Você revisa</b><br />Ajuste o guia, desligue exemplos ruins e ensine respostas ideais.</li>
        </ol>
        <div className="grid gap-4 lg:grid-cols-[200px_1fr]">
          <div><label className="label" htmlFor="l-days">Conversas dos últimos</label>
            <select id="l-days" className="input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[30, 60, 90, 180, 365].map((d) => <option key={d} value={d}>{d} dias</option>)}</select></div>
          <div><p className="label">Aprender com</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setSellerIds([])} className={`rounded-lg border px-3 py-1.5 text-[14px] font-semibold ${sellerIds.length ? "border-line text-muted" : "border-brand bg-brand-light text-brand-dark"}`}>Toda a equipe</button>
              {data.sellers.filter((s) => s.replies > 0).map((s) => (
                <button key={s.id} type="button" onClick={() => setSellerIds(sellerIds.includes(s.id) ? sellerIds.filter((x) => x !== s.id) : [...sellerIds, s.id])}
                  className={`rounded-lg border px-3 py-1.5 text-[14px] font-semibold ${sellerIds.includes(s.id) ? "border-brand bg-brand-light text-brand-dark" : "border-line text-ink"}`}>
                  {s.name} <span className="font-normal text-muted">· {s.replies} {s.replies === 1 ? "resposta" : "respostas"}</span></button>))}
              {!data.sellers.some((s) => s.replies > 0) && <span className="text-[14px] text-muted">Ainda não há respostas de vendedores nos últimos 90 dias.</span>}
            </div></div>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button className="btn btn-primary" disabled={learn.pending || running} onClick={() => learn.run(() => startLearningAction({ days, sellerIds }))}>
            {(learn.pending || running) ? <Loader2 className="h-4 w-4 animate-spin" /> : <GraduationCap className="h-4 w-4" />}{running ? "Aprendendo…" : "Aprender com os vendedores"}</button>
          {learn.note}
        </div>
        <p className="mt-3 text-[13.5px] text-muted">
          {aiReady ? <>O guia é escrito pela IA ({providerLabel}) a partir de até 60 exemplos sem dados pessoais. Aprender de novo substitui os exemplos aprendidos e o guia (exemplos que você ensinou ficam).</>
            : <>Sem provedor de IA configurado: os exemplos são guardados, mas o guia não é escrito.</>}
        </p>
        {data.learned_at && (
          <div className="mt-4 rounded-xl border border-line p-4 text-[15px]" data-testid="agente-ultimo-aprendizado">
            <p><b>Último aprendizado:</b> {new Date(data.learned_at).toLocaleString("pt-BR")} · {st.days ?? "—"} dias</p>
            <p className="mt-1 text-muted">{st.conversations ?? 0} conversas estudadas · {st.pairs ?? 0} respostas encontradas · <b className="text-ink">{st.saved ?? 0} exemplos guardados</b> ({st.sales ?? 0} de vendas) · {st.sellers ?? 0} vendedor(es)</p>
            {st.playbook === "erro" && <p className="mt-1 text-danger">O guia não pôde ser escrito agora: {st.error}</p>}
          </div>)}
        {data.learning_status === "failed" && <div className="mt-4"><Alert>O aprendizado falhou: {data.learning_error}</Alert></div>}
      </Panel>

      <Panel title="Jeito de conversar">
        <label className="flex items-start gap-2.5 text-[15px]"><input type="checkbox" className="mt-1 h-4 w-4 accent-brand" checked={prefs.humanStyle} onChange={(e) => setPrefs({ ...prefs, humanStyle: e.target.checked })} />
          <span><b>Conversa natural (não robotizada)</b><br /><span className="text-muted">Frases curtas, acompanha o jeito de escrever de cada cliente, uma pergunta por vez, sem frases prontas; pode mandar duas mensagens seguidas como uma pessoa. Se perguntarem, diz que é a assistente virtual.</span></span></label>
        <label className="mt-4 flex items-start gap-2.5 text-[15px]"><input type="checkbox" className="mt-1 h-4 w-4 accent-brand" checked={prefs.useLearning} onChange={(e) => setPrefs({ ...prefs, useLearning: e.target.checked })} />
          <span><b>Usar o que aprendeu com os vendedores</b><br /><span className="text-muted">Segue o guia abaixo e consulta, a cada mensagem, as respostas da equipe em situações parecidas.</span></span></label>
      </Panel>

      <Panel title="Guia de comunicação da equipe" description="Escrito a partir das conversas dos vendedores. Você pode editar à vontade — o agente segue este texto. Preços e condições continuam vindo só do Contexto da empresa.">
        <textarea className="input font-[inherit]" rows={16} aria-label="Guia de comunicação" value={prefs.playbook} onChange={(e) => setPrefs({ ...prefs, playbook: e.target.value })}
          placeholder="Clique em “Aprender com os vendedores” para o agente escrever o guia — ou escreva aqui como a sua equipe atende." />
        <div className="mt-4 flex items-center justify-end gap-3">{save.note}
          <button className="btn btn-primary" disabled={save.pending} onClick={() => save.run(() => saveLearningPrefsAction(prefs))}>{save.pending && <Loader2 className="h-4 w-4 animate-spin" />}Salvar</button></div>
      </Panel>
    </div>
  );
}

const OUTCOME: Record<string, { label: string; tone: "green" | "amber" | "gray" }> = { sale: { label: "Virou venda", tone: "green" }, opportunity: { label: "Virou negociação", tone: "amber" }, replied: { label: "Cliente respondeu", tone: "gray" } };

export function ExamplesPanel({ examples }: { examples: AiExample[] }) {
  const [f, setF] = useState({ situation: "", reply: "" });
  const [q, setQ] = useState("");
  const add = useAction(); const act = useAction();
  const list = examples.filter((e) => !q.trim() || `${e.situation} ${e.reply}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="space-y-6" data-testid="agente-exemplos">
      <Panel title="Ensinar uma resposta ideal" description="Escreva uma situação comum e como você gostaria que o agente respondesse. Exemplos ensinados têm prioridade.">
        <div className="grid gap-4 lg:grid-cols-2">
          <div><label className="label" htmlFor="e-sit">O cliente diz…</label><textarea id="e-sit" className="input" rows={3} value={f.situation} onChange={(e) => setF({ ...f, situation: e.target.value })} placeholder="Ex.: achei caro" /></div>
          <div><label className="label" htmlFor="e-rep">A resposta ideal é…</label><textarea id="e-rep" className="input" rows={3} value={f.reply} onChange={(e) => setF({ ...f, reply: e.target.value })} placeholder="Ex.: Entendo! Posso te mostrar as opções de parcelamento? Muita gente fecha assim 😊" /></div>
        </div>
        <div className="mt-4 flex items-center justify-end gap-3">{add.note}
          <button className="btn btn-primary" disabled={add.pending || !f.situation.trim() || !f.reply.trim()} onClick={() => add.run(async () => { const r = await addExampleAction(f); if (r.ok) setF({ situation: "", reply: "" }); return r; })}>
            {add.pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}Ensinar</button></div>
      </Panel>
      <Panel title={`Exemplos que o agente consulta (${examples.filter((e) => e.enabled).length} ativos)`} description="Desligue os que não representam um bom atendimento."
        actions={<input className="input w-56" aria-label="Buscar exemplo" placeholder="Buscar…" value={q} onChange={(e) => setQ(e.target.value)} />}>
        {act.note && <div className="mb-3">{act.note}</div>}
        {!list.length && <p className="py-8 text-center text-muted">Nenhum exemplo ainda. Use “Aprender com os vendedores” ou ensine acima.</p>}
        <ul className="divide-y divide-line">
          {list.map((e) => (
            <li key={e.id} className={`py-3 ${e.enabled ? "" : "opacity-55"}`}>
              <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[13px]">
                {e.source === "manual" ? <Badge tone="green">Ensinado</Badge> : <Badge tone="gray">Aprendido{e.seller_name ? ` · ${e.seller_name}` : ""}</Badge>}
                {e.outcome && OUTCOME[e.outcome] && <Badge tone={OUTCOME[e.outcome].tone}>{OUTCOME[e.outcome].label}</Badge>}
                {!e.enabled && <Badge tone="gray">Desligado</Badge>}
              </div>
              <p className="text-[14.5px]"><span className="font-semibold text-muted">Cliente: </span><span className="whitespace-pre-wrap">{e.situation}</span></p>
              <p className="mt-1 rounded-lg bg-[#D9FDD3] px-3 py-1.5 text-[14.5px]"><span className="font-semibold text-brand-dark">Equipe: </span><span className="whitespace-pre-wrap">{e.reply}</span></p>
              <div className="mt-2 flex gap-2">
                <button className="btn btn-ghost btn-sm" disabled={act.pending} onClick={() => act.run(() => updateExampleAction(e.id, e.enabled ? "disable" : "enable"))}>{e.enabled ? "Desligar" : "Ligar"}</button>
                <button className="btn btn-ghost btn-sm text-danger" disabled={act.pending} aria-label="Excluir exemplo" onClick={() => { if (confirm("Excluir este exemplo?")) act.run(() => updateExampleAction(e.id, "delete")); }}><Trash2 className="h-4 w-4" />Excluir</button>
              </div>
            </li>))}
        </ul>
      </Panel>
    </div>
  );
}
