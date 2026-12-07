"use server";
import { runAction } from "@/server/action";
import {
  contactSearch, createOpportunity, deletePipeline, deleteStage, loseOpportunity, moveOpportunity, moveStage, savePipeline, saveStage, setCardFields,
  setCrmAutomation, updateOpportunity, winOpportunity,
} from "@/server/services/crm";
import { addActivity, deleteFilter, saveFilter, scheduleFollowUp, setTaskDone } from "@/server/services/crm-workspace";
import { deleteGoal, distributeLeads, saveGoal } from "@/server/services/team";
import type { ContactFilters } from "@/server/services/contacts";
import type { CrmAutomation, CrmFilters } from "@/lib/crm";

export async function moveOppAction(id: string, stageId: string, beforeId?: string | null) { return runAction(async (ctx) => { await moveOpportunity(ctx, id, stageId, beforeId); }); }
export async function winOppAction(id: string, amount: string, notes?: string) { return runAction(async (ctx) => { await winOpportunity(ctx, id, { amount, notes }); return { message: "Venda registrada! Dashboard, vendedor e campanha atualizados." }; }); }
export async function loseOppAction(id: string, reason: string) { return runAction(async (ctx) => { await loseOpportunity(ctx, id, reason); return { message: "Negociação marcada como perdida." }; }); }
export async function createOppAction(input: { contactId: string; title?: string; value?: string; stageId?: string; pipelineId?: string; ownerUserId?: string; nextFollowUpAt?: string; notes?: string; product?: string; priority?: "low" | "normal" | "high" }) {
  return runAction(async (ctx) => ({ data: await createOpportunity(ctx, input), message: "Negociação criada." }));
}
export async function updateOppAction(id: string, input: { title?: string; value?: string; ownerUserId?: string | null; nextFollowUpAt?: string; notes?: string; product?: string; priority?: "low" | "normal" | "high" }) {
  return runAction(async (ctx) => { await updateOpportunity(ctx, id, input); return { message: "Negociação salva." }; });
}
export async function searchContactsAction(q: string) { return runAction(async (ctx) => ({ data: await contactSearch(ctx, q) })); }

// atividades do painel lateral
export async function addActivityAction(id: string, input: { type: "note" | "call" | "task" | "proposal"; title?: string; body?: string; dueAt?: string; amount?: string }) {
  const msg = { note: "Anotação registrada.", call: "Ligação registrada.", task: "Tarefa criada.", proposal: "Proposta registrada." }[input.type];
  return runAction(async (ctx) => { await addActivity(ctx, id, input); return { message: msg }; });
}
export async function taskDoneAction(activityId: string, done: boolean) { return runAction(async (ctx) => { await setTaskDone(ctx, activityId, done); }); }
export async function followUpAction(id: string, at: string, note?: string) { return runAction(async (ctx) => { await scheduleFollowUp(ctx, id, at, note); return { message: "Retorno agendado." }; }); }

// filtros salvos
export async function saveFilterAction(name: string, filters: CrmFilters) { return runAction(async (ctx) => { await saveFilter(ctx, name, filters); return { message: "Filtro salvo." }; }); }
export async function deleteFilterAction(id: string) { return runAction(async (ctx) => { await deleteFilter(ctx, id); }); }

// personalização do funil (administrador)
export async function saveStageAction(name: string, color: string, id?: string, slaHours?: number | null, pipelineId?: string) {
  return runAction(async (ctx) => { await saveStage(ctx, { name, color, slaHours: slaHours ?? null, pipelineId }, id); return { message: "Etapa salva." }; });
}
export async function moveStageAction(id: string, dir: -1 | 1) { return runAction(async (ctx) => { await moveStage(ctx, id, dir); }); }
export async function deleteStageAction(id: string, transferTo?: string | null) { return runAction(async (ctx) => { await deleteStage(ctx, id, transferTo); return { message: "Etapa excluída." }; }); }
export async function savePipelineAction(name: string, id?: string) { return runAction(async (ctx) => ({ data: await savePipeline(ctx, name, id), message: id ? "Funil renomeado." : "Funil criado com as etapas padrão." })); }
export async function deletePipelineAction(id: string) { return runAction(async (ctx) => { await deletePipeline(ctx, id); return { message: "Funil excluído." }; }); }
export async function cardFieldsAction(pipelineId: string, fields: string[]) { return runAction(async (ctx) => { await setCardFields(ctx, pipelineId, fields); return { message: "Campos dos cartões salvos." }; }); }
export async function automationAction(input: Partial<CrmAutomation>) { return runAction(async (ctx) => { await setCrmAutomation(ctx, input); return { message: "Automações salvas." }; }); }

// equipe
export async function distributeAction(sel: { ids?: string[]; filters?: ContactFilters }, userIds: string[], onlyUnassigned: boolean) {
  return runAction(async (ctx) => { const r = await distributeLeads(ctx, sel, userIds, onlyUnassigned); return { message: `${r.distributed} lead(s) distribuídos${r.skipped ? `; ${r.skipped} já tinham responsável` : ""}.` }; });
}
export async function saveGoalAction(input: { userId: string; metric: string; target: string; periodStart: string; periodEnd: string }) {
  return runAction(async (ctx) => { await saveGoal(ctx, input as never); return { message: "Meta salva." }; });
}
export async function deleteGoalAction(id: string) { return runAction(async (ctx) => { await deleteGoal(ctx, id); }); }
