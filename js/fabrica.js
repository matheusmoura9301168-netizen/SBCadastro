/* =============================================================================
 * SBCadastro — Catálogo das fábricas (lógica pura, testável no Node).
 *
 * O CSV de cada fábrica (ex.: Mari) tem uma linha por variação. Do CSV usamos só:
 *   produto_id, sku (= o nosso "Cód. fabr."), nome_produto, tipo, variacao, preco (R$), imagens.
 * As linhas do mesmo produto_id juntam-se num só produto, com a lista de variações.
 *
 * Fica no pacote do Drive (sbcadastro-dados.json), na chave `fabrica`:
 *   { origens: { Mari: { importadoEm, prefixo, n } },
 *     produtos: [{ id: "Mari:2311125", origem, pid, sku, nome, tipo, preco, precoMax?, variacoes: [{ nome, preco? }], imgs: [...], fora? }] }
 * As imagens guardam só o fim do link (o `prefixo` comum fica na origem), para o arquivo ficar leve.
 * As imagens continuam no site da fábrica (o site não deixa copiá-las para o Drive).
 * ========================================================================== */
(function (root) {
  "use strict";

  const COLUNAS = { pid: "produto_id", sku: "sku", nome: "nome_produto", tipo: "tipo", variacao: "variacao", preco: "preco", imagens: "imagens", principal: "imagem_principal" };
  const OBRIGATORIAS = ["produto_id", "sku", "nome_produto"];

  /** Lê CSV com ; ou , (aspas incluídas). Devolve linhas (arrays). */
  function linhasCsv(texto) {
    const t = String(texto || "").replace(/^﻿/, "");
    const fim = t.indexOf("\n");
    const prim = fim >= 0 ? t.slice(0, fim) : t;
    const sep = (prim.match(/;/g) || []).length >= (prim.match(/,/g) || []).length ? ";" : ",";
    const out = [];
    let linha = [], campo = "", aspas = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (aspas) {
        if (c === '"') { if (t[i + 1] === '"') { campo += '"'; i++; } else aspas = false; }
        else campo += c;
      } else if (c === '"') aspas = true;
      else if (c === sep) { linha.push(campo); campo = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && t[i + 1] === "\n") i++;
        linha.push(campo); campo = "";
        if (linha.some((x) => x !== "")) out.push(linha);
        linha = [];
      } else campo += c;
    }
    linha.push(campo);
    if (linha.some((x) => x !== "")) out.push(linha);
    return out;
  }

  const limpar = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  /** "5.53", "5,53", "1.234,50" → número com 2 casas (null se vazio). */
  function numero(s) {
    let x = String(s == null ? "" : s).replace(/\s/g, "");
    if (!x) return null;
    if (x.includes(",") && x.includes(".")) x = x.replace(/\./g, "").replace(",", ".");
    else x = x.replace(",", ".");
    const n = Number(x);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  }

  /** Parte comum dos links (até à última "/"), para guardar só o fim de cada um. */
  function prefixoComum(urls) {
    if (!urls.length) return "";
    let p = urls[0];
    for (const u of urls) { let i = 0; while (i < p.length && i < u.length && p[i] === u[i]) i++; p = p.slice(0, i); if (!p) break; }
    return p.slice(0, p.lastIndexOf("/") + 1);
  }

  /**
   * CSV da fábrica → { produtos, linhas, avisos }. `origem` = nome da fábrica (ex.: "Mari").
   * Lança erro se faltar uma coluna obrigatória.
   */
  function lerCsv(texto, origem) {
    const ls = linhasCsv(texto);
    if (ls.length < 2) throw new Error("O arquivo está vazio ou não é um CSV.");
    const cab = ls[0].map((c) => limpar(c).toLowerCase());
    const col = {};
    for (const [k, nome] of Object.entries(COLUNAS)) col[k] = cab.indexOf(nome);
    const falta = OBRIGATORIAS.filter((n) => cab.indexOf(n) < 0);
    if (falta.length) throw new Error("Faltam colunas no CSV: " + falta.join(", ") + ". Colunas encontradas: " + cab.join(", "));
    const v = (l, k) => (col[k] >= 0 ? limpar(l[col[k]]) : "");
    const porPid = new Map();
    let linhas = 0;
    for (const l of ls.slice(1)) {
      const pid = v(l, "pid"), sku = v(l, "sku");
      if (!pid && !sku) continue;
      linhas++;
      const chave = pid || "sku:" + sku;
      let p = porPid.get(chave);
      if (!p) {
        p = { id: origem + ":" + chave, origem, pid, sku, nome: v(l, "nome"), tipo: v(l, "tipo"), preco: null, variacoes: [], imgs: [] };
        porPid.set(chave, p);
      }
      if (!p.nome) p.nome = v(l, "nome");
      if (!p.tipo) p.tipo = v(l, "tipo");
      if (!p.sku) p.sku = sku;
      const preco = numero(v(l, "preco"));
      const nomeVar = v(l, "variacao");
      if (nomeVar && !p.variacoes.some((x) => x.nome === nomeVar)) p.variacoes.push({ nome: nomeVar, preco });
      if (preco !== null) { p.preco = p.preco === null ? preco : Math.min(p.preco, preco); p.precoMax = Math.max(p.precoMax || 0, preco); }
      const imgs = (v(l, "imagens") || v(l, "principal")).split(/\s*\|\s*/).map(limpar).filter((u) => /^https?:\/\//i.test(u));
      for (const u of imgs) if (!p.imgs.includes(u)) p.imgs.push(u);
    }
    const produtos = [...porPid.values()];
    for (const p of produtos) {
      if (p.precoMax === undefined || p.precoMax === p.preco) delete p.precoMax;
      // preço igual em todas as variações: não repete em cada uma
      if (p.variacoes.every((x) => x.preco === p.preco || x.preco === null)) p.variacoes = p.variacoes.map((x) => ({ nome: x.nome }));
    }
    // SKU repetido em produtos diferentes
    const porSku = new Map();
    for (const p of produtos) if (p.sku) porSku.set(p.sku, (porSku.get(p.sku) || 0) + 1);
    for (const p of produtos) if (porSku.get(p.sku) > 1) p.skuRepetido = true;
    const avisos = [];
    const rep = [...porSku.entries()].filter(([, n]) => n > 1).map(([s]) => s);
    if (rep.length) avisos.push(`${rep.length} SKU(s) repetido(s) em produtos diferentes: ${rep.slice(0, 5).join(", ")}${rep.length > 5 ? "…" : ""}`);
    const semNome = produtos.filter((p) => !p.nome).length;
    if (semNome) avisos.push(`${semNome} produto(s) sem nome`);
    const semPreco = produtos.filter((p) => p.preco === null).length;
    if (semPreco) avisos.push(`${semPreco} produto(s) sem preço`);
    const semImg = produtos.filter((p) => !p.imgs.length).length;
    if (semImg) avisos.push(`${semImg} produto(s) sem imagem`);
    return { produtos, linhas, avisos };
  }

  /** Encurta os links das imagens com o prefixo comum da origem. */
  function compactar(produtos) {
    const prefixo = prefixoComum(produtos.flatMap((p) => p.imgs));
    return { prefixo, produtos: produtos.map((p) => Object.assign({}, p, { imgs: p.imgs.map((u) => (prefixo && u.startsWith(prefixo) ? u.slice(prefixo.length) : u)) })) };
  }

  /** Link completo de uma imagem guardada. */
  function urlImagem(fab, p, img) {
    if (/^https?:\/\//i.test(img)) return img;
    const o = (fab && fab.origens && fab.origens[p.origem]) || {};
    return (o.prefixo || "") + img;
  }

  function vazio() { return { origens: {}, produtos: [] }; }

  /**
   * Junta uma importação ao catálogo: a origem importada é substituída; os produtos dela que
   * já não vêm no CSV ficam marcados `fora: true` (não se apagam). Devolve { fabrica, novos, atualizados, saiu }.
   */
  function importar(fab, origem, lidos, agora) {
    const base = fab && fab.produtos ? fab : vazio();
    const { prefixo, produtos } = compactar(lidos);
    const antigos = new Map(base.produtos.filter((p) => p.origem === origem).map((p) => [p.id, p]));
    const assin = (p, imgs) => JSON.stringify([p.sku, p.nome, p.tipo, p.preco, p.precoMax, p.variacoes, imgs]);
    let novos = 0, atualizados = 0;
    const chegaram = new Set();
    for (const p of produtos) {
      chegaram.add(p.id);
      const a = antigos.get(p.id);
      if (!a) novos++;
      else if (a.fora || assin(a, a.imgs.map((i) => urlImagem(base, a, i))) !== assin(p, p.imgs.map((i) => (/^https?:/i.test(i) ? i : prefixo + i)))) atualizados++;
    }
    const sairam = [...antigos.values()].filter((p) => !chegaram.has(p.id));
    // os que saíram guardam o link completo (o prefixo da origem pode mudar)
    const fora = sairam.map((p) => Object.assign({}, p, { fora: true, imgs: p.imgs.map((i) => urlImagem(base, p, i)) }));
    const outras = base.produtos.filter((p) => p.origem !== origem);
    const origens = Object.assign({}, base.origens, { [origem]: { importadoEm: agora || Date.now(), prefixo, n: produtos.length } });
    return { fabrica: { origens, produtos: outras.concat(produtos, fora) }, novos, atualizados, saiu: sairam.filter((p) => !p.fora).length };
  }

  /** Momento da importação mais recente (para saber que cópia é mais nova). */
  const versao = (fab) => Math.max(0, ...Object.values((fab && fab.origens) || {}).map((o) => Number(o.importadoEm) || 0));

  /** Sincronização entre PCs: vence o catálogo importado mais recentemente. */
  function fundir(local, remoto) {
    const vl = versao(local), vr = versao(remoto);
    if (!remoto || !Array.isArray(remoto.produtos)) return { fabrica: local || vazio(), mudouLocal: false, remotoDesatualizado: vl > 0 };
    if (vr > vl) return { fabrica: remoto, mudouLocal: true, remotoDesatualizado: false };
    return { fabrica: local || vazio(), mudouLocal: false, remotoDesatualizado: vl > vr };
  }

  /** Nome de ficheiro seguro para as imagens/fichas descarregadas. */
  const nomeArquivo = (s) => String(s || "produto").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "produto";

  const api = { lerCsv, linhasCsv, numero, prefixoComum, compactar, urlImagem, importar, fundir, versao, vazio, nomeArquivo };
  root.SBFabrica = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
