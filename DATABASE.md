# DATABASE.md — Estrutura do banco de dados

PostgreSQL 16. Migrações em `db/migrations` (aplicadas por `npm run db:migrate`, registradas em `schema_migrations`).
Papéis: `mv_owner` (dono do schema, migrações) e `mv_app` (aplicação, sujeito a RLS).

## Contexto de segurança (por transação)
`app.company_id`, `app.user_id`, `app.platform_admin`, `app.system` → funções `app_company_id()`, `app_user_id()`, `app_bypass()`.
Política padrão das tabelas comerciais: `company_id = app_company_id() OR app_bypass()` (leitura e escrita).

## 0001 — Núcleo
| Tabela | Função | Chaves/regras |
|---|---|---|
| features | Catálogo das 18 funcionalidades | PK key |
| plans | Planos + `limits` (jsonb) | nome único |
| plan_features | Funcionalidades do plano | PK (plan_id, feature_key) |
| companies | Empresas (só `name` obrigatório) | plan_id FK, `limits_override`, is_active |
| company_features | Liberação/bloqueio individual da empresa | PK (company_id, feature_key) |
| users | Usuários; login `username` (citext, único, regex) | bcrypt em password_hash |
| company_memberships | Vínculo usuário↔empresa + perfil (`company_admin`/`seller`) | único (company_id, user_id) |
| user_feature_overrides | Permissões individuais | PK (company_id, user_id, feature_key) |
| sessions | Sessões; `token_hash` SHA-256; empresa ativa | expira em 30 dias (renovação deslizante) |
| login_attempts | Proteção contra força bruta (8 falhas/15 min) | só acesso de sistema |
| audit_logs | Auditoria | por empresa |

## 0002 — Domínio comercial (todas com company_id + RLS)
| Tabela | Relações principais | Regras anti-duplicidade |
|---|---|---|
| contacts | owner_user_id→users | únicos por empresa: phone_e164, whatsapp_e164, google_place_id; origem, consentimento (opted_in/out) |
| contact_lists / contact_list_members | lista↔contato | nome de lista único; PK (list_id, contact_id) |
| tags / contact_tags / tag_rules | etiqueta↔contato | nome único; PK (contact_id, tag_id) |
| scripts | modelos de mensagem | |
| whatsapp_connections / whatsapp_templates | provedor `meta_cloud`, token criptografado | phone_number_id único |
| campaigns | list, script, whatsapp, template; `number` sequencial por empresa; status; `response_mode` | único (company_id, number) |
| campaign_contacts | campanha↔contato com status de envio | **único (campaign_id, contact_id)** → sem envio duplicado |
| conversations | contato, conexão, vendedor, campanha de origem, `ai_enabled`, `handled_by`, janela 24h | única por (empresa, contato, conexão) |
| messages | conversa, contato, campanha; direção, remetente (contato/usuário/IA/campanha), status | provider_message_id único (idempotência de webhook) |
| quick_replies | respostas rápidas | atalho único |
| pipelines / pipeline_stages | funil personalizável; etapas `open/won/lost` | 1 funil padrão por empresa (criado por trigger) |
| opportunities | contato, etapa, vendedor, campanha, conversa, valor, próximo retorno | |
| sales | oportunidade, contato, vendedor, campanha, valor | 1 venda por oportunidade |
| goals | meta individual (user_id) ou coletiva (null) | período válido |
| knowledge_entries / knowledge_documents | contexto da empresa | |
| ai_settings | configuração do agente (1 por empresa, criada por trigger) | |
| jobs | fila (pending/running/done/failed), `dedupe_key` | dedupe único enquanto pendente |
| domain_events | linha do tempo/eventos para relatórios | |
| webhook_events | payload bruto recebido (auditoria/reprocessamento) | só sistema |
| usage_counters | consumo mensal (mensagens, pesquisas) para limites | PK (empresa, métrica, mês) |

## 0004 — RLS forçado
`FORCE ROW LEVEL SECURITY` em todas as tabelas com RLS: o isolamento vale mesmo quando a aplicação usa o usuário dono das tabelas (hospedagens com um único usuário). Migrações e seed rodam com `app.system = on`.

## 0005–0007 — WhatsApp
- `whatsapp_connections`: `settings` (ritmo/minuto), `quality_rating`, `connection_mode` (cloud_api | coexistence | manual), `business_id`, `register_pin_encrypted`, `onboarding` (sincronizações da coexistência).
- `whatsapp_connection_members`: vendedores responsáveis por número (RLS).
- `contacts.wa_user_id`: identificador do usuário no WhatsApp (BSUID), único por empresa — contatos podem chegar sem telefone.
- `messages.channel` (api | business_app | history) e `template_name`.
- `webhook_events.attempts`: reprocessamento automático.

