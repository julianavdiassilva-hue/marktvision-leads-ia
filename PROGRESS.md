# PROGRESS.md — Controle de funcionalidades

Legenda: ✅ concluído e testado · 🔶 estrutura pronta (banco/permissão), tela pendente · ⏳ pendente

## Fase 01 — ✅ concluída (26/11/2026)
| Item | Status | Evidência |
|---|---|---|
| Projeto Next.js 16 + TS + Tailwind 4 | ✅ | `npm run build` |
| Esquema completo do banco (0001–0003) com FKs, índices e RLS | ✅ | testes de RLS |
| Login por nome de usuário, sessão em banco, logout | ✅ | integração + E2E |
| Proteção contra força bruta | ✅ | integração |
| Empresas: cadastro só com nome, acessos opcionais na mesma tela (transação única) | ✅ | integração + E2E |
| Editar, ativar/desativar empresa (derruba sessões) | ✅ | integração + E2E |
| Usuários: criar/editar/ativar/redefinir senha sem perder a própria sessão | ✅ | integração + E2E |
| Planos: CRUD, funcionalidades e limites | ✅ | integração |
| Funcionalidades por empresa (botões liga/desliga) e restauração do plano | ✅ | integração + E2E |
| Permissões individuais por usuário (limitadas ao contratado) | ✅ | integração + E2E |
| Limites (usuários, vendedores...) aplicados no backend | ✅ | integração |
| Menu lateral dinâmico + guarda de rotas no servidor (HTTP 307) | ✅ | E2E |
| Admin geral: seletor de ambiente da empresa | ✅ | E2E |
| Equipe Comercial (cadastro de vendedores pelo admin da empresa) | ✅ | E2E |
| Configurações: troca de senha, dados da empresa | ✅ | integração |
| Administração da plataforma: utilização real + auditoria | ✅ | E2E |
| Dashboard inicial com indicadores reais (zerados até haver dados) | ✅ | integração |
| Responsividade (390 px sem rolagem horizontal) | ✅ | E2E |

## Fase 02 — ✅ concluída (26/11/2026)
| Item | Status | Evidência |
|---|---|---|
| Base central de contatos (só um identificador obrigatório) | ✅ | integração + E2E |
| Normalização de telefone E.164 (padrão Brasil) e bloqueio de duplicados | ✅ | integração + E2E |
| `upsertContacts`: grava sem duplicar e completa campos vazios (reutilizado por Google, planilhas e campanhas) | ✅ | integração |
| Busca, filtros (lista, etiqueta, responsável, origem, situação, consentimento) e paginação | ✅ | E2E |
| Seleção individual, por página e "todos os resultados do filtro" | ✅ | E2E |
| Ações em lote: lista, etiqueta, situação, transferência de responsável, consentimento, exclusão | ✅ | integração + E2E |
| Ficha do contato com campanhas, conversas, negociações e histórico unificado | ✅ | E2E |
| Consentimento LGPD (opt-in exige origem; opt-out com data) | ✅ | integração + E2E |
| Listas: criar, renomear, excluir (sem apagar contatos), membros | ✅ | integração + E2E |
| Etiquetas com cor, vinculadas ao contato central | ✅ | integração + E2E |
| Exportação CSV (Excel pt-BR, proteção contra fórmulas), exige "Exportação de dados" | ✅ | integração + E2E |
| Vendedor vê/edita somente seus contatos; exclusão e transferência só para administrador | ✅ | integração + E2E |
| Limite de contatos do plano | ✅ | integração |

## Fase 03 — ✅ concluída (26/11/2026)
| Item | Status | Evidência |
|---|---|---|
| Importação XLS/XLSX/CSV (leitura no navegador, servidor revalida tudo) | ✅ | E2E (XLSX e CSV Windows-1252) |
| Detecção automática de colunas + associação manual | ✅ | integração + E2E |
| Prévia: novos / já na base / repetidos / inválidos (com motivo) | ✅ | integração + E2E |
| Destino: nova lista, lista existente ou só base; responsável opcional | ✅ | integração + E2E |
| Importação atômica (falha ou limite = nada gravado), sem duplicar | ✅ | integração |
| Pesquisa Google Places (New): segmento, cidade, UF, bairro/região, paginação | ✅ código / ⏳ validação real (falta chave) | integração com resposta controlada |
| Marca "Já na base", filtro "somente com telefone", salvar em lista | ✅ | integração |
| Limite mensal de pesquisas + contador de uso | ✅ | integração |
| Sem chave: mensagem clara, nenhum resultado inventado | ✅ | integração + E2E |
| Aviso: telefone público ≠ consentimento | ✅ | E2E |

## Fase 04 — ✅ concluída (26/11/2026)
| Item | Status | Evidência |
|---|---|---|
| Central de campanhas em listagem horizontal compacta (nº, nome, lista, contatos, enviados, entregues, respostas, falhas, ignorados, convertidos, vendas, progresso, status) | ✅ | E2E |
| Ações: iniciar, pausar, retomar, editar, duplicar, cancelar, resultados, arquivar/restaurar | ✅ | integração + E2E |
| Botão destacado NOVA CAMPANHA; filtros por situação e busca; abas Ativas/Arquivadas | ✅ | E2E |
| Assistente em 7 etapas na mesma tela (nome, origem, seleção, script, WhatsApp, atendimento, execução) | ✅ | E2E |
| Origem: Google e planilha DENTRO da campanha, lista existente e cadastro manual | ✅ | E2E (lista, manual); Google/planilha reutilizam componentes testados na Fase 03 |
| Seleção: todos/individual, filtro, excluir da campanha, editar contato, duplicidade impossível, salvar como lista | ✅ | integração + E2E |
| Script: variáveis ({{primeiro_nome}} etc.), pré-visualização por contato, modelos salvos, gerar/melhorar com IA | ✅ / ⏳ IA aguarda chave | integração + E2E |
| Numeração sequencial por empresa (com trava contra concorrência) | ✅ | integração |
| Início exige WhatsApp CONECTADO — nenhum envio simulado | ✅ | integração + E2E |
| Ao iniciar/retomar: descadastrados e sem telefone viram "Ignorado" com motivo | ✅ | integração |
| Pausa devolve itens da fila a "pendente": nada se perde, nada é reenviado | ✅ | integração |
| Programação com data futura (job agendado) | ✅ (execução do job na Fase 05) | integração |
| Página de resultados com funil, progresso e situação por contato | ✅ | E2E |

