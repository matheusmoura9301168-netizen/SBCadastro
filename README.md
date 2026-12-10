# SBCadastro

**App:** <https://matheusmoura9301168-netizen.github.io/SBCadastro/>

Gestão e precificação de joalharia. App web instalável (PWA), sem servidor e sem custos,
que guarda os dados no PC e sincroniza 3+ PCs pelo Google Drive.

## Destaques

- **Rápido com muitos produtos.** A tabela é virtualizada: desenha só as ~30 linhas visíveis.
  Medido com 10 000 produtos: filtrar e ordenar leva cerca de 2 ms, e a rolagem fica a 60 fps.
- **Edição estilo Excel.** Barra `fx` com fórmulas (`= 30 + 15`), Enter/Tab/setas, digitar para editar,
  Ctrl+C/Ctrl+V (inclui colar uma coluna vinda do Excel), Ctrl+Z para desfazer.
- **Fórmula mantida, valores personalizáveis.** Cotação, ajuste, lucro, IVA, frete, embalagem e alfândega
  têm um padrão em Configurações, podem ser alterados por produto e podem ser ajustados em lote.
- **Visual.** Preto & dourado ou branco & dourado, com painéis de vidro desfocado. O **modo leve** tira desfoque, sombras, degradês e animações em PCs fracos (liga sozinho na 1.ª vez num aparelho com poucos recursos).
- **Funciona offline.** Os dados ficam no navegador (IndexedDB). O Drive é só para sincronizar e fazer backup.
- **Funciona no telemóvel.** Até 720 px de largura, o menu passa para o rodapé, os produtos aparecem em cartões (toque para abrir a ficha) e os filtros ficam no botão do funil. No tablet e no PC fica a tabela estilo Excel. No telemóvel: o botão **voltar** fecha a janela/ficha aberta (sem sair do app), os campos de números abrem o teclado numérico, o telefone do revendedor liga com um toque e os efeitos de vidro/animações são desligados para poupar bateria.
- **Revendedores e maletas.** Cadastro de revendedores (contactos, documento, parte do lucro) e a maleta de cada um.
- **Códigos internos.** Produto novo ou duplicado recebe o próximo código livre (definido em Configurações). Códigos repetidos ficam a vermelho, com aviso, e o filtro **Cód. interno repetido** mostra todos.
- **Fotos (até 6 por produto).** Na ficha do produto: **Adicionar fotos** (várias de uma vez; no telemóvel abre a câmara), miniaturas para trocar a foto grande e **Usar como principal**. Cada foto é reduzida, vai para `SBCadastro/Fotos` no Drive e só aparece na ficha, para a tabela continuar leve.
- **Lista para a fábrica** (menu Vendas, Alt+6): uma linha por produto (foto, código interno/fabricante/RED, tipo) com o que saiu no período (por mês, fechamento, datas ou tudo; por revendedora e tipo), comparação com o período anterior, entradas, estoque e maletas. Campos editáveis e sincronizados (pedir, situação a pedir/pedido/recebido, nota, ocultar, produtos juntos à mão); "Recebido" regista a entrada e soma ao estoque; impressão do pedido com fotos e CSV. O separador **Registo de vendas** mantém o histórico venda a venda com filtros e CSV.
- **Fábrica** (menu Fábrica, Alt+7): catálogo das fábricas importado do CSV do site (por agora a origem **Mari**). Do CSV usa-se só produto_id, SKU (= o nosso Cód. fabr.), nome, tipo, preço (R$), variações e imagens; as linhas de variação juntam-se num produto. Pesquisa por SKU ou nome, filtros por tipo e origem, ordenação por preço. Ficha com todas as imagens (WebP, vindas do site da fábrica), "Baixar esta imagem", ficha em PDF e copiar informações. Reimportar atualiza pelo ID do produto; os que saíram ficam marcados. O catálogo vai no `sbcadastro-dados.json` (chave `fabrica`, lógica em `js/fabrica.js`). Ligação com a loja: o SKU é comparado com o Cód. fabr. e o Código RED; a pesquisa da Fábrica aceita o código interno da loja (exato) e a ficha do produto da loja mostra se os códigos estão registados no catálogo (só informativo).
- **Relatório de vendas.** No Painel: vendido, peças, parte dos revendedores (sobre o lucro) e o que fica para a loja por período; vendas por revendedor, mais vendidos, peças paradas nas maletas e exportação em CSV.
- **Ajuda dentro do app.** Menu **Ajuda** (Alt+5; no telemóvel, botão Ajuda em Configurações) com todos os passos, atalhos e problemas comuns, com pesquisa.
- **Login do Google renovado sozinho.** Quando a sessão está a acabar, o clique seguinte no app renova-a (a janela da Google abre e fecha sozinha).

