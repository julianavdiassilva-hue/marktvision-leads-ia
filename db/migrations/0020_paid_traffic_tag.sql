-- Etiqueta automática "LEAD TRÁFEGO PAGO": regras por empresa (frases da mensagem pronta do anúncio).
-- A detecção pelo anúncio do Facebook/Instagram (clique para o WhatsApp) não depende de configuração.
alter table companies add column if not exists lead_rules jsonb not null default '{}'::jsonb;
