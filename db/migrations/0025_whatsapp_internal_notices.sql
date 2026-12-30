-- Avisos internos do WhatsApp que apareciam como mensagem (ex.: "[secretEncryptedMessage]" — edição criptografada,
-- voto em enquete, cabeçalho de álbum). Não têm conteúdo para o atendimento: são removidos.
delete from messages
 where body = '[' || media_type || ']'
   and media_type in ('secretEncryptedMessage','encReactionMessage','pollUpdateMessage','encEventResponseMessage','encCommentMessage',
                      'keepInChatMessage','pinInChatMessage','albumMessage','messageHistoryBundle','placeholderMessage',
                      'messageContextInfo','senderKeyDistributionMessage');

-- Outros tipos ainda não mostrados pelo sistema: texto legível no lugar do nome técnico (o nome fica guardado para diagnóstico).
update messages
   set body = '[mensagem não suportada — veja no aplicativo do WhatsApp]',
       media_type = left('unsupported:' || media_type, 80)
 where body = '[' || media_type || ']'
   and media_type not in ('image','video','audio','document','sticker','location','contacts','reaction')
   and media_type not like 'unsupported:%';

-- Prévia da conversa que mostrava o aviso: volta a mostrar a última mensagem de verdade.
update conversations c
   set last_message_preview = coalesce((select left(coalesce(m.body, '[mídia]'), 160) from messages m
                                         where m.conversation_id = c.id order by m.created_at desc limit 1), c.last_message_preview)
 where c.last_message_preview ~ '^\[[A-Za-z0-9]+\]$';