## Revendedores e maletas

A coluna **Estoque geral** são as peças guardadas na loja. A coluna **Em maletas** soma as peças que estão com os revendedores.

| Ação | Efeito |
|---|---|
| **Adicionar produtos** à maleta | As peças saem do estoque geral e entram na maleta. Não deixa enviar mais do que há no estoque. Na pesquisa, o código exato + Enter põe 1 peça. |
| **Devolver** (ou **Devolver tudo**) | As peças saem da maleta e voltam ao estoque geral. |
| **Conferência** | Estar na maleta não significa estar vendido. Com o revendedor, marque na maleta as peças que ele diz que vendeu (e quantas, se tiver mais de uma) e clique em **Registar como vendidas**. As peças não marcadas continuam na maleta. A venda fica registada com o preço de venda atual. |
| **Desfazer venda** | Marcou por engano? No aviso que aparece logo a seguir, ou no **Histórico** (botão **Desfazer** ao lado da venda), a peça volta para a maleta e sai do acerto. Só vale para vendas ainda não incluídas num acerto pago. |
| **Fazer acerto** (3 etapas) | 1) a loja conta as peças da maleta (com pesquisa por código ou nome; pode avançar sem contar tudo, com aviso) e confere as vendas já registadas; 2) loja e revendedor resolvem o que falta (vendida, já devolvida ou continua em aberto); 3) fechamento: resumo e **Confirmar acerto pago**, que fecha as vendas em aberto. Nada é gravado antes da etapa 3. O acerto é sobre o lucro: lucro = vendido − gastos das peças; o revendedor fica com a % dele do lucro; a receber = gastos + parte da loja. |
| **Romaneio** | Imprime a lista da maleta com espaço para as assinaturas. |

Todos os movimentos ficam no histórico do revendedor e são sincronizados entre os PCs como os produtos.
Se um revendedor for excluído, as peças da maleta voltam ao estoque geral.

## App da revenda (`/revenda/`)

Um segundo app, só para as revendedoras, sem servidor. Para cada revendedor com **Gmail para o app da revenda**, o app da loja guarda no Drive
(pasta `SBCadastro/Revendedores`) e compartilha só com esse Gmail:

| Arquivo | Quem escreve | Conteúdo |
|---|---|---|
| `SB Joias - Maleta - <nome>.json` | a loja (a revendedora só lê) | peças da maleta com preço de venda e fotos, vendas aprovadas e o total da parte dela no período, acertos anteriores, respostas aos pedidos, catálogo (peças com estoque). **Sem** custos, gastos ou lucro por peça. |
| `SB Joias - Pedidos - <nome>.json` | a revendedora | vendas informadas, fotos enviadas (embutidas, pequenas) e pedidos de reposição |

Cada arquivo tem um só escritor, por isso não há conflitos. A loja aprova ou recusa cada pedido no cartão **App da revenda** do revendedor;
enquanto houver vendas por aprovar, o acerto não pode ser fechado. A revendedora entra com o Gmail e, na 1.ª vez, escolhe os 2 arquivos no
seletor da Google (exigência da permissão `drive.file`). No app dela: maleta, **Vendi**, enviar fotos, **Cliente** (WhatsApp com foto, nome e preço),
reposição pelo catálogo e histórico de acertos. Apagar o Gmail do cadastro tira o acesso na sincronização seguinte.

## Fórmula

