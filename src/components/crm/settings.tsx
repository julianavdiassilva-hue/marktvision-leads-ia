"use client";
import clsx from "clsx";
import { useState, useTransition } from "react";
import { ArrowDown, ArrowUp, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Modal } from "@/components/forms";
import {
  automationAction, cardFieldsAction, deletePipelineAction, deleteStageAction, moveStageAction, savePipelineAction, saveStageAction,
} from "@/app/actions/crm";
import { CARD_FIELDS, type CardField, type CrmAutomation } from "@/lib/crm";
import type { Pipeline, Stage } from "@/server/services/crm";

type Res = { ok: boolean; error?: string; message?: string };
export const STAGE_COLORS = ["#94A3B8", "#38BDF8", "#2563EB", "#7C3AED", "#F97316", "#EAB308", "#16A34A", "#DC2626", "#0D9488", "#DB2777", "#008C48", "#64748B"];

function useRun(onDone: (msg?: string) => void) {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const run = (fn: () => Promise<Res>, after?: () => void) => start(async () => {
    const r = await fn();
    if (!r.ok) setErr(r.error ?? "Não foi possível salvar.");
    else { setErr(null); after?.(); onDone(r.message); }
  });
  return { pending, err, run, setErr };
}
const ErrorMsg = ({ err }: { err: string | null }) => err ? <p role="alert" className="mt-3 rounded-lg bg-danger-light px-3 py-2 text-[14px] font-medium text-danger">{err}</p> : null;

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Cor da etapa">
      {STAGE_COLORS.map((c) => (
        <button key={c} type="button" role="radio" aria-checked={value === c} aria-label={`Cor ${c}`} onClick={() => onChange(c)}
          className={clsx("h-7 w-7 rounded-full ring-offset-2 transition", value === c ? "ring-2 ring-ink" : "hover:scale-110")} style={{ background: c }} />
      ))}
    </div>
  );
}

/** Editar (ou criar) uma etapa: nome, cor e prazo máximo de atendimento (SLA). */
export function StageEditModal({ stage, pipelineId, onClose, onDone }: { stage: Stage | "new" | null; pipelineId: string; onClose: () => void; onDone: (msg?: string) => void }) {
  const s = stage && stage !== "new" ? stage : null;
  const [name, setName] = useState(s?.name ?? "");
  const [color, setColor] = useState(s?.color ?? STAGE_COLORS[2]);
  const [sla, setSla] = useState(s?.sla_hours ? String(s.sla_hours) : "");
  const { pending, err, run } = useRun(onDone);
  if (!stage) return null;
  return (
    <Modal open onClose={onClose} title={s ? `Editar etapa “${s.name}”` : "Nova etapa"} description="O prazo da etapa gera alerta quando a negociação fica parada além do tempo definido.">
      <label className="label" htmlFor="st-name">Nome da etapa</label>
      <input id="st-name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Ex.: Visita técnica" />
      <p className="label mt-4">Cor</p>
      <ColorPicker value={color} onChange={setColor} />
      {(!s || s.kind === "open") && (<>
        <label className="label mt-4" htmlFor="st-sla">Prazo máximo na etapa (horas) <span className="font-normal text-muted">— opcional</span></label>
        <input id="st-sla" className="input w-40" inputMode="numeric" value={sla} onChange={(e) => setSla(e.target.value.replace(/\D/g, ""))} placeholder="Ex.: 24" />
      </>)}
      <ErrorMsg err={err} />
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <button className="btn btn-primary" disabled={pending || !name.trim()} onClick={() => run(() => saveStageAction(name, color, s?.id, sla ? Number(sla) : null, pipelineId), onClose)}>
          {pending && <Loader2 className="h-4 w-4 animate-spin" />}Salvar etapa</button>
      </div>
    </Modal>
  );
}