## Fase 05 — ✅ concluída (26/11/2026) — envio real aguarda credenciais da Meta
| Item | Status | Evidência |
|---|---|---|
| Conexão pelo próprio cliente: botão “Conectar WhatsApp” (Embedded Signup oficial, documentação conferida) | ✅ código / ⏳ requer Tech Provider | integração (Graph simulado no teste) + E2E |
| Coexistência com o app WhatsApp Business (sem registro do número; sincronização de contatos e histórico em até 24h) | ✅ código / ⏳ validação real | integração |
| Número novo somente API (registro com PIN criptografado) | ✅ código / ⏳ validação real | integração |
| Token próprio por empresa, criptografado (AES-256-GCM); nenhum token compartilhado | ✅ | integração |
| Vários números por empresa (limite do plano), reconectar, desconectar, excluir, testar, status | ✅ | integração + E2E |
| Mesmo número não pode ser ligado a duas empresas | ✅ | integração |
| Vendedores responsáveis por número + distribuição automática de conversas | ✅ | integração |
| Modelos aprovados: sincronização e uso na campanha com mapeamento de parâmetros | ✅ | integração |
| Fila: envio no ritmo por número, retentativa (3x) para erros temporários, nunca reenvia item interrompido, pausa automática se desconectado ou no limite mensal | ✅ | integração |
| Janela de 24h respeitada (sem modelo, só quem tem conversa aberta) | ✅ | integração |
| Webhooks: assinatura HMAC, idempotência, status (sem retroceder), respostas, opt-out (SAIR) com confirmação, mensagens do celular, histórico, contatos (inclusive sem telefone), desconexão pelo app | ✅ | integração + E2E |
| Reprocessamento automático de webhooks com erro (até 5 tentativas) | ✅ | código |
| Conexão manual (avançado) validada na Meta | ✅ | E2E |

## Fase 05b — Conexão por QR Code (Evolution API) — ✅ concluída (26/11/2026)
| Item | Status | Evidência |
|---|---|---|
| Botão “Conectar WhatsApp” → QR Code renovado automaticamente → conexão detectada sozinha | ✅ / ⏳ leitura real do QR | integração + Evolution real local (QR depende da rede do WhatsApp, bloqueada aqui) |
| Código de pareamento pelo número (alternativa ao QR) | ✅ | integração |
| Sessão independente por empresa, criada pela plataforma; um servidor para todos | ✅ | integração |
| Webhook com segredo individual por sessão (hash), reenvio automático da Evolution | ✅ | integração |
| Mensagens recebidas/enviadas pelo celular, status de entrega/leitura, LID, grupos ignorados | ✅ | integração |
| Campanhas, SAIR, vendedores por número e conversas funcionando pela mesma lógica da integração oficial | ✅ | integração |
| Desconexão no celular, reconectar com novo QR, desconectar e excluir | ✅ | integração |
| Infraestrutura Render (serviço privado + disco + schema próprio) | ✅ arquivo pronto / ⏳ publicação | Evolution v2.3.8 executada localmente com o nosso PostgreSQL |
| Integração oficial da Meta mantida como alternativa | ✅ | E2E |

## Fase 07 — CRM e Equipe Comercial — ✅ concluída (27/11/2026)
| Item | Status | Evidência |
|---|---|---|
| Kanban com arrastar e soltar + seletor "Mover para etapa" (celular/teclado) e visualização em lista | ✅ | E2E |
| Valor por etapa, vendedor, campanha de origem, próximo retorno (atrasado em vermelho), observações | ✅ | integração + E2E |
| Venda exige valor; registra em `sales` e atualiza contato, vendedor, campanha e dashboard; reabrir desfaz a venda | ✅ | integração + E2E |
| Perda exige motivo (lista padrão + outro) | ✅ | integração |
| Funil personalizável (criar, renomear, reordenar, excluir vazias; venda/perda fixas) | ✅ | integração |
| Vendedor vê/move só as próprias negociações; transferência pelo administrador leva contato e conversa | ✅ | integração |
| Indicadores por vendedor no período: recebidos, atendidos, pendentes, negociações, vendas, valor, conversão, 1ª resposta, meta | ✅ | integração + E2E |
| Distribuição de leads em rodízio equilibrado (tela de contatos) | ✅ | integração + E2E |
| Metas individuais e coletivas com realizado real | ✅ | integração |

## Fase 06 — Central de Conversas — ✅ concluída (26/11/2026)
| Item | Status | Evidência |
|---|---|---|
| 3 colunas estilo WhatsApp Web: lista (busca, filtros, não lidas, etiquetas, responsável), histórico + envio, painel do contato/CRM | ✅ | E2E |
| Mensagens recebidas entram sozinhas (webhook) com não lidas e contador no menu; atualização automática a cada 5 s | ✅ | integração + E2E |
| Envio de texto e arquivos/imagens pelo provedor real; falha registrada e informada (sem simular) | ✅ | integração + E2E |
| Respostas rápidas (/atalho) e sugestão de resposta com IA (revisada pelo vendedor) | ✅ / ⏳ IA aguarda chave | integração |
| Vendedor vê só as conversas atribuídas; transferência leva junto contato e negociação | ✅ | integração + E2E |
| IA por conversa; ao assumir ou responder, a IA para | ✅ | integração |
| Etiquetas, criar negociação no CRM, próximo retorno, observações, histórico comercial, encerrar/reabrir | ✅ | integração + E2E |
| Origem do contato na campanha exibida | ✅ | integração |

## Fase 08 — Contexto da empresa e Chatbot IA — ✅ concluída (27/11/2026)
| Item | Status |
|---|---|
| Camada de IA com vários provedores: Anthropic (pago) e compatíveis com OpenAI — Google Gemini (franquia gratuita), Groq (franquia gratuita), Ollama (local, gratuito) | ✅ (`AI_PROVIDER`, `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`) |
| Contexto da empresa: informações por categoria e documentos PDF/TXT/MD/CSV (texto extraído, isolado por empresa) | ✅ |
| Agente: tom, objetivo, perguntas de qualificação, regras, transferência para vendedor, horário de atendimento e mensagem fora do horário | ✅ |
| Resposta automática pela fila (`ai.reply`, agrupa mensagens seguidas em 5 s), só com base no contexto cadastrado; transfere quando não sabe | ✅ |
| Testar o agente na tela (nada é enviado pelo WhatsApp) | ✅ |
| Sem provedor configurado: aviso claro, teste desabilitado, conversas ficam com os vendedores | ✅ |
| Pesquisa de empresas gratuita pelo OpenStreetMap (padrão sem chave do Google) | ✅ |
| `CONFIGURAR_IA.bat` e `CONFIGURAR_PESQUISA.bat` (Ollama em perfil opcional do Docker) | ✅ preparado (não executado em Windows) |

