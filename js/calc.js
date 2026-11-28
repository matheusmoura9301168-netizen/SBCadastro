/* =============================================================================
 * SBCadastro — Motor de cálculo (puro, sem DOM). Funciona no navegador e no Node.
 *
 * Fórmula:
 *   Custo (€)  = Valor (R$) ÷ Cotação
 *   Venda (€)  = Custo × (1 + Lucro + IVA) + Frete + Embalagem + IVA Alfândega + Equilíbrio
 *   Gastos (€) = Custo + IVA + Frete + Embalagem + IVA Alfândega   (o que a loja gastou com a peça)
 *   Sugestão (€) = o resultado da fórmula acima
 *   Venda (€)  = o preço de venda escrito no produto (preco_venda) ou, se estiver vazio, a sugestão
 *   Margem (€) = Venda − Gastos  (é sobre ela que se faz o acerto)
 * As percentagens são guardadas como fração (0.5 = 50%). O equilíbrio é um valor em €
 * que a loja soma ao preço final (ex.: arredondar 50 € para 52 €).
 * ========================================================================== */
(function (root) {
  "use strict";

  const PADROES = Object.freeze({
    cotacao: 6.0,          // 1 € = 6 R$
    equilibrio: 0,
    lucro: 0.50,
    iva: 0.85,
    custo_embalagem: 1.50,
    custo_transporte: 0.50,
    iva_alfandega: 0.0,
  });

  const CATEGORIAS_PADRAO = [
    "Brinco", "Pulseira", "Colar", "Pingente", "Conjunto",
    "Anel", "Tornozeleira", "Gargantilha", "Outro",
  ];

  function limparNumero(txt) {
    return String(txt).replace(/[€\s]/g, "").replace(/R\$/gi, "").replace(/%/g, "");
  }

  /** Converte "1.234,56", "1,5", "12.5", "€ 3" em número. */
  function parseNumero(valor, padrao = 0) {
    if (valor === null || valor === undefined) return padrao;
    if (typeof valor === "number") return Number.isFinite(valor) ? valor : padrao;
    let t = limparNumero(valor);
    if (!t) return padrao;
    if (t.includes(",") && t.includes(".")) {
      // o separador que aparece por último é o decimal
      if (t.lastIndexOf(",") > t.lastIndexOf(".")) t = t.replace(/\./g, "").replace(",", ".");
      else t = t.replace(/,/g, "");
    } else {
      t = t.replace(",", ".");
    }
    const n = Number(t);
    return Number.isFinite(n) ? n : padrao;
  }

  function parseInteiro(valor, padrao = 0) {
    const n = parseNumero(valor, NaN);
    return Number.isFinite(n) ? Math.trunc(n) : padrao;
  }

  /**
   * Avalia expressões estilo Excel com segurança (sem eval):
   * "= 30 + 15", "60/6", "(10+5)*2", "-3". Aceita vírgula decimal.
   * Devolve `padrao` se a expressão for inválida.
   */
  function avaliarExpressao(expr, padrao = 0) {
    if (expr === null || expr === undefined) return padrao;
    if (typeof expr === "number") return Number.isFinite(expr) ? expr : padrao;
    let t = String(expr).trim();
    if (t.startsWith("=")) t = t.slice(1);
    t = limparNumero(t);
    if (!t) return padrao;
    if (!/^[\d.,+\-*/()]+$/.test(t)) return padrao;
    // só números simples: usa o parser tolerante (aceita "1.234,56")
    if (/^[+-]?[\d.,]+$/.test(t)) return parseNumero(t, padrao);
    t = t.replace(/,/g, ".");

    let i = 0;
    const peek = () => t[i];
    function numero() {
      const ini = i;
      while (i < t.length && /[\d.]/.test(t[i])) i++;
      if (ini === i) throw new Error("número esperado");
      const n = Number(t.slice(ini, i));
      if (!Number.isFinite(n)) throw new Error("número inválido");
      return n;
    }
    function fator() {
      if (peek() === "+") { i++; return fator(); }
      if (peek() === "-") { i++; return -fator(); }
      if (peek() === "(") {
        i++;
        const v = soma();
        if (peek() !== ")") throw new Error(") esperado");
        i++;
        return v;
      }
      return numero();
    }
    function produto() {
      let v = fator();
      while (peek() === "*" || peek() === "/") {
        const op = t[i++];
        const d = fator();
        if (op === "/" && d === 0) throw new Error("divisão por zero");
        v = op === "*" ? v * d : v / d;
      }
      return v;
    }
    function soma() {
      let v = produto();
      while (peek() === "+" || peek() === "-") {
        const op = t[i++];
        const d = produto();
        v = op === "+" ? v + d : v - d;
      }
      return v;
    }
    try {
      const v = soma();
      if (i !== t.length) return padrao;
      return Number.isFinite(v) ? v : padrao;
    } catch (_) {
      return padrao;
    }
  }

  /**
   * Percentagem digitada pelo utilizador → fração.
   * Sempre em pontos percentuais: "50" = 50%, "50%" = 50%, "=30+20" = 50%, "12,5" = 12,5%.
   */
  function parsePercentagem(valor, padrao = 0) {
    if (valor === null || valor === undefined || String(valor).trim() === "") return padrao;
    const n = avaliarExpressao(valor, NaN);
    return Number.isFinite(n) ? n / 100 : padrao;
  }

  function arred(n, casas = 2) {
    const f = 10 ** casas;
    return Math.round((n + Number.EPSILON) * f) / f;
  }

  function calcularCusto(valorReal, cotacao) {
    const c = parseNumero(cotacao, PADROES.cotacao);
    return parseNumero(valorReal) / (c > 0 ? c : PADROES.cotacao);
  }

  /** Devolve todas as parcelas do preço (para o painel de composição). */
  function calcularPreco(p, cfg) {
    const cotacao = cfg && cfg.cotacao > 0 ? cfg.cotacao : PADROES.cotacao;
    const custo = calcularCusto(p.valor_real, cotacao);
    const lucro = custo * parseNumero(p.lucro);
    const iva = custo * parseNumero(p.iva);
    const frete = parseNumero(p.custo_transporte);
    const embalagem = parseNumero(p.custo_embalagem);
    const alfandega = parseNumero(p.iva_alfandega);
    const equilibrio = parseNumero(p.equilibrio);
    const sugestao = Math.max(0, custo + lucro + iva + frete + embalagem + alfandega + equilibrio);
    const manual = parseNumero(p.preco_venda);
    const precoManual = manual > 0;
    const venda = precoManual ? manual : sugestao;
    const gastos = custo + iva + frete + embalagem + alfandega;
    return { cotacao, custo, lucro, iva, frete, embalagem, alfandega, equilibrio, sugestao, precoManual, venda, gastos, margem: venda - gastos };
  }

  const fmtEuro = new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR" });
  const fmtReal = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const fmtNum = new Intl.NumberFormat("pt-PT", { maximumFractionDigits: 2 });

  function formatarEuro(n) { return fmtEuro.format(parseNumero(n)); }
  function formatarReal(n) { return fmtReal.format(parseNumero(n)); }
  function formatarPct(fracao) {
    const v = arred(parseNumero(fracao) * 100, 2);
    return fmtNum.format(v) + "%";
  }

  /** Normaliza um produto vindo de qualquer fonte (formulário, CSV, Drive). */
  function normalizarProduto(p, cfg) {
    const d = Object.assign({}, PADROES, cfg || {});
    return {
      id: String(p.id || ""),
      codigo: String(p.codigo ?? "").trim(),
      codigo_fabri: String(p.codigo_fabri ?? "").trim(),
      codigo_red: String(p.codigo_red ?? "").trim(),
      nome: String(p.nome ?? "").trim() || "Sem nome",
      tipo: String(p.tipo ?? "").trim() || "Outro",
      valor_real: arred(parseNumero(p.valor_real, 0), 4),
      equilibrio: arred(parseNumero(p.equilibrio, d.equilibrio), 4),
      preco_venda: Math.max(0, arred(parseNumero(p.preco_venda, 0), 2)),
      lucro: parseNumero(p.lucro, d.lucro),
      iva: parseNumero(p.iva, d.iva),
      custo_transporte: parseNumero(p.custo_transporte, d.custo_transporte),
      custo_embalagem: parseNumero(p.custo_embalagem, d.custo_embalagem),
      iva_alfandega: parseNumero(p.iva_alfandega, d.iva_alfandega),
      quantidade: parseInteiro(p.quantidade, 0),
      observacao: String(p.observacao ?? "").trim(),
      fotos: (Array.isArray(p.fotos) ? p.fotos : (p.foto ? [p.foto] : [])).map((x) => String(x).trim()).filter(Boolean).slice(0, 6),
      criadoEm: Number(p.criadoEm) || Date.now(),
      atualizadoEm: Number(p.atualizadoEm) || Date.now(),
      excluido: !!p.excluido,
      dispositivo: String(p.dispositivo || ""),
    };
  }

  const api = {
    PADROES, CATEGORIAS_PADRAO,
    parseNumero, parseInteiro, avaliarExpressao, parsePercentagem, arred,
    calcularCusto, calcularPreco, normalizarProduto,
    formatarEuro, formatarReal, formatarPct,
  };

  root.SBCalc = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
