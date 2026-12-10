// Testes do núcleo (cálculo, CSV, fusão). Rodar com:  node --test tests
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");

const C = require("../js/calc.js");
const CSV = require("../js/csv.js");
const S = require("../js/sync-core.js");

const perto = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test("parseNumero aceita formatos PT/BR", () => {
  assert.equal(C.parseNumero("1.234,56"), 1234.56);
  assert.equal(C.parseNumero("1,234.56"), 1234.56);
  assert.equal(C.parseNumero("12,5"), 12.5);
  assert.equal(C.parseNumero("€ 3"), 3);
  assert.equal(C.parseNumero("R$ 30"), 30);
  assert.equal(C.parseNumero("abc", 7), 7);
  assert.equal(C.parseNumero("", 7), 7);
});

test("avaliarExpressao: fórmulas estilo Excel sem eval", () => {
  assert.equal(C.avaliarExpressao("= 30 + 15"), 45);
  assert.equal(C.avaliarExpressao("=60/6"), 10);
  assert.equal(C.avaliarExpressao("(10+5)*2"), 30);
  assert.equal(C.avaliarExpressao("=-3+1"), -2);
  assert.equal(C.avaliarExpressao("2,5*2"), 5);
  assert.equal(C.avaliarExpressao("1/0", -1), -1);
  assert.equal(C.avaliarExpressao("alert(1)", -1), -1);
  assert.equal(C.avaliarExpressao("2+", -1), -1);
});

test("parsePercentagem sempre em pontos percentuais", () => {
  assert.equal(C.parsePercentagem("50"), 0.5);
  assert.equal(C.parsePercentagem("50%"), 0.5);
  assert.equal(C.parsePercentagem("=30+20"), 0.5);
  assert.equal(C.parsePercentagem("12,5"), 0.125);
  assert.equal(C.parsePercentagem("150"), 1.5);
  assert.equal(C.parsePercentagem("", 0.4), 0.4);
});

test("calcularPreco: custo × (1 + lucro + IVA) + frete + embalagem + alfândega + equilíbrio", () => {
  // valor 30 R$, lucro 50%, iva 85%, frete 0.2174, emb 1.5 → 5 + 2,5 + 4,25 + 0,2174 + 1,5 = 13,4674 €
  const p = { valor_real: 30, lucro: 0.5, iva: 0.85,
    custo_transporte: 0.21739130434782608, custo_embalagem: 1.5, iva_alfandega: 0 };
  const r = C.calcularPreco(p, { cotacao: 6 });
  perto(r.custo, 5);
  perto(r.venda, 13.467391304347826);
  perto(r.gastos, 5 + 4.25 + 0.21739130434782608 + 1.5);   // tudo menos o lucro
  perto(r.margem, 2.5);
  // equilíbrio soma ao preço final e conta como margem
  const r2 = C.calcularPreco(Object.assign({}, p, { equilibrio: 2 }), { cotacao: 6 });
  perto(r2.venda, 15.467391304347826); perto(r2.margem, 4.5); perto(r2.gastos, r.gastos);
  // a comissão antiga já não entra no preço
  perto(C.calcularPreco(Object.assign({}, p, { comissao: 0.4 }), { cotacao: 6 }).venda, r.venda);
});

test("calcularPreco usa a cotação configurada (bug antigo: era fixa em 6)", () => {
  const p = { valor_real: 30, comissao: 0, lucro: 0, iva: 0, custo_transporte: 0, custo_embalagem: 0 };
  perto(C.calcularPreco(p, { cotacao: 5 }).venda, 6);
  perto(C.calcularPreco(p, { cotacao: 0 }).venda, 5); // cotação inválida → padrão 6
});

// o backup real fica fora do repositório (dados do cliente); sem ele, o teste é saltado
const BACKUP = path.join(__dirname, "..", "..", "Backup", "backup_produtos_2026-11-28.csv");
test("CSV antigo do Python: percentagens em fração são preservadas", { skip: !fs.existsSync(BACKUP) && "backup local ausente" }, () => {
  const txt = fs.readFileSync(BACKUP, "utf8");
  const { produtos, formatoAntigo } = CSV.importar(txt, C.PADROES);
  assert.equal(formatoAntigo, true);
  assert.equal(produtos.length, 750);
  const p = produtos[0];
  assert.equal(p.lucro, 0.5);
  assert.equal(p.iva, 0.85);
  assert.equal(p.id, ""); // ids antigos descartados
  perto(C.calcularPreco(p, { cotacao: 6 }).venda, 13.467391304347826);
});

