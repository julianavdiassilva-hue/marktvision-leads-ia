-- Conversas arquivadas: saem da Central de Conversas (ex.: conversas do número antigo após trocar o número conectado).
-- O histórico continua no banco (contato, relatórios). Uma nova mensagem do cliente desarquiva a conversa.
alter table conversations add column if not exists archived_at timestamptz;
create index if not exists conversations_active_idx on conversations (company_id, last_message_at desc) where archived_at is null;
