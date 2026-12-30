import { redirect } from "next/navigation";

/** O Chatbot IA virou a seção "Agente de IA" (mesmas configurações + aprendizado). Endereço antigo continua funcionando. */
export default function ChatbotPage() {
  redirect("/agente-ia");
}