## Fase 09 — Dashboard, metas e relatórios — ✅ concluída (27/11/2026)
| Item | Status |
|---|---|
| Dashboard com filtros (período, campanha, vendedor, origem), 8 indicadores, gráficos diários, funil, vendas por vendedor, resultados por campanha e metas | ✅ |
| Vendedor vê somente os próprios números (forçado no servidor, mesmo alterando o endereço) | ✅ |
| Relatórios: prospecção/captação, campanhas, mensagens/respostas, atendimento e desempenho (só administrador), vendas, conversão/perdas, metas | ✅ |
| Exportação CSV (Excel PT-BR, proteção contra fórmulas), Excel .xlsx (números somáveis) e PDF (versão para impressão → "Salvar como PDF") | ✅ (exige a funcionalidade "Exportação de dados") |

## Fase 10 — Testes integrados, segurança e desempenho — ✅ concluída (27/11/2026)
| Item | Status |
|---|---|
| Política de segurança de conteúdo (CSP), anti-iframe, sem cabeçalho de tecnologia | ✅ |
| Cookie de sessão marcado como "Secure" automaticamente quando o acesso é por HTTPS (túnel) | ✅ |
| Revisão: todas as ações do servidor passam por `runAction`; rotas de exportação e impressão exigem sessão; `SYSTEM` só em login, fila e webhooks | ✅ |
| Índices de relatórios (0010) e consultas diárias agregadas (relatório de mensagens ~9x mais rápido) | ✅ |
| Teste de volume (`npm run test:perf`): 20 mil contatos, 60 mil mensagens, 5 mil negociações → pior tempo < 0,7 s | ✅ |
| Simulação de ATUALIZAÇÃO de uma instalação existente: backup, nova versão, migrações 0009/0010 aplicadas, dados preservados, 4 usuários simultâneos | ✅ |
| Pendências conhecidas: `xlsx` 0.18.5 tem alerta de segurança na LEITURA de arquivos — a leitura ocorre só no navegador do usuário e o servidor só GERA planilhas (não afetado) | ⚠️ registrado |

## Identidade visual (White Label) — ✅ concluída (28/11/2026)
| Item | Status |
|---|---|
| Aba "Identidade Visual" no cadastro/edição da empresa (administrador geral) | ✅ |
| Logomarca: enviar, substituir, remover (PNG/JPG/WEBP até 1 MB, validada pelo conteúdo; SVG recusado por segurança) | ✅ |
| Cores principal, secundária, botões, menu lateral, fundo e textos — seletor visual + hexadecimal | ✅ |
| Nome exibido (menu, cabeçalho, título das abas, login) | ✅ |
| Pré-visualização em tempo real com as mesmas variáveis CSS do sistema | ✅ |
| Salvar e Restaurar padrão original | ✅ |
| Contraste: textos de botões e menu ajustados automaticamente; combinações ilegíveis bloqueadas com explicação | ✅ |
| Aplicação: login próprio `/entrar/<empresa>`, dashboard, menu, cabeçalho, campanhas, contatos/leads, conversas, CRM, relatórios (inclusive PDF), botões | ✅ |
| Ao sair ou expirar a sessão, o usuário volta à tela de login da própria empresa | ✅ |
| Isolamento: `company_id` no serviço + RLS no banco; painel do administrador geral sempre com a identidade Marktvision | ✅ |
| Permissão "Identidade visual" para o admin da empresa (desligada até o administrador geral liberar) | ✅ |
| Persistência no banco (incluída nos backups) | ✅ |

## Distribuição automática de leads do WhatsApp — ✅ (06/12/2026)
| Regra | Status |
|---|---|
| Mensagem recebida de cliente: vai para o vendedor do contato; senão para os vendedores responsáveis pelo número; senão para qualquer vendedor ativo da empresa (quem tem menos conversas abertas, em rodízio) | ✅ |
| O contato passa a ser do vendedor que recebeu o lead (ele vê a ficha) | ✅ |
| Conversa sem responsável recebe vendedor na próxima mensagem do cliente | ✅ |
| Disparo de campanha não distribui; o lead é distribuído quando o contato responde | ✅ |

## Importação das conversas que já estavam no WhatsApp (QR Code) — ✅ (06/12/2026)
Ao conectar (ou reconectar) o número, as conversas recentes que o próprio WhatsApp envia (evento MESSAGES_SET da Evolution) são importadas para a central: horário original, mensagens recebidas e enviadas, sem grupos, sem "não lidas", sem IA e sem distribuir; o lead é distribuído quando o cliente escrever de novo. Números já conectados precisam ser reconectados (novo QR) para receber o histórico.

## Leads distribuídos, avisos em tempo real e conversas sem resposta — ✅ (06/12/2026, aguardando atualização do servidor)
| Item | Status |
|---|---|
| Ao conectar o WhatsApp, conversas SEM RESPOSTA (última mensagem do cliente) vão para os vendedores em rodízio, com não lidas | ✅ |
| Registro de cada distribuição (automática, conversa sem resposta, transferência, assumida) — tabela lead_assignments | ✅ |
| Equipe Comercial → "Leads distribuídos": cliente, vendedor, como chegou, mensagem e situação (respondido em / aguardando há) com filtro por vendedor | ✅ |
| Central de Conversas: filtro por vendedor para o administrador; administrador abre conversas sem apagar as não lidas do vendedor | ✅ |
| Aviso na tela do vendedor quando um lead chega para ele (cliente + mensagem, abre a conversa) | ✅ |
| Aviso ao administrador a cada distribuição, com som (liberado pelo navegador após o primeiro clique na página) | ✅ |

