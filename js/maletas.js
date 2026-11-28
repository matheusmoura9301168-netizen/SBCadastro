/* =============================================================================
 * SBCadastro — Maletas dos revendedores (lógica pura, sem DOM; testável no Node).
 *
 *   produto.quantidade   = peças no ESTOQUE GERAL
 *   revendedor.maleta    = { produtoId: peças na maleta desse revendedor }
 *   movimento            = registo imutável: envio | devolucao | venda | acerto
 *
 * Enviar tira do estoque geral e põe na maleta; devolver faz o inverso;
 * vender tira da maleta e regista o preço. O acerto fecha as vendas em aberto.
 * ========================================================================== */
(function (root) {
  "use strict";

  const TIPOS = { envio: "Enviado", devolucao: "Devolvido", venda: "Vendido", acerto: "Acerto pago" };

  function inteiroPositivo(n) {
    const v = Math.trunc(Number(n));
    if (!Number.isFinite(v) || v <= 0) throw new Error("A quantidade tem de ser um número inteiro maior que zero.");
    return v;
  }

  const qtdNaMaleta = (rev, produtoId) => Math.max(0, Number((rev.maleta || {})[produtoId]) || 0);

  function comMaleta(rev, produtoId, qtd) {
    const maleta = Object.assign({}, rev.maleta || {});
    if (qtd > 0) maleta[produtoId] = qtd; else delete maleta[produtoId];
    return Object.assign({}, rev, { maleta });
  }

  function movimento(ctx, tipo, rev, produto, qtd, extra) {
    return Object.assign({
      id: ctx.novoId(), tipo, revendedorId: rev.id,
      produtoId: produto ? produto.id : "", nome: produto ? produto.nome : "",
      codigo: produto ? (produto.codigo || produto.codigo_fabri || "") : "",
      qtd, em: ctx.agora, atualizadoEm: ctx.agora, dispositivo: ctx.dispositivo || "",
    }, extra || {});
  }

  /** Estoque geral → maleta. */
  function enviar(rev, produto, qtd, ctx) {
    qtd = inteiroPositivo(qtd);
    if (!produto || produto.excluido) throw new Error("Produto não encontrado.");
    const disp = Math.max(0, Number(produto.quantidade) || 0);
    if (qtd > disp) {
      throw new Error(disp
        ? `Só há ${disp} peça(s) de “${produto.nome}” no estoque geral.`
        : `“${produto.nome}” não tem peças no estoque geral. Corrija o estoque na tabela de produtos.`);
    }
    return {
      rev: comMaleta(rev, produto.id, qtdNaMaleta(rev, produto.id) + qtd),
      produto: Object.assign({}, produto, { quantidade: disp - qtd }),
      mov: movimento(ctx, "envio", rev, produto, qtd),
    };
  }

  /** Maleta → estoque geral. Se o produto já foi excluído, só sai da maleta. */
  function devolver(rev, produtoId, produto, qtd, ctx) {
    qtd = inteiroPositivo(qtd);
    const tem = qtdNaMaleta(rev, produtoId);
    if (qtd > tem) throw new Error(`A maleta só tem ${tem} peça(s) deste produto.`);
    const vivo = produto && !produto.excluido;
    return {
      rev: comMaleta(rev, produtoId, tem - qtd),
      produto: vivo ? Object.assign({}, produto, { quantidade: Math.max(0, Number(produto.quantidade) || 0) + qtd }) : null,
      mov: movimento(ctx, "devolucao", rev, produto || { id: produtoId, nome: "Produto excluído" }, qtd),
    };
  }

  /** Maleta → vendido (sai do inventário). `preco` = preço de venda unitário (€). */
  function vender(rev, produtoId, produto, qtd, preco, ctx) {
    qtd = inteiroPositivo(qtd);
    const tem = qtdNaMaleta(rev, produtoId);
    if (qtd > tem) throw new Error(`A maleta só tem ${tem} peça(s) deste produto.`);
    const p = Math.max(0, Number(preco) || 0);
    return {
      rev: comMaleta(rev, produtoId, tem - qtd),
      mov: movimento(ctx, "venda", rev, produto || { id: produtoId, nome: "Produto excluído" }, qtd, { preco: p, total: p * qtd }),
    };
  }

  /** Soma das peças que estão em maletas, por produto. */
  function emMaletas(revendedores) {
    const m = new Map();
    for (const r of revendedores) {
      if (r.excluido) continue;
      for (const [id, q] of Object.entries(r.maleta || {})) {
        const n = Math.max(0, Number(q) || 0);
        if (n) m.set(id, (m.get(id) || 0) + n);
      }
    }
    return m;
  }

  /** Peças e valor de uma maleta. `precoDe(id)` devolve o preço de venda atual. */
  function totaisMaleta(rev, precoDe) {
    let pecas = 0, valor = 0, itens = 0;
    for (const [id, q] of Object.entries(rev.maleta || {})) {
      const n = Math.max(0, Number(q) || 0);
      if (!n) continue;
      itens++; pecas += n; valor += n * (precoDe(id) || 0);
    }
    return { itens, pecas, valor };
  }

  /**
   * Vendas em aberto de um revendedor: as registadas depois do último acerto.
   * `comissao` do revendedor é fração (0,3 = 30%).
   */
  function acerto(movs, rev) {
    const meus = movs.filter((m) => m.revendedorId === rev.id && !m.excluido);
    const ultimo = meus.filter((m) => m.tipo === "acerto").reduce((a, m) => Math.max(a, m.em), 0);
    const vendas = meus.filter((m) => m.tipo === "venda" && m.em > ultimo);
    const pecas = vendas.reduce((s, m) => s + m.qtd, 0);
    const vendido = vendas.reduce((s, m) => s + (Number(m.total) || 0), 0);
    const comissao = vendido * Math.max(0, Number(rev.comissao) || 0);
    return { desde: ultimo, vendas, pecas, vendido, comissao, aReceber: vendido - comissao };
  }

  function fecharAcerto(rev, a, ctx) {
    return movimento(ctx, "acerto", rev, null, a.pecas, { total: a.vendido, comissao: a.comissao, aReceber: a.aReceber });
  }

  const api = { TIPOS, qtdNaMaleta, enviar, devolver, vender, emMaletas, totaisMaleta, acerto, fecharAcerto };
  root.SBMaleta = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
