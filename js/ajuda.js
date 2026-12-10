/* =============================================================================
 * SB Joias — Conteúdo da tela "Ajuda" (texto fixo, sem dados do utilizador).
 * Cada tópico é um <details>; a pesquisa da tela filtra pelos textos.
 * ========================================================================== */
(function (root) {
  "use strict";

  const k = (t) => `<kbd>${t}</kbd>`;

  const TOPICOS = [
    {
      id: "inicio", icone: "diamante", titulo: "Primeiros passos",
      html: `
        <p>O SB Joias guarda tudo <b>neste aparelho</b> (funciona até sem internet) e, com o Google Drive ligado, mantém os PCs e celulares com os mesmos dados.</p>
        <ol>
          <li>Abra o endereço do sistema no Chrome (ou Edge).</li>
          <li><b>Instale como app</b> (opcional, recomendado): no PC, clique no ícone de instalar na barra de endereço; no Android, menu ⋮ → <b>Instalar app</b>; no iPhone (Safari), <b>Compartilhar → Adicionar à Tela de Início</b>.</li>
          <li>Vá em <b>Configurações → Google Drive → Conectar e sincronizar</b> e entre com a <b>conta Google da loja</b>. Se aparecer “O Google não verificou este app”, clique em <b>Avançado → Acessar</b>.</li>
          <li>Em <b>Nome deste PC</b>, dê um nome (ex.: “Balcão”).</li>
          <li>Nos outros aparelhos, repita os passos 1 a 3 com a <b>mesma conta</b>: os dados aparecem sozinhos.</li>
        </ol>
        <p class="dica">Para ver uma versão nova do sistema, aperte ${k("Ctrl")} + ${k("F5")} (no celular, feche e abra o app). A versão aparece no fim de <b>Configurações</b>.</p>`,
    },
    {
      id: "produtos", icone: "grade", titulo: "Produtos: cadastrar e editar",
      html: `
        <ul>
          <li><b>Novo produto:</b> botão dourado <b>+ Novo produto</b> (ou ${k("Alt")} + ${k("N")}). Ele já recebe o próximo código interno livre.</li>
          <li><b>Editar na tabela</b> (como no Excel): clique numa célula e escreva, ou ${k("Enter")}/${k("F2")}. ${k("Enter")} grava e desce, ${k("Tab")} grava e vai para a direita, ${k("Esc")} cancela.</li>
          <li><b>Fórmulas:</b> nos valores pode escrever contas, por exemplo <code>= 30 + 15</code> ou <code>=45*1,1</code>. A barra <b>fx</b> mostra o valor da célula selecionada.</li>
          <li><b>Copiar e colar do Excel:</b> selecione células e use ${k("Ctrl")} + ${k("C")} / ${k("Ctrl")} + ${k("V")}. Colar uma coluna do Excel preenche várias linhas de uma vez.</li>
          <li><b>Ficha do produto:</b> clique no ícone ao lado do número da linha (no celular, toque no cartão). Ali estão todos os campos, a composição do preço e as fotos.</li>
          <li><b>Selecionar várias linhas:</b> ${k("Shift")} + clique (intervalo) ou ${k("Ctrl")} + clique (uma a uma).</li>
          <li><b>Duplicar:</b> ${k("Ctrl")} + ${k("D")} ou o botão de copiar. <b>Excluir:</b> ${k("Delete")} ou o botão da lixeira.</li>
          <li><b>Desfazer</b> a última alteração: ${k("Ctrl")} + ${k("Z")} ou a seta de voltar na barra.</li>
        </ul>
        <h4>Colunas</h4>
        <p><b>Estoque geral</b> = peças guardadas na loja. <b>Em maletas</b> = peças com os revendedores. <b>Preço venda</b> é calculado pela fórmula (não se escreve à mão). Clique no título de uma coluna para ordenar; o botão de colunas mostra/esconde as que não usa.</p>`,
    },
    {
      id: "pesquisa", icone: "busca", titulo: "Pesquisar e filtrar",
      html: `
        <ul>
          <li>A <b>pesquisa</b> procura no nome, códigos, categoria e observações, sem ligar a acentos. Várias palavras = o produto tem de ter todas. Atalho: ${k("Ctrl")} + ${k("F")}.</li>
          <li>Para pesquisar <b>só numa coluna</b>, escolha a coluna no seletor ao lado da pesquisa (ex.: <b>Código RED</b>). Nas colunas de números dá para usar <b>&gt;20</b>, <b>&lt;10</b> ou <b>10-20</b> (ex.: Estoque geral &gt;0, Preço venda 20-40).</li>
          <li><b>Filtros:</b> categoria, faixa de preço, faixa de lucro e estoque (<i>Em estoque</i>, <i>Esgotados</i>, <i>Cód. interno repetido</i>). No celular ficam no botão do funil.</li>
          <li>O <b>x</b> ao lado dos filtros limpa tudo.</li>
          <li>O rodapé mostra os totais <b>só do que está filtrado</b>: linhas, estoque, peças em maletas, valor do estoque…</li>
        </ul>`,
    },
    {
      id: "preco", icone: "calc", titulo: "Como o preço de venda é calculado",
      html: `
        <p class="formula">Custo (€) = Valor (R$) ÷ Cotação<br>Venda (€) = Custo × (1 + Lucro + IVA) + Frete + Embalagem + Alfândega + Ajuste  → <b>Preço sugestão</b><br>Gastos (€) = Custo + IVA + Frete + Embalagem + Alfândega &nbsp;·&nbsp; Lucro (€) = Preço de venda − Gastos</p>
        <ul>
          <li>A <b>cotação</b> fica em <b>Configurações</b> e vale para todos os produtos: ao mudá-la, todos os preços são recalculados.</li>
          <li><b>Preço venda</b> é o preço que você cobra: escreva na coluna <b>Preço venda</b> (ou na ficha do produto). Se ficar vazio, o app usa o <b>Preço sugestão</b> (aparece em itálico, mais claro). O preço de venda é o usado nas maletas, nas vendas, no acerto e nos relatórios.</li>
          <li><b>Ajuste</b> é um valor em € que soma ao preço final, fora o lucro. Ex.: a joia dá 50 €, mas quer vender a 52 € → ajuste 2.</li>
          <li><b>Gastos</b> são tudo o que a loja gastou com a peça (fábrica, IVA, frete, embalagem, alfândega). O que passa disso é o <b>lucro</b>, e é sobre ele que se faz o acerto com o revendedor.</li>
          <li>Produto <b>sem lucro</b> (preço de venda ≤ gastos) fica com o preço a <span class="vermelho">vermelho</span>, aparece no Painel e no filtro <b>Sem lucro</b>.</li>
          <li>Ajuste, lucro, IVA, frete, embalagem e alfândega têm um <b>valor padrão</b> (Configurações) usado nos produtos novos, mas cada produto pode ter o seu.</li>
          <li><b>Aplicar padrões aos produtos existentes…</b> (Configurações) copia os padrões para os produtos já cadastrados.</li>
          <li>Na ficha do produto, a barra colorida mostra de onde vem cada parte do preço.</li>
        </ul>`,
    },
    {
      id: "lote", icone: "camadas", titulo: "Mudar muitos produtos de uma vez",
      html: `
        <ul>
          <li><b>Ajuste em lote</b> (ícone de camadas): definir ou somar lucro, definir ajuste, IVA, reajustar o valor em %, definir frete/embalagem/alfândega, categoria ou estoque. Escolha se vale para as <b>linhas selecionadas</b>, as <b>linhas filtradas</b> ou <b>todos os produtos</b>.</li>
          <li><b>Localizar e substituir</b> (${k("Ctrl")} + ${k("H")}): troca um texto por outro nos nomes, códigos ou observações.</li>
          <li><b>Rateio de frete</b> (ícone do caminhão): divide o frete total de um lote pelas peças e aplica a cada produto.</li>
          <li>Tudo isto pode ser desfeito com ${k("Ctrl")} + ${k("Z")}.</li>
        </ul>`,
    },
    {
      id: "codigos", icone: "alerta", titulo: "Códigos internos",
      html: `
        <ul>
          <li>Produto novo ou duplicado recebe o <b>próximo código livre</b>. Em <b>Configurações → Próximo código interno</b> escolhe a partir de que número continua (códigos já usados são saltados).</li>
          <li>Um código <b>repetido</b> aparece a <span class="vermelho">vermelho</span> na tabela, com um aviso ao escrever, e na ficha mostra em que outro produto está.</li>
          <li>Para corrigir todos de uma vez: filtro de estoque → <b>Cód. interno repetido</b>.</li>
        </ul>`,
    },
    {
      id: "fotos", icone: "foto", titulo: "Fotos dos produtos",
      html: `
        <ul>
          <li>Abra a ficha do produto → <b>Adicionar fotos</b>. Pode escolher várias de uma vez (até <b>6 por produto</b>). No celular, abre a câmera ou a galeria.</li>
          <li>As fotos aparecem <b>só na ficha do produto</b>, para a lista continuar rápida. Clique nas miniaturas para trocar a foto grande e na foto para ampliar.</li>
          <li><b>Usar como principal</b> põe a foto escolhida em primeiro; <b>Remover</b> apaga a foto mostrada.</li>
          <li>As fotos são reduzidas automaticamente e guardadas no Google Drive (pasta <i>SBCadastro/Fotos</i>), por isso é preciso ter o Drive ligado e internet.</li>
        </ul>`,
    },
    {
      id: "revendedores", icone: "pessoas", titulo: "Revendedores e maletas",
      html: `
        <ol>
          <li><b>Revendedores → + Novo revendedor</b> (${k("Alt")} + ${k("N")}): nome, telefone, cidade, documento e a <b>parte do revendedor (% do lucro)</b> — ex.: 50 para meio a meio.</li>
          <li>Abra o revendedor → <b>Adicionar produtos</b>: pesquise, escolha a quantidade e clique em <b>+</b>. As peças <b>saem do estoque geral</b> e entram na maleta. Dica: escreva o código exato e ${k("Enter")} põe 1 peça.</li>
          <li><b>Romaneio</b>: imprime a lista da maleta com espaço para assinaturas, para entregar ao revendedor.</li>
        </ol>
        <h4>Quando o revendedor volta (conferência)</h4>
        <ol>
          <li>Na tabela da maleta, <b>marque as peças que ele diz que vendeu</b> (e quantas, se tiver mais de uma). Use o campo <b>Filtrar por código ou nome</b> para achar o item; escrevendo o código e apertando ${k("Enter")}, marca 1 peça desse item.</li>
          <li>Clique em <b>Registar como vendidas</b>. As não marcadas continuam na maleta.</li>
          <li>Para devolver peças ao estoque geral: o botão de voltar na linha, ou <b>Devolver tudo</b>.</li>
          <li>Para fechar, clique em <b>Fazer acerto</b>. São 3 etapas: <b>1)</b> a loja conta as peças da maleta (use a pesquisa por código ou nome) e confere as vendas já registadas — pode avançar sem contar tudo, mas os produtos sem contagem são considerados completos; <b>2)</b> com o revendedor, diga o que aconteceu a cada peça em falta (vendida, já devolvida à loja ou continua em aberto na maleta); <b>3)</b> confira os valores e, depois de receber, clique em <b>Confirmar acerto pago</b>. Nada é gravado antes da etapa 3. Sem vendas, o botão final é <b>Concluir conferência</b> e fica registada só a conferência da maleta.</li>
          <li>O menu <b>Vendas</b> (Alt+6) abre a <b>Lista para a fábrica</b>: uma linha por produto, com foto, código interno, do fabricante e RED, quantas peças <b>saíram</b> no período (cada venda registada numa maleta conta sozinha), comparação com o período anterior (<i>em alta</i>, <i>em queda</i>, <i>novo</i>, <i>parado</i>), o que <b>entrou</b>, o estoque e as peças nas maletas. Filtre por mês, fechamento, datas, revendedora e tipo; ordene pelos mais ou menos vendidos.</li>
          <li>Na lista pode editar a quantidade a <b>Pedir</b> (vem sugerido o que saiu), a <b>situação</b> (a pedir → pedido à fábrica → recebido) e uma <b>nota</b>; ocultar produtos e juntar outros com <b>Adicionar produto</b> (do catálogo ou um novo, só com nome e código do fabricante). Ao marcar <b>Recebido</b> fica registada a entrada e pode somá-la ao estoque. O botão <b>Pedido à fábrica</b> imprime (ou guarda em PDF) a lista com fotos e códigos. Tudo passa para os outros PCs.</li>
          <li>O separador <b>Registo de vendas</b> continua a mostrar venda a venda, por situação e origem, com exportação CSV.</li>
          <li>O menu <b>Fábrica</b> (Alt+7) tem o catálogo das fábricas. Clique em <b>Importar CSV da fábrica</b>, escolha o CSV tirado do site e a <b>origem</b> (ex.: Mari). Do arquivo ficam só SKU (o nosso código do fabricante), nome, tipo, preço em R$, variações, imagens e ID do produto. Para atualizar, importe o CSV novo com a mesma origem: os produtos novos entram, os alterados atualizam e os que saíram ficam marcados (não se apagam).</li>
          <li>Na pesquisa da Fábrica também pode escrever o <b>código interno da loja</b> (exato): o app procura esse produto da loja e mostra o produto da fábrica cujo SKU é igual ao <b>Cód. fabricante</b> ou ao <b>Código RED</b> dele, com uma faixa a explicar a ligação.</li>
          <li>Na ficha de um produto da loja, a caixa <b>Catálogo da fábrica</b> diz se o Cód. fabricante e o Código RED estão registados no catálogo (fábrica, SKU, ID e botão <b>Abrir na Fábrica</b>) ou se não têm associação. Atualiza enquanto escreve e é só informativa: pode usar qualquer código.</li>
          <li>Pesquise pelo <b>SKU</b> ou pelo nome e filtre pelo tipo. Ao tocar num produto abre a ficha com todas as imagens: <b>Baixar esta imagem</b> (se o navegador abrir a imagem noutra aba, clique com o botão direito — ou toque e segure — e escolha “Guardar imagem”), <b>Baixar ficha (PDF)</b> com imagens e dados, e <b>Copiar informações</b>. As imagens vêm do site da fábrica (é preciso internet para as ver).</li>
        </ol>
        <h4>Como é feita a conta do acerto</h4>
        <p>O acerto é <b>só sobre o lucro</b> de cada peça vendida:</p>
        <ol>
          <li><b>Lucro</b> = preço vendido − gastos da peça (fábrica, IVA, frete, embalagem, alfândega).</li>
          <li>O revendedor fica com a % dele <b>do lucro</b> (ex.: 50%).</li>
          <li><b>A receber</b> (o que ele entrega à loja) = gastos + a parte do lucro da loja.</li>
        </ol>
        <p class="dica">Ex.: peça vendida a 36,19 € com 25,00 € de gastos → lucro 11,19 €. Num acerto 50/50 o revendedor fica com 5,60 € e entrega 30,60 € à loja.</p>
        <p>Os gastos ficam guardados no momento em que a venda é marcada, por isso mudar depois a cotação ou o frete não altera acertos já feitos. Peças vendidas sem lucro aparecem com aviso: o revendedor não recebe nada por elas.</p>
        <h4>Marquei uma venda por engano</h4>
        <p>Logo a seguir, o aviso no canto tem o botão <b>Desfazer</b>. Depois, no <b>Histórico</b> do revendedor, cada “Vendido” tem o botão <b>Desfazer</b>: a peça volta para a maleta e sai do acerto. Vendas que já entraram num acerto pago não podem ser desfeitas.</p>`,
    },
    {
      id: "revenda", icone: "maleta", titulo: "App da revenda (para as revendedoras)",
      html: `
        <p>Cada revendedora pode ver a <b>própria maleta</b> no telemóvel, informar vendas, enviar fotos e pedir reposição. Não precisa de servidor: a loja compartilha com o Gmail dela 2 arquivos no Google Drive (pasta <i>SBCadastro/Revendedores</i>), só com os dados dela.</p>
        <h4>Ligar uma revendedora</h4>
        <ol>
          <li>Abra o revendedor → <b>Editar</b> → escreva o <b>Gmail para o app da revenda</b> → Guardar.</li>
          <li>Na sincronização seguinte o app cria os arquivos e compartilha-os. A Google envia um e-mail à revendedora com o link do app.</li>
          <li>Ela abre o link (ou use <b>Link do app</b> para mandar por WhatsApp), entra com o Gmail e toca em <b>Abrir minha maleta</b>. A janela da Google abre duas vezes: primeiro ela escolhe “SB Joias - Maleta …” e depois “SB Joias - Pedidos …” (um de cada vez, toque no arquivo e em Selecionar). Só na primeira vez.</li>
        </ol>
        <h4>O que ela vê</h4>
        <ul>
          <li>As peças da maleta com foto, código e <b>preço de venda</b>; o vendido no período e <b>o total da parte dela</b>; o histórico de acertos; o catálogo da loja (peças com estoque) para pedir reposição.</li>
          <li>Ela <b>não vê</b> custos, gastos, lucro por peça, outros revendedores nem o resto dos dados da loja.</li>
        </ul>
        <h4>Aprovar os pedidos dela</h4>
        <ul>
          <li>Os pedidos aparecem no cartão <b>App da revenda</b> do revendedor, com um selo vermelho no menu <b>Revendedores</b> e no Painel.</li>
          <li>Assim que ela toca em <b>Vendi</b>, envia fotos, pede reposição ou cancela um pedido, o app dela envia logo para o Drive (e avisa “Enviado à loja ✓”). Com o app da loja aberto, os pedidos novos aparecem em cerca de <b>30 segundos</b>. Sem internet, fica guardado no telemóvel dela e vai sozinho quando voltar a ligação.</li>
          <li><b>Venda</b> → Aprovar regista a venda como na conferência (fica “pelo app” no histórico). <b>Foto</b> → Aprovar junta as fotos ao produto. <b>Reposição</b> → escolha quantas peças enviar; saem do estoque geral para a maleta.</li>
          <li><b>Recusar</b> pede um motivo, que ela vê no app.</li>
          <li>Enquanto houver vendas dela por aprovar, o <b>acerto não pode ser fechado</b>.</li>
        </ul>
        <h4>Tirar o acesso</h4>
        <p>Apague o Gmail no cadastro (ou exclua o revendedor). Na sincronização seguinte o compartilhamento é removido.</p>
        <p class="dica">O app da revenda é gerido pela conta Google dona dos dados. Um PC que usa “dados compartilhados” de outra conta não liga nem atualiza o app da revenda.</p>`,
    },
    {
      id: "painel", icone: "painel", titulo: "Painel e relatórios",
      html: `
        <ul>
          <li><b>Inventário:</b> nº de produtos, estoque geral, peças em maletas, valor de venda do estoque, lucro potencial e esgotados (clique para ver a lista).</li>
          <li><b>Vendas:</b> escolha o período (este mês, mês passado, 30 dias, este ano, tudo) para ver o vendido, peças, a parte dos revendedores (sobre o lucro) e o que fica para a loja.</li>
          <li><b>Por revendedor</b>, <b>Mais vendidos</b> e <b>Paradas nas maletas</b> (peças há mais de 15–180 dias com o mesmo revendedor). Clique numa linha para abrir o revendedor.</li>
          <li><b>Exportar vendas</b> gera um CSV do período (abre no Excel).</li>
          <li><b>Relatório para imprimir</b> (barra dos produtos) imprime a lista de produtos com preços e totais.</li>
        </ul>`,
    },
    {
      id: "drive", icone: "nuvem", titulo: "Google Drive, sincronização e backups",
      html: `
        <ul>
          <li>Cada alteração fica gravada <b>na hora</b> neste aparelho. Com o Drive ligado, é enviada cerca de 1 minuto depois da última alteração (e ao fechar ou minimizar a janela) e as dos outros aparelhos chegam a cada poucos minutos (configurável).</li>
          <li>${k("Ctrl")} + ${k("S")} ou o botão da nuvem sincroniza na hora. A cor do botão mostra o estado.</li>
          <li>Se dois aparelhos mudarem o mesmo produto, fica a alteração mais recente.</li>
          <li><b>Backups:</b> uma cópia por dia em <i>SBCadastro/Backups</i> no Drive (ficam as últimas 30). Em <b>Configurações</b> também pode <b>Exportar cópia completa (.json)</b> e <b>Restaurar</b>.</li>
          <li>O login do Google dura cerca de 1 hora; depois disso o próximo clique no app renova-o sozinho (pode piscar uma janelinha do Google).</li>
        </ul>
        <h4>Dar acesso a outra conta Google</h4>
        <ol>
          <li>No Google Drive do dono, botão direito na pasta <b>SBCadastro → Compartilhar</b> → e-mail da pessoa como <b>Editor</b>.</li>
          <li>A pessoa abre o sistema → <b>Configurações → Google Drive → Usar dados compartilhados…</b>, entra com a conta dela e escolhe <b>sbcadastro-dados.json</b> em “Compartilhados comigo”.</li>
          <li>Para tirar o acesso, basta remover a pessoa do compartilhamento da pasta.</li>
        </ol>`,
    },
    {
      id: "csv", icone: "importar", titulo: "Importar e exportar planilhas (CSV)",
      html: `
        <ul>
          <li><b>Importar CSV</b> (barra dos produtos ou Configurações): aceita o CSV do sistema antigo, o CSV exportado pelo SB Joias e planilhas com colunas como nome, código, valor, comissão, lucro, IVA, frete, quantidade… O app mostra um resumo antes de gravar.</li>
          <li><b>Exportar CSV</b>: exporta os produtos (os filtrados, se houver filtro) com custo e preço de venda, pronto para abrir no Excel.</li>
          <li>Antes de importar, confira a <b>cotação</b> e os <b>padrões</b> em Configurações.</li>
        </ul>`,
    },
    {
      id: "celular", icone: "maleta", titulo: "No celular",
      html: `
        <ul>
          <li>O menu fica embaixo; os produtos aparecem em cartões (toque para abrir a ficha) e os filtros ficam no botão do funil.</li>
          <li>O botão <b>voltar</b> do celular fecha a janela, a ficha ou a maleta aberta, sem sair do app.</li>
          <li>Os campos de valores abrem o teclado numérico; o telefone do revendedor liga com um toque.</li>
          <li>Instale na tela inicial para abrir como app e não perder os dados locais (o iPhone apaga dados de sites não instalados que ficam muito tempo sem uso; com o Drive ligado, voltam na sincronização).</li>
        </ul>`,
    },
    {
      id: "aparencia", icone: "sol", titulo: "Aparência e modo leve",
      html: `
        <ul>
          <li><b>Tema:</b> preto &amp; dourado ou branco &amp; dourado (Configurações ou o botão do sol/lua na barra lateral).</li>
          <li><b>Modo leve</b> (Configurações): tira desfoque, sombras e animações para PCs mais fracos. Liga sozinho na primeira vez num aparelho com poucos recursos.</li>
        </ul>`,
    },
    {
      id: "atalhos", icone: "config", titulo: "Atalhos de teclado",
      html: `
        <table class="atalhos">
          <tr><td>${k("Alt")} + ${k("1")} … ${k("5")}</td><td>Produtos · Revendedores · Painel · Configurações · Ajuda</td></tr>
          <tr><td>${k("Alt")} + ${k("N")}</td><td>Novo produto (ou novo revendedor, na tela Revendedores)</td></tr>
          <tr><td>${k("Ctrl")} + ${k("F")}</td><td>Pesquisar</td></tr>
          <tr><td>${k("Ctrl")} + ${k("S")}</td><td>Sincronizar com o Google Drive</td></tr>
          <tr><td>${k("Ctrl")} + ${k("Z")}</td><td>Desfazer</td></tr>
          <tr><td>${k("Ctrl")} + ${k("D")}</td><td>Duplicar linha</td></tr>
          <tr><td>${k("Ctrl")} + ${k("H")}</td><td>Localizar e substituir</td></tr>
          <tr><td>${k("Delete")}</td><td>Excluir linhas selecionadas</td></tr>
          <tr><td>${k("Enter")} / ${k("F2")}</td><td>Editar a célula · ${k("Enter")} grava e desce</td></tr>
          <tr><td>${k("Tab")} / ${k("Shift")} + ${k("Tab")}</td><td>Célula à direita / à esquerda</td></tr>
          <tr><td>Setas · ${k("PgUp")} ${k("PgDn")} · ${k("Ctrl")} + ${k("Home")}/${k("End")}</td><td>Andar pela tabela</td></tr>
          <tr><td>${k("Ctrl")} + ${k("A")} · ${k("Ctrl")} + ${k("C")} · ${k("Ctrl")} + ${k("V")}</td><td>Selecionar tudo · copiar · colar</td></tr>
          <tr><td>${k("Esc")}</td><td>Cancelar edição / fechar janela ou ficha</td></tr>
        </table>`,
    },
    {
      id: "problemas", icone: "alerta", titulo: "Problemas comuns",
      html: `
        <dl>
          <dt>Um aparelho não mostra os produtos dos outros</dt>
          <dd>Ele entrou com <b>outra conta Google</b>. Em Configurações → Google Drive, clique em <b>Desligar</b> e entre com a conta da loja (ou use “Usar dados compartilhados…”).</dd>
          <dt>“O navegador bloqueou a janela de login”</dt>
          <dd>Permita pop-ups para o endereço do sistema (ícone na barra de endereço) e tente de novo.</dd>
          <dt>O botão da nuvem está dourado com “Entrar no Google Drive”</dt>
          <dd>O login expirou. Clique nele: nada se perde, as alterações ficam guardadas e são enviadas a seguir.</dd>
          <dt>Ainda aparece a versão antiga</dt>
          <dd>${k("Ctrl")} + ${k("F5")}. No app instalado, feche e abra de novo.</dd>
          <dt>Apaguei algo por engano</dt>
          <dd>${k("Ctrl")} + ${k("Z")} logo a seguir. Se já passou muito tempo, use um backup: Configurações → <b>Restaurar cópia (.json)</b>, ou o ficheiro do dia em <i>SBCadastro/Backups</i> no Drive.</dd>
          <dt>A foto não aparece</dt>
          <dd>As fotos precisam de internet na primeira vez em cada aparelho. Confira se o Drive está ligado.</dd>
        </dl>`,
    },
  ];

  /** HTML completo da tela de ajuda. `ico(nome)` devolve o SVG do ícone. */
  function html(ico) {
    return `
      <header class="topo"><div class="titulo"><h1>Ajuda</h1><p>Como usar o SB Joias</p></div>
        <label class="busca vidro">${ico("busca")}<input id="ajuda-busca" type="search" placeholder="Procurar na ajuda… (ex.: maleta, foto, acerto)" autocomplete="off" spellcheck="false"></label></header>
      <nav class="ajuda-indice">${TOPICOS.map((t) => `<a href="#aj-${t.id}" data-aj="${t.id}">${ico(t.icone)}<span>${t.titulo}</span></a>`).join("")}</nav>
      <div class="ajuda-lista">
        ${TOPICOS.map((t, i) => `<details class="cartao vidro ajuda-topico" id="aj-${t.id}"${i === 0 ? " open" : ""}>
          <summary>${ico(t.icone)}<span>${t.titulo}</span></summary>
          <div class="ajuda-corpo">${t.html}</div></details>`).join("")}
        <p class="nada ajuda-vazio" hidden>Nada encontrado. Tente outra palavra.</p>
      </div>`;
  }

  root.SBAjuda = { html, TOPICOS };
})(globalThis);