## Disparos com vários números em rodízio — ✅ (07/12/2026, aguardando atualização do servidor)
| Item | Status |
|---|---|
| Campanha com número principal + até 4 números extras (QR Code) em rodízio: 1ª mensagem do A, 2ª do B, 3ª do C… | ✅ |
| Intervalo entre mensagens POR NÚMERO configurável (Mais seguro 45–90 s, Moderado 20–40 s, Rápido 8–15 s ou personalizado 3–600 s), com estimativa de mensagens por hora | ✅ |
| Contato que já conversa com um dos números recebe pelo mesmo número | ✅ |
| Número desconectado é pulado; a campanha só pausa se todos caírem | ✅ |
| Respostas em qualquer número entram na Central de Conversas, contam na campanha e são distribuídas ao vendedor | ✅ |
| Resultados por número na página da campanha (enviadas, responderam, falhas) | ✅ |
| Campanhas com modelo da API oficial da Meta continuam com um único número | ✅ |

## Reformulação do CRM Comercial — ✅ (07/12/2026, aguardando atualização do servidor)
| Item | Status |
|---|---|
| Novo layout: fundo branco, colunas cinza-claro, cartões brancos compactos, identidade verde (respeita a identidade visual da empresa) | ✅ |
| Faixa de indicadores reais que respeita os filtros (total, novos hoje, em andamento, valor em negociação, vendas, faturamento, conversão, sem atendimento, atrasados) | ✅ |
| 8 etapas padrão com cores (Novo lead … Venda realizada, Venda perdida); funis existentes ajustados sem perder negociações | ✅ |
| Kanban com arrastar-e-soltar salvo, contagem e valor por coluna, botão adicionar e menu de configuração por etapa, rolagem própria por coluna e horizontal | ✅ |
| Cartões com cliente/empresa, telefone, produto, valor, origem, vendedor (iniciais), entrada, tempo na etapa, última interação, próximo retorno, prioridade e cor da situação (verde/amarelo/vermelho/cinza) | ✅ |
| Ações rápidas no cartão: WhatsApp, ligação, anotação, agendar retorno, editar | ✅ |
| Painel lateral: dados do cliente, histórico/movimentações, conversa do WhatsApp, anotações, tarefas, agenda, propostas, trocar vendedor (admin), trocar etapa, registrar venda/perda | ✅ |
| Filtros (busca, empresa, vendedor, período, origem, campanha, produto, etapa, prioridade, atrasados, sem movimentação), limpar e filtros salvos por usuário | ✅ |
| Visões Kanban, Lista (com ordenação), Agenda e Dashboard preservando os filtros | ✅ |
| Personalização (admin): vários funis, criar/renomear/recolorir/reordenar/excluir etapas (com transferência das negociações), prazo (SLA) por etapa, campos dos cartões | ✅ |
| Automações a cada 5 min: lead sem atendimento, retorno atrasado e lembrete, negociação parada, prazo da etapa, tarefa vencida, gargalos para o gestor — alertas no sino com som | ✅ |
| Motivo de perda obrigatório; movimentações registradas no histórico automaticamente | ✅ |
| Dashboard: funil, vendas por dia e por mês, por vendedor (ranking), por campanha, conversão por origem, metas x realizado, previsão de faturamento, tempo médio de fechamento, motivos de perda, gargalos por etapa | ✅ |
| Vendedor vê somente as próprias negociações (serviço + RLS); distribuição automática mantida | ✅ |

## Relatórios detalhados — ✅ (07/12/2026, aguardando atualização do servidor)
| Item | Status |
|---|---|
| Períodos rápidos (hoje, ontem, 7 dias, esta semana, 30 dias, este mês, mês passado, este ano) e período personalizado | ✅ |
| Agrupamento por dia, semana ou mês, com gráfico, números-resumo e linha de total (também no CSV, Excel e PDF) | ✅ |
| Visão geral do período (leads, disparos, mensagens, atendimento, vendas, ticket médio, conversão) | ✅ |
| Leads que chegaram por dia: vindos do disparo x mensagem normal, distribuídos, respondidos, sem resposta, tempo da 1ª resposta | ✅ |
| Disparos por dia: enviados, entregues, lidos, responderam, taxa de resposta, negociações e vendas geradas | ✅ |
| Lista de quem respondeu ao disparo (campanha, horário do envio e da resposta, tempo até responder, vendedor, etapa no CRM) | ✅ |
| Mensagens por dia: total geral, pelo disparo/vendedores/IA, recebidas de clientes do disparo x conversas normais, entregues, lidas, falhas | ✅ |
| Atendimento por vendedor e dia: leads recebidos, clientes atendidos, mensagens, sem resposta, 1ª resposta, negociações, vendas | ✅ |
| Desempenho com ranking, nota (0–100) e nível (Excelente, Bom, Regular, Precisa melhorar) | ✅ |
| Funil do CRM por etapa | ✅ |
| Dias contados no horário local (America/Belem, configurável em `APP_TIMEZONE`) — antes o banco contava em UTC e mensagens após 21h caíam no dia seguinte | ✅ |

## Redistribuir leads de um vendedor — ✅ (07/12/2026, aguardando atualização do servidor)
- Conversas → filtrar um vendedor → painel "Redistribuir conversas de …": todas as abertas ou só as aguardando resposta; para um vendedor escolhido ou em rodízio equilibrado entre os outros vendedores ativos. Contato e negociações abertas acompanham; o vendedor que recebe é avisado. Somente administrador.

## Responder cliente sem telefone visível (@lid) — ✅ (07/12/2026, aguardando atualização do servidor)
- Vídeo da cliente: ao responder, "O contato não possui número de WhatsApp". O WhatsApp passou a identificar alguns clientes só pelo código interno (…@lid), sem telefone. Na conexão por QR Code a resposta (vendedor, IA, mensagens automáticas e arquivos) agora vai para esse código.

## QR Codes abandonados — ✅ (07/12/2026, aguardando atualização do servidor)
- Diagnóstico real mostrou sessões só renovando o QR (nunca lidas). Agora fechar a janela sem ler apaga a sessão no servidor de conexão (conexão nova é removida e não ocupa o limite); QR não lido há 15 min é encerrado pela fila.

## Limpeza automática e diagnóstico no terminal — ✅ (07/12/2026, aguardando atualização do servidor)
- Migração 0016: arquiva (tira da Central) as conversas de números desconectados ou excluídos — roda sozinha na atualização.
- Desconectar um número (pela plataforma ou no celular) arquiva as conversas dele; nova mensagem para um número conectado traz a conversa de volta.
- `./servidor.sh diagnostico`: números (situação, conversas na Central, último erro), vendedores ativos, últimos avisos do WhatsApp recebidos e erros recentes do servidor de conexão. Somente leitura.

