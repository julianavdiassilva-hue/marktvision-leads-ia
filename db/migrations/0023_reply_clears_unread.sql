-- Respondeu = lido. Qualquer resposta da empresa ao cliente (pela tela de Conversas, pelo celular ou pela IA)
-- zera o contador de não lidas da conversa — e das outras conversas abertas do mesmo cliente com o mesmo
-- responsável (o cliente aparece como uma linha só na Central). Disparos de campanha e mensagens automáticas
-- do sistema não contam como resposta; o histórico importado também não.
create or replace function clear_unread_on_reply() returns trigger
  language plpgsql as $$
begin
  -- só conta quando a mensagem SAIU de verdade (enviada/entregue/lida): envio que falhou não é resposta
  if new.direction = 'outbound' and new.sender_type in ('user', 'ai') and coalesce(new.channel, '') <> 'history'
     and new.status in ('sent', 'delivered', 'read')
     and (tg_op = 'INSERT' or old.status is null or old.status not in ('sent', 'delivered', 'read')) then
    update conversations cv set unread_count = 0
     where cv.company_id = new.company_id and cv.unread_count > 0
       and (cv.id = new.conversation_id
            or (cv.contact_id = new.contact_id and cv.archived_at is null
                and cv.assigned_user_id is not distinct from (select o.assigned_user_id from conversations o where o.id = new.conversation_id)));
  end if;
  return new;
end $$;

drop trigger if exists messages_clear_unread on messages;
create trigger messages_clear_unread after insert or update of status on messages for each row execute function clear_unread_on_reply();

-- conversas que já foram respondidas e ficaram com a bolinha: a última mensagem é da empresa
update conversations cv set unread_count = 0
 where cv.unread_count > 0
   and (select m.direction from messages m where m.conversation_id = cv.id order by m.created_at desc limit 1) = 'outbound';
