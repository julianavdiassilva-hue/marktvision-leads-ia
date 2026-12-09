-- Editar e apagar mensagens (para todos) na Central de Conversas.
-- A mensagem apagada continua guardada (histórico/auditoria), mas aparece como "Mensagem apagada".
alter table messages add column if not exists edited_at timestamptz;
alter table messages add column if not exists original_body text;
alter table messages add column if not exists deleted_at timestamptz;
alter table messages add column if not exists deleted_by uuid references users(id) on delete set null;