## Conversas: número antigo fora da Central e distribuição das não respondidas — ✅ (07/12/2026, aguardando atualização do servidor)
- Migração 0015: `conversations.archived_at`. Conversas arquivadas saem da Central (todas as abas, contador de não lidas, distribuição); o histórico continua no contato e nos relatórios. Nova mensagem do cliente desarquiva.
- Arquivamento automático quando OUTRO número é conectado no lugar (o celular conectado mudou) e ao excluir um número; botão "Arquivar conversas antigas" no cartão do número (WhatsApp Comercial).
- Conversas não respondidas sem vendedor: distribuídas ao conectar o número, a cada 5 minutos (assim que houver vendedor ativo) e pelo botão "Distribuir entre os vendedores" na Central (administrador). Aviso quando a empresa não tem vendedor ativo.
- Dono do contato desativado: o lead vai para um vendedor ativo (antes ficava com o desativado).

## Correção da conexão por QR Code — ✅ (07/12/2026, aguardando atualização do servidor)
- Log do servidor mostrou avisos da Evolution recusados com 401. Causas: (1) a sessão era criada no servidor ANTES de a conexão ser gravada no banco (transação ainda aberta), então os primeiros avisos não encontravam a sessão; (2) ao "Gerar novo QR Code" a sessão antiga continuava ativa no servidor, enviando avisos recusados.
- Agora: grava e confirma a conexão, depois cria a sessão; na reconexão apaga a sessão antiga; avisos de sessão que não existe mais são descartados (200) em vez de recusados; falha ao criar uma conexão nova não ocupa o limite do plano.
- Novo painel "Diagnóstico da conexão" (WhatsApp Comercial, administrador): servidor de conexão e versão, endereço de retorno, limite do plano e situação real de cada número no servidor.

## Agente de IA que aprende com os vendedores — ✅ (30/12/2026)
- Novo menu **Agente de IA** (substitui "Chatbot IA"; o endereço antigo leva para lá; mesmas configurações mantidas) com 4 abas: Perfil do agente, Aprender com os vendedores, Exemplos e ensino, Resultados.
- **Aprender com os vendedores**: estuda as conversas reais do período (30 a 365 dias), de toda a equipe ou de vendedores escolhidos; guarda até 300 pares "cliente disse → vendedor respondeu", com mais peso para os que viraram venda/negociação e respostas rápidas; sem telefones, e-mails, documentos e nomes. Com provedor de IA, escreve o **Guia de comunicação da equipe** (editável). Roda pela fila (`ai.learn`).
- **Conversa natural**: frases curtas, espelha o jeito de cada cliente, uma pergunta por vez, sem frases de robô, até 2 mensagens seguidas; é honesto se perguntarem se é IA. A cada mensagem consulta os exemplos mais parecidos e o contexto do cliente (primeiro nome, primeiro contato ou retorno, etiquetas, etapa no CRM, campanha, período do dia). Preços e condições continuam vindo só do Contexto da empresa.
- **Exemplos e ensino**: ensinar respostas ideais (prioridade), desligar/excluir exemplos.
- **Resultados** (30 dias, dados reais): conversas e mensagens da IA, transferências, qualificados, vendas; IA x vendedores (tempo da 1ª resposta, conversas que viraram venda).
- Migração 0026.

## "[secretEncryptedMessage]" nas conversas — ✅ (30/12/2026)
- Era um aviso interno do WhatsApp (edição criptografada, enquete, cabeçalho de álbum de fotos), não a imagem. Agora esses avisos não aparecem mais na conversa (os antigos foram removidos — migração 0025).
- Imagens, vídeos e documentos que chegam "embrulhados" (mensagem temporária, visualização única, álbum de várias fotos, documento com legenda) passam a aparecer como imagem/arquivo e são baixados.
- Tipo que o sistema ainda não mostra aparece como "mensagem não suportada — veja no aplicativo do WhatsApp" (em vez do nome técnico).
- `servidor.sh diagnostico`: "Tipos de mensagem que o sistema ainda não mostra" e "Imagens, áudios e vídeos recebidos: arquivo guardado x não disponível".

## Histórico ao conectar mais robusto — ✅ (28/12/2026)
- O histórico que o WhatsApp manda ao conectar um número (pode ter milhares de mensagens) agora é recebido na hora e importado pela fila em partes (10 clientes por vez, cada parte na sua transação). Antes era importado dentro do próprio aviso: passando de 30 s o servidor Evolution desistia e reenviava o mesmo lote até 10 vezes, travando a importação.
- Mensagens enviadas pelo celular para clientes identificados só pelo código do WhatsApp (@lid) entram como "enviadas" (antes podiam virar "recebidas" quando o telefone do número ainda não era conhecido).
- `servidor.sh diagnostico`: novas seções "Histórico enviado pelo WhatsApp ao conectar" (quantas mensagens chegaram e se foram importadas, e o que o WhatsApp informou ao servidor) e "Conversas na Central sem nenhuma mensagem" (onde estão as mensagens desse cliente).

## Disco cheio no servidor — ✅ (26/12/2026)
- `servidor.sh limpar`: libera espaço sem tocar nos dados (cache/imagens antigas do Docker, backups manuais antigos — ficam os 4 mais recentes —, registros do sistema, pacotes baixados).
- `atualizar` e `backup`: com menos de 2 GB livres limpam antes; com menos de 1 GB param com mensagem clara; backup que falha não deixa arquivo pela metade; depois de atualizar, as sobras da montagem anterior são removidas (antes acumulavam a cada atualização).
- `status` e `diagnostico` mostram o disco e avisam quando há menos de 3 GB livres (sem espaço o banco para e o WhatsApp deixa de receber).

## Recuperar conversas do período fora do ar — ✅ (26/12/2026)
- Botão **Recuperar conversas** (WhatsApp Comercial, números por QR Code conectados; administrador): escolhe o período (1 a 14 dias) e busca no servidor do WhatsApp (Evolution, que guarda as mensagens recebidas) o que não chegou à plataforma. As mensagens entram com o horário original, sem resposta automática da IA; conversas sem resposta vão para os vendedores; conversas do número que saíram da Central por queda e tiveram mensagens no período voltam.
- Automático: quando o MESMO número reconecta, as conversas que saíram da Central pela queda voltam como estavam (aberta/encerrada) e a recuperação do período sem sincronização é agendada na fila (`whatsapp.recover`).
- Limite honesto: mensagens que nunca chegaram ao servidor do WhatsApp (número desconectado no celular / sessão encerrada) só existem no celular — a tela informa isso.
- Migração 0024 (motivo do arquivamento + estado anterior).

