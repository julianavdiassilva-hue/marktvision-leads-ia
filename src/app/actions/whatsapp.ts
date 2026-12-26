"use server";
import { runAction } from "@/server/action";
import { AppError } from "@/server/errors";
import {
  completeEmbeddedSignup, connectNumber, disconnectNumber, setConnectionMembers, syncTemplates, testConnection,
  setConnectionCampaignUse, updateConnectionSettings, type ConnectInput, type SignupInput,
} from "@/server/services/whatsapp";

export async function completeSignupAction(input: SignupInput) {
  return runAction(async (ctx) => {
    const r = await completeEmbeddedSignup(ctx, input);
    return { data: r, message: r.mode === "coexistence"
      ? `WhatsApp ${r.displayPhone} conectado. Você continua usando o WhatsApp Business no celular; contatos e histórico estão sendo sincronizados.`
      : `WhatsApp ${r.displayPhone} conectado e pronto para uso.` };
  });
}
export async function manualConnectAction(input: ConnectInput) {
  return runAction(async (ctx) => { const r = await connectNumber(ctx, input); return { data: r, message: `Número ${r.displayPhone} conectado.${r.subscribeWarning ? ` Atenção: ${r.subscribeWarning}` : ""}` }; });
}
export async function testConnectionAction(id: string) {
  return runAction(async (ctx) => { const r = await testConnection(ctx, id); if (!r.ok) throw new AppError("INTEGRATION", r.message); return { message: r.message }; });
}
export async function syncTemplatesAction(id: string) {
  return runAction(async (ctx) => { const r = await syncTemplates(ctx, id); return { message: `${r.total} modelo(s) sincronizados, ${r.approved} aprovado(s) pela Meta.` }; });
}
export async function disconnectAction(id: string, remove = false) {
  return runAction(async (ctx) => { await disconnectNumber(ctx, id, remove); return { message: remove ? "Conexão excluída." : "Número desconectado." }; });
}
export async function setMembersAction(id: string, userIds: string[]) {
  return runAction(async (ctx) => { const r = await setConnectionMembers(ctx, id, userIds); return { message: `${r.count} vendedor(es) responsáveis por este número.` }; });
}
export async function setRateAction(id: string, perMinute: number) {
  return runAction(async (ctx) => { await updateConnectionSettings(ctx, id, perMinute); return { message: "Ritmo de envio atualizado." }; });
}

export async function archiveConversationsAction(id: string) {
  const { archiveConversationsOf } = await import("@/server/services/whatsapp");
  return runAction(async (ctx) => { const n = await archiveConversationsOf(ctx, id); return { message: `${n} conversa(s) arquivada(s). Se o cliente mandar nova mensagem para este número, a conversa volta.` }; });
}

export async function recoverConversationsAction(id: string, days: number) {
  const { recoverConversations } = await import("@/server/services/whatsapp");
  return runAction(async (ctx) => {
    const r = await recoverConversations(ctx, id, days);
    if (!r.found && !r.restored) return { message: "O servidor do WhatsApp não tem mensagens guardadas neste período para este número. Mensagens recebidas enquanto o número estava desconectado (ou com o servidor desligado) só existem no celular." };
    return { message: `${r.imported} mensagem(ns) recuperada(s)${r.found > r.imported ? ` (${r.found - r.imported} já estavam no sistema)` : ""} · ${r.restored} conversa(s) de volta à Central.` };
  });
}

export async function cancelQrAction(id: string) {
  const { cancelQrConnection } = await import("@/server/services/whatsapp");
  return runAction(async (ctx) => { await cancelQrConnection(ctx, id); });
}

export async function diagnosticsAction() {
  const { connectionDiagnostics } = await import("@/server/services/whatsapp");
  return runAction(async (ctx) => ({ data: await connectionDiagnostics(ctx) }));
}

export async function setCampaignUseAction(id: string, enabled: boolean) {
  return runAction(async (ctx) => {
    await setConnectionCampaignUse(ctx, id, enabled);
    return { message: enabled ? "Este número agora pode fazer disparos de campanhas." : "Número reservado só para atendimento: ele não fará disparos." };
  });
}

export async function startQrAction(displayName: string, reuseId?: string, purpose?: "attendance" | "dispatch" | "personal") {
  const { startQrConnection } = await import("@/server/services/whatsapp");
  return runAction(async (ctx) => ({ data: await startQrConnection(ctx, displayName, reuseId, purpose === "attendance" || purpose === "dispatch" || purpose === "personal" ? purpose : undefined) }));
}
export async function pollQrAction(id: string, phone?: string) {
  const { pollQrConnection } = await import("@/server/services/whatsapp");
  return runAction(async (ctx) => ({ data: await pollQrConnection(ctx, id, phone) }));
}
