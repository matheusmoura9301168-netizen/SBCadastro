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

  const TIPOS = { envio: "Enviado", devolucao: "Devolvido", venda: "Vendido", acerto: "Acerto pago", conferencia: "Maleta conferida" };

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

  /**
   * Maleta → vendido (sai do inventário). `preco` = preço de venda unitário (€).
   * `gastos` = gastos da loja com 1 peça (€), guardados no momento da venda para o
   * acerto não mudar se depois a cotação ou o frete mudarem.
   */
  function vender(rev, produtoId, produto, qtd, preco, ctx, gastos) {
    qtd = inteiroPositivo(qtd);
    const tem = qtdNaMaleta(rev, produtoId);
    if (qtd > tem) throw new Error(`A maleta só tem ${tem} peça(s) deste produto.`);
    const p = Math.max(0, Number(preco) || 0);
    return {
      rev: comMaleta(rev, produtoId, tem - qtd),
      mov: movimento(ctx, "venda", rev, produto || { id: produtoId, nome: "Produto excluído" }, qtd,
        Object.assign({ preco: p, total: p * qtd }, Number.isFinite(Number(gastos)) && gastos !== null && gastos !== undefined ? { gastos: Math.max(0, Number(gastos)) } : {})),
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

  /** Gastos (€) de uma venda: os guardados na venda ou, nas antigas, os atuais do produto. */
  function gastosDaVenda(m, gastosDe) {
    const g = m.gastos !== undefined && m.gastos !== null && Number.isFinite(Number(m.gastos)) ? Number(m.gastos) : (gastosDe ? Number(gastosDe(m.produtoId)) || 0 : 0);
    return g * (Number(m.qtd) || 0);
  }

  /**
   * Conta de uma venda: lucro = vendido − gastos; o revendedor fica com a sua % do
   * lucro (nunca negativo); a loja recebe o resto. `pct` é fração (0,5 = 50%).
   */
  function contaVenda(m, pct, gastosDe) {
    const vendido = Number(m.total) || 0;
    const gastos = gastosDaVenda(m, gastosDe);
    const lucro = vendido - gastos;
    const parte = Math.max(0, lucro) * Math.max(0, Number(pct) || 0);
    return { vendido, gastos, lucro, parte, semLucro: lucro <= 0.005 };
  }

  /**
   * Vendas em aberto de um revendedor: as registadas depois do último acerto.
   * O acerto é feito sobre o LUCRO: a parte do revendedor = % dele × (vendido − gastos);
   * a loja recebe os gastos + o resto do lucro. `rev.comissao` é a % do lucro (fração).
   */
  function acerto(movs, rev, gastosDe) {
    const meus = movs.filter((m) => m.revendedorId === rev.id && !m.excluido);
    const ultimo = meus.filter((m) => m.tipo === "acerto").reduce((a, m) => Math.max(a, m.em), 0);
    const vendas = meus.filter((m) => m.tipo === "venda" && m.em > ultimo);
    let pecas = 0, vendido = 0, gastos = 0, lucro = 0, comissao = 0;
    const semLucro = [];
    for (const m of vendas) {
      const c = contaVenda(m, rev.comissao, gastosDe);
      pecas += Number(m.qtd) || 0; vendido += c.vendido; gastos += c.gastos; lucro += c.lucro; comissao += c.parte;
      if (c.semLucro) semLucro.push(m);
    }
    return { desde: ultimo, vendas, pecas, vendido, gastos, lucro, comissao, aReceber: vendido - comissao, semLucro };
  }

  /** Data do último acerto pago deste revendedor (0 se nunca houve). */
  function ultimoAcerto(movs, rev) {
    return movs.filter((m) => m.revendedorId === rev.id && m.tipo === "acerto" && !m.excluido).reduce((a, m) => Math.max(a, m.em), 0);
  }

  /** A venda ainda pode ser desfeita? (só as que não entraram num acerto pago) */
  function podeDesfazer(mov, movs, rev) {
    return !!mov && mov.tipo === "venda" && !mov.excluido && mov.revendedorId === rev.id && mov.em > ultimoAcerto(movs, rev);
  }

  /**
   * Desfaz uma venda marcada por engano: as peças voltam para a maleta e a venda
   * fica anulada (excluido = true, para os outros PCs também a anularem).
   */
  function desfazerVenda(rev, mov, movs, ctx) {
    if (!mov || mov.tipo !== "venda" || mov.excluido) throw new Error("Essa venda já não existe.");
    if (!podeDesfazer(mov, movs, rev)) throw new Error("Essa venda já entrou num acerto pago e não pode ser desfeita.");
    return {
      rev: comMaleta(rev, mov.produtoId, qtdNaMaleta(rev, mov.produtoId) + (Number(mov.qtd) || 0)),
      mov: Object.assign({}, mov, { excluido: true, desfeitoEm: ctx.agora, atualizadoEm: ctx.agora, dispositivo: ctx.dispositivo || "" }),
    };
  }

  function fecharAcerto(rev, a, ctx) {
    return movimento(ctx, "acerto", rev, null, a.pecas, { total: a.vendido, gastos: a.gastos, lucro: a.lucro, comissao: a.comissao, aReceber: a.aReceber });
  }

  /* ---------------- relatórios ---------------- */

  /** Vendas registadas em [de, ate). `de`/`ate` em ms; null = sem limite. */
  function vendasNoPeriodo(movs, de, ate) {
    return movs.filter((m) => m.tipo === "venda" && !m.excluido && (de == null || m.em >= de) && (ate == null || m.em < ate));
  }

  /**
   * Resumo das vendas: total, peças, gastos, lucro, parte dos revendedores (% atual de
   * cada um sobre o lucro), por revendedor e por produto (do maior para o menor).
   */
  function resumoVendas(vendas, revPorId, gastosDe) {
    const porRev = new Map(), porProd = new Map();
    let total = 0, pecas = 0, comissao = 0, gastos = 0, lucro = 0, semLucro = 0;
    for (const m of vendas) {
      const q = Number(m.qtd) || 0;
      const r = revPorId(m.revendedorId);
      const c = contaVenda(m, r && r.comissao, gastosDe);
      total += c.vendido; pecas += q; comissao += c.parte; gastos += c.gastos; lucro += c.lucro;
      if (c.semLucro) semLucro += q;
      const a = porRev.get(m.revendedorId) || { revendedorId: m.revendedorId, nome: r ? r.nome : "Revendedor excluído", total: 0, pecas: 0, comissao: 0, lucro: 0 };
      a.total += c.vendido; a.pecas += q; a.comissao += c.parte; a.lucro += c.lucro; porRev.set(m.revendedorId, a);
      const chave = m.produtoId || m.nome;
      const b = porProd.get(chave) || { produtoId: m.produtoId, nome: m.nome, codigo: m.codigo || "", total: 0, pecas: 0 };
      b.total += c.vendido; b.pecas += q; porProd.set(chave, b);
    }
    return {
      total, pecas, gastos, lucro, comissao, aReceber: total - comissao, semLucro, n: vendas.length,
      porRevendedor: [...porRev.values()].sort((x, y) => y.total - x.total),
      porProduto: [...porProd.values()].sort((x, y) => y.pecas - x.pecas || y.total - x.total),
    };
  }

  /**
   * Desde quando cada peça está na maleta. As saídas (venda/devolução) tiram
   * primeiro as peças mais antigas. O resultado bate com rev.maleta: se faltar
   * histórico (dados antigos), as peças sem envio registado ficam com desde = null.
   * Devolve [{ revendedorId, produtoId, qtd, desde }].
   */
  function pecasNasMaletas(movs, revendedores) {
    const filas = new Map(); // "rev|prod" → [{ qtd, em }]
    const ordem = movs.filter((m) => !m.excluido && m.produtoId && (m.tipo === "envio" || m.tipo === "venda" || m.tipo === "devolucao"))
      .sort((a, b) => a.em - b.em);
    for (const m of ordem) {
      const k = m.revendedorId + "|" + m.produtoId;
      const fila = filas.get(k) || [];
      if (m.tipo === "envio") fila.push({ qtd: Number(m.qtd) || 0, em: m.em });
      else {
        let tirar = Number(m.qtd) || 0;
        while (tirar > 0 && fila.length) {
          const t = Math.min(tirar, fila[0].qtd);
          fila[0].qtd -= t; tirar -= t;
          if (!fila[0].qtd) fila.shift();
        }
      }
      filas.set(k, fila);
    }
    const out = [];
    for (const r of revendedores) {
      if (r.excluido) continue;
      for (const [pid, q] of Object.entries(r.maleta || {})) {
        let falta = Math.max(0, Number(q) || 0);
        if (!falta) continue;
        const fila = (filas.get(r.id + "|" + pid) || []).slice();
        // usa as entradas mais recentes que cabem na quantidade atual
        const usadas = [];
        for (let i = fila.length - 1; i >= 0 && falta > 0; i--) {
          const t = Math.min(falta, fila[i].qtd);
          usadas.unshift({ qtd: t, em: fila[i].em }); falta -= t;
        }
        if (falta > 0) out.push({ revendedorId: r.id, produtoId: pid, qtd: falta, desde: null });
        for (const u of usadas) out.push({ revendedorId: r.id, produtoId: pid, qtd: u.qtd, desde: u.em });
      }
    }
    return out;
  }

  const api = { TIPOS, qtdNaMaleta, enviar, devolver, vender, emMaletas, totaisMaleta, acerto, contaVenda, fecharAcerto, ultimoAcerto, podeDesfazer, desfazerVenda,
    vendasNoPeriodo, resumoVendas, pecasNasMaletas };
  root.SBMaleta = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