## Aba Ajuda (passo a passo de cada ferramenta) — ✅ (14/12/2026)
- Novo item **Ajuda** no menu (todos os usuários, inclusive o administrador geral sem empresa selecionada).
- Um passo a passo por ferramenta (Primeiros passos, Dashboard, Contatos, Listas, Importar planilha, Pesquisar empresas, Campanhas, Conversas, Meu WhatsApp, CRM, Etiquetas, Chatbot IA, Contexto da empresa, WhatsApp Comercial, Equipe Comercial, Relatórios, Identidade visual), com dicas e botão "Abrir" que leva à ferramenta.
- Cada pessoa vê somente a ajuda das ferramentas liberadas para ela (mesma regra do menu: plano da empresa + perfil). Busca por palavra (sem acento/maiúsculas).
- Conteúdo em `src/lib/help.ts` (sem banco de dados, sem migração).

## Abrir a conversa marca como lida (qualquer pessoa) — ✅ (14/12/2026)
- Abrir a conversa zera as não lidas também quando quem abre é o administrador (antes só o vendedor responsável).
- A tela de Conversas marca como lida ANTES de montar a lista: a bolinha some já na mesma tela (antes ficava até a próxima atualização).

## Conversa respondida sai como lida — ✅ (12/12/2026)
- Antes, a bolinha verde de não lidas só sumia quando o vendedor responsável abria a conversa; responder (pela tela ou pelo celular) não limpava. Agora qualquer resposta enviada de verdade — pela Central, pelo celular ou pela IA — zera as não lidas (gatilho no banco, vale para todos os caminhos). Disparos, avisos automáticos e envios que falharam não contam.
- Conversas antigas já respondidas foram corrigidas na atualização. Migração 0023.

## WhatsApp do vendedor — ✅ (10/12/2026)
- Menu **Meu WhatsApp** (todo usuário com Conversas): o próprio vendedor conecta o WhatsApp corporativo dele por QR Code; reconecta e desconecta ali. Um número próprio por pessoa (gerar de novo reaproveita).
- Tudo que chega nesse número vai **sempre para o dono** (motivo `personal`, fora do rodízio), mesmo que o cliente já seja de outro vendedor — o contato continua com o vendedor que já o tinha; se não tinha, passa a ser do dono do número.
- Chatbot não liga sozinho nesse número (pode ser ligado manualmente na conversa); o número não aparece nas campanhas, não aceita "usar nos disparos" nem "vendedores do número".
- Transferir o cliente na central ou redistribuir as conversas do vendedor não move as conversas do WhatsApp dele.
- WhatsApp Comercial (admin): selo "WhatsApp do vendedor: Nome", pode desconectar/excluir; quem reconecta é o vendedor. Conversas: selo "Meu WhatsApp" (vendedor) ou o nome do número (admin). Conta no limite de números do plano.
- Migração 0022.

## Um login, várias empresas — ✅ (10/12/2026)
- Quem tem 2, 3 ou mais empresas entra com UM login e troca de empresa no topo da tela ("Empresa:"), sem sair. Os dados de cada empresa continuam isolados (serviço + RLS), e o perfil (administrador/vendedor) e as permissões valem por empresa.
- Administrador geral → Usuários → abrir a pessoa → **Empresas deste acesso**: "Adicionar empresa" (com o tipo de acesso), trocar o tipo por empresa, "Retirar acesso" (mantém o histórico; a última empresa não pode ser retirada — usar Desativar).
- O próximo login abre na última empresa escolhida (`users.last_company_id`).
- Segurança: só a Marktvision vincula/retira empresas e altera login/senha de quem tem várias empresas; o admin de uma empresa ajusta apenas o perfil/permissões e o acesso na empresa dele (desativar encerra só as sessões daquela empresa).
- Login repetido ao criar usuário orienta a usar "Adicionar empresa". Migração 0021.

## Distribuição em rodízio de verdade — ✅ (10/12/2026)
- Correção: os leads novos iam todos para a mesma vendedora (quem tinha MENOS conversas abertas recebia sempre; conversas antigas nunca encerradas dos outros desequilibravam).
- Agora `pickSeller` entrega o próximo lead a quem está há mais tempo sem receber lead automático (`lead_assignments`, motivo `auto`); quem nunca recebeu vem primeiro. Continua respeitando os vendedores do número e o contato que já tem vendedor.

## Etiqueta automática LEAD TRÁFEGO PAGO — ✅ (10/12/2026)
- Lead que chega de anúncio do Facebook/Instagram (clique para o WhatsApp) recebe a etiqueta **LEAD TRÁFEGO PAGO** (azul) sozinho: QR Code pelo `externalAdReply`/`conversionSource` do WhatsApp; API oficial pelo `referral`.
- Etiquetas → "Etiqueta automática de tráfego pago": frases da mensagem pronta dos anúncios (sem diferenciar maiúsculas/acentos/pontuação). Ao salvar, etiqueta quem chegou com a frase nos últimos 30 dias. Evento `contact.paid_traffic` (com o título do anúncio quando informado).
- Mensagens com botões/listas (`interactiveMessage`, `templateMessage`) passam a mostrar o texto em vez de "[interactiveMessage]".
- Migração 0020 (`companies.lead_rules`).

## Aba Disparos mostra todas as conversas enviadas — ✅ (09/12/2026)
- A aba **Disparos** agora lista todas as conversas abertas pelos disparos (não só quem respondeu), com quem respondeu no topo e selo **Respondeu** / **Aguardando resposta**. Filtro rápido "Todos os enviados" / "Responderam (N)" (`?r=1`). O contador da aba continua contando só quem respondeu.

## Editar e apagar mensagens enviadas — ✅ (09/12/2026)
- Central de Conversas: nas mensagens enviadas pela empresa (números por QR Code), botões **✏️ Editar** e **🗑️ Apagar** com texto no balão — **Editar** (texto, até 15 min após o envio — limite do WhatsApp) e **Apagar para todos** (até 2 dias). Edição no próprio balão (Enter salva, Esc cancela).
- Mensagem editada mostra "editada"; apagada mostra "Mensagem apagada" (o texto original fica guardado no banco para histórico). Eventos `message.edited` / `message.deleted`.
- Quando o cliente (ou o celular da empresa) edita/apaga uma mensagem, a Central atualiza a original em vez de criar mensagem nova.
- API oficial da Meta não oferece editar/apagar: os ícones não aparecem e o serviço explica.
- Migração 0019 (`edited_at`, `original_body`, `deleted_at`, `deleted_by` em `messages`).

