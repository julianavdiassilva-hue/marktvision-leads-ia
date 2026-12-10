"use client";
/** Etiqueta automática "LEAD TRÁFEGO PAGO": detecção pelo anúncio + frases prontas dos anúncios. */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Loader2, Megaphone, Save } from "lucide-react";
import { savePaidTrafficAction } from "@/app/actions/contacts";
import { TagChip } from "./contacts-manager";
import { fmtInt } from "@/lib/format";

export function PaidTrafficRules({ phrases, tagged, canEdit }: { phrases: string[]; tagged: number; canEdit: boolean }) {
  const router = useRouter();
  const [text, setText] = useState(phrases.join("\n"));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const save = () => start(async () => {
    setMsg(null);
    const r = await savePaidTrafficAction(text.split("\n").map((l) => l.trim()).filter(Boolean));
    setMsg(r.ok ? { ok: true, text: r.message ?? "Frases salvas." } : { ok: false, text: r.error });
    if (r.ok) router.refresh();
  });
  return (
    <section className="panel mb-6 p-5" data-testid="trafego-pago">
      <div className="flex flex-wrap items-center gap-2">
        <Megaphone className="h-5 w-5 text-[#2563EB]" />
        <h2 className="text-[17px] font-bold">Etiqueta automática de tráfego pago</h2>
        <TagChip name="LEAD TRÁFEGO PAGO" color="#2563EB" />
        <span className="text-[13.5px] text-muted">{fmtInt(tagged)} contato(s) com a etiqueta</span>
      </div>
      <p className="mt-2 text-[14.5px] text-muted">
        Todo lead que chega pelo WhatsApp vindo de um <b>anúncio do Facebook ou Instagram</b> (botão “Enviar mensagem”) recebe a etiqueta sozinho.
        Para os anúncios que abrem o WhatsApp com uma <b>mensagem pronta</b> (ou quando o WhatsApp não informa o anúncio), cadastre abaixo a frase
        dessa mensagem: quem chegar com ela também recebe a etiqueta.
      </p>
      <label className="label mt-4" htmlFor="paid-phrases">Frases das mensagens prontas dos anúncios (uma por linha)</label>
      <textarea id="paid-phrases" className="input min-h-[96px]" disabled={!canEdit} value={text} onChange={(e) => setText(e.target.value)}
        placeholder={"Ex.: Olá, gostaria de saber mais sobre os cursos disponíveis\nTenho interesse na promoção"} />
      <p className="mt-1 text-[13px] text-muted">Não diferencia maiúsculas, acentos nem pontuação. Ao salvar, os leads dos últimos 30 dias que chegaram com essas frases também recebem a etiqueta.</p>
      {canEdit && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-primary" disabled={pending} onClick={save}>{pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}Salvar frases</button>
          {msg && <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "text-[14px] font-medium text-brand-dark" : "text-[14px] font-medium text-danger"}>{msg.text}</p>}
        </div>
      )}
    </section>
  );
}