test("CSV novo: exportar → importar mantém os valores e o id", () => {
  const orig = C.normalizarProduto({ id: "abc12345xyz", nome: 'Colar "Ouro"; fino', tipo: "Colar",
    valor_real: 123.45, lucro: 1.25, equilibrio: 2.5, iva: 0.85, quantidade: 3,
    observacao: "linha1\nlinha2" });
  const txt = CSV.exportar([orig], C.PADROES);
  const { produtos } = CSV.importar(txt, C.PADROES);
  assert.equal(produtos.length, 1);
  const p = produtos[0];
  assert.equal(p.id, "abc12345xyz");
  assert.equal(p.nome, orig.nome);
  assert.equal(p.observacao, orig.observacao);
  assert.equal(p.lucro, 1.25);
  assert.equal(p.equilibrio, 2.5);
  assert.equal(p.valor_real, 123.45);
  assert.equal(p.quantidade, 3);
});

test("CSV genérico com vírgula e percentagens digitadas", () => {
  const txt = "Produto,Categoria,Valor,Lucro,Estoque\nAnel Prata,Anel,\"45,90\",60,2\n,,,,\n";
  const { produtos, ignoradas } = CSV.importar(txt, C.PADROES);
  assert.equal(produtos.length, 1);
  assert.equal(ignoradas, 0);
  assert.equal(produtos[0].valor_real, 45.9);
  assert.equal(produtos[0].lucro, 0.6);
  assert.equal(produtos[0].equilibrio, C.PADROES.equilibrio);
});

test("CSV: aspas soltas no meio do campo ficam como texto", () => {
  const linhas = CSV.parseCSV('nome;obs\nAnel;medida 5" grande\n"A; B";"diz ""olá"""\n');
  assert.deepEqual(linhas[1], ["Anel", 'medida 5" grande']);
  assert.deepEqual(linhas[2], ["A; B", 'diz "olá"']);
});

test("fusão: vence o mais recente e lápides propagam exclusões", () => {
  const agora = 1_800_000_000_000;
  const local = [
    { id: "a", nome: "A local", atualizadoEm: 200 + agora },
    { id: "b", nome: "B", atualizadoEm: 100 + agora },
    { id: "c", nome: "C só local", atualizadoEm: 50 + agora },
  ];
  const remoto = [
    { id: "a", nome: "A remoto", atualizadoEm: 100 + agora },
    { id: "b", excluido: true, atualizadoEm: 300 + agora },
    { id: "d", nome: "D só remoto", atualizadoEm: 10 + agora },
  ];
  const r = S.fundirProdutos(local, remoto, agora + 1000);
  const porId = Object.fromEntries(r.produtos.map((p) => [p.id, p]));
  assert.equal(porId.a.nome, "A local");
  assert.equal(porId.b.excluido, true);
  assert.ok(porId.c && porId.d);
  assert.deepEqual(r.paraGravarLocal.map((p) => p.id).sort(), ["b", "d"]);
  assert.equal(r.remotoDesatualizado, true);
});

test("fusão: nada muda quando os dois lados são iguais", () => {
  const lista = [{ id: "a", nome: "A", atualizadoEm: 5 }];
  const r = S.fundirProdutos(lista, JSON.parse(JSON.stringify(lista)), 10);
  assert.equal(r.paraGravarLocal.length, 0);
  assert.equal(r.remotoDesatualizado, false);
});

test("fusão: lápides expiradas são removidas", () => {
  const agora = Date.now();
  const velho = agora - (S.LAPIDE_DIAS + 1) * 86400000;
  const r = S.fundirProdutos([{ id: "x", excluido: true, atualizadoEm: velho }], [], agora);
  assert.equal(r.produtos.length, 0);
  assert.deepEqual(r.paraApagarLocal, ["x"]);
});

test("fusão é simétrica (3 PCs chegam ao mesmo resultado)", () => {
  const a = [{ id: "1", nome: "x", atualizadoEm: 10, dispositivo: "pc-a" }];
  const b = [{ id: "1", nome: "y", atualizadoEm: 10, dispositivo: "pc-b" }];
  const r1 = S.fundirProdutos(a, b).produtos[0];
  const r2 = S.fundirProdutos(b, a).produtos[0];
  assert.deepEqual(r1, r2);
});

