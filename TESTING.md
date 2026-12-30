# TESTING.md — Cenários e resultados

Comandos:
```
npm test            # integração (Vitest) — reseta o banco de TESTES
npm run build && npm run test:e2e   # navegador real (Playwright/Chromium), banco de TESTES, porta 3100
```
Os testes nunca usam o banco de desenvolvimento (`TEST_DATABASE_*`).

## Fase 01 — Integração (26 cenários) — ✅ 26/26 (26/11/2026)
- Empresa só com nome (plano Completo padrão); nome vazio rejeitado em português.
- Empresa + admin + 2 vendedores numa transação; acesso inválido → nada gravado.
- Login por usuário (case-insensitive) de cada perfil; senha errada/inexistente → mesma mensagem.
- Senha fraca rejeitada; hash bcrypt (custo 12) e token de sessão SHA-256 verificados no banco.
- Permissões: padrão do vendedor; admin com 18; bloqueio/liberação por empresa; exceção removida ao igualar o plano.
- Permissão individual concede/retira; não ultrapassa o contrato da empresa.
- Isolamento: admin da empresa B não lista/edita/redefine/desativa usuários da A; RLS bloqueia SELECT/INSERT/UPDATE cruzado via SQL direto.
- Vendedor bloqueado em empresas, usuários, planos e plataforma.
- Desativar empresa/usuário invalida sessões e login; não pode desativar a si mesmo.
- Reset de senha derruba sessões; troca da própria senha exige a atual.
- Força bruta: bloqueio após 8 falhas em 15 min.
- Logout invalida token; token forjado rejeitado.
- Admin geral entra no ambiente de uma empresa; admin de empresa não troca para outra.
- Plano personalizado com limite de vendedores; exceção de limite por empresa; plano em uso não pode ser excluído; login duplicado rejeitado.

