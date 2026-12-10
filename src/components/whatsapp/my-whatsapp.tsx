"use client";
import { ActionButton } from "@/components/forms";
import { disconnectAction } from "@/app/actions/whatsapp";

export function MyWhatsappDisconnect({ id }: { id: string }) {
  return (
    <ActionButton size="md" variant="danger" action={() => disconnectAction(id)}
      confirm="Desconectar o seu WhatsApp do sistema? As conversas dele saem da sua tela (o histórico fica guardado). Você pode reconectar quando quiser.">
      Desconectar
    </ActionButton>
  );
}