test("pacote do Drive valida formato", () => {
  const pac = S.montarPacote([{ id: "1" }], { atualizadoEm: 1 });
  assert.equal(S.lerPacote(JSON.stringify(pac)).produtos.length, 1);
  assert.throws(() => S.lerPacote('{"x":1}'));
  assert.throws(() => S.lerPacote({ app: "SBCadastro", formato: 99, produtos: [] }));
});

// ---------- maletas dos revendedores ----------
const MAL = require("../js/maletas.js");
let seq = 0;
const ctx = (agora = 1000) => ({ agora, dispositivo: "pc", novoId: () => "m" + ++seq });

test("maleta: enviar tira do estoque geral e devolver repõe", () => {
  const rev = { id: "r1", nome: "Ana", maleta: {} };
  const prod = { id: "p1", nome: "Anel", quantidade: 5 };
  const e = MAL.enviar(rev, prod, 3, ctx());
  assert.equal(e.produto.quantidade, 2);
  assert.equal(e.rev.maleta.p1, 3);
  assert.equal(e.mov.tipo, "envio");
  assert.equal(rev.maleta.p1, undefined); // não altera o original
  const d = MAL.devolver(e.rev, "p1", e.produto, 2, ctx());
  assert.equal(d.produto.quantidade, 4);
  assert.equal(d.rev.maleta.p1, 1);
  const d2 = MAL.devolver(d.rev, "p1", d.produto, 1, ctx());
  assert.deepEqual(d2.rev.maleta, {}); // item some quando chega a zero
});

test("maleta: não envia mais do que o estoque nem devolve mais do que tem", () => {
  const rev = { id: "r1", maleta: { p1: 1 } };
  assert.throws(() => MAL.enviar(rev, { id: "p1", nome: "X", quantidade: 2 }, 3, ctx()), /Só há 2/);
  assert.throws(() => MAL.enviar(rev, { id: "p1", nome: "X", quantidade: 0 }, 1, ctx()), /não tem peças/);
  assert.throws(() => MAL.enviar(rev, { id: "p1", nome: "X", quantidade: 5 }, 0, ctx()), /maior que zero/);
  assert.throws(() => MAL.devolver(rev, "p1", { id: "p1", quantidade: 0 }, 2, ctx()), /só tem 1/);
});

test("maleta: devolver produto excluído só tira da maleta", () => {
  const d = MAL.devolver({ id: "r1", maleta: { p9: 2 } }, "p9", { id: "p9", excluido: true, quantidade: 0 }, 2, ctx());
  assert.equal(d.produto, null);
  assert.deepEqual(d.rev.maleta, {});
});

test("maleta: vendas, comissão e acerto", () => {
  const rev = { id: "r1", nome: "Ana", comissao: 0.3, maleta: { p1: 3, p2: 1 } };
  const v1 = MAL.vender(rev, "p1", { id: "p1", nome: "Anel" }, 2, 10, ctx(100));
  const v2 = MAL.vender(v1.rev, "p2", { id: "p2", nome: "Colar" }, 1, 20, ctx(200));
  assert.deepEqual(v2.rev.maleta, { p1: 1 });
  const movs = [v1.mov, v2.mov];
  let a = MAL.acerto(movs, v2.rev);
  assert.equal(a.pecas, 3);
  perto(a.vendido, 40); perto(a.comissao, 12); perto(a.aReceber, 28);
  movs.push(MAL.fecharAcerto(v2.rev, a, ctx(300)));
  const v3 = MAL.vender(v2.rev, "p1", { id: "p1", nome: "Anel" }, 1, 10, ctx(400));
  movs.push(v3.mov);
  a = MAL.acerto(movs, v3.rev);
  assert.equal(a.vendas.length, 1); // só a venda depois do acerto
  perto(a.aReceber, 7);
});

test("maleta: soma por produto e totais ignoram revendedores excluídos", () => {
  const revs = [{ id: "a", maleta: { p1: 2, p2: 1 } }, { id: "b", maleta: { p1: 3 } }, { id: "c", excluido: true, maleta: { p1: 9 } }];
  const m = MAL.emMaletas(revs);
  assert.equal(m.get("p1"), 5);
  assert.equal(m.get("p2"), 1);
  const t = MAL.totaisMaleta(revs[0], (id) => ({ p1: 10, p2: 5 }[id]));
  assert.deepEqual(t, { itens: 2, pecas: 3, valor: 25 });
});