```
Custo (€) = Valor (R$) ÷ Cotação
Sugestão (€) = Custo × (1 + Lucro + IVA) + Frete + Embalagem + IVA Alfândega + Ajuste
Venda (€)    = o Preço venda escrito no produto (se estiver vazio, a sugestão)
Gastos (€) = Custo + IVA + Frete + Embalagem + IVA Alfândega
Lucro (€)  = Venda − Gastos   ← o acerto com o revendedor é sobre este valor
```

## Atalhos

| Tecla | Ação |
|---|---|
| Enter / F2 / digitar | Editar célula |
| Tab, setas, PgUp/PgDn, Home/End | Navegar |
| Shift/Ctrl + clique, Ctrl+A | Selecionar várias linhas |
| Alt+N | Novo produto (no ecrã Revendedores: novo revendedor) |
| Ctrl+D | Duplicar |
| Delete | Excluir |
| Ctrl+Z | Desfazer |
| Ctrl+H | Localizar e substituir |
| Ctrl+F | Pesquisar |
| Ctrl+S | Sincronizar agora |
| Alt+1 / 2 / 3 / 4 | Produtos / Revendedores / Painel / Configurações |

## Executar localmente

Não há passo de build. Basta servir a pasta:

```powershell
python -m http.server 5173 --bind 127.0.0.1
```

Depois abra <http://localhost:5173>. Também abre com duplo-clique no `index.html`, mas assim o login do Google não funciona.

## Testes

```powershell
node --test tests/nucleo.test.js
```

Cobrem o motor de cálculo, as fórmulas, a importação do CSV antigo, a exportação/importação CSV, a fusão entre PCs e as maletas.
O teste do CSV antigo precisa do backup em `../Backup/`, que não está neste repositório.

## Publicar (grátis)

O site é estático: qualquer hospedagem de ficheiros serve. Opções sem custo:

- **Cloudflare Pages** ou **Netlify:** ligue o repositório (pode continuar **privado**). Comando de build: nenhum. Pasta de saída: `/`.
- **GitHub Pages:** grátis só com o repositório **público**. O código não tem segredos; os dados nunca vão para o GitHub.

Ao publicar uma versão nova, aumente `VERSAO` em `sw.js` para os PCs receberem a atualização.

Para ligar o Google Drive, veja **[docs/GOOGLE-DRIVE.md](docs/GOOGLE-DRIVE.md)**. Lá também explica como dar acesso
a outras contas Google (cada pessoa com a sua conta, usando a pasta compartilhada).

## Estrutura

| Ficheiro | Função |
|---|---|
| `index.html`, `css/app.css` | Interface e temas |
| `js/calc.js` | Fórmula de preço e leitura de números, percentagens e expressões (sem `eval`) |
| `js/csv.js` | Importar (inclui o CSV do sistema Python antigo) e exportar CSV |
| `js/grid.js` | Tabela virtualizada estilo Excel |
| `js/db.js` | Armazenamento local (IndexedDB) |
| `js/sync-core.js` | Fusão entre PCs: vence a alteração mais recente; exclusões propagam-se |
| `js/maletas.js` | Maletas: enviar, devolver, vender e acerto (estoque geral ↔ maleta) |
| `js/portal.js` | Formato dos arquivos do app da revenda (maleta e pedidos), usado pelos dois apps |
| `revenda/` | App da revenda (página, lógica, estilos, manifest e service worker próprios) |
| `js/drive.js` | Google Drive REST v3 + login Google Identity Services (permissão `drive.file`) |
| `js/app.js` | Estado, ações, painel, configurações e orquestração da sincronização |
| `js/config.js` | ID do cliente OAuth (público) |
| `sw.js`, `manifest.webmanifest` | App instalável e offline |

## Como a sincronização resolve conflitos

Cada produto guarda `atualizadoEm`. Ao sincronizar, o app baixa `sbcadastro-dados.json` do Drive e funde por produto,
ficando com a versão mais recente. Depois envia o resultado se houver novidades. As exclusões ficam como "lápides" durante 180 dias,
para que um PC desatualizado não ressuscite um produto apagado.

Uma edição local vence sempre a versão em que se baseou, mesmo que o relógio de outro PC esteja adiantado.
Se dois PCs alterarem **o mesmo produto** quase ao mesmo tempo, fica a última alteração.