## 0008 — Conexão por QR Code
`whatsapp_connections.provider` aceita `evolution`; `connection_mode` aceita `qr`; `instance_name` (único) e `webhook_secret_hash`.
A Evolution API usa o MESMO PostgreSQL em schema separado `evolution_api` (criado pelas migrações dela; não afetado pelo RLS nem pelo reset do schema `public`).

## 0009 — Agente de IA
`ai_settings.auto_reply_new` e `outside_hours_message`; `conversations.ai_last_outside_notice_at`; `knowledge_documents.storage_path` opcional (texto extraído fica no banco).

## Fase 09
Sem tabelas novas: dashboard e relatórios são consultas sobre `contacts`, `campaigns`, `campaign_contacts`, `messages`, `conversations`, `opportunities`, `sales` e `goals` (sempre filtradas por `company_id` e RLS).

## 0010 — Índices de relatórios
Índices para dashboard e relatórios com grande volume: `messages(contact_id, direction)`, `messages(campaign_id)`, `opportunities(campaign_id)`, `opportunities(company_id, status, data de fechamento)`, `sales(campaign_id)`, `sales(contact_id)`, `contacts(company_id, source)`.

## 0011 — Identidade visual (White Label)
- `features`: nova funcionalidade `branding` ("Identidade visual"), **desligada por padrão** (não incluída no plano Completo; o administrador geral libera por empresa).
- `companies.slug` (único, gerado do nome sem acentos; trigger `companies_set_slug`): endereço da tela de login `/entrar/<slug>`.
- `company_branding` (PK `company_id`): `display_name`, `primary_color`, `secondary_color`, `button_color`, `sidebar_color`, `background_color`, `text_color` (hex `#rrggbb`, nulo = padrão), `logo_key`, `logo_version`, `updated_by`. RLS `tenant_isolation`.
- `company_files` (PK `company_id, key`): arquivos por empresa (`mime_type`, `size_bytes`, `sha256`, `content`). RLS `tenant_isolation`. Mídias das conversas usam a chave `media/<id da mensagem>`; `messages.media_url` guarda essa chave, `indisponivel` (o WhatsApp não entrega mais) ou nulo (download pendente, tarefa `whatsapp.media`).

## 0012 — Distribuições de leads
`lead_assignments` (company_id, conversation_id, contact_id, user_id, reason auto|history|transfer|assumed, assigned_by, preview, created_at) com RLS `tenant_isolation`: base do painel "Leads distribuídos" e dos avisos em tempo real (`/api/notificacoes`).

## 0013 — CRM reformulado
- `pipelines.settings` (campos dos cartões) e `position`; `pipeline_stages.sla_hours` (prazo por etapa).
- `opportunities`: `priority` (low/normal/high), `product`, `stage_entered_at`, `last_activity_at`.
- `crm_activities` (anotação, ligação, tarefa, proposta, movimentação, venda, perda, troca de responsável, retorno) · `crm_saved_filters` (por usuário) · `crm_settings` (automações por empresa) · `notifications` (alertas do sino, `dedupe_key` única por usuário). Todas com `company_id` + RLS `tenant_isolation`.
- Funil padrão com 8 etapas coloridas; funis existentes: "Aguardando retorno" vazio removido, "Perdido" → "Venda perdida".

## 0014 — Índices dos relatórios
Índices em `campaign_contacts (company_id, sent_at)` e `(company_id, replied_at)`, `lead_assignments (company_id, created_at)` e `messages (company_id, direction, created_at)`. Sem tabelas novas. A conexão da aplicação passa a usar o fuso `APP_TIMEZONE` (padrão America/Belem) para que "dia" seja o dia local.

## 0015–0017 — Arquivo de conversas e contatos do WhatsApp
- 0015: `conversations.archived_at` (ver abaixo). 0016: arquiva conversas de números desconectados/excluídos.
- 0017: contatos do WhatsApp cujo "nome" era só o código/número (o WhatsApp manda isso quando o cliente não tem nome) ficam sem nome — ou "Contato WhatsApp" quando ainda não há telefone.
- `contacts.wa_user_id` com `@lid` = cliente identificado pelo código interno do WhatsApp. O telefone é completado a partir dos arquivos da sessão do servidor Evolution (`lid-mapping-*.json`, pasta montada só para leitura em `EVOLUTION_SESSIONS_DIR`); se já existia outro cadastro com aquele telefone, os dois são juntados (`src/server/contacts-merge.ts`: conversas do mesmo número viram uma só, com todas as mensagens).