## Pausas automáticas e controle do disparo — ✅ (09/12/2026)
- Etapa **5. WhatsApp** (logo abaixo do delay; resumo na Execução): "Pausas automáticas durante o disparo" — a cada N mensagens (50/100/200/300 ou outro valor, mín. 10) descansa X minutos (10 min a 8 h) e continua sozinho de onde parou. Padrão: sem pausas.
- Tela da campanha: quadro "Disparo em andamento" com enviados/aguardando, aviso "Pausa automática até HH:MM", botão grande **Pausar disparo** / **Retomar disparo** e atualização automática a cada 15 s. Retomar na mão encerra o descanso na hora.
- Configuração em `campaigns.settings` (`breakEvery`, `breakMinutes`; estado `breakCount`, `breakUntil`), sem migração.

## Motivo da recusa ao conectar número por QR — ✅ (09/12/2026)
- Quando o WhatsApp recusa a conexão (código 401/403/405/406/411/440/500), a janela do QR mostra o motivo em português e o que fazer. A sessão continua aguardando nova leitura.
- `servidor.sh diagnostico` ganhou a seção "Recusas do WhatsApp ao conectar número" (códigos no registro do servidor de conexão e motivo gravado por número).

## Aba "Disparos" e etiqueta LEAD BOOT DISPARO — ✅ (09/12/2026, aguardando atualização do servidor)
- Conversas abertas por disparo nascem sem vendedor. Quem responde vai para a aba **Disparos** (só administradores), com contador, e não entra nas outras abas nem na distribuição automática.
- A administradora direciona escolhendo o vendedor em "Vendedor responsável"; a conversa vai para a Central do vendedor.
- Quem responde a um disparo recebe automaticamente a etiqueta **LEAD BOOT DISPARO** (criada na empresa na primeira vez). Migração 0018 aplica a etiqueta a quem já tinha respondido.

## Rodízio em blocos e delay simples nas campanhas — ✅ (09/12/2026, aguardando atualização do servidor)
- Novo campo "Rodízio: mensagens por número antes de trocar" (1, 3, 5, 10, 20 ou outro até 50): envia N mensagens por um número e troca automaticamente para o próximo; a posição fica guardada na campanha (continua de onde parou).
- Delay agora é o tempo entre uma mensagem e a próxima (qualquer número), exatamente o escolhido. O "Ritmo de envio /min" dos números por QR Code saiu da tela (só vale para a API oficial).

## QR Code mais rápido — ✅ (09/12/2026, aguardando atualização do servidor)
- "Gerar QR Code" não espera mais os 5 s fixos do servidor de conexão: a janela abre na hora com "Gerando QR Code…" e o QR aparece assim que fica pronto (consulta a cada 2 s até aparecer, depois a cada 5 s).
- Na reconexão, a sessão antiga é apagada em segundo plano.

## Um cliente = uma conversa na Central — ✅ (09/12/2026, aguardando atualização do servidor)
- Cliente que fala com mais de um número da empresa (atendimento + disparo) aparece uma vez só, com todas as mensagens juntas e o número de cada mensagem indicado.
- A resposta sai pelo número em que o cliente escreveu por último. Transferir, assumir e encerrar valem para o cliente inteiro.
- Mensagens do mesmo cliente chegando ao mesmo tempo não criam mais dois cadastros (processamento em fila por empresa).

## Número real do WhatsApp no lugar do código (@lid) — ✅ (07/12/2026, aguardando atualização do servidor)
- O WhatsApp identifica parte dos clientes por um código interno (ex.: 111338940547244). O sistema agora busca o telefone real na sessão do servidor de conexão (somente leitura) e mostra o número.
- Cadastros duplicados do mesmo cliente (um pelo código, outro pelo telefone) são juntados automaticamente, com as conversas unidas.
- O código não é mais usado como nome do contato (migração 0017). Enquanto o número não é conhecido, aparece "Número oculto pelo WhatsApp".
- Conversa duplicada quando o cliente respondia: avisos repetidos e ecos de mensagens já registradas não criam mais contato/conversa; resposta pelo código entra na conversa do telefone.
- Correção: o rodízio de campanhas voltou a respeitar a ordem escolhida dos números.
- `./servidor.sh diagnostico` mostra quantos clientes ainda estão com número oculto.

## Gravar e enviar áudio nas conversas — ✅ (07/12/2026, aguardando atualização do servidor)
- Botão de microfone ao lado do clipe (conexões por QR Code): grava pelo navegador (até 5 min), mostra o tempo, permite cancelar (X) ou enviar (✓).
- O áudio chega ao cliente como mensagem de voz do WhatsApp (Evolution converte para ogg/opus) e a cópia fica guardada na conversa para ouvir depois.
- Microfone liberado só para o próprio site (`Permissions-Policy: microphone=(self)`); mensagens claras quando o navegador bloqueia ou não há microfone.
- Ouvir áudios recebidos e enviados já funcionava pelo player da conversa.

## Campanha: escolha dos números e delay mais claros — ✅ (07/12/2026, aguardando atualização do servidor)
- Etapa 5 da campanha refeita: todos os números aparecem com caixa de marcar (até 5); a ordem marcada (1º, 2º, 3º) é a ordem do rodízio, com resumo "A → B → C → A…". Antes o rodízio só aparecia depois de escolher o número principal.
- "Tempo entre uma mensagem e outra": botões 10 s, 20 s, 30 s, 45 s, 1 min, 90 s, 2 min; ou variar entre mínimo e máximo (atalhos Mais seguro/Moderado/Rápido).
- WhatsApp Comercial com dois botões: "Conectar número de atendimento" (nasce sem disparos) e "Conectar número de disparo" (chips do rodízio, nome automático Disparo 1, 2, 3…), com contador e aviso do limite de números do plano.
- WhatsApp Comercial: opção por número "Usar este número nos disparos". Desmarcada = "Só atendimento": o número não aparece para disparo, o servidor recusa salvar campanha com ele e a fila nunca envia por ele (`whatsapp_connections.settings.campaigns = false`).

