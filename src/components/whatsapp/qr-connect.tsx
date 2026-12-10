"use client";
/** Conectar WhatsApp por QR Code (pessoal ou Business) — sessão própria da empresa. */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, QrCode, RefreshCw } from "lucide-react";
import { Modal } from "@/components/forms";
import { cancelQrAction, pollQrAction, startQrAction } from "@/app/actions/whatsapp";
import type { QrResult } from "@/server/integrations/whatsapp/evolution";

export function QrConnect({ ready, reuse, label = "Conectar WhatsApp", purpose, defaultName, description }: {
  ready: boolean; reuse?: { id: string; name: string }; label?: string;
  /** attendance = número principal (só atende); dispatch = chip de disparo das campanhas */
  purpose?: "attendance" | "dispatch" | "personal"; defaultName?: string; description?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(reuse?.name ?? defaultName ?? "WhatsApp Comercial");
  const [id, setId] = useState<string | null>(null);
  const [qr, setQr] = useState<QrResult | null>(null);
  const [phone, setPhone] = useState("");
  const [usePairing, setUsePairing] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasQr = useRef(false);

  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useEffect(() => stop, []);

  const poll = async (cid: string, pairingPhone?: string) => {
    const r = await pollQrAction(cid, pairingPhone);
    if (!r.ok) { setError(r.error); return; }
    const d = r.data as { connected: boolean; qr: QrResult | null; problem?: string | null };
    setProblem(d.problem ?? null);
    if (d.connected) { stop(); setConnected(true); setQr(null); setProblem(null); router.refresh(); return; }
    if (d.qr && (d.qr.base64 || d.qr.pairingCode)) { setQr(d.qr); hasQr.current = true; }
  };
  const generate = async () => {
    setError(null); setProblem(null); setBusy(true); setConnected(false);
    const r = await startQrAction(name, reuse?.id, purpose);
    setBusy(false);
    if (!r.ok) return setError(r.error);
    const d = r.data as { id: string; qr: QrResult };
    hasQr.current = !!d.qr?.base64;
    setId(d.id); setQr(d.qr?.base64 ? d.qr : null);
    stop();
    // o QR fica pronto em poucos segundos: pergunta a cada 2s até aparecer; depois, a cada 5s, para saber se conectou
    // (o WhatsApp renova o QR periodicamente). Uma consulta por vez; para após ~10 minutos.
    let ticks = 0;
    const loop = async () => {
      ticks++;
      await poll(d.id, undefined).catch(() => {});
      if (ticks > 150 || !timer.current) return;
      timer.current = setTimeout(loop, hasQr.current ? 5000 : 2000);
    };
    timer.current = setTimeout(loop, 0);
  };
  const pairing = async () => {
    if (!id) return;
    setError(null); setBusy(true);
    await poll(id, phone);
    setBusy(false);
  };

  return (
    <>
      <button type="button" disabled={!ready} onClick={() => { setOpen(true); setError(null); if (!reuse && defaultName) setName(defaultName); }}
        className={reuse ? "btn btn-primary btn-sm" : "flex w-full items-start gap-4 rounded-2xl border-2 border-brand bg-brand-50 p-5 text-left transition hover:bg-brand-light disabled:cursor-not-allowed disabled:opacity-50"}>
        {reuse ? <><QrCode className="h-4 w-4" />{label}</> : (
          <>
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-brand text-white"><QrCode className="h-6 w-6" /></span>
            <span><span className="block text-[18px] font-bold text-brand-dark">{label}</span>
              <span className="mt-1 block text-[15px] text-muted">{description ?? "Escaneie o QR Code com o celular — funciona com WhatsApp pessoal ou WhatsApp Business. Você continua usando o WhatsApp normalmente no celular."}</span></span>
          </>
        )}
      </button>
      <Modal open={open} onClose={() => { stop(); if (id && !connected) void cancelQrAction(id).then(() => router.refresh()); setOpen(false); setId(null); setQr(null); }} title="Conectar WhatsApp" description="Sessão exclusiva da sua empresa. Leva menos de um minuto.">
        {connected ? (
          <div className="py-6 text-center">
            <CheckCircle2 className="mx-auto h-14 w-14 text-brand" />
            <p className="mt-3 text-[20px] font-bold">WhatsApp conectado!</p>
            <p className="mt-1 text-[15px] text-muted">{purpose === "personal" ? "Pronto! Quem escrever para o seu WhatsApp aparece nas suas Conversas, só para você. Continue usando o WhatsApp normalmente no celular."
              : purpose === "attendance" ? "As conversas novas aparecerão automaticamente no sistema. Este número só atende: não faz disparos."
              : purpose === "dispatch" ? "Número de disparo pronto: marque-o na etapa “WhatsApp” da campanha. As respostas chegam em Conversas."
              : "As conversas novas aparecerão automaticamente no sistema. O número já pode ser usado nas campanhas."}</p>
            <button className="btn btn-primary mt-5" onClick={() => { setOpen(false); setConnected(false); setId(null); }}>Concluir</button>
          </div>
        ) : !id ? (
          <div>
            {purpose === "personal" ? (
              <p className="text-[15px] text-muted">Use o celular com o <b>seu WhatsApp corporativo</b>. As conversas desse número ficam ligadas ao seu acesso e aparecem só para você (e para o administrador da empresa).</p>
            ) : (<>
              <label className="label" htmlFor="qr-name">Nome desta conexão</label>
              <input id="qr-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Comercial — Ana" />
            </>)}
            {error && <p role="alert" className="mt-3 rounded-lg bg-danger-light px-3 py-2 text-[14.5px] font-medium text-danger">{error}</p>}
            <button className="btn btn-primary mt-5 w-full py-3" disabled={busy || !name.trim()} onClick={generate}>{busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <QrCode className="h-5 w-5" />}Gerar QR Code</button>
          </div>
        ) : (
          <div>
            {!usePairing ? (
              <div className="text-center">
                {qr?.base64 ? <img src={qr.base64} alt="QR Code para conectar o WhatsApp" className="mx-auto h-64 w-64 rounded-xl border border-line" data-testid="qr-image" />
                  : <div className="mx-auto grid h-64 w-64 place-items-center rounded-xl bg-surface text-[14px] text-muted"><span className="flex flex-col items-center gap-2"><Loader2 className="h-8 w-8 animate-spin text-brand" />Gerando QR Code…</span></div>}
                <ol className="mx-auto mt-4 max-w-sm space-y-1.5 text-left text-[15px]">
                  <li>1. Abra o <b>WhatsApp</b> no celular</li>
                  <li>2. Toque em <b>Mais opções ⋮</b> ou <b>Configurações</b> → <b>Aparelhos conectados</b></li>
                  <li>3. Toque em <b>Conectar um aparelho</b> e aponte para este QR Code</li>
                </ol>
                <p className="mt-3 flex items-center justify-center gap-2 text-[13.5px] text-muted"><Loader2 className="h-4 w-4 animate-spin" />Aguardando leitura… o QR Code é renovado automaticamente.</p>
                <button className="mt-3 text-[14.5px] font-semibold text-brand-dark hover:underline" onClick={() => setUsePairing(true)}>Prefere conectar com código pelo número de telefone?</button>
              </div>
            ) : (
              <div>
                <label className="label" htmlFor="pair-phone">Número do WhatsApp que será conectado</label>
                <div className="flex gap-2">
                  <input id="pair-phone" className="input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(91) 98888-7777" inputMode="tel" />
                  <button className="btn btn-primary" disabled={busy || phone.replace(/\D/g, "").length < 10} onClick={pairing}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Gerar código"}</button>
                </div>
                {qr?.pairingCode && (
                  <div className="mt-4 text-center">
                    <p className="text-[14px] text-muted">Digite este código no celular:</p>
                    <p className="mt-1 font-mono text-[34px] font-bold tracking-[0.2em] text-brand-dark" data-testid="pairing-code">{qr.pairingCode}</p>
                    <p className="mt-2 text-[14px] text-muted">WhatsApp → Aparelhos conectados → Conectar um aparelho → <b>Conectar com número de telefone</b>.</p>
                  </div>
                )}
                <button className="mt-4 inline-flex items-center gap-1.5 text-[14.5px] font-semibold text-brand-dark hover:underline" onClick={() => setUsePairing(false)}><RefreshCw className="h-4 w-4" />Voltar ao QR Code</button>
              </div>
            )}
            {problem && <p role="alert" data-testid="qr-problem" className="mt-3 rounded-lg bg-danger-light px-3 py-2 text-[14.5px] font-medium text-danger">{problem}</p>}
            {error && <p role="alert" className="mt-3 rounded-lg bg-danger-light px-3 py-2 text-[14.5px] font-medium text-danger">{error}</p>}
          </div>
        )}
      </Modal>
    </>
  );
}
