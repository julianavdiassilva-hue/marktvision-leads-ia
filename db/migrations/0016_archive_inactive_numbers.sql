-- Conversas de números desconectados ou excluídos saem da Central de Conversas (o histórico continua salvo).
-- Uma nova mensagem do cliente para um número conectado traz a conversa de volta.
update conversations cv set archived_at = now(), status = 'closed', unread_count = 0
 where cv.archived_at is null
   and (cv.whatsapp_connection_id is null
        or exists (select 1 from whatsapp_connections w where w.id = cv.whatsapp_connection_id and w.status = 'disconnected'));
