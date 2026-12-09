-- Etiqueta automática "LEAD BOOT DISPARO": quem respondeu a um disparo de base.
-- A partir desta versão a etiqueta é aplicada na resposta; aqui ela é aplicada a quem JÁ respondeu.
insert into tags (company_id, name, color)
select distinct cc.company_id, 'LEAD BOOT DISPARO', '#E8590C'
  from campaign_contacts cc where cc.status = 'replied'
on conflict (company_id, lower(name)) do nothing;

insert into contact_tags (company_id, contact_id, tag_id, source)
select distinct cc.company_id, cc.contact_id, t.id, 'rule'
  from campaign_contacts cc
  join tags t on t.company_id = cc.company_id and lower(t.name) = lower('LEAD BOOT DISPARO')
 where cc.status = 'replied'
on conflict do nothing;