test("pacote formato 2 leva revendedores e lê o formato 1", () => {
  const pac = S.montarPacote([], { atualizadoEm: 1 }, { revendedores: [{ id: "r" }], movimentos: [{ id: "m" }] });
  const lido = S.lerPacote(JSON.stringify(pac));
  assert.equal(lido.revendedores.length, 1);
  assert.equal(lido.movimentos.length, 1);
  const antigo = S.lerPacote({ app: "SBCadastro", formato: 1, produtos: [] });
  assert.deepEqual(antigo.revendedores, []);
  const f = S.fundirRegistros([{ id: "r", nome: "A", atualizadoEm: 5 }], [{ id: "r", nome: "B", atualizadoEm: 9 }]);
  assert.equal(f.produtos[0].nome, "B");
});

test("relatório: vendas no período e resumo por revendedor/produto", () => {
  const movs = [
    { tipo: "venda", revendedorId: "a", produtoId: "p1", nome: "Brinco", qtd: 2, total: 20, em: 100 },
    { tipo: "venda", revendedorId: "b", produtoId: "p1", nome: "Brinco", qtd: 1, total: 10, em: 200 },
    { tipo: "venda", revendedorId: "a", produtoId: "p2", nome: "Anel", qtd: 1, total: 50, em: 300 },
    { tipo: "venda", revendedorId: "a", produtoId: "p2", nome: "Anel", qtd: 1, total: 50, em: 400, excluido: true },
    { tipo: "envio", revendedorId: "a", produtoId: "p2", qtd: 5, em: 50 },
  ];
  const v = MAL.vendasNoPeriodo(movs, 150, 350);
  assert.equal(v.length, 2);
  const revs = { a: { nome: "Ana", comissao: 0.3 }, b: { nome: "Bia", comissao: 0.1 } };
  const r = MAL.resumoVendas(MAL.vendasNoPeriodo(movs, null, null), (id) => revs[id]);
  assert.equal(r.total, 80); assert.equal(r.pecas, 4);
  assert.equal(Math.round(r.comissao * 100), 2200);   // 70*0,3 + 10*0,1
  assert.equal(r.porRevendedor[0].nome, "Ana");
  assert.equal(r.porProduto[0].nome, "Brinco");        // 3 peças
  assert.equal(r.porProduto[0].pecas, 3);
});

test("relatório: desde quando as peças estão na maleta (saem as mais antigas primeiro)", () => {
  const dia = 86400000;
  const movs = [
    { tipo: "envio", revendedorId: "a", produtoId: "p1", qtd: 2, em: 1 * dia },
    { tipo: "envio", revendedorId: "a", produtoId: "p1", qtd: 3, em: 10 * dia },
    { tipo: "venda", revendedorId: "a", produtoId: "p1", qtd: 3, em: 12 * dia },   // tira 2 do dia 1 e 1 do dia 10
  ];
  const revs = [{ id: "a", maleta: { p1: 2, p9: 1 } }, { id: "z", excluido: true, maleta: { p1: 4 } }];
  const r = MAL.pecasNasMaletas(movs, revs);
  assert.deepEqual(r.find((x) => x.produtoId === "p1"), { revendedorId: "a", produtoId: "p1", qtd: 2, desde: 10 * dia });
  assert.deepEqual(r.find((x) => x.produtoId === "p9"), { revendedorId: "a", produtoId: "p9", qtd: 1, desde: null }); // sem histórico
  assert.equal(r.length, 2);
});

test("produto: lista de fotos (máx. 6) e leitura do formato antigo com uma foto", () => {
  assert.deepEqual(C.normalizarProduto({ nome: "a", foto: "abc" }).fotos, ["abc"]);
  assert.deepEqual(C.normalizarProduto({ nome: "a" }).fotos, []);
  assert.equal(C.normalizarProduto({ nome: "a", fotos: ["1", "2", "3", "4", "5", "6", "7"] }).fotos.length, 6);
  assert.equal("foto" in C.normalizarProduto({ nome: "a", foto: "abc" }), false);
});

