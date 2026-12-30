import type { FeatureKey } from "./features";

/**
 * Central de ajuda — passo a passo de cada ferramenta da plataforma.
 * Cada guia segue as MESMAS regras de acesso do menu (`anyOf` / `adminOnly`),
 * então cada pessoa só vê a ajuda das ferramentas que pode usar.
 */
export type HelpGuide = {
  id: string;
  title: string;
  /** Página da ferramenta (botão "Abrir"). Sem página = guia geral. */
  href?: string;
  /** Exibe se o usuário tiver QUALQUER uma destas funcionalidades. Vazio = sempre. */
  anyOf: FeatureKey[];
  adminOnly?: boolean;
  summary: string;
  steps: string[];
  tips?: string[];
};

export const HELP_GUIDES: HelpGuide[] = [
  {
    id: "primeiros-passos",
    title: "Primeiros passos",
    anyOf: [],
    summary: "Como a plataforma está organizada e como se movimentar nela.",
    steps: [
      "Use o menu à esquerda para abrir cada ferramenta. Você só vê as ferramentas liberadas para o seu acesso.",
      "No topo aparece a empresa em que você está trabalhando. Se o seu login tiver mais de uma empresa, troque pelo seletor “Empresa:” — não é preciso sair e entrar de novo.",
      "O número verde ao lado de “Conversas” mostra quantas mensagens ainda não foram lidas.",
      "Tudo gira em torno do contato: o mesmo contato aparece em Contatos, Conversas, CRM e Relatórios, sem cadastro duplicado.",
      "Para trocar a sua senha, abra “Configurações” e use o quadro “Minha conta”.",
    ],
    tips: ["Se um botão estiver cinza, passe o mouse ou leia o aviso ao lado: normalmente falta alguma configuração (por exemplo, número de WhatsApp conectado)."],
  },
  {
    id: "dashboard",
    title: "Dashboard",
    href: "/dashboard",
    anyOf: ["dashboard"],
    summary: "Resumo dos números da empresa: leads, conversas, negociações e vendas.",
    steps: [
      "Clique em “Dashboard” no menu.",
      "Confira os indicadores do período. Todos os números vêm direto do banco de dados — nada é estimado.",
      "Clique em um indicador para abrir a tela com os detalhes daquele número.",
    ],
  },
  {
    id: "contatos",
    title: "Contatos",
    href: "/contatos",
    anyOf: ["contacts"],
    summary: "Cadastrar, encontrar e organizar as pessoas e empresas com quem você fala.",
    steps: [
      "Abra “Contatos e listas” e fique na aba “Contatos”.",
      "Para cadastrar, clique em “Novo contato”, preencha ao menos o nome (o telefone é recomendado) e salve.",
      "Use a busca para encontrar um contato pelo nome ou telefone.",
      "Clique no contato para abrir a ficha completa: lá você edita os dados, usa “Adicionar etiqueta…” e “Adicionar à lista…” e clica em “Salvar contato”.",
      "Para levar os contatos para outra ferramenta, use “Exportar CSV”.",
    ],
    tips: ["O sistema não deixa cadastrar o mesmo telefone duas vezes na mesma empresa — se já existir, ele avisa."],
  },
  {
    id: "listas",
    title: "Listas de contatos",
    href: "/contatos/listas",
    anyOf: ["contact_lists"],
    summary: "Agrupar contatos para usar em campanhas (ex.: “Pais interessados 2027”).",
    steps: [
      "Abra “Contatos e listas” e clique na aba “Listas”.",
      "Clique em “Nova lista”, dê um nome e clique em “Criar lista”.",
      "Para colocar contatos na lista, abra a ficha do contato e use “Adicionar à lista…”, ou escolha a lista ao importar uma planilha.",
      "Na hora de criar uma campanha, basta escolher a lista como origem dos contatos.",
    ],
  },
  {
    id: "importar",
    title: "Importar planilha",
    href: "/contatos/importar",
    anyOf: ["spreadsheet_import"],
    summary: "Trazer vários contatos de uma vez a partir de Excel ou CSV.",
    steps: [
      "Abra “Contatos e listas” e clique na aba “Importar planilha”.",
      "Se ainda não tiver a planilha pronta, clique em “Baixar modelo (Excel)” ou “Baixar modelo (CSV)” e preencha.",
      "Envie o arquivo. O sistema mostra as colunas encontradas: indique o que é cada coluna (nome, telefone etc.) ou marque “Não importar”.",
      "Em “Salvar contatos em”, escolha uma lista existente ou crie uma nova lista.",
      "Confirme. Ao final aparece “Importação concluída” com o total de novos e dos que “Já na base”.",
    ],
    tips: ["Telefones já cadastrados não são duplicados: o contato existente é reaproveitado."],
  },
  {
    id: "pesquisa",
    title: "Pesquisar empresas (prospecção)",
    href: "/contatos/google",
    anyOf: ["google_search"],
    summary: "Encontrar novas empresas por segmento e cidade para prospectar.",
    steps: [
      "Abra “Contatos e listas” e clique na aba “Pesquisar empresas”.",
      "Preencha “Segmento ou palavra-chave” (ex.: escola, clínica) e a “Cidade”. Se quiser, informe “Bairro ou região”.",
      "Marque “Somente com telefone” para trazer só quem pode ser contatado.",
      "Pesquise e, se precisar, clique em “Carregar mais resultados”.",
      "Selecione as empresas desejadas e salve em uma lista. Quem já existe aparece como “Já na base”.",
    ],
  },
  {
    id: "campanhas",
    title: "Campanhas",
    href: "/campanhas",
    anyOf: ["campaigns"],
    summary: "Enviar mensagens pelo WhatsApp para uma lista de contatos, com acompanhamento das respostas.",
    steps: [
      "Abra “Campanhas” e clique em “Nova campanha”.",
      "Etapa “Nome”: dê um nome que identifique a campanha.",
      "Etapa “Origem dos contatos”: escolha de onde vêm os contatos (lista, etiqueta, contatos cadastrados…).",
      "Etapa “Seleção”: confira e marque os contatos que receberão a mensagem.",
      "Etapa “Script”: escreva a mensagem. Você pode usar o nome do contato para personalizar.",
      "Etapa “WhatsApp”: escolha o número de disparo que vai enviar.",
      "Etapa “Atendimento”: defina quem atende as respostas (vendedores ou IA).",
      "Etapa “Execução”: revise e inicie. As “Pausas automáticas” espaçam os envios para proteger o número.",
      "Durante o envio, use “Pausar disparo” e “Retomar disparo” quando precisar.",
    ],
    tips: [
      "Envie somente para quem autorizou receber mensagens (LGPD e regras da Meta). Quem pedir para sair não recebe mais.",
      "As respostas chegam em “Conversas”, na aba “Disparos”.",
    ],
  },
  {
    id: "conversas",
    title: "Conversas",
    href: "/conversas",
    anyOf: ["conversations"],
    summary: "Atender os clientes pelo WhatsApp em uma tela única.",
    steps: [
      "Abra “Conversas”. A bolinha verde indica mensagem não lida — ela some quando a conversa é aberta ou respondida.",
      "Use as abas para filtrar: “Minhas”, “Todas”, “Disparos”, “Sem responsável”, “Não lidas” e “Encerradas”.",
      "Clique em uma conversa para abrir. Se ela estiver sem responsável, clique em “Assumir atendimento”.",
      "Escreva a resposta na caixa de texto e envie.",
      "Use “Adicionar etiqueta…”, anote em “Salvar observações” e marque um retorno em “Salvar retorno”.",
      "Quando o cliente demonstrar interesse, clique em “Criar negociação” para levar ao CRM.",
    ],
    tips: [
      "Na aba “Disparos” você vê “Todos os enviados” ou só quem “Responderam”.",
      "Administradores podem filtrar por vendedor e usar “Redistribuir conversas”.",
    ],
  },
  {
    id: "meu-whatsapp",
    title: "Meu WhatsApp",
    href: "/meu-whatsapp",
    anyOf: ["conversations"],
    summary: "Ligar o seu WhatsApp corporativo ao seu acesso: as conversas dele ficam só com você.",
    steps: [
      "Abra “Meu WhatsApp” no menu.",
      "Clique em “Conectar meu WhatsApp”. Um QR Code aparece na tela.",
      "No celular, abra o WhatsApp → Aparelhos conectados → Conectar um aparelho, e aponte a câmera para o QR Code.",
      "Pronto: as mensagens desse número aparecem em “Conversas” com a marca “WhatsApp do vendedor” e vão sempre para você.",
    ],
    tips: ["Se o QR Code expirar, gere outro. Não remova o aparelho conectado no celular, senão o número desconecta."],
  },
  {
    id: "crm",
    title: "CRM Comercial",
    href: "/crm",
    anyOf: ["crm"],
    summary: "Acompanhar cada negociação em etapas até a venda.",
    steps: [
      "Abra “CRM Comercial”. Cada coluna é uma etapa do funil.",
      "Clique em “Nova negociação”, escolha o contato e informe o valor, se souber.",
      "Arraste a negociação para a próxima etapa (ou use as setas “Mover para a direita/esquerda”).",
      "Abra a negociação para registrar uma “Anotação interna”, “Criar tarefa” ou “Agendar retorno”.",
      "Ao fechar, leve a negociação para a etapa de venda (fica como “Venda realizada”) ou de perda (informando o motivo) — isso alimenta os relatórios.",
    ],
    tips: ["Administradores podem criar funis com “Criar funil” e novas etapas com “Nova etapa”."],
  },
  {
    id: "etiquetas",
    title: "Etiquetas",
    href: "/etiquetas",
    anyOf: ["tags"],
    summary: "Marcar contatos por assunto (ex.: “Matrícula”, “Tráfego pago”) para filtrar e criar campanhas.",
    steps: [
      "Abra “Etiquetas”.",
      "Clique em “Nova etiqueta”, escolha nome e cor e clique em “Criar etiqueta”.",
      "Aplique a etiqueta na ficha do contato ou na conversa com “Adicionar etiqueta…”.",
      "Em “Etiqueta automática de tráfego pago”, cadastre as frases dos anúncios e clique em “Salvar frases”: quem chegar com essas frases recebe a etiqueta sozinho.",
    ],
  },
  {
    id: "chatbot",
    title: "Agente de IA",
    href: "/agente-ia",
    anyOf: ["ai_chatbot"],
    adminOnly: true,
    summary: "Criar o atendente virtual que conversa de forma natural e aprende com os seus vendedores.",
    steps: [
      "Abra “Agente de IA” no menu.",
      "Em “1. Perfil do agente”, dê um nome, ajuste as instruções e ligue o “Agente ativo”. Se quiser, use “Restringir a IA a um horário”.",
      "Em “2. Aprender com os vendedores”, escolha o período e de quem aprender (toda a equipe ou os vendedores que mais vendem) e clique em “Aprender com os vendedores”.",
      "Depois de alguns minutos, atualize a página: confira o “Guia de comunicação da equipe”, ajuste o que quiser e clique em “Salvar”.",
      "Em “3. Exemplos e ensino”, desligue exemplos que não representam um bom atendimento e use “Ensinar” para cadastrar respostas ideais.",
      "Use “Testar o agente” para conversar como cliente antes de liberar. Em “4. Resultados”, compare a IA com os vendedores.",
    ],
    tips: [
      "Com “Conversa natural” ligada, o agente escreve curto, acompanha o jeito de cada cliente e não usa frases de robô. Se perguntarem, ele diz que é a assistente virtual.",
      "Preços, prazos e condições vêm só do “Contexto da empresa” — os exemplos ensinam o jeito de falar, não valores.",
      "Telefones, e-mails e nomes dos clientes são retirados antes de o agente estudar as conversas.",
      "A IA só funciona com o provedor configurado no servidor. Sem ele, a tela avisa que a configuração está pendente.",
    ],
  },
  {
    id: "contexto",
    title: "Contexto da empresa",
    href: "/contexto",
    anyOf: ["ai_chatbot"],
    adminOnly: true,
    summary: "Ensinar a IA sobre a sua empresa: cursos, preços, horários, perguntas frequentes.",
    steps: [
      "Abra “Contexto da empresa”.",
      "Clique em “Nova informação”, dê um título (ex.: “Quanto custa a matrícula?”) e escreva o conteúdo.",
      "Deixe marcado “Usar no atendimento” e clique em “Salvar”.",
      "Repita para cada assunto. Quanto mais completo, melhores as respostas da IA.",
    ],
  },
  {
    id: "whatsapp",
    title: "WhatsApp Comercial",
    href: "/whatsapp",
    anyOf: ["whatsapp"],
    summary: "Conectar os números da empresa: atendimento (central) e disparo (campanhas).",
    steps: [
      "Abra “WhatsApp Comercial”.",
      "Clique em “Conectar número de atendimento” (recebe os clientes) ou “Conectar número de disparo” (envia campanhas).",
      "No celular, abra o WhatsApp → Aparelhos conectados → Conectar um aparelho e leia o QR Code. Se expirar, clique em “Gerar novo QR Code”.",
      "Escolha quais vendedores atendem por aquele número.",
      "Para usar o número nas campanhas, marque “Usar este número nos disparos”.",
    ],
    tips: [
      "Se aparecer “desconectado”, gere um novo QR Code. Não remova o aparelho conectado pelo celular.",
      "Se o sistema ficou fora do ar, escolha o período em “Recuperar conversas” no número conectado: as mensagens que o WhatsApp recebeu nesse tempo voltam para a Central. Ao reconectar o mesmo número, isso também é feito automaticamente.",
    ],
  },
  {
    id: "equipe",
    title: "Equipe Comercial",
    href: "/equipe",
    anyOf: ["sales_team"],
    adminOnly: true,
    summary: "Cadastrar vendedores, distribuir leads e acompanhar metas.",
    steps: [
      "Abra “Equipe Comercial”.",
      "Em “Acessos da equipe”, clique em “Novo vendedor”, informe nome, login e senha e clique em “Criar acesso”.",
      "Os leads novos são distribuídos em rodízio entre os vendedores ativos (veja em “Leads distribuídos”).",
      "Em “Metas”, defina a meta de cada vendedor ou da equipe e clique em “Salvar meta”.",
      "Acompanhe os resultados em “Desempenho por vendedor”.",
    ],
  },
  {
    id: "relatorios",
    title: "Relatórios",
    href: "/relatorios",
    anyOf: ["reports"],
    summary: "Ver resultados por período, campanha e vendedor.",
    steps: [
      "Abra “Relatórios”.",
      "Escolha o período e os filtros desejados.",
      "Confira envios, respostas, negociações e vendas. Use “Exportar” para baixar os dados, quando disponível.",
    ],
  },
  {
    id: "identidade",
    title: "Identidade visual",
    href: "/identidade-visual",
    anyOf: ["branding"],
    adminOnly: true,
    summary: "Colocar a logomarca e as cores da sua empresa no sistema.",
    steps: [
      "Abra “Identidade visual”.",
      "Em “Logomarca”, envie o arquivo da logo.",
      "Em “Cores”, escolha as cores da marca e acompanhe a “Pré-visualização”.",
      "Em “Nome e endereço de acesso”, defina o nome exibido e copie o endereço da tela de login da empresa.",
      "Salve. A mudança vale só para a sua empresa.",
    ],
  },
];

/** Filtra os guias pelo que o usuário pode acessar (mesma regra do menu). */
export function visibleGuides(features: readonly string[], isAdmin: boolean): HelpGuide[] {
  return HELP_GUIDES.filter((g) =>
    (g.anyOf.length === 0 || g.anyOf.some((f) => features.includes(f))) && (!g.adminOnly || isAdmin));
}
