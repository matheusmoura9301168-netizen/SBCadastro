/* =============================================================================
 * SBCadastro — Importação / exportação CSV (puro, sem DOM).
 * - Deteta ";" "," ou TAB e respeita aspas.
 * - Lê o CSV antigo do sistema Python (percentagens em fração: 0.5)
 *   e o CSV novo do SBCadastro (colunas *_pct em pontos percentuais: 50).
 * ========================================================================== */
(function (root) {
  "use strict";
  const C = root.SBCalc || (typeof require !== "undefined" ? require("./calc.js") : null);

  function detetarDelimitador(texto) {
    const linha = texto.split(/\r?\n/, 1)[0] || "";
    const conta = { ";": 0, ",": 0, "\t": 0 };
    let aspas = false;
    for (const ch of linha) {
      if (ch === '"') aspas = !aspas;
      else if (!aspas && ch in conta) conta[ch]++;
    }
    return Object.keys(conta).sort((a, b) => conta[b] - conta[a])[0];
  }

  /** Devolve uma matriz de linhas (cada linha = array de células). */
  function parseCSV(texto, delim) {
    texto = String(texto).replace(/^﻿/, "");
    delim = delim || detetarDelimitador(texto);
    const linhas = [];
    let linha = [], cel = "", aspas = false;
    for (let i = 0; i < texto.length; i++) {
      const ch = texto[i];
      if (aspas) {
        if (ch === '"') {
          if (texto[i + 1] === '"') { cel += '"'; i++; } else aspas = false;
        } else cel += ch;
      } else if (ch === '"' && cel === "") aspas = true;   // aspas só abrem no início da célula
      else if (ch === delim) { linha.push(cel); cel = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && texto[i + 1] === "\n") i++;
        linha.push(cel); cel = "";
        if (linha.some((c) => c.trim() !== "")) linhas.push(linha);
        linha = [];
      } else cel += ch;
    }
    linha.push(cel);
    if (linha.some((c) => c.trim() !== "")) linhas.push(linha);
    return linhas;
  }

  const SEM_ACENTO = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase().trim().replace(/[\s.()€$]+/g, "_").replace(/_+$/g, "");

  // campo -> aliases aceites no cabeçalho (sem acento, minúsculas)
  const ALIASES = {
    id: ["id"],
    codigo: ["codigo", "cod", "cod_interno", "codigo_interno"],
    codigo_fabri: ["codigo_fabri", "cod_fabri", "cod_fabr", "fabricante", "codigo_fabricante"],
    codigo_red: ["codigo_red", "cod_red", "red"],
    nome: ["nome", "produto", "descricao", "nome_do_produto"],
    tipo: ["tipo", "categoria"],
    valor_real: ["valor_real", "real", "valor_r", "valor_ref", "valor"],
    equilibrio: ["equilibrio", "equilibrio_eur", "ajuste", "ajuste_eur"],
    preco_venda: ["preco_venda", "preco_venda_eur", "preco_final"],
    lucro: ["lucro", "lucro_pct", "lucro_%", "margem"],
    iva: ["iva", "iva_pct", "iva_%"],
    custo_transporte: ["custo_transporte", "transporte", "frete", "frete_eur"],
    custo_embalagem: ["custo_embalagem", "embalagem", "emb", "embalagem_eur"],
    iva_alfandega: ["iva_alfandega", "alfandega", "alfandega_eur"],
    quantidade: ["quantidade", "qtd", "stock", "estoque"],
    observacao: ["observacao", "observacoes", "obs"],
  };
  const PCT = ["lucro", "iva"];

  /**
   * Converte o texto CSV em produtos normalizados (sem id novo).
   * Devolve { produtos, formatoAntigo, ignoradas }.
   */
  function importar(texto, cfg) {
    const linhas = parseCSV(texto);
    if (!linhas.length) return { produtos: [], formatoAntigo: false, ignoradas: 0 };
    const cab = linhas[0].map(SEM_ACENTO);
    const idx = {};
    for (const [campo, nomes] of Object.entries(ALIASES)) {
      const i = cab.findIndex((h) => nomes.includes(h));
      if (i >= 0) idx[campo] = i;
    }
    // CSV antigo (Python): tem valor_uni/valor_venda e percentagens em fração
    const formatoAntigo = cab.includes("valor_uni") && cab.includes("valor_venda");
    const pctEmPontos = {};
    for (const campo of PCT) {
      const h = idx[campo] !== undefined ? cab[idx[campo]] : "";
      pctEmPontos[campo] = !formatoAntigo || h.endsWith("_pct") || h.endsWith("_%");
    }

    const produtos = [];
    let ignoradas = 0;
    const agora = Date.now();
    for (let r = 1; r < linhas.length; r++) {
      const L = linhas[r];
      const v = (campo) => (idx[campo] !== undefined ? (L[idx[campo]] ?? "").trim() : undefined);
      const nome = v("nome");
      if (!nome) { ignoradas++; continue; }
      const bruto = {};
      for (const campo of Object.keys(ALIASES)) {
        const val = v(campo);
        if (val === undefined || val === "") continue;
        if (PCT.includes(campo)) {
          bruto[campo] = pctEmPontos[campo] ? C.parsePercentagem(val) : C.parseNumero(val);
        } else bruto[campo] = val;
      }
      // ids numéricos do sistema antigo não servem — descartar
      if (formatoAntigo || !/^[a-z0-9]{8,}$/i.test(bruto.id || "")) delete bruto.id;
      bruto.criadoEm = agora + r; // preserva a ordem do ficheiro
      bruto.atualizadoEm = agora;
      produtos.push(C.normalizarProduto(bruto, cfg));
    }
    return { produtos, formatoAntigo, ignoradas };
  }

  function celula(v, delim) {
    const s = v === null || v === undefined ? "" : String(v);
    return /["\r\n]/.test(s) || s.includes(delim) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  const num = (n, casas = 2) => C.arred(Number(n) || 0, casas).toString().replace(".", ",");

  /** Gera CSV (";" + vírgula decimal: abre direto no Excel em PT/BR). */
  function exportar(produtos, cfg) {
    const d = ";";
    const cab = ["id", "codigo", "codigo_fabri", "codigo_red", "nome", "tipo", "valor_real",
      "ajuste_eur", "lucro_pct", "iva_pct", "frete_eur", "embalagem_eur", "alfandega_eur",
      "quantidade", "custo_eur", "sugestao_eur", "preco_venda_eur", "observacao"];
    const out = [cab.join(d)];
    for (const p of produtos) {
      const c = C.calcularPreco(p, cfg);
      out.push([
        p.id, p.codigo, p.codigo_fabri, p.codigo_red, p.nome, p.tipo, num(p.valor_real),
        num(p.equilibrio, 4), num(p.lucro * 100, 4), num(p.iva * 100, 4),
        num(p.custo_transporte, 4), num(p.custo_embalagem), num(p.iva_alfandega),
        p.quantidade, num(c.custo), num(c.sugestao), p.preco_venda > 0 ? num(p.preco_venda) : "", p.observacao,
      ].map((x) => celula(x, d)).join(d));
    }
    return "﻿" + out.join("\r\n");
  }

  const api = { detetarDelimitador, parseCSV, importar, exportar };
  root.SBCSV = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