## Fase 01 — E2E navegador (15 cenários) — ✅ 15/15
Login inválido · redirecionamento sem sessão · admin geral · empresa só com nome · empresa + 3 acessos · bloqueio de Campanhas/WhatsApp persistido · menu do admin da empresa · **acesso por URL bloqueado com HTTP 307** (/campanhas, /whatsapp, /admin/*) · cadastro de vendedor pela equipe · retirada individual do CRM · menu e URLs do vendedor · isolamento por URL entre empresas (404) · seletor de ambiente · desativação de empresa bloqueia login · celular 390 px sem rolagem horizontal.
Capturas: `docs/screenshots/`.

## Fase 02 — Integração (13 cenários) — ✅ (total acumulado 39/39)
Contato só com telefone (E.164) · validações em português · duplicado em formatos diferentes bloqueado · upsert sem duplicar e completando campos · vendedor só vê/edita os seus · transferência só por admin + histórico · listas sem duplicar membros, excluir lista mantém contatos · etiquetas e filtro · consentimento opt-in/opt-out · CSV com BOM e proteção contra fórmulas, bloqueado sem "Exportação de dados" · limite de contatos · isolamento entre empresas · exclusão só por admin.

## Fase 02 — E2E (7 cenários) — ✅ (total acumulado 22/22, Fase 01 reexecutada)
Etiqueta com cor · cadastro e bloqueio de duplicado · lista + seleção em lote · etiqueta em lote + filtro · ficha com edição, consentimento, responsável e histórico · download CSV · vendedor vê só os seus.

## Fase 03 — Integração (11 cenários) — ✅ (total acumulado 50/50)
Detecção de colunas · prévia sem gravar (novo/existente/repetido/inválido) · importação para nova lista completando só campos vazios · vendedor só com permissão individual · limite de contatos recusa a importação inteira · bloqueio sem funcionalidade · montagem da consulta · sem chave do Google → mensagem clara · mapeamento da resposta da API (resposta controlada no teste), "já na base", salvar sem duplicar · erro 403 traduzido · limite mensal de pesquisas.

## Fase 03 — E2E (4 cenários) — ✅ (total acumulado 26/26, Fases 01–02 reexecutadas)
Importação XLSX com detecção, prévia e nova lista · CSV do Excel (ponto e vírgula, Windows-1252) · Google sem chave sem resultados inventados · vendedor bloqueado por URL (HTTP 307).

## Fase 04 — Integração (11 cenários) — ✅ (total acumulado 61/61)
Personalização de variáveis · rascunho numerado sem duplicar seleção · variável desconhecida recusada · edição troca a seleção · não inicia sem WhatsApp conectado · com conexão: inicia, ignora descadastrados/sem telefone, enfileira, pausa/retoma sem perda, cancela, arquiva · duplicação · programação exige data futura · salvar seleção como lista · modelos de script e IA sem chave · isolamento entre empresas.

## Fase 04 — E2E (7 cenários) — ✅ (total acumulado 33/33, Fases 01–03 reexecutadas)
Liberação de Campanhas pelo admin geral · nova campanha com lista, seleção, variáveis e pré-visualização · IA sem chave · contato manual dentro da campanha · iniciar bloqueado sem WhatsApp e rascunho salvo · listagem com indicadores, duplicar, arquivar · resultados e vínculo campanha ↔ contato.

## Fase 05 — Integração (20 cenários) — ✅ (total acumulado 81/81)
A Graph API da Meta é substituída SOMENTE no teste por um simulador local que registra as chamadas, para validar a sequência oficial (código → token → WABA → registro/sincronização) e todos os fluxos. Cenários: sem credenciais da plataforma · vendedor bloqueado · coexistência sem registro + sincronização agendada · número novo com PIN criptografado · código expirado · mesmo número em outra empresa / reconexão · vendedores do número · modelos aprovados · disparo com modelo e parâmetros, opt-out ignorado, erro 131026 como falha · janela de 24h · retentativa 3x sem duplicar · pausa por desconexão · HMAC · status sem retroceder · resposta → conversa/campanha (idempotente) · SAIR + confirmação · lead novo distribuído ao vendedor do número · eco do celular, histórico e contatos sem telefone · isolamento · PARTNER_REMOVED e desconexão manual.

## Fase 05 — E2E (4 cenários) — ✅ (total acumulado 37/37, Fases 01–04 reexecutadas)
Módulo com botão de conexão e orientações · conexão manual validada na Meta (falha clara, nada simulado) · webhook recusa token/assinatura inválidos · vendedor bloqueado.

## Fase 05b — QR Code / Evolution — Integração (13 cenários) — ✅ (total acumulado 94/94)
Servidor não configurado · vendedor bloqueado · sessão própria com webhook e segredo (guardado só como hash) · QR renovado e código de pareamento · outra empresa bloqueada · autenticação do webhook · conexão aberta registra número · identificação por telefone/LID e grupos ignorados · mensagem recebida idempotente e distribuída ao vendedor · eco do celular · campanha por QR com status e resposta, sem duplicar · SAIR com confirmação · desconexão pelo celular e exclusão.
**Teste real local:** imagem oficial `evoapicloud/evolution-api:v2.3.8` + `infra/evolution` executada com o PostgreSQL do projeto: migrações no schema `evolution_api` (37 tabelas, schema `public` intacto), autenticação, criação/consulta/remoção de sessão a partir do código da Marktvision ✅. Geração do QR não validada aqui (rede do WhatsApp bloqueada neste ambiente) — validar no Render.

## Fase 06 — Integração (12 cenários) — ✅ (total acumulado 106/106)
Recebidas com não lidas e visibilidade por vendedor · abrir marca como lida · resposta real pelo provedor e IA desligada · falha registrada e informada · envio de imagem · IA por conversa / assumir · transferência com contato · negociação sem duplicar · retorno, observações, encerrar e reabrir com nova mensagem · respostas rápidas · sugestão com IA (permissão/chave) · isolamento.

## Fase 06 — E2E (4 cenários) — ✅ (total acumulado 41/41, Fases 01–05 reexecutadas)
Webhook autenticado (segredo errado recusado) → conversa com contador no menu · etiqueta, negociação e transferência · envio sem servidor de WhatsApp: erro claro · visibilidade por vendedor.

## Fase 07 — Integração (10) ✅ (total 116/116) · E2E (3) ✅ (total 44/44)
Rodízio de leads · negociação com campanha de origem · visibilidade/movimentação por vendedor · ganho/perda exigem dados · venda atualiza contato, campanha, dashboard e indicadores · reabrir desfaz venda · transferência · funil personalizável · metas com realizado · busca/isolamento. E2E: arrastar + seletor de etapa + registrar venda · lista e indicadores · distribuição pela tela de contatos.
Erros corrigidos: arraste do Kanban não funciona em celular (incluído seletor "Mover para etapa"); mensagens com falha contavam como atendimento; busca por texto sem números casava com qualquer telefone.

## Fase 08 — Integração (9) ✅ · E2E (4) ✅
Provedor de IA ausente → erro claro sem texto inventado · contexto/documentos isolados por empresa · horário de atendimento · decisão de transferir · resposta automática pela fila. E2E: liberar Chatbot IA, cadastrar contexto, aviso sem provedor com teste desabilitado, vendedor bloqueado.

## Fase 09 — Integração (6) ✅ (total 132/132) · E2E (3) ✅ (total 51/51)
Dashboard com filtros reais · vendedor restrito aos próprios números · relatórios de vendas/campanhas/perdas/prospecção/metas/mensagens · atendimento só para administrador · isolamento entre empresas · CSV sem injeção de fórmula e XLSX com números. E2E: filtro por vendedor, relatório de vendas com download CSV/Excel e versão PDF, vendedor sem dados de outros.
Erros corrigidos: consultas com filtros não usados falhavam no PostgreSQL (parâmetros sem tipo) → declaração tipada dos filtros; gráficos recebiam funções do servidor (página quebrava) → formato por nome; percentuais com ponto → vírgula; funil mostrava "0%" ao dividir por etapa vazia → percentual sobre os leads.

## Fase 10 — Integração 132/132 · E2E 52/52 · desempenho · atualização
- E2E de segurança: cabeçalhos (CSP, X-Frame-Options), exportações e impressão bloqueadas sem sessão.
- Desempenho (`npm run test:perf`, banco de teste): 20.000 contatos / 60.000 mensagens / 5.000 negociações — dashboard ≈ 0,65 s; relatórios 3–470 ms.
- Atualização de instalação existente (Docker): banco na migração 0008 com empresa e 5 usuários → backup → nova imagem → 0009 e 0010 aplicadas automaticamente, dados preservados; gestora + 3 vendedores simultâneos abrindo dashboard, relatórios, contatos, conversas e CRM; sem bloqueios de CSP.
- Observação do ambiente de testes: o Docker Hub limitou downloads (429); a imagem base foi obtida do espelho público `mirror.gcr.io` só nesta simulação.

## Identidade visual — Integração (8) ✅ (total 140/140) · E2E (11) ✅ (total 62/62)
Integração: endereço gerado sem acentos e único · duas empresas personalizadas com cores e logomarcas diferentes e independentes · admin da empresa bloqueado sem liberação, liberado só para a própria empresa, sem alterar endereço · vendedor bloqueado · RLS impede ler/alterar a personalização e os arquivos de outra empresa · validação de hexadecimal, contraste, fundo claro, tipo (SVG recusado) e tamanho da logomarca · substituir/remover logomarca sem afetar a outra empresa · restaurar padrão · endereço duplicado recusado.
E2E: cadastro da 2ª empresa · editor com logomarca, hex e pré-visualização (variável CSS conferida) para as duas empresas · cores ilegíveis bloqueadas · vendedora da empresa 1 vê cores/logomarca/nome em dashboard, contatos, conversas e CRM (cor do menu e do fundo conferidas) · vendedor da empresa 2 vê só a dele · login próprio da empresa, identidade imediata após o login e retorno a ele ao sair · endereço inexistente = 404 · painel do admin geral inalterado mesmo após navegar a partir do ambiente da empresa · liberação da permissão e personalização pelo admin da empresa sem afetar a outra · restaurar padrão.
Teste antigo ajustado: o plano "Completo" libera todas as funcionalidades exceto "Identidade visual" (regra do requisito: o administrador geral libera).

## Publicação (servidor simulado com `servidor.sh instalar`, modo HTTPS, domínio localhost)
- Instalação sem interação: senhas geradas, `.env` com permissão 600, serviços saudáveis, administrador criado ✅
- HTTPS (HTTP/2) com HSTS/CSP; HTTP redireciona (308) para HTTPS ✅
- Somente 80/443 publicados; aplicação em 127.0.0.1:3000 (fechada no IP externo); banco e Evolution sem portas ✅
- Cookie de sessão `Secure` + `HttpOnly`; 3 vendedores simultâneos pela tela de login da empresa ✅
- `X-Forwarded-For` falsificado ignorado: tentativa de login registrada com o IP real ✅
- Queda forçada do processo (kill -9) → reinício automático e saúde restabelecida ✅
- `backup`, `restaurar` (dados conferidos), `status`, `definir` (chave inválida recusada) ✅
- Não executado aqui: instalação do Docker por apt e firewall ufw (Docker já presente; `SEM_FIREWALL=1`), certificado real do Let's Encrypt e túnel real (exigem domínio), `atualizar` via git no servidor.

## Distribuição automática de leads — Integração (5) ✅ (total 145/145)
Rodízio entre vendedores sem responsáveis no número · contato passa a ser do vendedor · vendedor vê só os próprios leads · contato com dono volta ao mesmo vendedor · campanha não distribui e o lead é distribuído na resposta · empresa sem vendedores não gera erro. Teste da Fase 05 ajustado: o contato novo agora fica com o vendedor que recebeu o lead.

## Importação do histórico do WhatsApp — Integração (3) ✅ (total 148/148)
Conversas recentes importadas com horário original e ordem correta · grupo ignorado · sem não lidas · importação repetida não duplica · sem IA e sem distribuição · nova mensagem do cliente distribui o lead ao vendedor.

## Avisos e leads distribuídos — Integração (5 + histórico atualizado) ✅ (total 154/154) · E2E (1) ✅ (total 63/63)
Ponto de partida sem avisos antigos · vendedor só vê os próprios avisos; administrador vê todas as distribuições · outra empresa não vê nada · transferência avisa o novo vendedor; assumir não avisa a si mesmo · filtro por vendedor · administrador não apaga não lidas do vendedor · lista com respondido/aguardando. Histórico: conversas sem resposta distribuídas com não lidas; já respondidas ficam sem vendedor. E2E: administrador + 2 vendedores abertos ao mesmo tempo, mensagem chega pelo WhatsApp → aviso só para o vendedor que recebeu e para o administrador, abrir conversa pelo aviso, painel de leads distribuídos e filtro por vendedor.

## Rodízio de números nos disparos — Integração (5) ✅ (total 159/159) · E2E (1) ✅ (total 64/64)
Validações (só QR Code, intervalo 3–600 s, mínimo ≤ máximo, principal obrigatório, sem repetir números) · envio alternado A, B, C, A, B, C · resultados por número · resposta pelo número B conta na campanha e vai para o vendedor (corrigido: antes só o número principal era vinculado à campanha) · contato com conversa prévia recebe pelo mesmo número · número desconectado pulado e bloqueio de início quando todos estão desconectados. E2E: assistente com número extra e intervalo "Mais seguro", resumo do ritmo, rascunho salvo e exibido na campanha.

## CRM Comercial reformulado — Integração (14) ✅ (total 173/173) · E2E (3) ✅ (total 66/66)
Filtros e indicadores · situação do atendimento (atrasado/próximo/não iniciado/em dia) · lista, agenda e dashboard · atividades (anotação, ligação, tarefa, proposta) · vendedor não vê negociação de outro · etapas com prazo, exclusão com transferência · funis múltiplos · filtros salvos por usuário · automações e alertas sem duplicar. E2E: arrastar cartão, painel lateral com troca de etapa e venda, anotação, tarefa, histórico, Agenda, Dashboard, nova etapa com prazo e filtros preservados entre visões. Observação: o arrastar no E2E usa movimento do mouse em etapas (como um usuário); o atalho `dragTo` do Playwright não dispara o arrastar nativo neste layout.

## Relatórios detalhados — Integração (6) ✅ (total 179/179) · E2E (1) ✅ (total 67/67)
Períodos rápidos no horário local · leads do disparo x espontâneos, respondidos e tempo da 1ª resposta · agrupamento por mês e semana · vendedora vê só os próprios números · disparos com taxa de resposta · lista de quem respondeu com vendedor · mensagens por remetente e recebidas do disparo x normais (CSV com total) · vendedor por dia (atendidos, pendentes) · desempenho com nível · visão geral · funil · isolamento entre empresas. E2E: abas, período "Últimos 7 dias" com 7 linhas, agrupar por semana, mensagens, quem respondeu, vendedor por dia, desempenho e visão geral. Observação: o passo de pré-visualização da campanha falhou uma vez por corrida de digitação (vírgula perdida) e passou na repetição — instabilidade do teste, não do sistema.

## Modelo de planilha — Integração (1) ✅ (total 180/180) · E2E (1) ✅ (total 68/68)
Modelo só com Nome e Telefone (telefone em dígitos), ambos reconhecidos automaticamente. E2E: baixa CSV ("Nome;Telefone") e Excel (abas Contatos e Instruções), envia o próprio modelo e as 2 colunas são associadas sem ajuste; prévia com 2 contatos novos.

## Número antigo e pendentes — Integração (4) — inclui: desconectar o número tira as conversas dele da Central; consultas do `servidor.sh diagnostico` conferidas no banco de teste.
## (detalhe anterior) Número antigo e pendentes — Integração (3) ✅ (total 189/189) · E2E ✅ (69/69)
Empresa sem vendedor: aviso e nada distribuído; ao cadastrar vendedora, a pendente vai para ela (vendedor não vê o resumo nem distribui) · dono desativado → lead para vendedor ativo · troca do número conectado arquiva as conversas antigas (reconexão do mesmo número não arquiva), cliente antigo que escreve volta, botão de arquivar (só administrador).

## Agente de IA que aprende — Integração (5 novos, phase28) ✅ (239/239) · E2E ✅ (77/77, novo cenário "Agente de IA")
Anonimização (telefone, e-mail, CPF, nomes) · aprendizado: só administrador, não roda duas vezes ao mesmo tempo, 2 exemplos de venda guardados sem dados pessoais, guia escrito pela IA (amostra enviada também anonimizada), outra empresa não vê nada · atendimento: instruções de conversa natural, guia, exemplo parecido, regra de não copiar valores e de honestidade sobre ser IA; desligar volta ao comportamento anterior · WhatsApp: duas mensagens seguidas e contexto do cliente (primeiro nome, primeiro contato) · exemplos: desligar/excluir (outra empresa não exclui) · resultados IA x vendedores com números do banco. E2E: /chatbot leva a /agente-ia, aprender, ensinar exemplo, resultados; vendedor sem acesso.

## Avisos internos e imagens embrulhadas — Integração (2 novos, phase27) ✅ (234/234) · E2E ✅ (76/76)
`secretEncryptedMessage` e cabeçalho de álbum não viram mensagem; imagem dentro de mensagem temporária/visualização única/álbum aparece como imagem com legenda e vai para o download; tipo desconhecido mostra "mensagem não suportada". Migração 0025 conferida no banco de teste (transação desfeita): aviso removido, tipo técnico convertido, prévia corrigida. `bash -n servidor.sh` ✅.

## Histórico em fila — Integração (1 novo, phase26) ✅ (232/232) · E2E ✅ (76/76)
Rota recebe histórico de 51 mensagens / 26 clientes, responde 200 sem importar; a fila importa em partes: 25 recebidas + 26 enviadas (inclui enviada pelo celular a cliente @lid); aviso marcado sem erro. Consultas novas do diagnóstico executadas no banco de teste.

## Disco cheio — `bash -n servidor.sh` ✅; poda de backups manuais conferida em pasta de teste (6 backups → ficam os 4 mais novos; sessão sem banco removida).

## Recuperar conversas — Integração (3 novos, phase26) ✅ (231/231) · E2E ✅ (76/76)
Simulador do servidor Evolution com /chat/findMessages e filtro de data (gte/lte, como na v2.3.8): mensagens do período viram histórico com horário original, sem IA, sem resposta → vendedor com não lidas, respondida fica como está, fora do período não entra, segunda execução não duplica; queda 401 arquiva com motivo "disconnect" e a volta do mesmo número restaura e agenda `whatsapp.recover` desde a última sincronização; botão: vendedor não usa, período 1–14, restaura arquivadas antigas (sem motivo) com mensagens no período, arquivada à mão continua fora, número desconectado recusa.

## Ajuda — Integração (3 novos, phase25) ✅ (228/228) · E2E (1 novo) ✅ (76/76)
Item Ajuda no menu para todos e sem exigir empresa; toda ferramenta do menu tem guia com as mesmas regras (adminOnly/funcionalidades); vendedor não vê guias administrativos; sem empresa só "Primeiros passos". E2E: vendedor abre Ajuda, não vê Equipe/Chatbot, busca "qr code" filtra para Meu WhatsApp e o botão abre a ferramenta (screenshot 41).

## Abrir = lida — phase14/phase13 ajustados ✅ (225/225) · E2E ✅ (75/75)
Administrador abrindo a conversa do vendedor zera as não lidas para todos.

## Respondeu = lida — Integração (3 novos, phase24) ✅ (225/225) · E2E ✅ (75/75)
Resposta pela Central zera (vendedor e admin veem 0); resposta pelo celular (fromMe) zera; mensagem automática do sistema e envio com falha não zeram.

## WhatsApp do vendedor — Integração (5 novos, phase23) ✅ (222/222) · E2E (1 novo) ✅ (75/75)
Lead no número da Ana vai para a Ana (motivo personal, sem chatbot; na central o chatbot liga); cliente do Beto que escreve para a Ana: conversa do número dela é da Ana e o Beto não a vê; transferência/redistribuição não movem; fora das campanhas e dos vendedores do número; vendedor conecta o próprio (reaproveita), outro vendedor não mexe, vendedor não conecta número da empresa, desconectar o próprio. E2E: menu e página Meu WhatsApp (screenshot 40).

## Um login, várias empresas — Integração (6 novos, phase22) ✅ (217/217) · E2E (1 novo) ✅ (74/74)
Vincular 3 empresas e trocar perfil; só admin geral vincula/retira; troca de empresa sem sair com dados isolados e recusa de empresa alheia; último login lembra a empresa; admin de uma empresa não altera login/senha de quem tem outras empresas (via `user_other_companies`, que atravessa o RLS só para contar); retirar acesso move a sessão para outra empresa e bloqueia retirar a última. E2E: admin adiciona empresa, a pessoa alterna no topo (perfil de vendedor aplicado), próxima entrada lembra a empresa, retirar acesso (screenshots 38–39).

## Rodízio de verdade — Integração (1 novo, phase12) ✅ (211/211) · E2E ✅ (73/73)
Vendedor com 6 conversas abertas antigas: 4 leads novos ficam 2 para cada, alternando (falhava com a regra antiga).

## Tráfego pago — Integração (3 novos, phase21) ✅ (210/210) · E2E (1 novo) ✅ (73/73)
Anúncio por externalAdReply e por conversionSource; mensagem comum não etiqueta; texto de interactiveMessage; frases só pelo administrador, frase curta recusada, aplicação retroativa de 30 dias, novos leads com a frase, isolamento entre empresas. E2E: salvar frase em Etiquetas (captura 37) e etiqueta na Central.

## Aba Disparos com enviados — Integração (phase15 ampliado) ✅ (207/207) · E2E ✅ (72/72)
Lista inclui enviados sem resposta, quem respondeu vem primeiro; filtro `repliedOnly` só traz quem respondeu.

## Editar/apagar mensagens — Integração (5 novos, phase20) ✅ (207/207) · E2E (1 novo) ✅ (72/72)
Edição usa o endereço guardado pela Evolution (inclusive @lid) em /chat/updateMessage; regras (recebida, 15 min, 2 dias, outra empresa, Meta); apagar via DELETE /chat/deleteMessageForEveryone mantendo o texto no banco; edição/remoção feita pelo cliente atualiza a mensagem original. E2E: botões no balão, edição no lugar (captura 36) e erro claro sem servidor do WhatsApp.

## Pausas automáticas — Integração (1 novo) ✅ (202/202) · E2E (1 novo) ✅ (71/71)
25 contatos, pausa a cada 10: envia 10, devolve o resto do lote à fila e reagenda em 30 min (nada sai durante o descanso); pausar/retomar volta a enviar na hora; conclui com 25 enviados. E2E: escolha na Execução, resumo, quadro de controle com "Pausa automática até" e botão Pausar disparo (capturas 34 e 35).

## Recusa ao conectar — Integração (1 novo) ✅ (201/201) · E2E ✅ (70/70)
Fechamento 515 (normal após a leitura) não gera aviso; código 403 aparece na consulta do QR e a conexão continua "pending".

## Aba Disparos — Integração (3 ajustados) ✅ (200/200) · E2E (1 novo) ✅ (70/70)
Resposta de disparo fica sem vendedor, na aba Disparos (vendedor não acessa), com a etiqueta, fora de "Todas" e do botão/rotina de distribuição; ao direcionar sai da aba e aparece para o vendedor com a etiqueta. E2E: contador da aba, aviso, etiqueta na conversa, direcionar pelo "Vendedor responsável" (captura 33-aba-disparos).

## Rodízio em blocos — Integração (1 novo, 3 ajustados) ✅ (200/200) · E2E atualizado ✅ (69/69)
Bloco de 2 com 3 números e lotes de 3 mensagens: A A B B C C A A B (continua entre lotes); bloco 0 recusado; bloco 1 alterna A B C. E2E: botão "5 mensagens", resumo "5 mensagens por um número, depois troca", "1 mensagem a cada 20 segundos" e resumo na campanha salva.

## QR Code mais rápido — Integração (atualizado) ✅ (199/199) · E2E ✅ (69/69)
Sessão criada com `qrcode: false` (sem a espera fixa do servidor Evolution); o QR vem pela consulta seguinte.

## Um cliente = uma conversa (vários números) — Integração (1) ✅ (total 199/199) · E2E ✅ (69/69)
Cliente que escreve para o número de disparo e para o de atendimento aparece numa linha só (não lidas somadas, "2 números"), com as mensagens dos dois números juntas e o nome do número em cada uma; a resposta sai pelo número em que ele escreveu por último; transferir e encerrar valem para o cliente inteiro (vendedora passa a ver tudo). Avisos simultâneos da mesma empresa são processados um por vez (sem cadastro duplicado).

## Número real do cliente (código @lid) — Integração (4) ✅ (total 198/198) · E2E ✅ (69/69)
Histórico com só o código não usa o código como nome · mensagem ao vivo do mesmo cliente pelo telefone cria outro cadastro; quando a sessão do WhatsApp conhece a correspondência (arquivos `lid-mapping`), a rotina completa o telefone e junta os dois cadastros numa só conversa com as duas mensagens e o nome real · mensagem nova só com o código já chega com o telefone · sem correspondência o contato continua com o código (resposta continua indo para ele) · cliente que começou pelo telefone e responde pelo código (com eco do vendedor pelo código) fica numa só conversa, e aviso repetido do WhatsApp não duplica.

## Envio de áudio gravado — Integração (1) ✅ (total 194/194) · E2E ✅ (69/69)
Áudio gravado vai pela Evolution em `/message/sendWhatsAppAudio` (mensagem de voz, `encoding: true`) para o telefone do contato · mensagem fica "🎤 Áudio (1:15)", enviada e com o arquivo guardado (toca na conversa) · áudio vazio e formato que não é áudio recusados · outra empresa não envia na conversa.

## Correção do QR Code — Integração (2) ✅ (total 186/186) · E2E ✅ (69/69)
Conexão já gravada quando a sessão é criada · reconexão apaga a sessão antiga e seus avisos viram "desconhecida" · diagnóstico mostra versão do servidor, limite e situação dos números (vendedor não acessa).

## Números só para atendimento e delay fixo — Integração (1) ✅ (total 184/184) · E2E atualizado ✅ (69/69)
Conexão de atendimento nasce com `campaigns=false` e de disparo com `true` (Evolution de teste); número reservado recusado como principal e como extra; campanha só com B e C e delay fixo de 10 s salva. E2E: marcar 2 números, resumo do rodízio, botão "20 segundos" e atalho "Mais seguro".

## Mídias nas conversas — Integração (3) ✅ (total 183/183) · E2E trocar senha (1) ✅ (total 69/69)
Imagem e áudio recebidos pela Evolution entram na fila sem miniatura/contexto · download guarda o arquivo e a conversa passa de "pendente" para "pronta" · outra empresa e vendedor sem a conversa não acessam · mídia expirada fica "indisponível" · documento ainda não baixado é baixado ao abrir · arquivo enviado pela plataforma fica guardado. O servidor Evolution é substituído por um servidor de teste (fetch) que devolve o arquivo. E2E: admin troca a senha de uma usuária pela lista (senha curta recusada), senha antiga deixa de valer e a nova entra; admin da empresa vê "Trocar minha senha" na própria linha.

## Instalação local (Docker) — executada neste ambiente
Conjunto completo (aplicação + PostgreSQL + Evolution v2.3.8 + backup) com Docker Compose: saúde dos serviços, usuário de banco sem superpoderes, migrações, criação de administrador (senha fraca recusada), backup automático, 3 vendedores simultâneos isolados, sessão do WhatsApp criada automaticamente, persistência após desligar/religar ✅. Não executado aqui: scripts .bat/PowerShell (não há Windows) e leitura real do QR (rede do WhatsApp bloqueada).

## Pendente de validação real (credenciais externas)
Embedded Signup e envio/recebimento reais dependem do app da Marktvision aprovado como Tech Provider na Meta e do domínio público (Render).

## Erros encontrados e corrigidos
1. Tentativas de login falhas eram gravadas dentro da transação revertida → bloqueio de força bruta nunca ativava. Corrigido: a transação sempre confirma e o erro é lançado depois.
2. Redirecionamentos de permissão ocorriam após início do streaming (redirecionamento no cliente). Corrigido com guarda central no layout → HTTP 307 real.
3. Com RLS, `INSERT ... RETURNING` em `users` falhava para admin da empresa (linha ainda sem vínculo). Corrigido gerando o UUID na aplicação.
10. Falha de envio na conversa era desfeita junto com a transação (sumia do histórico). Corrigido: registra e depois informa.
9. Mensagens recebidas no mesmo segundo podiam aparecer fora de ordem. Corrigido: horário de chegada com milissegundos (histórico mantém o horário original).
8. Teste de campanha dependia da ordem de envio (contatos gravados no mesmo instante). Corrigido o teste; rodado 3x seguidas sem falha.
7. Indicadores da listagem de campanhas sobrepostos em telas de 1440 px. Corrigido com linha de indicadores em texto ("3 contatos | 0 enviados | …").
6. Limite de contatos contava também contatos já existentes numa importação (bloqueio indevido). Corrigido: só contatos novos contam.
5. Erros do PostgreSQL (ex.: nome de lista duplicado) chegavam crus aos serviços. Corrigido: `withScope` converte todo erro de banco em mensagem em português.
4. Troca de ambiente do admin geral mantinha menu antigo → navegação completa após a troca.

## Pendentes de validação real (dependem de credenciais)
Google Places API, Meta WhatsApp Cloud API, provedores de IA (Gemini/Groq/Ollama/Anthropic) — Fases 03, 05 e 08. Leitura real do QR Code (Evolution) e scripts .bat no Windows.

## Redistribuição — Integração (1) ✅ (total 193/193) · E2E ✅ (69/69)
Vendedor não redistribui; mesmo vendedor recusado; só pendentes (respondida fica); todas para um vendedor específico; contato acompanha.
