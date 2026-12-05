/* =============================================================================
 * SB Joias — App da revenda: formato dos arquivos partilhados (lógica pura, testável no Node).
 *
 * Para cada revendedor com Gmail, o app da loja guarda no Drive (SBCadastro/Revendedores):
 *   "SB Joias - Maleta - <nome>.json"   ← a loja escreve; a revendedora só lê
 *       peças da maleta (preço de venda, fotos), vendas aprovadas e o total da parte
 *       dela no período, histórico de acertos, respostas aos pedidos e o catálogo.
 *       NÃO leva custos, gastos nem lucro por peça.
 *   "SB Joias - Pedidos - <nome>.json"  ← a revendedora escreve; a loja lê e aprova
 *       vendas informadas, fotos enviadas e pedidos de reposição.
 * Cada arquivo tem um só escritor, por isso nunca há gravações a pisar umas nas outras.
 * As respostas da loja (aprovado/recusado) vão no arquivo da maleta, em `decisoes`.
 * ========================================================================== */
(function (root) {
  "use strict";

  const FORMATO = 1;
  const APP_MALETA = "SBJoias-maleta";
  const APP_PEDIDOS = "SBJoias-pedidos";
  const TIPOS = { venda: "Venda", foto: "Foto do produto", reposicao: "Reposição" };
  const DIA = 86400000;
  const MANTER_DIAS = 45;       // pedidos já respondidos ficam no arquivo da revendedora este tempo
  const MANTER_DECISOES = 120;  // respostas guardadas no revendedor (loja)
  const MAX_FOTOS_PEDIDO = 3;

  const arred2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

  function nomeArquivo(tipo, nomeRev) {
    const limpo = String(nomeRev || "Revendedor").replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim() || "Revendedor";
    return `SB Joias - ${tipo === "maleta" ? "Maleta" : "Pedidos"} - ${limpo}.json`;
  }

  /**
   * Conteúdo do arquivo da maleta. Recebe tudo já calculado pelo app da loja:
   *   rev, pedidosId, itens [{ pid, p, q, preco, fotos }], acerto (SBMaleta.acerto),
   *   acertos (movimentos "acerto" do revendedor), catalogo [{ p, preco, fotos }], agora.
   */
  function montarMaleta(o) {
    const rev = o.rev, a = o.acerto || { desde: 0, pecas: 0, vendido: 0, comissao: 0, aReceber: 0, vendas: [] };
    const cod = (p) => (p && (p.codigo || p.codigo_fabri || p.codigo_red)) || "";
    return {
      app: APP_MALETA, formato: FORMATO, geradoEm: o.agora || Date.now(),
      revendedor: { id: rev.id, nome: rev.nome },
      pedidosId: o.pedidosId || "",
      itens: (o.itens || []).filter((x) => x.p && !x.p.excluido && x.q > 0).map((x) => ({
        pid: x.pid, codigo: cod(x.p), nome: x.p.nome || "", tipo: x.p.tipo || "", preco: arred2(x.preco), qtd: x.q, fotos: (x.fotos || []).slice(0, 6),
      })),
      periodo: { desde: a.desde || 0, pecas: a.pecas || 0, vendido: arred2(a.vendido), parte: arred2(a.comissao), aEntregar: arred2(a.aReceber) },
      vendas: (a.vendas || []).slice().sort((x, y) => y.em - x.em).map((m) => ({
        id: m.id, em: m.em, pid: m.produtoId || "", nome: m.nome || "", codigo: m.codigo || "", qtd: m.qtd, total: arred2(m.total), pedidoId: m.pedidoId || "",
      })),
      acertos: (o.acertos || []).slice().sort((x, y) => y.em - x.em).slice(0, 36).map((m) => ({
        id: m.id, em: m.em, pecas: m.qtd || 0, vendido: arred2(m.total), parte: arred2(m.comissao), entregue: arred2(m.aReceber),
      })),
      decisoes: podarDecisoes(rev.decisoes, o.agora),
      catalogo: (o.catalogo || []).filter((x) => x.p && !x.p.excluido).map((x) => ({
        pid: x.p.id, codigo: cod(x.p), nome: x.p.nome || "", tipo: x.p.tipo || "", preco: arred2(x.preco),
        qtd: Math.max(0, Math.trunc(Number(x.p.quantidade) || 0)),   // estoque geral da loja
        foto: (x.fotos || [])[0] || "", fotos: (x.fotos || []).slice(0, 6),
      })),
    };
  }

  /** Para saber se mudou alguma coisa (ignora a data de geração). */
  function assinatura(doc) {
    return JSON.stringify(Object.assign({}, doc, { geradoEm: 0 }));
  }

  function pedidosVazio(rev) {
    return { app: APP_PEDIDOS, formato: FORMATO, revendedorId: rev.id, revendedor: rev.nome, atualizadoEm: 0, itens: [] };
  }

  /** Lê e valida um dos arquivos. `app` = APP_MALETA ou APP_PEDIDOS. */
  function lerDoc(texto, app) {
    let d;
    try { d = JSON.parse(texto); } catch (_) { throw new Error("O arquivo não é válido (não é JSON)."); }
    if (!d || d.app !== app) throw new Error(app === APP_MALETA ? "Esse não é o arquivo da maleta." : "Esse não é o arquivo de pedidos.");
    if (app === APP_PEDIDOS && !Array.isArray(d.itens)) d.itens = [];
    return d;
  }

  /** Junta duas listas de pedidos pelo id (fica a versão alterada mais recentemente). */
  function fundirPedidos(a, b) {
    const m = new Map();
    for (const it of [...(a || []), ...(b || [])]) {
      if (!it || !it.id) continue;
      const x = m.get(it.id);
      if (!x || (Number(it.atualizadoEm) || 0) > (Number(x.atualizadoEm) || 0)) m.set(it.id, it);
    }
    return [...m.values()].sort((x, y) => (y.criadoEm || 0) - (x.criadoEm || 0));
  }

  /**
   * Limpa o arquivo de pedidos: tira as fotos dos pedidos já respondidos (a loja já as
   * guardou) e apaga os respondidos há mais de 45 dias e os cancelados há mais de 7.
   */
  function podar(itens, decisoes, agora) {
    const t = agora || Date.now(), dec = decisoes || {};
    const out = [];
    for (const it of itens || []) {
      const d = dec[it.id];
      if (it.cancelado && t - (it.atualizadoEm || 0) > 7 * DIA) continue;
      if (d && t - Math.max(d.em || 0, it.criadoEm || 0) > MANTER_DIAS * DIA) continue;
      out.push(d && it.fotos && it.fotos.length ? Object.assign({}, it, { fotos: [], fotosRemovidas: it.fotos.length }) : it);
    }
    return out;
  }

  /** "aguardando" | "aprovado" | "recusado" | "cancelado" */
  function estado(it, decisoes) {
    if (it.cancelado) return "cancelado";
    const d = (decisoes || {})[it.id];
    return d ? d.estado : "aguardando";
  }

  const pendentes = (itens, decisoes) => (itens || []).filter((it) => estado(it, decisoes) === "aguardando");

  /** Peças de um produto já informadas como vendidas e ainda à espera de aprovação. */
  function pecasPendentes(itens, decisoes, pid) {
    return pendentes(itens, decisoes).filter((it) => it.tipo === "venda" && it.pid === pid).reduce((s, it) => s + (Number(it.qtd) || 0), 0);
  }

  /** Respostas antigas (guardadas no revendedor) que já não interessam. */
  function podarDecisoes(decisoes, agora) {
    const lim = (agora || Date.now()) - MANTER_DECISOES * DIA, out = {};
    for (const [id, d] of Object.entries(decisoes || {})) if (d && (d.em || 0) >= lim) out[id] = d;
    return out;
  }

  const api = { FORMATO, APP_MALETA, APP_PEDIDOS, TIPOS, MAX_FOTOS_PEDIDO, nomeArquivo, montarMaleta, assinatura, pedidosVazio, lerDoc,
    fundirPedidos, podar, estado, pendentes, pecasPendentes, podarDecisoes };
  root.SBPortal = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