test("maleta: desfazer venda devolve a peça à maleta e sai do acerto; não desfaz depois do acerto pago", () => {
  let rev = { id: "r1", nome: "Bruna", comissao: 0.5, maleta: { p1: 1 } };
  const p = { id: "p1", nome: "BR ARCO", quantidade: 0 };
  const v = MAL.vender(rev, "p1", p, 1, 9.9, ctx(2000));
  rev = v.rev;
  assert.equal(MAL.qtdNaMaleta(rev, "p1"), 0);
  let movs = [v.mov];
  assert.equal(MAL.acerto(movs, rev).vendido, 9.9);
  assert.equal(MAL.podeDesfazer(v.mov, movs, rev), true);
  const d = MAL.desfazerVenda(rev, v.mov, movs, ctx(3000));
  assert.equal(MAL.qtdNaMaleta(d.rev, "p1"), 1);
  assert.equal(d.mov.excluido, true);
  movs = [d.mov];
  assert.equal(MAL.acerto(movs, d.rev).vendido, 0);
  assert.throws(() => MAL.desfazerVenda(d.rev, d.mov, movs, ctx(4000)));
  // depois de um acerto pago, a venda fica fechada
  const v2 = MAL.vender(d.rev, "p1", p, 1, 9.9, ctx(5000));
  const ac = MAL.fecharAcerto(v2.rev, MAL.acerto([v2.mov], v2.rev), ctx(6000));
  assert.equal(MAL.podeDesfazer(v2.mov, [v2.mov, ac], v2.rev), false);
  assert.throws(() => MAL.desfazerVenda(v2.rev, v2.mov, [v2.mov, ac], ctx(7000)), /acerto/);
});


test("acerto sobre o lucro: revendedor fica com a % do lucro, loja recebe gastos + resto", () => {
  const rev = { id: "r1", nome: "Ana", comissao: 0.5, maleta: { p1: 2, p2: 1 } };
  // peça de 36,19 € com 25 € de gastos (custo + IVA + frete + embalagem)
  const v1 = MAL.vender(rev, "p1", { id: "p1", nome: "Brinco" }, 1, 36.19, ctx(100), 25);
  // peça vendida abaixo dos gastos: lucro negativo → revendedor não recebe nada
  const v2 = MAL.vender(v1.rev, "p2", { id: "p2", nome: "Anel" }, 1, 8, ctx(200), 10);
  const a = MAL.acerto([v1.mov, v2.mov], v2.rev);
  perto(a.vendido, 44.19); perto(a.gastos, 35); perto(a.lucro, 9.19);
  perto(a.comissao, 5.595);                  // 50% de 11,19 (a venda com prejuízo conta 0)
  perto(a.aReceber, 44.19 - 5.595);
  assert.equal(a.semLucro.length, 1);
  assert.equal(a.semLucro[0].nome, "Anel");
  assert.equal(v1.mov.gastos, 25);           // gastos guardados na venda
});

test("acerto: vendas antigas sem gastos guardados usam os gastos atuais do produto", () => {
  const rev = { id: "r1", nome: "Bruna", comissao: 0.5, maleta: { p1: 1 } };
  const v = MAL.vender(rev, "p1", { id: "p1", nome: "BR ARCO" }, 1, 9.9, ctx(100));
  assert.equal(v.mov.gastos, undefined);
  const a = MAL.acerto([v.mov], v.rev, () => 6.9);
  perto(a.gastos, 6.9); perto(a.lucro, 3); perto(a.comissao, 1.5); perto(a.aReceber, 8.4);
  const r = MAL.resumoVendas([v.mov], () => rev, () => 6.9);
  perto(r.comissao, 1.5); perto(r.lucro, 3);
});


test("preço de venda escrito substitui a sugestão; vazio usa a sugestão", () => {
  const p = { valor_real: 30, lucro: 0.5, iva: 0.85, custo_transporte: 0, custo_embalagem: 1.5, iva_alfandega: 0 };
  const a = C.calcularPreco(p, { cotacao: 6 });
  perto(a.sugestao, 5 + 2.5 + 4.25 + 1.5); perto(a.venda, a.sugestao); assert.equal(a.precoManual, false);
  const b = C.calcularPreco(Object.assign({}, p, { preco_venda: 20 }), { cotacao: 6 });
  perto(b.venda, 20); perto(b.sugestao, a.sugestao); assert.equal(b.precoManual, true);
  perto(b.margem, 20 - b.gastos);
  const baixo = C.calcularPreco(Object.assign({}, p, { preco_venda: 5 }), { cotacao: 6 });
  assert.ok(baixo.margem < 0);              // escrito abaixo dos gastos → sem lucro
  assert.equal(C.normalizarProduto({ nome: "x", preco_venda: "" }).preco_venda, 0);
  assert.equal(C.normalizarProduto({ nome: "x", preco_venda: "52,5" }).preco_venda, 52.5);
});