## Mídias nas conversas (imagem, áudio, vídeo, documento) — ✅ (07/12/2026, aguardando atualização do servidor)
- Antes só o tipo ("Imagem", "Áudio") era registrado; o arquivo nunca era baixado.
- Agora cada mídia recebida (ou enviada pelo celular) entra na fila `whatsapp.media`: baixada do servidor Evolution (`/chat/getBase64FromMediaMessage`) ou da Meta (id da mídia) e guardada em `company_files` (`media/<id da mensagem>`, RLS por empresa, entra no backup). Limite 32 MB por arquivo.
- Arquivos enviados pela plataforma também ficam guardados.
- Conversa mostra a imagem (clique abre em tamanho real), player de áudio e de vídeo, figurinha e documento para baixar. Rota `/api/midia/[id]` com as mesmas regras da conversa (vendedor só as dele) e suporte a Range (áudio/vídeo no iPhone).
- Mensagens antigas (antes desta versão): baixadas na hora ao abrir a conversa, se o servidor Evolution ainda tiver a mensagem; senão aparece "não disponível — veja no WhatsApp do celular".
- Usuários: botão "Trocar senha" direto na lista (admin geral e admin da empresa).

## Modelo de planilha para importação — ✅ (07/12/2026, aguardando atualização do servidor)
| Item | Status |
|---|---|
| Botões "Baixar modelo (Excel)" e "Baixar modelo (CSV)" na etapa 1 da importação (gerados no navegador, sem custo) | ✅ |
| Modelo só com Nome e Telefone (DDD + número, só dígitos — ex.: 91984278889), coluna Telefone como texto no Excel, 2 linhas de exemplo e aba "Instruções" | ✅ |
| Quadro na tela explicando cada coluna, com exemplo e regras (o que é obrigatório) | ✅ |

## Publicação com domínio próprio — ✅ preparada (28/11/2026)
| Item | Status |
|---|---|
| Análise de hospedagem e custos (DEPLOY.md): computador + Cloudflare Tunnel (só domínio) ou VPS Linux | ✅ |
| `servidor.sh` (instalar, iniciar, parar, reiniciar, status, logs, backup, restaurar, atualizar, admin, dominio, definir) | ✅ testado em servidor simulado |
| HTTPS automático (Caddy + Let's Encrypt, HSTS) ou Cloudflare Tunnel; aplicação presa a 127.0.0.1; firewall 22/80/443 | ✅ |
| `docker-compose.yml`: novo serviço opcional `https` + `APP_BIND`/`COOKIE_SECURE` configuráveis (padrões iguais aos anteriores no Windows) | ✅ |
| Emissão real de certificado e túnel real | ⏳ dependem do domínio registrado |

## Instalação local gratuita (Windows + Docker) — ✅ preparada (26/11/2026)
| Item | Status | Evidência |
|---|---|---|
| docker-compose: aplicação, PostgreSQL 16, Evolution API v2.3.8, backup automático, túnel Cloudflare (temporário ou domínio) | ✅ | conjunto executado com Docker neste ambiente |
| Somente a aplicação exposta (porta 3000); banco e Evolution em rede interna | ✅ | `docker compose ps` |
| Usuário do banco da aplicação sem superpoderes (RLS efetivo); senhas geradas por instalação | ✅ | consulta em `pg_roles` |
| Webhooks do WhatsApp pela rede interna (não saem do computador) | ✅ | sessão criada automaticamente na Evolution real |
| 3 vendedores simultâneos, cada um vê só o seu; gestora vê todos | ✅ | teste no navegador com 3 sessões paralelas |
| Persistência após desligar/religar | ✅ | down/up preservou empresa, usuários, contatos e sessão |
| Reinício automático após falha interna (`restart: unless-stopped`) | ⏳ não reproduzido aqui | mecanismo padrão do Docker |
| Backup automático diário (banco + sessões, 14 dias) e manual; restauração | ✅ backup automático executado / ⏳ restauração no Windows | arquivos gerados |
| Administrador sem senha padrão (criado/redefinido por CRIAR_ADMIN.bat, senha só como hash) | ✅ | testado no conjunto |
| Scripts Windows (.bat + PowerShell 5.1) e manual | ✅ escritos / ⏳ primeira execução no seu Windows | não há Windows neste ambiente |
| Painel "Saúde dos serviços" (banco, WhatsApp, fila, webhooks, backup) | ✅ | build + E2E |

## Infraestrutura
| Item | Status |
|---|---|
| RLS forçado também para o dono das tabelas (0004) — hospedagem com um único usuário de banco | ✅ |
| `render.yaml` (publicação com 1 clique) e `npm run start:prod` (migra + cria admin + inicia) | ✅ preparado, aguardando conta |

## Próximas fases
| Módulo | Status |
|---|---|
| Validação real no Windows (INSTALAR.bat), leitura dos 3 QR Codes, escolha do provedor de IA | aguardando a cliente |

## Decisões registradas
- IA e pesquisa: opções gratuitas por padrão para testes (Gemini/Groq/Ollama; OpenStreetMap). Serviços pagos só com autorização.
- WhatsApp: modalidade ativa = Evolution API (QR Code, não oficial, autorizada pela cliente); Meta oficial mantida como alternativa.
- (histórico) WhatsApp: somente integração oficial (Meta). Número pessoal não tem via oficial; orientação é migrar para WhatsApp Business e usar coexistência. Integrações não oficiais exigem autorização expressa.
- Fila de processamento roda dentro do servidor web (instrumentation.ts) e pode rodar separada (`npm run worker`); seguro com vários processos (SKIP LOCKED).
- IA: SDK oficial da Anthropic, modelo padrão `claude-opus-5-5` (variável AI_MODEL), esforço baixo para mensagens curtas, fallback automático no servidor habilitado (se o modelo recusar, outro responde).
- Planilhas lidas no navegador com SheetJS 0.18.5 (a CDN oficial com versões novas é inacessível neste ambiente e a versão do npm tem vulnerabilidades ao ler arquivos maliciosos). Assim o servidor nunca processa o arquivo bruto: recebe só valores mapeados (limite 20.000 linhas) e normaliza/valida novamente. Reavaliar ao publicar: trocar para a versão da CDN do SheetJS.
- Importação e pesquisa no Google não estão no padrão do vendedor; o administrador pode conceder individualmente.
- Supabase Auth não utilizado (exige e-mail); autenticação própria com login simples.
- Senha mínima: 8 caracteres, sem exigência de símbolos; bloqueio de senhas óbvias e senha = login.
- "Equipe Comercial" é necessária para o admin da empresa gerenciar usuários; sem ela, o admin geral gerencia.
- `users.must_change_password` existe no banco mas ainda não é usado na interface.