## 0026 — Agente de IA que aprende com os vendedores
- `ai_settings`: `human_style` (conversa natural), `use_learning` (usar guia e exemplos), `learned_playbook` (guia de comunicação gerado e editável), `learning_status` (idle/running/done/failed), `learning_error`, `learning_stats` (jsonb), `learned_at`.
- Nova tabela `ai_examples` (`company_id` + RLS `tenant_isolation`): `situation` (o que o cliente disse) → `reply` (como a equipe respondeu), `source` (learned/manual), `outcome` (sale/opportunity/replied), `score`, `seller_user_id`, `conversation_id`, `enabled`, `tsv` (busca em português, índice GIN). Textos anonimizados (telefone, e-mail, documento, nomes).
- Fila: trabalho `ai.learn` (botão "Aprender com os vendedores").

## 0025 — Avisos internos do WhatsApp
- Remove mensagens que eram só avisos internos do WhatsApp (`[secretEncryptedMessage]` — edição/agendamento criptografado —, voto em enquete, reação criptografada, cabeçalho de álbum…).
- Outros tipos ainda não exibidos passam a `body` legível ("mensagem não suportada") com `media_type = 'unsupported:<tipo>'` (o tipo técnico fica para o diagnóstico). Novas mensagens já chegam assim.
- Prévia da conversa que mostrava o aviso volta a mostrar a última mensagem.

## 0024 — Motivo do arquivamento
- `conversations.archive_reason` (`disconnect` | `manual` | `replaced` | `removed`) e `pre_archive_status` (aberta/encerrada antes de sair da Central).
- Arquivadas por `disconnect` voltam como estavam quando o mesmo número reconecta; nova mensagem do cliente (tempo real ou recuperada) limpa os dois campos.

> Aba Ajuda (14/12/2026): sem alteração no banco — conteúdo estático em `src/lib/help.ts`.

## 0023 — Respondeu = lida
- Gatilho `messages_clear_unread` (função `clear_unread_on_reply`): quando uma mensagem da empresa (`sender_type` user/ai, fora do histórico importado) passa a enviada/entregue/lida, zera `conversations.unread_count` da conversa e das outras conversas abertas do mesmo cliente com o mesmo responsável. Disparos (`campaign`), mensagens automáticas (`system`) e envios com falha não contam.
- Correção dos dados: conversas cuja última mensagem já era da empresa ficaram com 0 não lidas.

## 0022 — WhatsApp do vendedor
- `whatsapp_connections.owner_user_id` (número ligado ao perfil de um vendedor; único por pessoa e empresa — `wa_owner_uq`).
- `lead_assignments.reason` aceita `personal` (lead que chegou no WhatsApp do próprio vendedor; não conta no rodízio da central).

## 0021 — Um login, várias empresas
- `users.last_company_id` (empresa escolhida por último; o próximo login abre nela).
- Função `user_other_companies(user, company)` (`security definer`): devolve só QUANTAS outras empresas ativas o login tem, sem revelar quais. Usada para impedir que o administrador de uma empresa altere login/senha de quem também acessa outras empresas.
- O vínculo continua em `company_memberships` (um registro por empresa, com perfil próprio em cada uma).

## 0020 — Regras de etiqueta automática
`companies.lead_rules jsonb` — `paidTrafficPhrases: string[]` (frases da mensagem pronta dos anúncios). Gravado pelo administrador da empresa com bypass restrito à própria linha (mesmo padrão dos dados cadastrais).


## 0019 — Editar e apagar mensagens
`messages.edited_at`, `original_body` (primeiro texto, antes de qualquer edição), `deleted_at`, `deleted_by`. Mensagem apagada continua na tabela (auditoria); a tela mostra só "Mensagem apagada".

## campaigns.settings — pausas automáticas (sem migração)
`breakEvery` (0 = sem pausas, 10–5000), `breakMinutes` (1–480); estado do envio: `breakCount` (enviadas desde a última pausa) e `breakUntil` (fim do descanso em andamento).

## 0018 — Etiqueta LEAD BOOT DISPARO
Cria a etiqueta nas empresas com respostas de campanha e a aplica (source `rule`) aos contatos com `campaign_contacts.status = 'replied'`. Conversa com `origin_campaign_id` e sem vendedor = "aguardando direcionamento" (aba Disparos).

## Triggers
- `set_updated_at` em tabelas editáveis.
- `create_default_pipeline` (após inserir empresa): funil com 8 etapas (Novo lead … Venda realizada, Venda perdida — desde a 0013) + `ai_settings`.

## Comandos
```
npm run db:migrate   # aplica migrações pendentes
npm run db:seed      # cria o administrador geral
npm run db:reset     # APAGA e recria (somente dev/teste)
```
- `whatsapp_connections.settings.campaigns` (jsonb, padrão verdadeiro): `false` = número reservado só para atendimento, nunca usado em disparos.
- `conversations.archived_at` (0015): conversa arquivada (número antigo/excluído ou arquivada pelo administrador) — fora da Central; nova mensagem do cliente limpa o campo. Índice `conversations_active_idx`.