/* ---------------- app da revenda (js/portal.js) ---------------- */
const PT = require("../js/portal.js");
const DIA = 86400000;

test("arquivo da maleta: só preço de venda, total da parte dela, sem custos nem gastos", () => {
  const rev = { id: "r1", nome: "Bruna", comissao: 0.5, decisoes: { velho: { estado: "aprovado", em: 1 }, novo: { estado: "recusado", em: 150 * DIA } } };
  const p = { id: "p1", nome: "Anel", codigo: "101", tipo: "Anel", valor_real: 30, quantidade: 4, fotos: ["f1"] };
  const doc = PT.montarMaleta({
    rev, pedidosId: "ped1", agora: 200 * DIA,
    itens: [{ pid: "p1", p, q: 2, preco: 12.345, fotos: p.fotos }, { pid: "x", p: { id: "x", excluido: true }, q: 1, preco: 1 }],
    acerto: { desde: 5, pecas: 1, vendido: 12.35, gastos: 8, lucro: 4.35, comissao: 2.204, aReceber: 10.146,
      vendas: [{ id: "m1", em: 6, produtoId: "p1", nome: "Anel", codigo: "101", qtd: 1, total: 12.35, gastos: 8 }] },
    acertos: [{ id: "a1", em: 3, qtd: 4, total: 40, gastos: 20, lucro: 20, comissao: 10, aReceber: 30 }],
    catalogo: [{ p, preco: 12.35, fotos: ["f1"] }],
  });
  assert.equal(doc.app, PT.APP_MALETA);
  assert.equal(doc.pedidosId, "ped1");
  assert.equal(doc.itens.length, 1);                       // o excluído não vai
  assert.deepEqual(doc.itens[0], { pid: "p1", codigo: "101", nome: "Anel", tipo: "Anel", preco: 12.35, qtd: 2, fotos: ["f1"] });
  assert.deepEqual(doc.catalogo[0], { pid: "p1", codigo: "101", nome: "Anel", tipo: "Anel", preco: 12.35, qtd: 4, foto: "f1", fotos: ["f1"] });
  assert.deepEqual(doc.periodo, { desde: 5, pecas: 1, vendido: 12.35, parte: 2.2, aEntregar: 10.15 });
  assert.deepEqual(doc.acertos[0], { id: "a1", em: 3, pecas: 4, vendido: 40, parte: 10, entregue: 30 });
  const texto = JSON.stringify(doc);
  for (const proibido of ["gastos", "lucro", "valor_real", "comissao", "custo"]) assert.ok(!texto.includes(proibido), proibido + " não pode ir para a revendedora");
  assert.ok(doc.decisoes.novo && !doc.decisoes.velho);      // respostas antigas saem
  // assinatura ignora a hora de geração
  assert.equal(PT.assinatura(doc), PT.assinatura(Object.assign({}, doc, { geradoEm: 99 })));
});

test("pedidos: fundir, estado, pendentes e peças aguardando", () => {
  const a = [{ id: "1", tipo: "venda", pid: "p1", qtd: 2, criadoEm: 1, atualizadoEm: 1 }];
  const b = [{ id: "1", tipo: "venda", pid: "p1", qtd: 2, criadoEm: 1, atualizadoEm: 5, cancelado: true }, { id: "2", tipo: "venda", pid: "p1", qtd: 1, criadoEm: 2, atualizadoEm: 2 }];
  const f = PT.fundirPedidos(a, b);
  assert.equal(f.length, 2);
  assert.equal(f.find((x) => x.id === "1").cancelado, true);   // vence a alteração mais recente
  const dec = { "3": { estado: "aprovado", em: 9 } };
  const todos = f.concat([{ id: "3", tipo: "venda", pid: "p1", qtd: 4, criadoEm: 3, atualizadoEm: 3 }]);
  assert.equal(PT.estado(todos[0], dec), "aguardando");
  assert.equal(PT.estado(f.find((x) => x.id === "1"), dec), "cancelado");
  assert.deepEqual(PT.pendentes(todos, dec).map((x) => x.id), ["2"]);
  assert.equal(PT.pecasPendentes(todos, dec, "p1"), 1);
});

