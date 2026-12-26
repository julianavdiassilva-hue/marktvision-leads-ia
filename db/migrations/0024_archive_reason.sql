-- Por que a conversa saiu da Central e como ela estava antes.
-- 'disconnect' = o número caiu/foi desconectado: quando o MESMO número reconecta, as conversas voltam
-- para a Central no estado em que estavam (aberta/encerrada). 'manual', 'replaced' (outro número no lugar)
-- e 'removed' (número excluído) não voltam sozinhas.
alter table conversations add column if not exists archive_reason text
  check (archive_reason is null or archive_reason in ('disconnect', 'manual', 'replaced', 'removed'));
alter table conversations add column if not exists pre_archive_status text;
