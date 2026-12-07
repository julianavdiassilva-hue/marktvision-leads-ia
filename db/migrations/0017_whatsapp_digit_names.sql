-- O WhatsApp (histórico da conexão por QR Code) manda o próprio código/número como "nome" quando o cliente
-- não tem nome no perfil. Esses "nomes" só de dígitos escondiam o telefone real na tela; passam a ficar vazios
-- (a tela mostra o telefone; sem telefone conhecido, "Contato WhatsApp" + "Número oculto pelo WhatsApp").
update contacts
   set name = case when phone_e164 is null and whatsapp_e164 is null then 'Contato WhatsApp' end
 where source = 'whatsapp'
   and name ~ '^[+0-9 ().-]+$'
   and (wa_user_id is not null or phone_e164 is not null);