test("pedidos: poda tira fotos dos respondidos e apaga os antigos", () => {
  const agora = 100 * DIA;
  const itens = [
    { id: "a", tipo: "foto", fotos: ["data:image/jpeg;base64,AAAA"], criadoEm: agora - DIA, atualizadoEm: agora - DIA },
    { id: "b", tipo: "venda", criadoEm: agora - 60 * DIA, atualizadoEm: agora - 60 * DIA },
    { id: "c", tipo: "venda", cancelado: true, criadoEm: agora - 9 * DIA, atualizadoEm: agora - 9 * DIA },
    { id: "d", tipo: "venda", criadoEm: agora - 60 * DIA, atualizadoEm: agora - 60 * DIA },
  ];
  const dec = { a: { estado: "aprovado", em: agora - DIA }, b: { estado: "aprovado", em: agora - 50 * DIA } };
  const r = PT.podar(itens, dec, agora);
  assert.deepEqual(r.map((x) => x.id), ["a", "d"]);       // b respondido há > 45 dias; c cancelado há > 7; d ainda à espera
  assert.deepEqual(r[0].fotos, []);
  assert.equal(r[0].fotosRemovidas, 1);
});

test("arquivos: nomes seguros e validação do tipo", () => {
  assert.equal(PT.nomeArquivo("maleta", "Ana/Maria"), "SB Joias - Maleta - Ana Maria.json");
  assert.equal(PT.nomeArquivo("pedidos", ""), "SB Joias - Pedidos - Revendedor.json");
  assert.throws(() => PT.lerDoc("{}", PT.APP_MALETA), /maleta/);
  assert.throws(() => PT.lerDoc("não", PT.APP_PEDIDOS), /JSON/);
  assert.deepEqual(PT.lerDoc(JSON.stringify({ app: PT.APP_PEDIDOS }), PT.APP_PEDIDOS).itens, []);
});

test("fechamento: vendas do próprio instante entram nesse acerto; conferências não fecham o período", () => {
  let n = 0;
  const ctx = (t) => ({ agora: t, dispositivo: "t", novoId: () => "id" + ++n });
  let rev = { id: "r", comissao: 0.5, maleta: { a: 3 } };
  const prod = { id: "a", nome: "Anel", quantidade: 0 };
  const movs = [];
  // venda feita na etapa 2 e o acerto gravados no mesmo instante
  const v = MAL.vender(rev, "a", prod, 2, 30, ctx(100), 10); rev = v.rev; movs.push(v.mov);
  const a = MAL.acerto(movs, rev, () => 0);
  assert.equal(a.pecas, 2);
  movs.push(MAL.fecharAcerto(rev, a, ctx(100)));
  // depois do acerto: nada em aberto, e a venda não pode ser desfeita
  assert.equal(MAL.acerto(movs, rev, () => 0).vendas.length, 0);
  assert.equal(MAL.podeDesfazer(v.mov, movs, rev), false);
  // uma conferência sem vendas não fecha período nem muda contas
  movs.push({ id: "c1", tipo: "conferencia", revendedorId: "r", qtd: 1, em: 150 });
  const v2 = MAL.vender(rev, "a", prod, 1, 30, ctx(140), 10); rev = v2.rev; movs.push(v2.mov);
  const a2 = MAL.acerto(movs, rev, () => 0);
  assert.equal(a2.pecas, 1);               // a venda das 140 continua em aberto (a conferência das 150 não fecha nada)
  assert.equal(MAL.ultimoAcerto(movs, rev), 100);
  assert.equal(rev.maleta.a, undefined);   // 3 − 2 − 1 = 0 → sai da maleta
});