/** Excluir etapa: se houver negociações, pede para qual etapa transferi-las. */
export function StageDeleteModal({ stage, stages, onClose, onDone }: { stage: Stage | null; stages: Stage[]; onClose: () => void; onDone: (msg?: string) => void }) {
  const targets = stages.filter((x) => x.kind === "open" && x.id !== stage?.id);
  const [to, setTo] = useState("");
  const { pending, err, run } = useRun(onDone);
  if (!stage) return null;
  return (
    <Modal open onClose={onClose} title={`Excluir etapa “${stage.name}”`} description={stage.count ? `Há ${stage.count} negociação(ões) nesta etapa (no quadro). Escolha para onde transferi-las.` : "A etapa não possui negociações no quadro."}>
      <label className="label" htmlFor="st-transfer">Transferir negociações para</label>
      <select id="st-transfer" className="input" value={to} onChange={(e) => setTo(e.target.value)}>
        <option value="">{stage.count ? "Escolha a etapa…" : "Não transferir (etapa vazia)"}</option>
        {targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <ErrorMsg err={err} />
      <div className="mt-5 flex justify-end gap-2">
        <button className="btn btn-secondary" onClick={onClose}>Cancelar</button>
        <button className="btn btn-danger" disabled={pending} onClick={() => run(() => deleteStageAction(stage.id, to || null), onClose)}><Trash2 className="h-4 w-4" />Excluir etapa</button>
      </div>
    </Modal>
  );
}

/** Personalização do CRM (administrador): funis, etapas, campos dos cartões e automações. */
export function SettingsModal({ open, onClose, onDone, pipeline, pipelines, stages, cardFields, automation }: {
  open: boolean; onClose: () => void; onDone: (msg?: string, goPipeline?: string) => void;
  pipeline: Pipeline; pipelines: Pipeline[]; stages: Stage[]; cardFields: CardField[]; automation: CrmAutomation;
}) {
  const [tab, setTab] = useState<"etapas" | "funis" | "campos" | "automacoes">("etapas");
  const [editStage, setEditStage] = useState<Stage | "new" | null>(null);
  const [delStage, setDelStage] = useState<Stage | null>(null);
  const { pending, err, run } = useRun((m) => onDone(m));
  const [fields, setFields] = useState<CardField[]>(cardFields);
  const [auto, setAuto] = useState<CrmAutomation>(automation);
  const [newPipe, setNewPipe] = useState("");
  const [rename, setRename] = useState<Record<string, string>>({});
  if (!open) return null;
  const tabs: [typeof tab, string][] = [["etapas", "Etapas"], ["funis", "Funis"], ["campos", "Campos dos cartões"], ["automacoes", "Automações e alertas"]];
  return (
    <>
      <Modal open onClose={onClose} wide title="Personalizar CRM" description={`Funil: ${pipeline.name}. As alterações valem para toda a empresa.`}>
        <nav className="-mt-1 mb-4 flex flex-wrap gap-1 rounded-lg bg-surface p-1">
          {tabs.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={clsx("rounded-md px-3 py-1.5 text-[14px] font-semibold", tab === k ? "bg-white text-brand-dark shadow-sm" : "text-muted hover:text-ink")}>{l}</button>)}
        </nav>

        {tab === "etapas" && (
          <div>
            <ul className="divide-y divide-line rounded-xl border border-line">
              {stages.map((s, i) => (
                <li key={s.id} className="flex items-center gap-2 px-3 py-2.5">
                  <span className="h-3.5 w-3.5 shrink-0 rounded-full" style={{ background: s.color }} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold">{s.name}</span>
                    <span className="text-[12.5px] text-muted">{s.kind === "won" ? "Etapa de venda (fixa)" : s.kind === "lost" ? "Etapa de perda (fixa)" : s.sla_hours ? `Prazo: ${s.sla_hours} h` : "Sem prazo"} · {s.count} no quadro</span></span>
                  {s.kind === "open" && <>
                    <button aria-label={`Subir ${s.name}`} disabled={pending || i === 0} className="rounded p-1.5 text-muted hover:bg-surface hover:text-ink disabled:opacity-30" onClick={() => run(() => moveStageAction(s.id, -1))}><ArrowUp className="h-4 w-4" /></button>
                    <button aria-label={`Descer ${s.name}`} disabled={pending || stages[i + 1]?.kind !== "open"} className="rounded p-1.5 text-muted hover:bg-surface hover:text-ink disabled:opacity-30" onClick={() => run(() => moveStageAction(s.id, 1))}><ArrowDown className="h-4 w-4" /></button>
                  </>}
                  <button aria-label={`Editar ${s.name}`} className="rounded p-1.5 text-muted hover:bg-surface hover:text-ink" onClick={() => setEditStage(s)}><Pencil className="h-4 w-4" /></button>
                  {s.kind === "open" && <button aria-label={`Excluir ${s.name}`} className="rounded p-1.5 text-muted hover:bg-danger-light hover:text-danger" onClick={() => setDelStage(s)}><Trash2 className="h-4 w-4" /></button>}
                </li>
              ))}
            </ul>
            <button className="btn btn-secondary mt-3" onClick={() => setEditStage("new")}><Plus className="h-4 w-4" />Nova etapa</button>
          </div>
        )}

        {tab === "funis" && (
          <div>
            <p className="mb-3 text-[14px] text-muted">Use funis diferentes para produtos ou processos distintos (ex.: Vendas, Pós-venda, Revenda). Cada funil nasce com as 8 etapas padrão.</p>
            <ul className="divide-y divide-line rounded-xl border border-line">
              {pipelines.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                  <input className="input min-w-[180px] flex-1 py-1.5" aria-label={`Nome do funil ${p.name}`} value={rename[p.id] ?? p.name} onChange={(e) => setRename({ ...rename, [p.id]: e.target.value })} />
                  {p.is_default && <span className="rounded bg-brand-light px-2 py-0.5 text-[12px] font-semibold text-brand-dark">Principal</span>}
                  <button className="btn btn-secondary btn-sm" disabled={pending || !(rename[p.id] ?? "").trim() || rename[p.id] === p.name} onClick={() => run(() => savePipelineAction(rename[p.id], p.id))}>Renomear</button>
                  {!p.is_default && <button aria-label={`Excluir funil ${p.name}`} className="rounded p-1.5 text-muted hover:bg-danger-light hover:text-danger" disabled={pending}
                    onClick={() => { if (confirm(`Excluir o funil “${p.name}”? Só é possível quando não há negociações nele.`)) run(() => deletePipelineAction(p.id), () => p.id === pipeline.id && onDone(undefined, "")); }}><Trash2 className="h-4 w-4" /></button>}
                </li>
              ))}
            </ul>
            <div className="mt-3 flex gap-2">
              <input className="input" aria-label="Novo funil" placeholder="Nome do novo funil" value={newPipe} onChange={(e) => setNewPipe(e.target.value)} />
              <button className="btn btn-primary" disabled={pending || !newPipe.trim()} onClick={() => start2(newPipe)}><Plus className="h-4 w-4" />Criar funil</button>
            </div>
          </div>
        )}

        {tab === "campos" && (
          <div>
            <p className="mb-3 text-[14px] text-muted">Escolha o que aparece nos cartões do Kanban deste funil. O nome do cliente e a situação do atendimento sempre aparecem.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {CARD_FIELDS.map((f) => (
                <label key={f.key} className={clsx("flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-[15px]", fields.includes(f.key) ? "border-brand/40 bg-brand-50" : "border-line")}>
                  <input type="checkbox" className="h-4 w-4 accent-brand" checked={fields.includes(f.key)} onChange={(e) => setFields(e.target.checked ? [...fields, f.key] : fields.filter((x) => x !== f.key))} />{f.label}
                </label>
              ))}
            </div>
            <div className="mt-4 flex justify-end"><button className="btn btn-primary" disabled={pending} onClick={() => run(() => cardFieldsAction(pipeline.id, fields))}>Salvar campos</button></div>
          </div>
        )}

        {tab === "automacoes" && (
          <div className="space-y-4">
            <p className="text-[14px] text-muted">As verificações rodam automaticamente a cada 5 minutos e geram alertas no sino do topo da tela (e aviso sonoro). A movimentação entre etapas é registrada no histórico sempre.</p>
            <div className="grid gap-3 sm:grid-cols-3">
              <NumField id="a-new" label="Lead sem atendimento após (min)" value={auto.newLeadMinutes} onChange={(v) => setAuto({ ...auto, newLeadMinutes: v })} />
              <NumField id="a-stale" label="Negociação parada após (dias)" value={auto.staleDays} onChange={(v) => setAuto({ ...auto, staleDays: v })} />
              <NumField id="a-rem" label="Lembrete antes do retorno (min)" value={auto.followupReminderMinutes} onChange={(v) => setAuto({ ...auto, followupReminderMinutes: v })} />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {([["notifyNewLead", "Alertar novos leads sem atendimento"], ["notifyOverdue", "Alertar retornos atrasados e lembrar retornos"], ["notifyStale", "Alertar negociações paradas"],
                ["notifySla", "Alertar prazo da etapa estourado"], ["notifyManager", "Avisar o gestor sobre gargalos"]] as [keyof CrmAutomation, string][]).map(([k, l]) => (
                <label key={k} className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-line px-3 py-2 text-[15px]">
                  <input type="checkbox" className="h-4 w-4 accent-brand" checked={!!auto[k]} onChange={(e) => setAuto({ ...auto, [k]: e.target.checked })} />{l}
                </label>
              ))}
              <p className="flex items-center gap-2.5 rounded-lg border border-line bg-surface px-3 py-2 text-[14px] text-muted">Motivo de perda: sempre obrigatório</p>
            </div>
            <div className="flex justify-end"><button className="btn btn-primary" disabled={pending} onClick={() => run(() => automationAction(auto))}>Salvar automações</button></div>
          </div>
        )}
        <ErrorMsg err={err} />
        {pending && <p className="mt-2 inline-flex items-center gap-2 text-[14px] text-muted"><Loader2 className="h-4 w-4 animate-spin" />Salvando…</p>}
      </Modal>
      <StageEditModal key={editStage === "new" ? "new" : editStage?.id ?? "none"} stage={editStage} pipelineId={pipeline.id} onClose={() => setEditStage(null)} onDone={(m) => onDone(m)} />
      <StageDeleteModal key={delStage?.id ?? "none-del"} stage={delStage} stages={stages} onClose={() => setDelStage(null)} onDone={(m) => onDone(m)} />
    </>
  );
  function start2(name: string) {
    run(async () => {
      const r = await savePipelineAction(name);
      if (r.ok) { setNewPipe(""); onDone(r.message, (r as { data?: { id: string } }).data?.id); return { ok: true }; }
      return r;
    });
  }
}

function NumField({ id, label, value, onChange }: { id: string; label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div><label className="label text-[13.5px]" htmlFor={id}>{label}</label>
      <input id={id} className="input" inputMode="numeric" value={String(value)} onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, "") || 0))} /></div>
  );
}