/* ---------- catálogo da fábrica ---------- */
const FB = require("../js/fabrica.js");
const CSV_FAB = [
  "produto_id;sku;tipo;nome_produto;categoria;variacao;preco;peso_g;estoque;imagens",
  "10;111;ANEL;ANEL LETRA;X;Nº 10;27.0;1;;https://img.ex/f/900/a.webp | https://img.ex/f/900/b.webp",
  "10;111;ANEL;ANEL LETRA;X;Nº 11;27.0;1;;https://img.ex/f/900/a.webp | https://img.ex/f/900/b.webp",
  "20;222;BRINCO;\"BRINCO \"\"GOTA\"\"; DOURADO\";X;DOURADO;5.53;1;3;https://img.ex/f/900/c.webp",
  "20;222;BRINCO;\"BRINCO \"\"GOTA\"\"; DOURADO\";X;PRATA;6.10;1;3;https://img.ex/f/900/c.webp",
  "30;222;PULSEIRA;PULSEIRA;X;;;;;",
].join("\r\n");

test("fábrica: CSV agrupa variações por produto_id, preços e imagens; só os campos pedidos", () => {
  const r = FB.lerCsv(CSV_FAB, "Mari");
  assert.equal(r.linhas, 5);
  assert.equal(r.produtos.length, 3);
  const anel = r.produtos.find((p) => p.pid === "10");
  assert.deepEqual(Object.keys(anel).sort(), ["id", "imgs", "nome", "origem", "pid", "preco", "sku", "tipo", "variacoes"]);
  assert.equal(anel.id, "Mari:10"); assert.equal(anel.origem, "Mari"); assert.equal(anel.preco, 27);
  assert.deepEqual(anel.variacoes, [{ nome: "Nº 10" }, { nome: "Nº 11" }]);
  assert.equal(anel.imgs.length, 2);
  const brinco = r.produtos.find((p) => p.pid === "20");
  assert.equal(brinco.nome, 'BRINCO "GOTA"; DOURADO');
  assert.equal(brinco.preco, 5.53); assert.equal(brinco.precoMax, 6.1);
  assert.deepEqual(brinco.variacoes, [{ nome: "DOURADO", preco: 5.53 }, { nome: "PRATA", preco: 6.1 }]);
  assert.ok(brinco.skuRepetido && r.produtos.find((p) => p.pid === "30").skuRepetido);
  assert.ok(r.avisos.some((a) => a.includes("SKU")));
  assert.throws(() => FB.lerCsv("a;b\n1;2", "Mari"), /Faltam colunas/);
});

test("fábrica: importar encurta links, marca os que saíram e a sincronização fica com a importação mais nova", () => {
  const l = FB.lerCsv(CSV_FAB, "Mari").produtos;
  const a = FB.importar(null, "Mari", l, 100);
  assert.equal(a.novos, 3);
  assert.equal(a.fabrica.origens.Mari.prefixo, "https://img.ex/f/900/");
  const anel = a.fabrica.produtos.find((p) => p.pid === "10");
  assert.deepEqual(anel.imgs, ["a.webp", "b.webp"]);
  assert.equal(FB.urlImagem(a.fabrica, anel, anel.imgs[1]), "https://img.ex/f/900/b.webp");
  const b = FB.importar(a.fabrica, "Mari", l.filter((p) => p.pid !== "30"), 200);
  assert.equal(b.novos, 0); assert.equal(b.atualizados, 0); assert.equal(b.saiu, 1);
  assert.ok(b.fabrica.produtos.find((p) => p.pid === "30").fora);
  const outra = FB.importar(b.fabrica, "Outra", l.slice(0, 1).map((p) => Object.assign({}, p, { id: "Outra:10", origem: "Outra" })), 300);
  assert.equal(outra.fabrica.produtos.filter((p) => p.origem === "Mari").length, 3);
  assert.deepEqual(FB.fundir(a.fabrica, b.fabrica), { fabrica: b.fabrica, mudouLocal: true, remotoDesatualizado: false });
  assert.equal(FB.fundir(b.fabrica, a.fabrica).remotoDesatualizado, true);
  assert.equal(FB.fundir(b.fabrica, undefined).remotoDesatualizado, true);
  assert.equal(FB.fundir(FB.vazio(), undefined).remotoDesatualizado, false);
  const pac = S.lerPacote(JSON.stringify(S.montarPacote([], {}, { fabrica: b.fabrica })));
  assert.equal(pac.fabrica.produtos.length, 3);
  assert.equal(S.montarPacote([], {}, { fabrica: FB.vazio() }).fabrica, undefined);
});
