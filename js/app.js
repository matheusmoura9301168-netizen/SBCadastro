/* =============================================================================
 * SBCadastro — Aplicação (estado, tabela, ações, painel, configurações, sync).
 * ========================================================================== */
(function () {
  "use strict";
  const C = window.SBCalc, CSV = window.SBCSV, SC = window.SBSyncCore, DB = window.SBDB, Drive = window.SBDrive, M = window.SBMaleta, P = window.SBPortal;
  const VERSAO = "2.19.1";

  /* ========================================================================
   * UTILITÁRIOS
   * ===================================================================== */
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ico = (n) => `<svg><use href="#i-${n}"/></svg>`;
  const agora = () => Date.now();
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const semAcento = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const colator = new Intl.Collator("pt", { sensitivity: "base", numeric: true });
  const fmtInt = new Intl.NumberFormat("pt-PT");
  const numEdicao = (n, casas = 4) => String(C.arred(Number(n) || 0, casas)).replace(".", ",");
  const hora = (t) => new Date(t).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" });
  const dataHora = (t) => new Date(t).toLocaleString("pt-PT", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  function novoId() {
    const a = new Uint8Array(8); crypto.getRandomValues(a);
    return agora().toString(36) + [...a].map((b) => b.toString(36).padStart(2, "0")).join("").slice(0, 10);
  }
  function quando(t) {
    if (!t) return "nunca";
    const s = Math.round((agora() - t) / 1000);
    if (s < 45) return "agora mesmo";
    if (s < 3600) return `há ${Math.round(s / 60)} min`;
    if (s < 86400) return `às ${hora(t)}`;
    return dataHora(t);
  }

  /* ========================================================================
   * ESTADO
   * ===================================================================== */
  const PREFS_PADRAO = { tema: "escuro", modoLeve: false, colunas: {}, intervalo: 3, clientId: "", nomeDispositivo: "", ordem: null };
  const E = {
    fabrica: { origens: {}, produtos: [] }, // catálogo das fábricas (js/fabrica.js)
    fabIdx: new Map(),
    fab: { busca: "", origem: "", tipo: "", ordem: "nome", fora: false, limite: 120 }, // filtros da área Fábrica
    fabSku: new Map(),       // SKU (maiúsculas) → produtos da fábrica
    fabPonte: null,
    produtos: new Map(),     // id → produto (inclui lápides "excluido")
    calc: new Map(),         // id → resultado de calcularPreco
    busca: new Map(),        // id → texto normalizado para pesquisa
    codigos: new Map(),      // cód. interno → ids dos produtos que o usam (para achar repetidos)
    visiveis: [],            // lista filtrada/ordenada que está na grade
    revendedores: new Map(), // id → revendedor (inclui lápides); revendedor.maleta = { produtoId: qtd }
    movimentos: new Map(),   // id → movimento (envio, devolução, venda, acerto) — imutáveis
    emMaletas: new Map(),    // produtoId → peças somadas em todas as maletas
    revSel: null,            // revendedor aberto no ecrã Revendedores
    revBusca: "",
    config: null,            // partilhada entre PCs (vai para o Drive)
    prefs: null,             // só deste PC
    dispositivo: "",
    historico: [],
    vista: "produtos",
    gavetaId: null,
    malBusca: { rev: null, txt: "" }, // filtro dos itens da maleta aberta
    relPeriodo: "mes",       // período do relatório de vendas no Painel
    relParadas: 30,          // dias para uma peça contar como parada na maleta
    hv: { aba: "produtos", modo: "mes", mes: "", fech: "aberto", de: "", ate: "", rev: "", estado: "", origem: "", busca: "", tipo: "", mostrar: "", ordem: "vendidas", buscaP: "" }, // filtros do histórico de vendas
    pedidos: new Map(),      // revendedorId → { doc, mod }: pedidos enviados pelo app da revenda
  };

  // tabela de referência de materiais (número → material); editável nas Configurações
  const MATERIAIS_PADRAO = [
    { n: 1, nome: "Ouro" }, { n: 3, nome: "Ródio" }, { n: 4, nome: "Aço" }, { n: 5, nome: "Ródio negro" }, { n: 6, nome: "Prata" },
  ];
  const listaMateriais = () => (Array.isArray(E.config.materiais) ? E.config.materiais : MATERIAIS_PADRAO).slice().sort((a, b) => a.n - b.n);

  function configPadrao() {
    return Object.assign({}, C.PADROES, { categorias: C.CATEGORIAS_PADRAO.slice(), materiais: MATERIAIS_PADRAO.map((m) => Object.assign({}, m)), proximoCodigo: 0, atualizadoEm: 0, dispositivo: "" });
  }

  function salvarPrefs() { localStorage.setItem("sbcadastro.prefs", JSON.stringify(E.prefs)); }

  async function salvarConfig(mudancas) {
    E.config = Object.assign({}, E.config, mudancas, { atualizadoEm: agora(), dispositivo: E.dispositivo });
    await DB.gravarMeta("config", E.config);
    Sync.marcarSujo();
  }

  function vivos() {
    const out = [];
    for (const p of E.produtos.values()) if (!p.excluido) out.push(p);
    return out;
  }

  function indexar(p) {
    E.calc.set(p.id, C.calcularPreco(p, E.config));
    E.busca.set(p.id, semAcento([p.nome, p.codigo, p.codigo_fabri, p.codigo_red, p.observacao, p.tipo].join(" ")));
  }
  function reindexarTudo() { E.calc.clear(); E.busca.clear(); for (const p of E.produtos.values()) if (!p.excluido) indexar(p); contarCodigos(); }

  /* ---------- códigos internos: repetidos e próximo livre ---------- */
  const chaveCodigo = (c) => String(c ?? "").trim().toLowerCase();
  function contarCodigos() {
    E.codigos.clear();
    for (const p of E.produtos.values()) {
      if (p.excluido) continue;
      const k = chaveCodigo(p.codigo);
      if (!k) continue;
      const l = E.codigos.get(k);
      if (l) l.push(p.id); else E.codigos.set(k, [p.id]);
    }
  }
  /** Outros produtos (vivos) com o mesmo código interno. */
  function mesmoCodigo(p) {
    const l = E.codigos.get(chaveCodigo(p.codigo));
    return l && l.length > 1 ? l.filter((id) => id !== p.id).map((id) => E.produtos.get(id)).filter(Boolean) : [];
  }
  const codigoRepetido = (p) => { const l = E.codigos.get(chaveCodigo(p.codigo)); return !!(l && l.length > 1); };
  /** Maior código interno só com números (para sugerir o próximo). */
  function maiorCodigo() {
    let max = 0;
    for (const k of E.codigos.keys()) if (/^\d{1,9}$/.test(k)) max = Math.max(max, Number(k));
    return max;
  }
  /** Próximo código livre: a partir do definido em Configurações (ou do maior + 1), saltando os já usados. */
  function proximoCodigo(apartir) {
    let n = Math.trunc(Number(apartir) || Number(E.config.proximoCodigo) || 0);
    if (!(n > 0)) n = maiorCodigo() + 1;
    while (E.codigos.has(String(n))) n++;
    return n;
  }
  /** Reserva `qtd` códigos seguidos e guarda o seguinte na config partilhada. */
  function reservarCodigos(qtd) {
    const out = [];
    let n = proximoCodigo();
    for (let k = 0; k < qtd; k++) { out.push(String(n)); n = n + 1; while (E.codigos.has(String(n))) n++; }
    salvarConfig({ proximoCodigo: n });
    return out;
  }

  const revVivos = () => [...E.revendedores.values()].filter((r) => !r.excluido);
  const precoDe = (id) => (E.calc.get(id) || {}).venda || 0;
  /** Gastos da loja com 1 peça (custo + IVA + frete + embalagem + alfândega). */
  const gastosDe = (id) => (E.calc.get(id) || {}).gastos || 0;
  /** Produto sem lucro: o preço de venda não passa dos gastos. */
  const semLucro = (p) => { const c = E.calc.get(p.id); return !!c && c.margem <= 0.005; };
  function recalcularMaletas() { E.emMaletas = M.emMaletas(E.revendedores.values()); }
  /** "Ana: 2 · Bia: 1" — quem tem este produto na maleta. */
  function quemTem(produtoId) {
    return revVivos().filter((r) => M.qtdNaMaleta(r, produtoId))
      .map((r) => `${r.nome}: ${M.qtdNaMaleta(r, produtoId)}`).join(" · ");
  }

  /** Grava revendedores ou movimentos (no PC e marca para enviar ao Drive). */
  async function gravarColecao(nome, lista) {
    if (!lista.length) return;
    const t = agora(), mapa = E[nome];
    for (const r of lista) {
      const ant = mapa.get(r.id);
      r.atualizadoEm = Math.max(t, ant ? (Number(ant.atualizadoEm) || 0) + 1 : 0);
      r.dispositivo = E.dispositivo;
      mapa.set(r.id, r);
    }
    if (nome === "revendedores") recalcularMaletas();
    try { await DB.gravar(nome, lista); }
    catch (err) { toast("Falha ao gravar no PC: " + err.message, "erro"); }
    Sync.marcarSujo();
  }

  /* ========================================================================
   * TOASTS E JANELAS
   * ===================================================================== */
  function toast(msg, tipo = "", acao) {
    const t = document.createElement("div");
    t.className = "toast " + tipo;
    t.innerHTML = ico(tipo === "erro" ? "alerta" : tipo === "ok" ? "check" : "diamante") + `<span>${esc(msg)}</span>`;
    if (acao) {
      const b = document.createElement("button");
      b.textContent = acao.texto;
      b.onclick = () => { acao.fn(); fechar(); };
      t.appendChild(b);
    }
    $("#toasts").appendChild(t);
    const fechar = () => { t.classList.add("sai"); setTimeout(() => t.remove(), 220); };
    setTimeout(fechar, acao ? 6000 : tipo === "erro" ? 6000 : 2800);
  }

  /* ---------- botão "voltar" do telemóvel ----------
   * No Android (e no gesto de voltar do iPhone) fecha a janela, a ficha do produto
   * ou a maleta aberta, em vez de sair do app. Cada coisa aberta = 1 entrada no histórico. */
  const ehToque = window.matchMedia("(max-width: 720px), (pointer: coarse)");
  const Voltar = {
    pilha: [], temEntrada: false, ignorar: 0, t: 0,
    abrir(nome, fechar) {
      if (!ehToque.matches) return;
      if (!this.pilha.some((x) => x.nome === nome)) this.pilha.push({ nome, fechar });
      if (!this.temEntrada) { history.pushState({ sbVoltar: 1 }, ""); this.temEntrada = true; }
    },
    /** Fechado por um botão do app. Se não ficar nada aberto, tira a entrada do histórico
     *  (com um pequeno atraso: muitas vezes outra janela abre logo a seguir). */
    fechou(nome) {
      const i = this.pilha.findIndex((x) => x.nome === nome);
      if (i < 0) return;
      this.pilha.splice(i, 1);
      clearTimeout(this.t);
      this.t = setTimeout(() => {
        if (!this.pilha.length && this.temEntrada) { this.temEntrada = false; this.ignorar++; history.back(); }
      }, 350);
    },
  };
  window.addEventListener("popstate", () => {
    if (Voltar.ignorar) { Voltar.ignorar--; return; }
    Voltar.temEntrada = false;
    const t = Voltar.pilha.pop();
    if (t) t.fechar();
    if (Voltar.pilha.length) { history.pushState({ sbVoltar: 1 }, ""); Voltar.temEntrada = true; }
  });
  /** Tira a dica de atalho de teclado ("(Ctrl+F)") dos campos no telemóvel. */
  const dicaTecla = (txt) => (ehToque.matches ? txt.replace(/\s*\((?:Ctrl|Enter)[^)]*\)/g, "") : txt);

  let modalAberto = null;
  /** corpoHtml deve ser montado com esc() em qualquer valor dinâmico. */
  function abrirModal({ titulo, icone = "diamante", perigo = false, corpoHtml, botoes = [], largo = false, aoAbrir }) {
    fecharModal({ trocar: true });
    const fundo = $("#modal-fundo");
    fundo.innerHTML = `
      <div class="modal vidro forte${largo ? " largo" : ""}" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
        <div class="modal-topo"><span class="ico${perigo ? " perigo" : ""}">${ico(icone)}</span><h2>${esc(titulo)}</h2>
          <button class="btn-ico" data-fechar title="Fechar (Esc)">${ico("x")}</button></div>
        <div class="modal-corpo">${corpoHtml}</div>
        <div class="modal-rodape"></div>
      </div>`;
    const el = $(".modal", fundo);
    const rodape = $(".modal-rodape", el);
    for (const b of botoes) {
      const btn = document.createElement("button");
      btn.className = "btn " + (b.classe || "");
      btn.textContent = b.texto;
      btn.onclick = async () => {
        if (!b.acao) return fecharModal();
        btn.disabled = true;
        try { const r = await b.acao(el); if (r !== false) fecharModal(); }
        catch (err) { toast(err.message || String(err), "erro"); }
        finally { btn.disabled = false; }
      };
      rodape.appendChild(btn);
    }
    $("[data-fechar]", el).onclick = fecharModal;
    fundo.onmousedown = (e) => { if (e.target === fundo) fecharModal(); };
    fundo.hidden = false;
    modalAberto = el;
    Voltar.abrir("modal", () => fecharModal({ deVoltar: true }));
    if (aoAbrir) aoAbrir(el);
    // no telemóvel não abre o teclado sozinho (tapava metade da janela), exceto em pesquisas
    const primeiro = $("input:not([type=checkbox]):not([type=radio]), select, textarea", el);
    if (primeiro && (!ehToque.matches || primeiro.type === "search")) primeiro.focus();
    else ($(".btn.ouro", el) || el).focus({ preventScroll: true });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.tagName === "INPUT") {
        const principal = $(".modal-rodape .btn.ouro, .modal-rodape .btn.perigo", el);
        if (principal) { e.preventDefault(); principal.click(); }
      }
    });
    return el;
  }
  function fecharModal(op) {
    const fundo = $("#modal-fundo");
    if (!fundo || fundo.hidden) return;
    fundo.hidden = true; fundo.innerHTML = ""; modalAberto = null;
    if (!(op && (op.trocar || op.deVoltar))) Voltar.fechou("modal");
    if (E.vista === "produtos") grade.focar();
  }
  function confirmar({ titulo, texto, botao = "Confirmar", perigo = false, icone }) {
    return new Promise((res) => {
      abrirModal({
        titulo, perigo, icone: icone || (perigo ? "alerta" : "diamante"), corpoHtml: `<p>${texto}</p>`,
        botoes: [
          { texto: "Cancelar", classe: "fantasma", acao: () => { res(false); } },
          { texto: botao, classe: perigo ? "perigo" : "ouro", acao: () => { res(true); } },
        ],
      });
      const f = $("#modal-fundo");
      const obs = new MutationObserver(() => { if (f.hidden) { obs.disconnect(); res(false); } });
      obs.observe(f, { attributes: true, attributeFilter: ["hidden"] });
    });
  }

  function baixarArquivo(nome, conteudo, tipo) {
    const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
    const a = Object.assign(document.createElement("a"), { href: url, download: nome });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  /** Vários ficheiros de uma vez (ex.: fotos). Devolve [] se cancelar. */
  function escolherArquivos(accept) {
    return new Promise((res) => {
      const inp = $("#arquivo");
      inp.value = ""; inp.accept = accept; inp.multiple = true;
      inp.onchange = () => { const l = [...inp.files]; inp.multiple = false; res(l); };
      inp.click();
    });
  }

  function escolherArquivo(accept) {
    return new Promise((res) => {
      const inp = $("#arquivo");
      inp.value = ""; inp.accept = accept; inp.multiple = false;
      inp.onchange = () => res(inp.files[0] || null);
      inp.click();
    });
  }

  async function lerTexto(file) {
    const ler = (enc) => new Promise((ok, erro) => {
      const fr = new FileReader();
      fr.onload = () => ok(fr.result); fr.onerror = () => erro(fr.error);
      fr.readAsText(file, enc);
    });
    const t = await ler("utf-8");
    return (t.match(/�/g) || []).length > 2 ? ler("windows-1252") : t;
  }

  /* ========================================================================
   * COLUNAS DA TABELA
   * ===================================================================== */
  const COLUNAS = [
    { chave: "_n", titulo: "#", larg: 66, alin: "c", editavel: false, ordenavel: false, fixa: true },
    { chave: "codigo_fabri", titulo: "Cód. fabr.", larg: 112, alin: "c", editavel: true, tipo: "texto" },
    { chave: "codigo_red", titulo: "Código RED", larg: 110, alin: "c", editavel: true, tipo: "texto" },
    { chave: "codigo", titulo: "Cód. interno", larg: 112, alin: "c", editavel: true, tipo: "texto" },
    { chave: "nome", titulo: "Nome do produto", larg: 270, alin: "", editavel: true, tipo: "texto", fixa: true },
    { chave: "quantidade", titulo: "Estoque geral", larg: 112, alin: "c", editavel: true, tipo: "int", dica: "Peças no estoque geral (fora das maletas)" },
    { chave: "preco_venda", titulo: "Preço venda (€)", destaque: true, larg: 132, alin: "d", editavel: true, tipo: "euro", dica: "O preço que vai cobrar. Vazio = usa o preço sugestão" },
    { chave: "sugestao", titulo: "Preço sugestão (€)", destaque: false, larg: 142, alin: "d", editavel: false, calc: true, dica: "Pela fórmula: custo × (1 + lucro + IVA) + frete + embalagem + alfândega + ajuste" },
    { chave: "custo", titulo: "Custo (€)", larg: 104, alin: "d", editavel: false, calc: true, dica: "Valor (R$) ÷ cotação" },
    { chave: "valor_real", titulo: "Valor (R$)", larg: 112, alin: "d", editavel: true, tipo: "real" },
    { chave: "lucro", titulo: "Lucro", larg: 86, alin: "c", editavel: true, tipo: "pct" },
    { chave: "equilibrio", titulo: "Ajuste (€)", larg: 116, alin: "d", editavel: true, tipo: "euro", dica: "Valor em € somado ao preço final, fora o lucro (ex.: 50 € → 52 €)" },
    { chave: "tipo", titulo: "Categoria", larg: 132, alin: "c", editavel: true, tipo: "opcao", opcoes: () => E.config.categorias },
    { chave: "iva", titulo: "IVA", larg: 80, alin: "c", editavel: true, tipo: "pct" },
    { chave: "custo_transporte", titulo: "Frete (€)", larg: 98, alin: "d", editavel: true, tipo: "euro" },
    { chave: "custo_embalagem", titulo: "Emb. (€)", larg: 92, alin: "d", editavel: true, tipo: "euro" },
    { chave: "iva_alfandega", titulo: "Alfândega (€)", larg: 118, alin: "d", editavel: true, tipo: "euro", oculta: true },
    { chave: "maletas", titulo: "Em maletas", larg: 104, alin: "c", editavel: false, calc: true, dica: "Peças nas maletas dos revendedores" },
    { chave: "margem", titulo: "Lucro (€)", larg: 104, alin: "d", editavel: false, calc: true, oculta: true, dica: "Preço de venda − gastos (é sobre este valor que se faz o acerto com o revendedor)" },
    { chave: "total", titulo: "Total (€)", larg: 116, alin: "d", editavel: false, calc: true, oculta: true, dica: "Preço de venda × estoque" },
    { chave: "observacao", titulo: "Observações", larg: 240, alin: "", editavel: true, tipo: "texto" },
  ];
  const colunaVisivel = (c) => c.fixa || (E.prefs.colunas[c.chave] ?? !c.oculta);
  const colunasVisiveis = () => COLUNAS.filter(colunaVisivel);

  function valorCalc(p, chave) {
    const c = E.calc.get(p.id);
    if (!c) return 0;
    if (chave === "custo") return c.custo;
    if (chave === "venda" || chave === "preco_venda") return c.venda;
    if (chave === "sugestao") return c.sugestao;
    if (chave === "margem") return c.margem;
    if (chave === "total") return c.venda * (p.quantidade || 0);
    if (chave === "maletas") return E.emMaletas.get(p.id) || 0;
    return 0;
  }

  const ABRIR_HTML = `<button class="btn-abrir" tabindex="-1" title="Abrir detalhes">${ico("abrir")}</button>`;
  function formatarCelula(p, col, i) {
    switch (col.chave) {
      case "_n": return { html: `<span>${i + 1}</span>${ABRIR_HTML}`, classe: "num-linha" };
      case "custo": return { texto: C.formatarEuro(valorCalc(p, "custo")), classe: "calc" };
      case "sugestao": return { texto: C.formatarEuro(valorCalc(p, "sugestao")), classe: "calc" };
      case "preco_venda": {
        const c = E.calc.get(p.id);
        if (!c) return { texto: "—", classe: "vazio-cel" };
        const auto = !c.precoManual;
        if (c.margem <= 0.005) return { texto: C.formatarEuro(c.venda), classe: "venda sem-lucro" + (auto ? " auto" : ""),
          dica: `Sem lucro: o preço de venda (${C.formatarEuro(c.venda)}) não passa dos gastos (${C.formatarEuro(c.gastos)}).` };
        return { texto: C.formatarEuro(c.venda), classe: "venda" + (auto ? " auto" : ""), dica: auto ? "Sem preço escrito: está a usar o preço sugestão" : "" };
      }
      case "margem": { const v = valorCalc(p, "margem"); return { texto: C.formatarEuro(v), classe: v <= 0.005 ? "calc sem-lucro" : "calc" }; }
      case "total": return { texto: C.formatarEuro(valorCalc(p, "total")), classe: "calc" };
      case "quantidade": return { texto: fmtInt.format(p.quantidade), classe: "estoque" };
      case "codigo": if (p.codigo && codigoRepetido(p)) return { texto: p.codigo, classe: "dup", dica: "Código repetido: " + mesmoCodigo(p).map((o) => o.nome).join(" · ") }; break;
      case "maletas": { const n = E.emMaletas.get(p.id) || 0; return n ? { texto: fmtInt.format(n), classe: "em-maleta", dica: quemTem(p.id) } : { texto: "—", classe: "vazio-cel" }; }
    }
    const v = p[col.chave];
    switch (col.tipo) {
      case "real": return { texto: C.formatarReal(v) };
      case "euro": return { texto: C.formatarEuro(v) };
      case "pct": return { texto: C.formatarPct(v) };
      default:
        if (v === "" || v === null || v === undefined) return { texto: "—", classe: "vazio-cel" };
        return { texto: String(v), dica: col.chave === "nome" || col.chave === "observacao" ? String(v) : "" };
    }
  }

  function valorEdicao(p, col) {
    const v = p[col.chave];
    switch (col.tipo) {
      case "pct": return numEdicao(v * 100);
      case "real": case "euro": return col.chave === "preco_venda" && !(v > 0) ? "" : numEdicao(v);
      case "int": return String(v ?? 0);
      default: return String(v ?? "");
    }
  }

  function valorCopia(p, col) {
    if (col.chave === "_n") return "";
    if (col.calc) return numEdicao(valorCalc(p, col.chave), 2);
    if (col.tipo === "pct") return numEdicao(p[col.chave] * 100) + "%";
    return valorEdicao(p, col);
  }

  /**
   * Aplica um valor digitado a um campo. Devolve o produto novo,
   * null se nada mudou, ou lança erro se o valor for inválido.
   */
  function aplicarValor(p, chave, bruto) {
    const col = COLUNAS.find((c) => c.chave === chave);
    if (!col || !col.editavel) return null;
    const txt = String(bruto ?? "").trim();
    let v;
    switch (col.tipo) {
      case "pct":
        v = C.parsePercentagem(txt, NaN);
        if (!Number.isFinite(v)) throw new Error(`"${txt}" não é uma percentagem válida.`);
        v = C.arred(v, 6);
        break;
      case "real": case "euro":
        v = txt === "" ? 0 : C.avaliarExpressao(txt, NaN);
        if (!Number.isFinite(v)) throw new Error(`"${txt}" não é um valor válido.`);
        v = C.arred(v, 4);
        break;
      case "int":
        v = txt === "" ? 0 : C.avaliarExpressao(txt, NaN);
        if (!Number.isFinite(v)) throw new Error(`"${txt}" não é uma quantidade válida.`);
        v = Math.trunc(v);
        break;
      case "opcao":
        v = txt || "Outro";
        break;
      default:
        v = chave === "nome" ? (txt || "Sem nome") : txt;
    }
    if (p[chave] === v) return null;
    return Object.assign({}, p, { [chave]: v });
  }

  /* ========================================================================
   * GRAVAÇÃO, HISTÓRICO (Ctrl+Z)
   * ===================================================================== */
  async function confirmarMudancas(novos, descricao, { refiltrar = true, semHistorico = false } = {}) {
    if (!novos.length) return;
    const t = agora();
    const antes = new Map();
    for (const p of novos) {
      const anterior = E.produtos.get(p.id) || null;
      antes.set(p.id, anterior);
      // uma edição local vence sempre a versão em que se baseou,
      // mesmo que o relógio de outro PC esteja adiantado
      p.atualizadoEm = Math.max(t, anterior ? (Number(anterior.atualizadoEm) || 0) + 1 : 0);
      p.dispositivo = E.dispositivo;
      E.produtos.set(p.id, p);
      if (p.excluido) { E.calc.delete(p.id); E.busca.delete(p.id); } else indexar(p);
    }
    if (!semHistorico) {
      E.historico.push({ descricao, antes });
      if (E.historico.length > 60) E.historico.shift();
      $("#btn-desfazer").disabled = false;
      $("#btn-desfazer").title = `Desfazer: ${descricao} (Ctrl+Z)`;
    }
    contarCodigos();
    if (descricao && descricao !== "importar CSV") {
      const CAMPOS_PRECO = ["valor_real", "lucro", "iva", "custo_transporte", "custo_embalagem", "iva_alfandega", "equilibrio", "preco_venda"];
      const perdeu = novos.filter((p) => !p.excluido && semLucro(p) && (!antes.get(p.id) || CAMPOS_PRECO.some((k) => antes.get(p.id)[k] !== p[k])));
      if (perdeu.length === 1) toast(`Atenção: “${perdeu[0].nome}” fica sem lucro (preço ${C.formatarEuro(E.calc.get(perdeu[0].id).venda)} ≤ gastos ${C.formatarEuro(E.calc.get(perdeu[0].id).gastos)}).`, "erro");
      else if (perdeu.length > 1) toast(`Atenção: ${perdeu.length} produtos ficam sem lucro (preço de venda ≤ gastos). O filtro “Sem lucro” mostra-os.`, "erro");
    }
    if (descricao !== "importar CSV") {
      const rep = novos.filter((p) => !p.excluido && p.codigo && (!antes.get(p.id) || antes.get(p.id).codigo !== p.codigo) && codigoRepetido(p));
      if (rep.length === 1) toast(`Atenção: o código ${rep[0].codigo} também está em “${mesmoCodigo(rep[0])[0].nome}”. Próximo livre: ${proximoCodigo()}.`, "erro");
      else if (rep.length > 1) toast(`Atenção: ${rep.length} produtos ficaram com código interno repetido.`, "erro");
    }
    novasCategorias(novos);
    if (refiltrar) aplicarFiltros();
    else { for (const p of novos) grade.atualizarProduto(p); atualizarTotais(); atualizarFx(); ListaMobile.redesenhar(); }
    if (E.gavetaId && antes.has(E.gavetaId)) desenharGaveta();
    try { await DB.gravarProdutos(novos); }
    catch (err) { toast("Falha ao gravar no PC: " + err.message, "erro"); }
    Sync.marcarSujo();
  }

  function novasCategorias(lista) {
    const atuais = new Set(E.config.categorias);
    const novas = [];
    for (const p of lista) if (!p.excluido && p.tipo && !atuais.has(p.tipo)) { atuais.add(p.tipo); novas.push(p.tipo); }
    if (novas.length) { salvarConfig({ categorias: [...E.config.categorias, ...novas] }); montarFiltroCategorias(); }
  }

  async function desfazer() {
    const h = E.historico.pop();
    if (!h) return;
    const restaurar = [];
    for (const [id, antes] of h.antes) {
      if (antes) restaurar.push(Object.assign({}, antes));
      else { const atual = E.produtos.get(id); if (atual) restaurar.push(Object.assign({}, atual, { excluido: true })); }
    }
    await confirmarMudancas(restaurar, "", { semHistorico: true });
    $("#btn-desfazer").disabled = !E.historico.length;
    $("#btn-desfazer").title = E.historico.length ? `Desfazer: ${E.historico[E.historico.length - 1].descricao} (Ctrl+Z)` : "Desfazer (Ctrl+Z)";
    toast(`Desfeito: ${h.descricao}`, "ok");
  }

  /* ========================================================================
   * FILTROS, ORDENAÇÃO, TOTAIS
   * ===================================================================== */
  const F = { busca: "", col: "", cat: "", preco: "", lucro: "", estoque: "" };

  // pesquisa numa coluna específica: texto mostrado na célula, ou comparação (>20, <10, 10-20, =5) nas colunas de números
  const COL_NUM = (col) => col.calc || ["int", "real", "euro", "pct"].includes(col.tipo);
  function numeroDaColuna(p, col) {
    if (col.calc || col.chave === "preco_venda") return valorCalc(p, col.chave);
    const v = Number(p[col.chave]) || 0;
    return col.tipo === "pct" ? v * 100 : v;
  }
  function filtroDeColuna(chave, texto) {
    const col = COLUNAS.find((c) => c.chave === chave);
    const t = String(texto || "").trim();
    if (!col || !t) return null;
    if (COL_NUM(col)) {
      const n = (x) => C.parseNumero(String(x).replace(/[€%]|R\$/g, ""), NaN);
      let m = t.match(/^(>=|<=|>|<|=)\s*(.+)$/);
      if (m && Number.isFinite(n(m[2]))) {
        const a = n(m[2]), op = m[1], e = 0.0005;
        return (p) => { const v = numeroDaColuna(p, col);
          return op === ">" ? v > a + e : op === "<" ? v < a - e : op === ">=" ? v >= a - e : op === "<=" ? v <= a + e : Math.abs(v - a) <= 0.005; };
      }
      if ((col.tipo === "int" || col.chave === "maletas") && /^\d+$/.test(t)) { const a = Number(t); return (p) => numeroDaColuna(p, col) === a; }
      m = t.match(/^([\d.,]+)\s*(?:-|a|até)\s*([\d.,]+)$/i);
      if (m && Number.isFinite(n(m[1])) && Number.isFinite(n(m[2]))) {
        const a = Math.min(n(m[1]), n(m[2])), b = Math.max(n(m[1]), n(m[2]));
        return (p) => { const v = numeroDaColuna(p, col); return v >= a - 0.0005 && v <= b + 0.0005; };
      }
    }
    const termos = semAcento(t).split(/\s+/).filter(Boolean);
    return (p) => {
      const f = formatarCelula(p, col, 0);
      const alvo = semAcento(f.texto === "—" ? "" : String(f.texto ?? ""));
      return termos.every((x) => alvo.includes(x));
    };
  }

  function faixa(txt) {
    if (!txt) return null;
    const [a, b] = txt.split("-");
    return [a === "" ? -Infinity : Number(a), b === "" || b === undefined ? Infinity : Number(b)];
  }

  function aplicarFiltros() {
    const fcol = F.col ? filtroDeColuna(F.col, F.busca) : null;
    const termos = fcol ? [] : semAcento(F.busca).split(/\s+/).filter(Boolean);
    const fp = faixa(F.preco), fl = faixa(F.lucro);
    const lista = [];
    for (const p of E.produtos.values()) {
      if (p.excluido) continue;
      if (F.cat && p.tipo !== F.cat) continue;
      if (fp) { const v = E.calc.get(p.id).venda; if (!(v > fp[0] || (fp[0] === 0 && v >= 0)) || v > fp[1]) continue; }
      if (fl && (!(p.lucro > fl[0] || (fl[0] === 0 && p.lucro >= 0)) || p.lucro > fl[1])) continue;
      if (F.estoque === "com" && !(p.quantidade > 0)) continue;
      if (F.estoque === "sem" && p.quantidade > 0) continue;
      if (F.estoque === "dup" && !(p.codigo && codigoRepetido(p))) continue;
      if (F.estoque === "semlucro" && !semLucro(p)) continue;
      if (fcol && !fcol(p)) continue;
      if (termos.length) {
        const s = E.busca.get(p.id);
        if (!termos.every((t) => s.includes(t))) continue;
      }
      lista.push(p);
    }
    ordenar(lista);
    E.visiveis = lista;
    grade.definirDados(lista);
    ListaMobile.redesenhar();
    $("#vazio").hidden = lista.length > 0;
    if (!lista.length) {
      const algum = E.produtos.size && vivos().length;
      $("#vazio h2").textContent = algum ? "Nenhum produto encontrado" : "Nenhum produto por aqui";
      $("#vazio-txt").textContent = algum ? "Ajuste a pesquisa ou limpe os filtros." : "Crie o primeiro produto ou importe um CSV.";
    }
    for (const [id, chave] of [["#f-cat", "cat"], ["#f-preco", "preco"], ["#f-lucro", "lucro"], ["#f-estoque", "estoque"]]) {
      $(id).classList.toggle("filtrado", !!F[chave]);
    }
    atualizarTotais();
  }

  function ordenar(lista) {
    const o = E.prefs.ordem;
    if (!o || !o.chave) { lista.sort((a, b) => b.criadoEm - a.criadoEm); return; }
    const col = COLUNAS.find((c) => c.chave === o.chave);
    const dir = o.desc ? -1 : 1;
    let chaveFn;
    if (col && (col.calc || col.chave === "preco_venda")) chaveFn = (p) => valorCalc(p, o.chave);
    else chaveFn = (p) => p[o.chave];
    const texto = col && (col.tipo === "texto" || col.tipo === "opcao");
    lista.sort((a, b) => {
      const va = chaveFn(a), vb = chaveFn(b);
      const r = texto ? colator.compare(va || "", vb || "") : (va || 0) - (vb || 0);
      return r !== 0 ? r * dir : b.criadoEm - a.criadoEm;
    });
  }

  function alternarOrdem(chave) {
    const o = E.prefs.ordem;
    if (!o || o.chave !== chave) E.prefs.ordem = { chave, desc: false };
    else if (!o.desc) E.prefs.ordem = { chave, desc: true };
    else E.prefs.ordem = null;
    salvarPrefs();
    grade.definirOrdem(E.prefs.ordem && E.prefs.ordem.chave, E.prefs.ordem && E.prefs.ordem.desc);
    aplicarFiltros();
  }

  function atualizarTotais() {
    const l = E.visiveis;
    let soma = 0, min = Infinity, max = -Infinity, pecas = 0, total = 0, esg = 0, mal = 0;
    for (const p of l) {
      const v = E.calc.get(p.id).venda;
      soma += v; if (v < min) min = v; if (v > max) max = v;
      const q = p.quantidade > 0 ? p.quantidade : 0;
      pecas += q; total += v * q; if (!(p.quantidade > 0)) esg++;
      mal += E.emMaletas.get(p.id) || 0;
    }
    const n = l.length;
    const tot = (r, v) => `<div class="tot"><small>${r}</small><b>${v}</b></div>`;
    $("#totais").innerHTML = [
      tot("Linhas", fmtInt.format(n) + (E.grade && grade.selecao.size ? ` · ${fmtInt.format(grade.selecao.size)} selec.` : "")),
      tot("Estoque geral", fmtInt.format(pecas)),
      tot("Em maletas", fmtInt.format(mal)),
      tot("Esgotados", fmtInt.format(esg)),
      tot("Média", C.formatarEuro(n ? soma / n : 0)),
      tot("Mín.", C.formatarEuro(n ? min : 0)),
      tot("Máx.", C.formatarEuro(n ? max : 0)),
      tot("Valor do estoque", C.formatarEuro(total)),
    ].join("");
    const totalVivos = E.calc.size;
    $("#sub-produtos").textContent = n === totalVivos
      ? `${fmtInt.format(totalVivos)} produtos cadastrados`
      : `${fmtInt.format(n)} de ${fmtInt.format(totalVivos)} produtos (filtrado)`;
  }

  function montarFiltroCategorias() {
    const sel = $("#f-cat");
    const atual = F.cat;
    sel.innerHTML = `<option value="">Todas as categorias</option>` +
      E.config.categorias.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join("");
    sel.value = E.config.categorias.includes(atual) ? atual : "";
    F.cat = sel.value;
  }

  function limparFiltros() {
    Object.assign(F, { busca: "", col: "", cat: "", preco: "", lucro: "", estoque: "" });
    $("#busca").value = ""; $("#busca-col").value = ""; ajustarBuscaCol(); $("#f-cat").value = ""; $("#f-preco").value = ""; $("#f-lucro").value = ""; $("#f-estoque").value = "";
    aplicarFiltros();
  }
  const BUSCA_PH = "Pesquisar nome, código, observação…";
  function ajustarBuscaCol() {
    const col = F.col && COLUNAS.find((c) => c.chave === F.col);
    const inp = $("#busca"), sel = $("#busca-col");
    sel.classList.toggle("filtrado", !!col);
    inp.placeholder = !col ? dicaTecla(BUSCA_PH + "  (Ctrl+F)")
      : COL_NUM(col) ? `Em ${col.titulo}: 12  ·  >20  ·  <10  ·  10-20` : `Pesquisar em ${col.titulo}…`;
  }
  const filtrosAtivos = () => !!(F.busca || F.cat || F.preco || F.lucro || F.estoque);

  /* ========================================================================
   * GRADE + BARRA fx
   * ===================================================================== */
  let grade;
  function criarGrade() {
    grade = new window.SBGrid($("#grade"), {
      formatar: formatarCelula,
      valorEdicao,
      valorCopia,
      classeLinha: (p) => (p.quantidade > 0 ? "" : " esg") + (semLucro(p) ? " sem-lucro" : ""),
      onEditar: (id, chave, valor) => editarCelula(id, chave, valor),
      onAtivar: () => { atualizarFx(); if (grade) atualizarTotais(); },
      onAbrir: (id) => abrirGaveta(id),
      onOrdenar: alternarOrdem,
      onExcluir: () => excluirSelecionados(),
      onDigitar: (v) => { if (document.activeElement !== $("#fx-input")) $("#fx-input").value = v; },
      onSomenteLeitura: (p, col) => {
        if (col.chave === "_n") return abrirGaveta(p.id);
        toast(col.calc ? `${col.titulo} é calculado pela fórmula — altere os valores de origem.` : "Coluna só de leitura.");
      },
      onColar: colar,
      onAviso: (m) => toast(m, "ok"),
    });
    E.grade = true;
    grade.definirColunas(colunasVisiveis());
    if (E.prefs.ordem) grade.definirOrdem(E.prefs.ordem.chave, E.prefs.ordem.desc);
  }

  /* ========================================================================
   * LISTA PARA TELEMÓVEL (≤ 720 px): cartões em vez da tabela, virtualizada
   * ===================================================================== */
  const ehMobile = window.matchMedia("(max-width: 720px)");
  const ListaMobile = {
    alturaLinha: 74,
    folga: 6,
    desenhado: "",
    iniciar() {
      const caixa = $("#lista-mobile");
      caixa.addEventListener("scroll", () => this.agendar(), { passive: true });
      caixa.addEventListener("click", (e) => { const c = e.target.closest("[data-id]"); if (c) abrirGaveta(c.dataset.id); });
      window.addEventListener("resize", () => this.agendar());
      ehMobile.addEventListener("change", () => { this.desenhado = ""; if (!ehMobile.matches) grade.redesenhar(); this.agendar(); });
    },
    agendar() {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = 0; this.desenhar(); });
    },
    redesenhar() { this.desenhado = ""; this.agendar(); },
    desenhar() {
      if (!ehMobile.matches || E.vista !== "produtos") return;
      const caixa = $("#lista-mobile"), interno = $("#lm-interno");
      const lista = E.visiveis, h = this.alturaLinha;
      interno.style.height = lista.length * h + "px";
      const ini = Math.max(0, Math.floor(caixa.scrollTop / h) - this.folga);
      const fim = Math.min(lista.length, Math.ceil((caixa.scrollTop + caixa.clientHeight) / h) + this.folga);
      const chave = `${ini}-${fim}-${lista.length}`;
      if (chave === this.desenhado) return;
      this.desenhado = chave;
      let html = "";
      for (let i = ini; i < fim; i++) {
        const p = lista[i], c = E.calc.get(p.id) || { venda: 0 };
        const mal = E.emMaletas.get(p.id) || 0;
        const cod = p.codigo || p.codigo_fabri || "";
        html += `<div class="lm-card${p.quantidade > 0 ? "" : " esg"}${c.margem <= 0.005 ? " sem-lucro" : ""}" data-id="${esc(p.id)}" style="transform:translateY(${i * h}px)">
          <div class="lm-info"><b>${esc(p.nome)}</b><small>${cod ? esc(cod) + " · " : ""}${esc(p.tipo)}</small></div>
          <div class="lm-num"><b>${esc(C.formatarEuro(c.venda))}</b><small>${p.quantidade > 0 ? `${fmtInt.format(p.quantidade)} em estoque` : "esgotado"}${mal ? ` · <em>${fmtInt.format(mal)} maleta</em>` : ""}</small></div></div>`;
      }
      interno.innerHTML = html;
    },
  };

  function editarCelula(id, chave, valor) {
    const p = E.produtos.get(id);
    if (!p) return;
    try {
      const novo = aplicarValor(p, chave, valor);
      if (novo) {
        const col = COLUNAS.find((c) => c.chave === chave);
        confirmarMudancas([novo], `editar ${col.titulo.toLowerCase()}`, { refiltrar: false });
      }
    } catch (err) { toast(err.message, "erro"); }
  }

  function colar(i0, c0, matriz) {
    const cols = grade.colunas;
    const novos = [];
    let erros = 0;
    for (let r = 0; r < matriz.length; r++) {
      const base = grade.dados[i0 + r];
      if (!base) break;
      let p = E.produtos.get(base.id);
      for (let k = 0; k < matriz[r].length; k++) {
        const col = cols[c0 + k];
        if (!col || !col.editavel) continue;
        try { const n = aplicarValor(p, col.chave, matriz[r][k]); if (n) p = n; } catch (_) { erros++; }
      }
      if (p !== E.produtos.get(base.id)) novos.push(p);
    }
    if (novos.length) confirmarMudancas(novos, `colar em ${novos.length} linha(s)`, { refiltrar: false });
    toast(`${novos.length} linha(s) atualizadas por colagem` + (erros ? ` · ${erros} valor(es) inválido(s) ignorado(s)` : ""), erros ? "erro" : "ok");
  }

  function atualizarFx() {
    const p = grade.produtoAtivo(), col = grade.colunaAtiva();
    const inp = $("#fx-input"), nome = $("#fx-nome");
    if (!p || !col) { nome.textContent = "—"; inp.value = ""; inp.readOnly = true; return; }
    nome.textContent = `L${grade.ativa.i + 1} · ${col.titulo}`;
    nome.title = p.nome;
    if (grade.editando()) return;
    if (col.chave === "_n") { inp.readOnly = true; inp.value = p.nome; return; }
    if (col.calc) {
      inp.readOnly = true;
      const c = E.calc.get(p.id);
      const n2 = (x) => numEdicao(x, 2);
      if (col.chave === "custo") inp.value = `= ${n2(p.valor_real)} ÷ ${n2(c.cotacao)}   →   ${C.formatarEuro(c.custo)}`;
      else if (col.chave === "sugestao") inp.value = `= ${n2(c.custo)} × (1 + ${n2(p.lucro)} + ${n2(p.iva)}) + ${n2(p.custo_transporte)} + ${n2(p.custo_embalagem)} + ${n2(p.iva_alfandega)} + ${n2(p.equilibrio || 0)}   →   ${C.formatarEuro(c.venda)}`;
      else if (col.chave === "margem") inp.value = `= ${n2(c.venda)} − gastos ${n2(c.gastos)}   →   ${C.formatarEuro(c.margem)}`;
      else if (col.chave === "maletas") inp.value = quemTem(p.id) || "Nenhuma peça em maletas";
      else inp.value = `= ${n2(c.venda)} × ${p.quantidade}   →   ${C.formatarEuro(c.venda * p.quantidade)}`;
      return;
    }
    inp.readOnly = !col.editavel;
    inp.value = valorEdicao(p, col) + (col.tipo === "pct" ? "%" : "");
  }

  function ligarFx() {
    const inp = $("#fx-input");
    inp.addEventListener("input", () => { if (grade.editando()) grade.definirValorEditor(inp.value); });
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        const p = grade.produtoAtivo(), col = grade.colunaAtiva();
        if (grade.editando()) grade.fecharEditor(true, "baixo");
        else if (p && col && col.editavel) { editarCelula(p.id, col.chave, inp.value); grade.focar(); }
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (grade.editando()) grade.fecharEditor(false);
        atualizarFx(); grade.focar();
      }
    });
    inp.addEventListener("mousedown", () => {
      // clicar na barra fx enquanto a célula está a ser editada não deve fechar o editor
      if (grade.editando()) { const v = grade.valorEditor(); setTimeout(() => { inp.value = v; }, 0); }
    });
  }

  /* ========================================================================
   * AÇÕES: NOVO, DUPLICAR, EXCLUIR
   * ===================================================================== */
  function produtoNovo(extra) {
    const c = E.config;
    return C.normalizarProduto(Object.assign({
      id: novoId(), nome: "Novo produto", tipo: c.categorias[0] || "Outro", valor_real: 0, quantidade: 1,
      equilibrio: c.equilibrio || 0, lucro: c.lucro, iva: c.iva, custo_transporte: c.custo_transporte,
      custo_embalagem: c.custo_embalagem, iva_alfandega: c.iva_alfandega, criadoEm: agora(),
    }, extra || {}), c);
  }

  async function novo() {
    irPara("produtos");
    const p = produtoNovo({ codigo: reservarCodigos(1)[0] });
    if (filtrosAtivos()) limparFiltros();
    await confirmarMudancas([p], "novo produto");
    grade.irPara(p.id, "nome", true);
  }

  async function duplicar() {
    const ids = grade.selecionados();
    if (!ids.length) return toast("Selecione uma linha para duplicar.");
    const t = agora();
    const cods = reservarCodigos(ids.length);
    const copias = ids.map((id, k) => {
      const o = E.produtos.get(id);
      return Object.assign({}, o, { id: novoId(), nome: `${o.nome} (cópia)`, codigo: cods[k], fotos: [], foto: undefined, criadoEm: t + k });
    });
    await confirmarMudancas(copias, ids.length > 1 ? `duplicar ${ids.length} linhas` : "duplicar linha");
    grade.irPara(copias[0].id, "nome");
    toast(ids.length > 1 ? `${ids.length} linhas duplicadas` : "Linha duplicada", "ok");
  }

  async function excluirSelecionados() {
    const ids = grade.selecionados();
    if (!ids.length) return toast("Selecione uma linha para excluir.");
    const nome = ids.length === 1 ? `<b>${esc(E.produtos.get(ids[0]).nome)}</b>` : `<b>${fmtInt.format(ids.length)} produtos</b>`;
    const naMaleta = ids.reduce((s, id) => s + (E.emMaletas.get(id) || 0), 0);
    const ok = await confirmar({
      titulo: "Excluir", perigo: true, botao: "Excluir", icone: "lixo",
      texto: `Excluir ${nome}? A exclusão também é enviada aos outros PCs. Pode desfazer com Ctrl+Z.` +
        (naMaleta ? `<br><br>Atenção: há <b>${fmtInt.format(naMaleta)} peça(s)</b> destes produtos em maletas de revendedores. Elas continuam na maleta como “produto excluído” até serem devolvidas ou vendidas.` : ""),
    });
    if (!ok) return;
    const lapides = ids.map((id) => Object.assign({}, E.produtos.get(id), { excluido: true }));
    await confirmarMudancas(lapides, ids.length > 1 ? `excluir ${ids.length} linhas` : "excluir linha");
    grade.limparSelecao();
    if (E.gavetaId && ids.includes(E.gavetaId)) fecharGaveta();
    toast(ids.length > 1 ? `${ids.length} produtos excluídos` : "Produto excluído", "ok", { texto: "Desfazer", fn: desfazer });
  }

  /* ========================================================================
   * AJUSTE EM LOTE
   * ===================================================================== */
  const ACOES_LOTE = [
    { id: "definir_lucro", rot: "Definir lucro (%)", campo: "lucro", tipo: "pct" },
    { id: "somar_lucro", rot: "Somar ao lucro (pontos %)", campo: "lucro", tipo: "pct", somar: true },
    { id: "definir_equilibrio", rot: "Definir ajuste (€)", campo: "equilibrio", tipo: "num" },
    { id: "definir_preco_venda", rot: "Definir preço de venda (€) — 0 = usar sugestão", campo: "preco_venda", tipo: "num" },
    { id: "definir_iva", rot: "Definir IVA (%)", campo: "iva", tipo: "pct" },
    { id: "reajustar_valor", rot: "Reajustar valor R$ (± %)", campo: "valor_real", tipo: "fator" },
    { id: "definir_valor", rot: "Definir valor (R$)", campo: "valor_real", tipo: "num" },
    { id: "definir_frete", rot: "Definir frete (€)", campo: "custo_transporte", tipo: "num" },
    { id: "definir_embalagem", rot: "Definir embalagem (€)", campo: "custo_embalagem", tipo: "num" },
    { id: "definir_alfandega", rot: "Definir IVA alfândega (€)", campo: "iva_alfandega", tipo: "num" },
    { id: "definir_categoria", rot: "Definir categoria", campo: "tipo", tipo: "cat" },
    { id: "definir_estoque", rot: "Definir estoque", campo: "quantidade", tipo: "int" },
    { id: "somar_estoque", rot: "Somar ao estoque (±)", campo: "quantidade", tipo: "int", somar: true },
  ];

  function idsDoEscopo(escopo) {
    if (escopo === "selecionados") return grade.selecionados();
    if (escopo === "filtrados") return E.visiveis.map((p) => p.id);
    return vivos().map((p) => p.id);
  }

  function htmlEscopo(nome = "escopo") {
    const sel = grade.selecao.size;
    const filtr = E.visiveis.length, todos = E.calc.size;
    const op = (v, r, n, marcado) => `<label class="check"><input type="radio" name="${nome}" value="${v}" ${marcado ? "checked" : ""}> ${r} <b>(${fmtInt.format(n)})</b></label>`;
    return `<div class="f"><span>Aplicar a</span>
      ${sel > 1 ? op("selecionados", "Linhas selecionadas", sel, true) : ""}
      ${filtrosAtivos() ? op("filtrados", "Linhas filtradas", filtr, sel <= 1) : ""}
      ${op("todos", "Todos os produtos", todos, sel <= 1 && !filtrosAtivos())}</div>`;
  }

  function calcularLote(acao, bruto, p) {
    const a = ACOES_LOTE.find((x) => x.id === acao);
    let v;
    switch (a.tipo) {
      case "pct": v = C.parsePercentagem(bruto, NaN); break;
      case "fator": { const f = C.parsePercentagem(bruto, NaN); v = Number.isFinite(f) ? C.arred(p.valor_real * (1 + f), 2) : NaN; break; }
      case "num": v = C.avaliarExpressao(bruto, NaN); break;
      case "int": v = Math.trunc(C.avaliarExpressao(bruto, NaN)); break;
      case "cat": v = String(bruto).trim(); break;
    }
    if (a.tipo !== "cat" && !Number.isFinite(v)) return null;
    if (a.tipo === "cat" && !v) return null;
    if (a.somar) v = a.campo === "lucro" ? Math.max(0, C.arred(p.lucro + v, 6)) : Math.max(0, p.quantidade + v);
    if (p[a.campo] === v) return p;
    return Object.assign({}, p, { [a.campo]: v });
  }

  function abrirLote() {
    if (!E.calc.size) return toast("Ainda não há produtos.");
    const opcoes = ACOES_LOTE.map((a) => `<option value="${a.id}">${esc(a.rot)}</option>`).join("");
    abrirModal({
      titulo: "Ajuste em lote", icone: "camadas",
      corpoHtml: `${htmlEscopo()}
        <div class="form">
          <label class="f"><span>Ação</span><select id="l-acao">${opcoes}</select></label>
          <label class="f" id="l-valor-box"><span>Valor</span><input class="campo" id="l-valor" placeholder="ex.: 60"></label>
        </div>
        <div class="resultado" id="l-prev">Escreva um valor para ver o efeito.</div>`,
      botoes: [
        { texto: "Cancelar", classe: "fantasma" },
        {
          texto: "Aplicar", classe: "ouro", acao: async (el) => {
            const escopo = $("input[name=escopo]:checked", el).value;
            const acao = $("#l-acao", el).value, bruto = $("#l-valor", el).value;
            const novos = [];
            for (const id of idsDoEscopo(escopo)) {
              const p = E.produtos.get(id); const n = calcularLote(acao, bruto, p);
              if (n === null) throw new Error("Valor inválido.");
              if (n !== p) novos.push(n);
            }
            await confirmarMudancas(novos, "ajuste em lote");
            toast(`${fmtInt.format(novos.length)} produtos atualizados`, "ok", { texto: "Desfazer", fn: desfazer });
          },
        },
      ],
      aoAbrir: (el) => {
        const trocarCampo = () => {
          const a = ACOES_LOTE.find((x) => x.id === $("#l-acao", el).value);
          const box = $("#l-valor-box", el);
          const antigo = $("#l-valor", el).value;
          box.innerHTML = a.tipo === "cat"
            ? `<span>Categoria</span><select id="l-valor">${E.config.categorias.map((c) => `<option>${esc(c)}</option>`).join("")}</select>`
            : `<span>Valor</span><input class="campo" id="l-valor" value="${esc(antigo)}" placeholder="${a.tipo === "fator" ? "ex.: 10 (= +10%) ou -5" : a.tipo === "pct" ? "ex.: 60" : "ex.: 1,50"}">`;
          $("#l-valor", el).addEventListener("input", prev);
          $("#l-valor", el).addEventListener("change", prev);
          prev();
        };
        const prev = () => {
          const escopo = $("input[name=escopo]:checked", el).value;
          const acao = $("#l-acao", el).value, bruto = $("#l-valor", el).value;
          const ids = idsDoEscopo(escopo);
          let antes = 0, depois = 0, mud = 0, invalido = false;
          for (const id of ids) {
            const p = E.produtos.get(id), n = calcularLote(acao, bruto, p);
            if (n === null) { invalido = true; break; }
            antes += E.calc.get(id).venda;
            depois += C.calcularPreco(n, E.config).venda;
            if (n !== p) mud++;
          }
          const box = $("#l-prev", el);
          if (invalido || !String(bruto).trim()) { box.textContent = "Escreva um valor para ver o efeito."; return; }
          const k = ids.length || 1;
          box.innerHTML = `<b>${fmtInt.format(mud)}</b> de ${fmtInt.format(ids.length)} produtos mudam · preço médio <b>${esc(C.formatarEuro(antes / k))}</b> → <b>${esc(C.formatarEuro(depois / k))}</b>`;
        };
        $("#l-acao", el).addEventListener("change", trocarCampo);
        $$("input[name=escopo]", el).forEach((r) => r.addEventListener("change", prev));
        trocarCampo();
      },
    });
  }

  /* ========================================================================
   * LOCALIZAR E SUBSTITUIR
   * ===================================================================== */
  const CAMPOS_TEXTO = [["todos", "Todos os campos de texto"], ["nome", "Nome"], ["codigo", "Cód. interno"], ["codigo_fabri", "Cód. fabr."],
    ["codigo_red", "Código RED"], ["tipo", "Categoria"], ["observacao", "Observações"]];

  function substituirEm(p, campos, busca, troca, diferenciar) {
    let alterado = null, ocorr = 0;
    const re = new RegExp(busca.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), diferenciar ? "g" : "gi");
    for (const c of campos) {
      const v = String(p[c] ?? "");
      const m = v.match(re);
      if (!m) continue;
      ocorr += m.length;
      const nv = v.replace(re, () => troca);
      if (nv !== v) { alterado = alterado || Object.assign({}, p); alterado[c] = c === "nome" ? (nv.trim() || "Sem nome") : nv; }
    }
    return { alterado, ocorr };
  }

  function abrirSubstituir() {
    if (!E.calc.size) return toast("Ainda não há produtos.");
    abrirModal({
      titulo: "Localizar e substituir", icone: "trocar",
      corpoHtml: `<div class="form">
          <label class="f"><span>Localizar</span><input class="campo" id="s-busca" placeholder="texto a procurar"></label>
          <label class="f"><span>Substituir por</span><input class="campo" id="s-troca" placeholder="(vazio = apagar)"></label>
          <label class="f largo"><span>Onde</span><select id="s-campo">${CAMPOS_TEXTO.map(([v, r]) => `<option value="${v}">${r}</option>`).join("")}</select></label>
        </div>
        <label class="check"><input type="checkbox" id="s-dif"> Diferenciar maiúsculas de minúsculas</label>
        ${htmlEscopo()}
        <div class="resultado" id="s-prev">Escreva o texto a procurar.</div>`,
      botoes: [
        { texto: "Cancelar", classe: "fantasma" },
        {
          texto: "Substituir tudo", classe: "ouro", acao: async (el) => {
            const r = calcular(el);
            if (!r) throw new Error("Escreva o texto a procurar.");
            if (!r.novos.length) throw new Error("Nada para substituir.");
            await confirmarMudancas(r.novos, "substituir texto");
            toast(`${fmtInt.format(r.ocorr)} ocorrência(s) substituída(s) em ${fmtInt.format(r.novos.length)} produto(s)`, "ok", { texto: "Desfazer", fn: desfazer });
          },
        },
      ],
      aoAbrir: (el) => {
        const prev = () => {
          const r = calcular(el);
          $("#s-prev", el).innerHTML = r ? `<b>${fmtInt.format(r.ocorr)}</b> ocorrência(s) em <b>${fmtInt.format(r.novos.length)}</b> produto(s)` : "Escreva o texto a procurar.";
        };
        $$("input, select", el).forEach((i) => i.addEventListener("input", prev));
      },
    });
    function calcular(el) {
      const busca = $("#s-busca", el).value;
      if (!busca) return null;
      const troca = $("#s-troca", el).value, dif = $("#s-dif", el).checked, campo = $("#s-campo", el).value;
      const campos = campo === "todos" ? CAMPOS_TEXTO.slice(1).map((c) => c[0]) : [campo];
      const novos = []; let ocorr = 0;
      for (const id of idsDoEscopo($("input[name=escopo]:checked", el).value)) {
        const r = substituirEm(E.produtos.get(id), campos, busca, troca, dif);
        ocorr += r.ocorr; if (r.alterado) novos.push(r.alterado);
      }
      return { novos, ocorr };
    }
  }

  /* ========================================================================
   * RATEIO DE FRETE
   * ===================================================================== */
  function abrirFrete() {
    if (!E.calc.size) return toast("Ainda não há produtos.");
    abrirModal({
      titulo: "Rateio de frete do lote", icone: "caminhao",
      corpoHtml: `<p>Divide o frete total do lote pelo número de peças e aplica o valor a cada produto.</p>
        <div class="form">
          <label class="f"><span>Frete total do lote (€)</span><input class="campo" id="r-total" value="50"></label>
          <label class="f"><span>Total de peças</span><input class="campo" id="r-pecas"></label>
        </div>
        ${htmlEscopo()}
        <div class="resultado grande"><span>Frete por peça</span><b id="r-res">—</b></div>
        <label class="check"><input type="checkbox" id="r-padrao" checked> Usar também como padrão para novos produtos</label>`,
      botoes: [
        { texto: "Cancelar", classe: "fantasma" },
        {
          texto: "Aplicar", classe: "ouro", acao: async (el) => {
            const v = valor(el);
            if (!Number.isFinite(v)) throw new Error("Indique o frete total e um número de peças maior que zero.");
            const novos = [];
            for (const id of idsDoEscopo($("input[name=escopo]:checked", el).value)) {
              const p = E.produtos.get(id);
              if (p.custo_transporte !== v) novos.push(Object.assign({}, p, { custo_transporte: v }));
            }
            if ($("#r-padrao", el).checked) await salvarConfig({ custo_transporte: v });
            await confirmarMudancas(novos, "rateio de frete");
            toast(`Frete de ${C.formatarEuro(v)} aplicado a ${fmtInt.format(novos.length)} produto(s)`, "ok", { texto: "Desfazer", fn: desfazer });
          },
        },
      ],
      aoAbrir: (el) => {
        const pecasEscopo = () => idsDoEscopo($("input[name=escopo]:checked", el).value)
          .reduce((s, id) => s + Math.max(0, E.produtos.get(id).quantidade || 0), 0);
        const euro4 = new Intl.NumberFormat("pt-PT", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 4 });
        const atual = () => { $("#r-res", el).textContent = Number.isFinite(valor(el)) ? euro4.format(valor(el)) : "—"; };
        $("#r-pecas", el).value = pecasEscopo() || 1;
        $$("input[type=text], input.campo", el).forEach((i) => i.addEventListener("input", atual));
        $$("input[name=escopo]", el).forEach((r) => r.addEventListener("change", () => { $("#r-pecas", el).value = pecasEscopo() || 1; atual(); }));
        atual();
      },
    });
    function valor(el) {
      const tot = C.avaliarExpressao($("#r-total", el).value, NaN);
      const pc = Math.trunc(C.avaliarExpressao($("#r-pecas", el).value, NaN));
      return pc > 0 && Number.isFinite(tot) ? C.arred(tot / pc, 4) : NaN;
    }
  }

  /* ========================================================================
   * COLUNAS
   * ===================================================================== */
  function abrirColunas() {
    const lista = COLUNAS.filter((c) => !c.fixa).map((c) =>
      `<label class="check"><input type="checkbox" data-col="${c.chave}" ${colunaVisivel(c) ? "checked" : ""}> ${esc(c.titulo)}</label>`).join("");
    abrirModal({
      titulo: "Colunas visíveis", icone: "colunas",
      corpoHtml: `<div class="lista-colunas">${lista}</div>`,
      botoes: [
        { texto: "Repor padrão", classe: "fantasma", acao: () => { E.prefs.colunas = {}; salvarPrefs(); grade.definirColunas(colunasVisiveis()); grade.definirDados(E.visiveis); } },
        {
          texto: "Aplicar", classe: "ouro", acao: (el) => {
            const cols = {};
            $$("[data-col]", el).forEach((i) => { cols[i.dataset.col] = i.checked; });
            E.prefs.colunas = cols; salvarPrefs();
            grade.definirColunas(colunasVisiveis()); grade.definirDados(E.visiveis);
          },
        },
      ],
    });
  }

  /* ========================================================================
   * CSV: IMPORTAR / EXPORTAR, RELATÓRIO
   * ===================================================================== */
  async function importarCSV() {
    const file = await escolherArquivo(".csv,text/csv,.txt");
    if (!file) return;
    let r;
    try { r = CSV.importar(await lerTexto(file), E.config); }
    catch (err) { return toast("Não foi possível ler o ficheiro: " + err.message, "erro"); }
    if (!r.produtos.length) return toast("Nenhum produto encontrado no ficheiro (é preciso uma coluna “nome”).", "erro");
    const cats = new Set(E.config.categorias);
    const novasCats = [...new Set(r.produtos.map((p) => p.tipo))].filter((c) => !cats.has(c));
    const atualizaveis = r.produtos.filter((p) => p.id && E.produtos.has(p.id) && !E.produtos.get(p.id).excluido).length;
    const existentes = E.calc.size;
    abrirModal({
      titulo: "Importar produtos", icone: "importar",
      corpoHtml: `<p><b>${fmtInt.format(r.produtos.length)}</b> produto(s) encontrados em <b>${esc(file.name)}</b>${r.formatoAntigo ? " (formato do sistema antigo)" : ""}.
          ${r.ignoradas ? `${r.ignoradas} linha(s) sem nome foram ignoradas.` : ""}</p>
        ${atualizaveis ? `<p>${fmtInt.format(atualizaveis)} já existem aqui (mesmo ID) e serão <b>atualizados</b>.</p>` : ""}
        ${novasCats.length ? `<p>Novas categorias: ${novasCats.map((c) => `<span class="etiqueta">${esc(c)}</span>`).join(" ")}</p>` : ""}
        ${existentes ? `<div class="f"><span>O que fazer com os ${fmtInt.format(existentes)} produtos atuais?</span>
          <label class="check"><input type="radio" name="modo" value="juntar" checked> Manter e juntar os importados</label>
          <label class="check"><input type="radio" name="modo" value="substituir"> Excluir os atuais e ficar só com os importados</label></div>` : ""}`,
      botoes: [
        { texto: "Cancelar", classe: "fantasma" },
        {
          texto: "Importar", classe: "ouro", acao: async (el) => {
            const modo = ($("input[name=modo]:checked", el) || {}).value || "juntar";
            const lista = [];
            const ids = new Set();
            for (const p of r.produtos) {
              const ex = p.id && E.produtos.get(p.id);
              const id = p.id && !ids.has(p.id) ? p.id : novoId();
              ids.add(id);
              lista.push(Object.assign({}, p, { id, excluido: false, criadoEm: ex && !ex.excluido ? ex.criadoEm : p.criadoEm }));
            }
            if (modo === "substituir") {
              for (const p of vivos()) if (!ids.has(p.id)) lista.push(Object.assign({}, p, { excluido: true }));
            }
            limparFiltros();
            await confirmarMudancas(lista, "importar CSV");
            toast(`${fmtInt.format(r.produtos.length)} produto(s) importado(s)`, "ok", { texto: "Desfazer", fn: desfazer });
          },
        },
      ],
    });
  }

  function exportarCSV() {
    const lista = E.visiveis.length ? E.visiveis : vivos();
    if (!lista.length) return toast("Não há produtos para exportar.");
    baixarArquivo(`sbcadastro-produtos-${new Date().toISOString().slice(0, 10)}.csv`, CSV.exportar(lista, E.config), "text/csv;charset=utf-8");
    toast(`${fmtInt.format(lista.length)} produto(s) exportado(s)${filtrosAtivos() ? " (só os filtrados)" : ""}`, "ok");
  }

  function relatorio() {
    const lista = E.visiveis.slice();
    if (!lista.length) return toast("Não há produtos para o relatório.");
    const grupos = new Map();
    for (const p of lista) { if (!grupos.has(p.tipo)) grupos.set(p.tipo, []); grupos.get(p.tipo).push(p); }
    let totalPecas = 0, totalValor = 0;
    let corpo = "";
    for (const [cat, itens] of [...grupos.entries()].sort((a, b) => colator.compare(a[0], b[0]))) {
      let pc = 0, val = 0;
      const linhas = itens.sort((a, b) => colator.compare(a.nome, b.nome)).map((p) => {
        const v = E.calc.get(p.id).venda, q = Math.max(0, p.quantidade || 0);
        pc += q; val += v * q;
        return `<tr><td>${esc(p.codigo || p.codigo_fabri || "")}</td><td>${esc(p.nome)}</td><td class="n">${q}</td><td class="n">${esc(C.formatarEuro(v))}</td><td class="n">${esc(C.formatarEuro(v * q))}</td></tr>`;
      }).join("");
      totalPecas += pc; totalValor += val;
      corpo += `<h2>${esc(cat)} <small>${itens.length} produto(s)</small></h2>
        <table><thead><tr><th>Código</th><th>Produto</th><th class="n">Estoque</th><th class="n">Preço</th><th class="n">Total</th></tr></thead>
        <tbody>${linhas}</tbody><tfoot><tr><td></td><td>Subtotal</td><td class="n">${pc}</td><td></td><td class="n">${esc(C.formatarEuro(val))}</td></tr></tfoot></table>`;
    }
    const colBusca = F.col && COLUNAS.find((c) => c.chave === F.col);
    const filtros = [F.busca && `pesquisa “${F.busca}”${colBusca ? ` em ${colBusca.titulo}` : ""}`, F.cat && `categoria ${F.cat}`, F.preco && "faixa de preço", F.lucro && "faixa de lucro",
      F.estoque && (F.estoque === "com" ? "em estoque" : "esgotados")].filter(Boolean).join(", ");
    const html = `<!doctype html><html lang="pt"><head><meta charset="utf-8"><title>Relatório de inventário — SB Joias</title><style>
      body{font:12px/1.4 "Segoe UI",system-ui,sans-serif;color:#111;margin:28px}
      header{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;border-bottom:2px solid #b48a22;padding-bottom:10px;margin-bottom:8px}
      header .logo{height:64px;order:2}
      h1{font:600 26px Georgia,serif;margin:0;color:#8a6812} header p{margin:0;color:#555}
      h2{font:600 16px Georgia,serif;margin:22px 0 6px;color:#8a6812} h2 small{font:400 11px system-ui;color:#777}
      table{width:100%;border-collapse:collapse} th,td{padding:5px 8px;border-bottom:1px solid #e5dfd0;text-align:left}
      th{font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:#666} .n{text-align:right;font-variant-numeric:tabular-nums}
      tfoot td{font-weight:600;border-bottom:0} .resumo{display:flex;gap:28px;margin:14px 0 4px} .resumo b{display:block;font:600 20px Georgia,serif;color:#8a6812}
      @page{margin:14mm} tr{break-inside:avoid}</style></head><body>
      <header><img class="logo" src="${LOGO_IMPRESSAO()}" alt="Santa Beleza"><div><h1>Relatório de inventário</h1><p>${esc(dataHora(agora()))}${filtros ? " · filtro: " + esc(filtros) : ""}</p></div></header>
      <div class="resumo"><div>Produtos<b>${fmtInt.format(lista.length)}</b></div><div>Peças<b>${fmtInt.format(totalPecas)}</b></div><div>Valor do estoque<b>${esc(C.formatarEuro(totalValor))}</b></div></div>
      ${corpo}</body></html>`;
    imprimirHtml(html);
  }

  const LOGO_IMPRESSAO = () => new URL("icons/logo-impressao.png", location.href).href;

  function imprimirHtml(html) {
    const fr = document.createElement("iframe");
    fr.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0";
    document.body.appendChild(fr);
    fr.contentDocument.open(); fr.contentDocument.write(html); fr.contentDocument.close();
    // espera a logo carregar antes de abrir a impressão
    const imgs = [...fr.contentDocument.images];
    Promise.all(imgs.map((i) => (i.complete ? 0 : new Promise((ok) => { i.onload = i.onerror = ok; setTimeout(ok, 3000); }))))
      .then(() => setTimeout(() => { fr.contentWindow.focus(); fr.contentWindow.print(); setTimeout(() => fr.remove(), 1500); }, 100));
  }

  /* ========================================================================
   * REVENDEDORES E MALETAS
   * ===================================================================== */
  const ctxMov = () => ({ agora: agora(), dispositivo: E.dispositivo, novoId });
  const iniciais = (n) => String(n || "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join("").toUpperCase() || "?";
  const movsDe = (id) => [...E.movimentos.values()].filter((m) => m.revendedorId === id && !m.excluido).sort((a, b) => b.em - a.em);
  const itensMaleta = (r) => Object.entries(r.maleta || {}).filter(([, q]) => q > 0).map(([id, q]) => ({ id, q, p: E.produtos.get(id) }))
    .sort((x, y) => colator.compare(x.p ? x.p.nome : "~", y.p ? y.p.nome : "~"));

  /** Tira do Ctrl+Z as edições destes produtos: o estoque deles mudou por uma maleta. */
  function esquecerHistorico(ids) {
    const s = new Set(ids);
    E.historico = E.historico.filter((h) => ![...h.antes.keys()].some((id) => s.has(id)));
    $("#btn-desfazer").disabled = !E.historico.length;
  }

  /** Grava uma operação de maleta: o revendedor, os produtos (estoque geral) e os movimentos. */
  async function registrarMaleta(rev, ops) {
    const prods = ops.map((o) => o.produto).filter(Boolean);
    await gravarColecao("revendedores", [rev]);
    await gravarColecao("movimentos", ops.map((o) => o.mov));
    if (prods.length) {
      esquecerHistorico(prods.map((p) => p.id));
      await confirmarMudancas(prods, "", { semHistorico: true, refiltrar: false });
    }
    grade.redesenhar(); ListaMobile.redesenhar(); atualizarTotais();
    if (E.vista === "revendedores") desenharRevendedores();
  }

  function desenharRevendedores() {
    const v = $("#vista-revendedores");
    if (!$("#rev-lista", v)) {
      v.innerHTML = `
        <header class="topo">
          <div class="titulo"><h1>Revendedores</h1><p id="sub-rev">—</p></div>
          <label class="busca vidro">${ico("busca")}<input id="rev-busca" type="search" placeholder="${dicaTecla("Pesquisar nome, cidade, telefone…  (Ctrl+F)")}" autocomplete="off" spellcheck="false"></label>
          <button class="btn ouro" id="rev-novo" title="Novo revendedor (Alt+N)">${ico("mais")}<span>Novo revendedor</span></button>
        </header>
        <div class="rev-layout">
          <div class="rev-lista vidro" id="rev-lista"></div>
          <div class="rev-detalhe" id="rev-detalhe"></div>
        </div>`;
      $("#rev-busca", v).addEventListener("input", debounce((e) => { E.revBusca = e.target.value; desenharListaRev(); }, 100));
      $("#rev-busca", v).addEventListener("keydown", (e) => { if (e.key === "Escape") { e.target.value = ""; E.revBusca = ""; desenharListaRev(); } });
      $("#rev-novo", v).onclick = () => editarRevendedor(null);
      v.addEventListener("click", (e) => {
        const item = e.target.closest("[data-rev]");
        if (item) { E.revSel = item.dataset.rev; desenharListaRev(); desenharDetalheRev(); abrirDetalheRev(true); return; }
        if (e.target.closest("[data-voltar]")) { abrirDetalheRev(false); return; }
        if (e.target.closest("[data-novo-rev]")) editarRevendedor(null);
      });
    }
    const sel = E.revSel && E.revendedores.get(E.revSel);
    if (!sel || sel.excluido) E.revSel = (revVivos().sort((a, b) => colator.compare(a.nome, b.nome))[0] || {}).id || null;
    desenharListaRev();
    desenharDetalheRev();
  }

  /** No telemóvel a lista e a maleta ocupam o ecrã inteiro, uma de cada vez. */
  function abrirDetalheRev(sim, deVoltar) {
    const l = $(".rev-layout");
    if (l) l.classList.toggle("detalhe", !!sim);
    if (sim && ehMobile.matches) { $("#rev-detalhe").scrollTop = 0; Voltar.abrir("rev", () => abrirDetalheRev(false, true)); }
    else if (!sim && deVoltar !== true) Voltar.fechou("rev");
  }

  function desenharListaRev() {
    const todos = revVivos().sort((a, b) => colator.compare(a.nome, b.nome));
    const termos = semAcento(E.revBusca).split(/\s+/).filter(Boolean);
    const lista = termos.length
      ? todos.filter((r) => { const s = semAcento([r.nome, r.cidade, r.telefone, r.email, r.documento].join(" ")); return termos.every((t) => s.includes(t)); })
      : todos;
    let pecas = 0, valor = 0;
    const tot = new Map();
    for (const r of todos) { const t = M.totaisMaleta(r, precoDe); tot.set(r.id, t); pecas += t.pecas; valor += t.valor; }
    $("#sub-rev").textContent = todos.length
      ? `${fmtInt.format(todos.length)} revendedor(es) · ${fmtInt.format(pecas)} peças em maletas · ${C.formatarEuro(valor)}`
      : "Cadastre os revendedores e monte as maletas";
    $("#rev-lista").innerHTML = lista.length ? lista.map((r) => {
      const t = tot.get(r.id);
      const sub = [r.cidade, r.telefone].filter(Boolean).join(" · ") || "sem contactos";
      return `<button class="rev-item${r.id === E.revSel ? " ativo" : ""}" data-rev="${esc(r.id)}">
        <span class="avatar">${esc(iniciais(r.nome))}</span>
        <span class="rev-info"><b>${esc(r.nome)}${pendentesDe(r).length ? ` <i class="selo" title="Pedidos do app da revenda por aprovar">${pendentesDe(r).length}</i>` : ""}</b><small>${esc(sub)}</small></span>
        <span class="rev-num"><b>${fmtInt.format(t.pecas)}</b><small>pçs</small></span></button>`;
    }).join("") : todos.length
      ? `<p class="nada rev-nada">Nenhum revendedor encontrado.</p>`
      : `<div class="rev-nada">${ico("pessoas")}<p>Nenhum revendedor ainda.</p><button class="btn ouro pequeno" data-novo-rev>${ico("mais")}<span>Cadastrar o primeiro</span></button></div>`;
  }

  function desenharDetalheRev() {
    const box = $("#rev-detalhe");
    const r = E.revSel && E.revendedores.get(E.revSel);
    if (!r || r.excluido) {
      box.innerHTML = `<div class="cartao vidro rev-boas-vindas">${ico("maleta")}<h2>Maletas dos revendedores</h2>
        <p>Cadastre cada revendedor e escolha os produtos que vão na maleta dele. As peças enviadas saem do <b>estoque geral</b>
        e voltam quando forem devolvidas. As vendas ficam registadas para o acerto.</p>
        <button class="btn ouro" data-novo-rev>${ico("mais")}<span>Novo revendedor</span></button></div>`;
      return;
    }
    const t = M.totaisMaleta(r, precoDe);
    const a = M.acerto([...E.movimentos.values()], r, gastosDe);
    const itens = itensMaleta(r);
    const hist = movsDe(r.id).slice(0, 40);
    const todosMovs = [...E.movimentos.values()];
    const eur = (x) => esc(C.formatarEuro(x || 0));
    const tel = String(r.telefone || "").replace(/[^\d+]/g, "");
    const contato = [r.telefone && (tel ? `<a class="tel" href="tel:${esc(tel)}">${esc(r.telefone)}</a>` : esc(r.telefone)),
      r.email && `<a class="tel" href="mailto:${esc(r.email)}">${esc(r.email)}</a>`, r.cidade && esc(r.cidade), r.documento && esc(`Doc. ${r.documento}`)].filter(Boolean);
    const kpi = (rot, val, sub, extra = "") => `<div class="kpi vidro ${extra}"><small>${rot}</small><b>${val}</b><span>${sub}</span></div>`;
    box.innerHTML = `
      <button class="btn fantasma pequeno so-mobile rev-voltar" data-voltar>${ico("voltar")}<span>Revendedores</span></button>
      <div class="cartao vidro rev-cab">
        <div class="rev-cab-topo">
          <span class="avatar grande">${esc(iniciais(r.nome))}</span>
          <div class="rev-cab-txt"><h2>${esc(r.nome)}</h2>
            <p>${contato.join(" · ") || "Sem contactos"} · fica com ${esc(C.formatarPct(r.comissao || 0))} do lucro</p>
            ${r.observacao ? `<p class="obs">${esc(r.observacao)}</p>` : ""}</div>
          <div class="linha-acoes">
            <button class="btn pequeno" data-r="editar">${ico("editar")}<span>Editar</span></button>
            <button class="btn pequeno" data-r="imprimir" ${itens.length ? "" : "disabled"}>${ico("imprimir")}<span>Romaneio</span></button>
            <button class="btn-ico" data-r="excluir" title="Excluir revendedor">${ico("lixo")}</button>
          </div>
        </div>
        <div class="kpis mini">
          ${kpi("Peças na maleta", fmtInt.format(t.pecas), `${fmtInt.format(t.itens)} produto(s)`)}
          ${kpi("Valor da maleta", eur(t.valor), "preço de venda atual", "ouro")}
          ${kpi("Vendas em aberto", eur(a.vendido), `${fmtInt.format(a.pecas)} peça(s)`)}
          ${kpi("A receber", eur(a.aReceber), `revendedor fica com ${eur(a.comissao)}`)}
        </div>
      </div>
      ${htmlRevenda(r)}
      <div class="cartao vidro">
        <div class="cartao-topo"><h3>Maleta <small>${fmtInt.format(itens.length)} produto(s) · ${fmtInt.format(t.pecas)} pçs</small></h3>
          <div class="linha-acoes">
            ${itens.length ? `<button class="btn pequeno" data-r="devolver-tudo">${ico("desfazer")}<span>Devolver tudo</span></button>` : ""}
            <button class="btn ouro pequeno" data-r="adicionar">${ico("mais")}<span>Adicionar produtos</span></button>
          </div></div>
        ${itens.length ? `<p class="ajuda conf-ajuda">Conferência: marque as peças que o revendedor diz que <b>vendeu</b> (e quantas, se tiver mais de uma).
            As que não forem marcadas continuam na maleta.</p>
          <div class="mal-filtro"><label class="busca vidro">${ico("busca")}<input id="mal-busca" type="search" placeholder="Filtrar por código ou nome…" autocomplete="off" spellcheck="false" enterkeyhint="done"
            value="${esc(E.malBusca.rev === r.id ? E.malBusca.txt : "")}" title="Enter com um só resultado marca 1 peça como vendida"></label><small id="mal-cont"></small></div>
          <div class="tabela-box"><table class="tabela conferencia">
          <thead><tr><th class="sel"><input type="checkbox" id="conf-todos" title="Marcar todas"></th><th class="m-esc">Código</th><th>Produto</th><th class="c">Na maleta</th>
            <th class="c">Vendidas</th><th class="n m-esc">Preço</th><th class="n m-esc">Total</th><th></th></tr></thead>
          <tbody>${itens.map(({ id, q, p }) => {
            const vivo = p && !p.excluido, pr = vivo ? precoDe(id) : 0;
            const chave = semAcento(p ? [p.codigo, p.codigo_fabri, p.codigo_red, p.nome].join(" ") : "");
            return `<tr data-pid="${esc(id)}" data-q="${q}" data-busca="${esc(chave)}"${vivo ? "" : ' class="morto"'}>
              <td class="sel"><input type="checkbox" class="conf-cx" aria-label="Vendida"></td>
              <td class="cod m-esc">${esc(p ? (p.codigo || p.codigo_fabri || "—") : "—")}</td>
              <td>${esc(p ? p.nome : "Produto removido")}${vivo ? "" : ' <span class="etiqueta">excluído</span>'}</td>
              <td class="c"><b>${fmtInt.format(q)}</b></td>
              <td class="c"><input class="campo conf-qtd" inputmode="numeric" placeholder="0" aria-label="Peças vendidas" ${q === 1 ? "readonly tabindex=\"-1\"" : ""}></td>
              <td class="n m-esc">${vivo ? eur(pr) : "—"}</td><td class="n m-esc">${vivo ? eur(pr * q) : "—"}</td>
              <td class="acoes"><button class="btn pequeno fantasma" data-devolver="${esc(id)}" title="Devolver ao estoque geral">${ico("desfazer")}<span>Devolver</span></button></td></tr>`;
          }).join("")}</tbody>
          <tfoot><tr><td></td><td class="m-esc"></td><td>Total</td><td class="c">${fmtInt.format(t.pecas)}</td><td></td><td class="m-esc"></td><td class="n m-esc">${eur(t.valor)}</td><td></td></tr></tfoot>
        </table></div>
        <div class="conf-barra" id="conf-barra" hidden>
          <span id="conf-txt"></span>
          <button class="btn fantasma pequeno" data-r="conf-limpar">Limpar</button>
          <button class="btn pequeno" data-r="conf-devolver">${ico("desfazer")}<span>Devolver marcadas</span></button>
          <button class="btn ouro pequeno" data-r="conf-vender">${ico("check")}<span>Registar como vendidas</span></button>
        </div>`
        : `<p class="nada">A maleta está vazia. Clique em <b>Adicionar produtos</b> para escolher as peças do estoque geral.</p>`}
      </div>

      <div class="rev-baixo">
        <div class="cartao vidro"><h3>Acerto <small>vendas em aberto${a.desde ? " desde " + esc(dataHora(a.desde)) : ""}</small></h3>
          ${a.vendas.length ? `<div class="acerto">
              <div><small>Vendido</small><b>${eur(a.vendido)}</b><span>${fmtInt.format(a.pecas)} peça(s)</span></div>
              <div><small>Gastos das peças</small><b>${eur(a.gastos)}</b><span>custo, IVA, frete…</span></div>
              <div><small>Lucro</small><b class="${a.lucro <= 0.005 ? "neg" : ""}">${eur(a.lucro)}</b><span>vendido − gastos</span></div>
              <div><small>Revendedor (${esc(C.formatarPct(r.comissao || 0))} do lucro)</small><b>${eur(a.comissao)}</b><span>fica com ele</span></div>
              <div class="ouro"><small>A receber</small><b>${eur(a.aReceber)}</b><span>gastos + parte da loja</span></div></div>
            ${a.semLucro.length ? `<div class="aviso">${ico("alerta")}<span><b>${a.semLucro.length === 1 ? "1 venda" : a.semLucro.length + " vendas"} sem lucro</b> (${a.semLucro.map((m) => esc(m.nome)).join(", ")}): o preço não passou dos gastos, por isso o revendedor não recebe nada por ${a.semLucro.length === 1 ? "ela" : "elas"}.</span></div>` : ""}
            <div class="linha-acoes"><button class="btn ouro pequeno" data-r="acerto">${ico("check")}<span>Fazer acerto</span></button></div>`
          : `<p class="nada">Nenhuma venda em aberto. Na conferência, marque na maleta as peças que o revendedor vendeu.</p>
            ${itens.length ? `<div class="linha-acoes"><button class="btn pequeno" data-r="acerto">${ico("check")}<span>Fazer acerto / conferir maleta</span></button></div>` : ""}`}
          <p class="ajuda">O acerto é feito em 3 etapas: a loja confere a maleta, loja e revendedor resolvem o que falta e depois fecha-se o acerto.</p>
        </div>
        <div class="cartao vidro"><h3>Histórico <small>últimos movimentos</small></h3>
          <div class="historico">${hist.length ? hist.map((m) => `<div>
            <span class="tipo t-${esc(m.tipo)}">${esc(M.TIPOS[m.tipo] || m.tipo)}</span>
            <span class="h-nome" title="${esc(m.nome)}">${m.tipo === "acerto" ? `${fmtInt.format(m.qtd)} pçs · a receber ${eur(m.aReceber)}${m.conferencia ? ` · maleta conferida${m.conferencia.emAberto ? ` (${m.conferencia.emAberto} em aberto)` : ""}${m.conferencia.naoContados ? ` · ${m.conferencia.naoContados} produto(s) sem contagem` : ""}` : ""}`
              : m.tipo === "conferencia" ? `${fmtInt.format((m.conferencia || {}).contadas || 0)} pçs contadas · sem vendas${(m.conferencia || {}).emAberto ? ` · ${m.conferencia.emAberto} em aberto` : ""}${(m.conferencia || {}).naoContados ? ` · ${m.conferencia.naoContados} produto(s) sem contagem` : ""}` : `${fmtInt.format(m.qtd)}× ${esc(m.nome)}${m.pedidoId ? " · pelo app" : ""}`}</span>
            <b>${m.tipo === "venda" || m.tipo === "acerto" ? eur(m.total) : ""}</b>
            ${M.podeDesfazer(m, todosMovs, r) ? `<button class="btn fantasma pequeno h-desfazer" data-desfazer-venda="${esc(m.id)}" title="Desfazer esta venda: as peças voltam para a maleta">${ico("desfazer")}<span>Desfazer</span></button>` : "<i></i>"}
            <small>${esc(dataHora(m.em))}</small></div>`).join("") : `<p class="nada">Sem movimentos ainda.</p>`}</div>
        </div>
      </div>`;

    const acoes = {
      editar: () => editarRevendedor(r.id),
      imprimir: () => romaneio(r),
      excluir: () => excluirRevendedor(r),
      adicionar: () => abrirAdicionar(r.id),
      "devolver-tudo": () => devolverTudo(r),
      acerto: () => registrarAcerto(r),
      "conf-limpar": () => { $$("tr[data-pid]", box).forEach((tr) => definirConf(tr, 0)); atualizarConf(box); },
      "conf-vender": () => concluirConferencia(r.id, "venda", marcadas(box)),
      "conf-devolver": () => concluirConferencia(r.id, "devolucao", marcadas(box)),
    };
    $$("[data-r]", box).forEach((b) => b.onclick = acoes[b.dataset.r]);
    $$("[data-devolver]", box).forEach((b) => b.onclick = () => abrirMovItem("devolucao", r.id, b.dataset.devolver));
    $$("[data-desfazer-venda]", box).forEach((b) => b.onclick = () => desfazerVendas(r.id, [b.dataset.desfazerVenda]));
    ligarConferencia(box);
    ligarRevenda(box, r);
  }

  /* ---------- conferência da maleta: marcar o que foi vendido ---------- */
  function definirConf(tr, n) {
    const q = Number(tr.dataset.q);
    n = Math.max(0, Math.min(q, Math.trunc(Number(n) || 0)));
    $(".conf-qtd", tr).value = n ? String(n) : "";
    $(".conf-cx", tr).checked = n > 0;
    tr.classList.toggle("marcada", n > 0);
    return n;
  }

  /** [{ id, n }] das linhas marcadas. */
  function marcadas(box) {
    return $$("tr[data-pid]", box).map((tr) => ({ id: tr.dataset.pid, n: Math.trunc(Number($(".conf-qtd", tr).value) || 0) })).filter((x) => x.n > 0);
  }

  function atualizarConf(box) {
    const m = marcadas(box);
    const barra = $("#conf-barra", box);
    if (!barra) return;
    const pecas = m.reduce((s, x) => s + x.n, 0);
    const valor = m.reduce((s, x) => { const p = E.produtos.get(x.id); return s + (p && !p.excluido ? C.arred(precoDe(x.id), 2) * x.n : 0); }, 0);
    barra.hidden = !m.length;
    $("#conf-txt", box).innerHTML = `<b>${fmtInt.format(pecas)}</b> peça(s) marcada(s) em ${fmtInt.format(m.length)} produto(s) · <b>${esc(C.formatarEuro(valor))}</b>`;
    const linhas = $$("tr[data-pid]", box);
    const todos = $("#conf-todos", box);
    todos.checked = m.length === linhas.length;
    todos.indeterminate = m.length > 0 && m.length < linhas.length;
  }

  function ligarConferencia(box) {
    const tab = $(".conferencia", box);
    if (!tab) return;
    // filtro por código/nome dos itens da maleta
    const busca = $("#mal-busca", box);
    const filtrar = () => {
      const termos = semAcento(busca.value).split(/\s+/).filter(Boolean);
      E.malBusca = { rev: E.revSel, txt: busca.value };
      const linhas = $$("tbody tr[data-pid]", tab);
      let vis = 0;
      for (const tr of linhas) { const ok = termos.every((t) => tr.dataset.busca.includes(t)); tr.hidden = !ok; if (ok) vis++; }
      $("#mal-cont", box).textContent = termos.length ? `${vis} de ${linhas.length}` : "";
      return linhas.filter((tr) => !tr.hidden);
    };
    if (busca) {
      busca.addEventListener("input", filtrar);
      // Enter com um só item: marca +1 peça vendida e limpa o filtro (bom para conferir código a código)
      busca.addEventListener("keydown", (e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        const vis = filtrar();
        const termo = semAcento(busca.value).trim();
        const exato = vis.filter((tr) => { const p = E.produtos.get(tr.dataset.pid); return p && [p.codigo, p.codigo_fabri, p.codigo_red].some((c) => semAcento(c).trim() === termo); });
        const alvo = exato.length === 1 ? exato[0] : vis.length === 1 ? vis[0] : null;
        if (!alvo) return toast(vis.length ? "Vários itens: escreva o código completo." : "Nenhum item da maleta com esse código.");
        const atual = Math.trunc(Number($(".conf-qtd", alvo).value) || 0), q = Number(alvo.dataset.q);
        if (atual >= q) toast("Todas as peças deste item já estão marcadas.");
        definirConf(alvo, Math.min(q, atual + 1)); atualizarConf(box);
        busca.value = ""; filtrar(); busca.focus();
      });
      filtrar();
    }
    tab.addEventListener("change", (e) => {
      const tr = e.target.closest("tr[data-pid]");
      if (e.target.id === "conf-todos") { $$("tr[data-pid]:not([hidden])", tab).forEach((l) => definirConf(l, e.target.checked ? l.dataset.q : 0)); }
      else if (tr && e.target.classList.contains("conf-cx")) definirConf(tr, e.target.checked ? tr.dataset.q : 0);
      else if (tr && e.target.classList.contains("conf-qtd")) definirConf(tr, e.target.value);
      atualizarConf(box);
    });
    tab.addEventListener("input", (e) => {
      if (!e.target.classList.contains("conf-qtd")) return;
      const tr = e.target.closest("tr[data-pid]");
      const n = Math.trunc(Number(e.target.value) || 0);
      $(".conf-cx", tr).checked = n > 0; tr.classList.toggle("marcada", n > 0);
      atualizarConf(box);
    });
    // clicar na linha (fora dos botões/campos) marca ou desmarca a peça inteira
    tab.addEventListener("click", (e) => {
      const tr = e.target.closest("tbody tr[data-pid]");
      if (!tr || e.target.closest("input, button")) return;
      definirConf(tr, $(".conf-cx", tr).checked ? 0 : tr.dataset.q);
      atualizarConf(box);
    });
  }

  /** Desfaz vendas marcadas por engano: as peças voltam para a maleta do revendedor. */
  async function desfazerVendas(revId, ids, semPerguntar) {
    const r = E.revendedores.get(revId);
    const movs = ids.map((id) => E.movimentos.get(id)).filter((m) => m && !m.excluido);
    if (!r || !movs.length) return;
    if (!semPerguntar) {
      const pecas = movs.reduce((s, m) => s + m.qtd, 0), total = movs.reduce((s, m) => s + (Number(m.total) || 0), 0);
      const ok = await confirmar({
        titulo: "Desfazer venda", icone: "desfazer", botao: "Desfazer venda",
        texto: `Anular a venda de <b>${movs.map((m) => `${fmtInt.format(m.qtd)}× ${esc(m.nome)}`).join(", ")}</b> (${esc(C.formatarEuro(total))})?<br><br>`
          + `${pecas > 1 ? "As peças voltam" : "A peça volta"} para a maleta de <b>${esc(r.nome)}</b> e deixa${pecas > 1 ? "m" : ""} de contar no acerto.`,
      });
      if (!ok) return;
    }
    let rev = r;
    const ops = [];
    try {
      const todos = [...E.movimentos.values()];
      for (const m of movs) { const o = M.desfazerVenda(rev, m, todos, ctxMov()); rev = o.rev; ops.push(o); }
    } catch (err) { return toast(err.message, "erro"); }
    await registrarMaleta(rev, ops);
    toast(ops.length > 1 ? `${ops.length} vendas desfeitas — as peças voltaram para a maleta` : "Venda desfeita — a peça voltou para a maleta", "ok");
  }

  async function concluirConferencia(revId, tipo, lista) {
    if (!lista.length) return;
    const r = E.revendedores.get(revId);
    const venda = tipo === "venda";
    const pecas = lista.reduce((s, x) => s + x.n, 0);
    const valor = lista.reduce((s, x) => { const p = E.produtos.get(x.id); return s + (p && !p.excluido ? C.arred(precoDe(x.id), 2) * x.n : 0); }, 0);
    const linhas = lista.map((x) => { const p = E.produtos.get(x.id); return `<li>${x.n}× ${esc(p ? p.nome : "Produto removido")}${venda && p && !p.excluido && semLucro(p) ? ` <span class="neg">— sem lucro</span>` : ""}</li>`; }).join("");
    const nSem = venda ? lista.filter((x) => { const p = E.produtos.get(x.id); return p && !p.excluido && semLucro(p); }).length : 0;
    const ok = await confirmar({
      titulo: venda ? "Registar vendas" : "Devolver ao estoque geral", icone: venda ? "check" : "desfazer", botao: venda ? "Registar vendas" : "Devolver",
      texto: venda
        ? `Registar <b>${fmtInt.format(pecas)} peça(s)</b> como vendidas por <b>${esc(r.nome)}</b>, no total de <b>${esc(C.formatarEuro(valor))}</b>?<ul class="conf-lista">${linhas}</ul>`
          + (nSem ? `<div class="aviso">${ico("alerta")}<span>${nSem === 1 ? "1 produto não dá" : nSem + " produtos não dão"} lucro: o revendedor não recebe nada por ${nSem === 1 ? "ele" : "eles"}.</span></div><br>` : "")
          + `As restantes continuam na maleta.`
        : `Devolver <b>${fmtInt.format(pecas)} peça(s)</b> da maleta de <b>${esc(r.nome)}</b> ao estoque geral?<ul class="conf-lista">${linhas}</ul>`,
    });
    if (!ok) return;
    let rev = E.revendedores.get(revId);
    const ops = [];
    try {
      for (const { id, n } of lista) {
        const p = E.produtos.get(id);
        const o = venda ? M.vender(rev, id, p, n, p && !p.excluido ? C.arred(precoDe(id), 2) : 0, ctxMov(), p && !p.excluido ? C.arred(gastosDe(id), 4) : undefined) : M.devolver(rev, id, p, n, ctxMov());
        rev = o.rev; ops.push(o);
      }
    } catch (err) { return toast(err.message, "erro"); }
    await registrarMaleta(rev, ops);
    if (venda) toast(`${fmtInt.format(pecas)} peça(s) registada(s) como vendidas`, "ok",
      { texto: "Desfazer", fn: () => desfazerVendas(revId, ops.map((o) => o.mov.id), true) });
    else toast(`${fmtInt.format(pecas)} peça(s) devolvida(s) ao estoque geral`, "ok");
  }

  function editarRevendedor(id) {
    const r = id ? E.revendedores.get(id) : null;
    const v = (k) => esc(r ? r[k] || "" : "");
    abrirModal({
      titulo: r ? "Editar revendedor" : "Novo revendedor", icone: "pessoas",
      corpoHtml: `<div class="form">
          <label class="f largo"><span>Nome *</span><input class="campo" id="rv-nome" value="${v("nome")}" autocomplete="off"></label>
          <label class="f"><span>Telefone / WhatsApp</span><input class="campo" id="rv-telefone" value="${v("telefone")}" inputmode="tel" autocomplete="off"></label>
          <label class="f"><span>E-mail</span><input class="campo" id="rv-email" value="${v("email")}" type="email" autocomplete="off"></label>
          <label class="f largo"><span>Gmail para o app da revenda</span><input class="campo" id="rv-gmail" value="${v("gmail")}" type="email" autocomplete="off" placeholder="ex.: nome@gmail.com — vazio = sem acesso ao app"></label>
          <label class="f"><span>Cidade / zona</span><input class="campo" id="rv-cidade" value="${v("cidade")}" autocomplete="off"></label>
          <label class="f"><span>Documento (NIF / CPF)</span><input class="campo" id="rv-documento" value="${v("documento")}" autocomplete="off"></label>
          <label class="f"><span>Parte do revendedor (% do lucro)</span><span class="sufixo"><input class="campo" id="rv-comissao" inputmode="decimal" value="${esc(numEdicao((r ? r.comissao || 0 : 0) * 100))}" placeholder="ex.: 30"><em>%</em></span></label>
          <label class="f largo"><span>Observações</span><textarea class="campo" id="rv-obs" rows="2">${v("observacao")}</textarea></label>
        </div>
        <p class="ajuda">O acerto é sobre o lucro: lucro = vendido − gastos das peças; o revendedor fica com esta % do lucro e a loja recebe os gastos + o resto. Ex.: 50 = meio a meio do lucro.</p>`,
      botoes: [
        { texto: "Cancelar", classe: "fantasma" },
        {
          texto: r ? "Guardar" : "Cadastrar", classe: "ouro", acao: async (el) => {
            const nome = $("#rv-nome", el).value.trim();
            if (!nome) throw new Error("Escreva o nome do revendedor.");
            const txtCom = $("#rv-comissao", el).value.trim();
            const com = txtCom ? C.parsePercentagem(txtCom, NaN) : 0;
            if (!Number.isFinite(com) || com < 0 || com > 1) throw new Error("Parte do revendedor inválida (use de 0 a 100%).");
            const campo = (k) => $("#rv-" + k, el).value.trim();
            const gmail = campo("gmail").toLowerCase();
            if (gmail && !gmailValido(gmail)) throw new Error("Gmail inválido. Escreva o endereço completo (ex.: nome@gmail.com) ou deixe vazio.");
            const novo = Object.assign({ id: novoId(), maleta: {}, criadoEm: agora() }, r || {}, {
              nome, telefone: campo("telefone"), email: campo("email"), cidade: campo("cidade"),
              documento: campo("documento"), comissao: C.arred(com, 6), observacao: $("#rv-obs", el).value.trim(), gmail,
            });
            const gmailMudou = gmail !== String((r && r.gmail) || "").toLowerCase();
            await gravarColecao("revendedores", [novo]);
            E.revSel = novo.id;
            if (E.vista !== "revendedores") irPara("revendedores"); else desenharRevendedores();
            abrirDetalheRev(true);
            toast(r ? "Revendedor atualizado" : `${nome} cadastrado(a)`, "ok");
            if (gmailMudou) {
              if (gmail) toast(Drive.compartilhado() ? "O app da revenda só é ligado no PC da conta dona dos dados." : `A maleta vai ser compartilhada com ${gmail} na sincronização.`, "ok");
              if (Drive.temToken()) setTimeout(() => Sync.executar(false), 400);
            }
          },
        },
      ],
    });
  }

  async function excluirRevendedor(r) {
    const t = M.totaisMaleta(r, precoDe);
    const ok = await confirmar({
      titulo: "Excluir revendedor", perigo: true, botao: "Excluir", icone: "lixo",
      texto: `Excluir <b>${esc(r.nome)}</b>?` + (t.pecas ? ` As <b>${fmtInt.format(t.pecas)} peça(s)</b> da maleta voltam para o estoque geral.` : "") +
        " O histórico de movimentos continua guardado. A exclusão também é enviada aos outros PCs.",
    });
    if (!ok) return;
    const { rev, ops } = devolverItens(r);
    await registrarMaleta(Object.assign({}, rev, { excluido: true }), ops);
    E.revSel = null;
    abrirDetalheRev(false);
    desenharRevendedores();
    toast(`${r.nome} excluído(a)`, "ok");
  }

  function devolverItens(r) {
    let rev = r;
    const ops = [];
    for (const { id, q } of itensMaleta(r)) { const o = M.devolver(rev, id, E.produtos.get(id), q, ctxMov()); rev = o.rev; ops.push(o); }
    return { rev, ops };
  }

  async function devolverTudo(r) {
    const t = M.totaisMaleta(r, precoDe);
    const ok = await confirmar({
      titulo: "Devolver tudo", botao: "Devolver tudo", icone: "desfazer",
      texto: `Devolver as <b>${fmtInt.format(t.pecas)} peça(s)</b> da maleta de <b>${esc(r.nome)}</b> ao estoque geral?`,
    });
    if (!ok) return;
    const { rev, ops } = devolverItens(r);
    await registrarMaleta(rev, ops);
    toast(`${fmtInt.format(t.pecas)} peça(s) devolvida(s) ao estoque geral`, "ok");
  }

  function abrirMovItem(tipo, revId, pid) {
    const r = E.revendedores.get(revId), p = E.produtos.get(pid);
    const tem = M.qtdNaMaleta(r, pid);
    const venda = tipo === "venda";
    const preco = p && !p.excluido ? precoDe(pid) : 0;
    const nome = p ? p.nome : "Produto removido";
    const lerQtd = (el) => Math.trunc(C.avaliarExpressao($("#mv-qtd", el).value, NaN));
    const lerPreco = (el) => C.avaliarExpressao($("#mv-preco", el).value, NaN);
    abrirModal({
      titulo: venda ? "Registar venda" : "Devolver ao estoque geral", icone: venda ? "check" : "desfazer",
      corpoHtml: `<p><b>${esc(nome)}</b> · na maleta de ${esc(r.nome)}: <b>${fmtInt.format(tem)}</b> peça(s)</p>
        <div class="form">
          <label class="f"><span>Quantidade</span><input class="campo" id="mv-qtd" value="${venda ? 1 : tem}" inputmode="numeric" autocomplete="off"></label>
          ${venda ? `<label class="f"><span>Preço de venda unitário</span><span class="sufixo"><input class="campo" id="mv-preco" value="${esc(numEdicao(preco, 2))}" autocomplete="off"><em>€</em></span></label>` : ""}
        </div>
        ${venda ? `<div class="resultado" id="mv-prev">—</div>` : `<p class="ajuda">As peças voltam para o estoque geral do produto.</p>`}`,
      botoes: [
        { texto: "Cancelar", classe: "fantasma" },
        {
          texto: venda ? "Registar venda" : "Devolver", classe: "ouro", acao: async (el) => {
            const q = lerQtd(el), atual = E.revendedores.get(revId);
            let o;
            if (venda) {
              const pu = lerPreco(el);
              if (!Number.isFinite(pu) || pu < 0) throw new Error("Preço inválido.");
              o = M.vender(atual, pid, E.produtos.get(pid), q, C.arred(pu, 2), ctxMov(), E.calc.has(pid) ? C.arred(gastosDe(pid), 4) : undefined);
            } else o = M.devolver(atual, pid, E.produtos.get(pid), q, ctxMov());
            await registrarMaleta(o.rev, [o]);
            toast(venda ? `Venda registada: ${o.mov.qtd}× ${nome}` : `${o.mov.qtd} peça(s) devolvida(s) ao estoque geral`, "ok");
          },
        },
      ],
      aoAbrir: (el) => {
        if (!venda) return;
        const prev = () => {
          const q = lerQtd(el), pu = lerPreco(el);
          $("#mv-prev", el).innerHTML = q > 0 && Number.isFinite(pu) ? `Total da venda: <b>${esc(C.formatarEuro(q * pu))}</b>` : "—";
        };
        $$("input", el).forEach((i) => i.addEventListener("input", prev));
        prev();
      },
    });
  }

  function abrirAdicionar(revId) {
    if (!E.calc.size) return toast("Ainda não há produtos cadastrados.");
    let adicionadas = 0;
    const el = abrirModal({
      titulo: `Adicionar à maleta · ${E.revendedores.get(revId).nome}`, icone: "maleta", largo: true,
      corpoHtml: `<label class="busca vidro ad-busca">${ico("busca")}<input id="ad-busca" type="search" placeholder="${dicaTecla("Pesquisar nome ou código… (Enter com o código exato põe 1 peça)")}" autocomplete="off" spellcheck="false"></label>
        <label class="check"><input type="checkbox" id="ad-so-estoque" checked> Mostrar só produtos com estoque geral</label>
        <div class="ad-lista" id="ad-lista"></div>
        <div class="resultado" id="ad-res">Escolha a quantidade e clique em <b>+</b> para pôr na maleta.</div>`,
      botoes: [{ texto: "Concluir", classe: "" }],
    });
    const lista = $("#ad-lista", el), busca = $("#ad-busca", el);

    const desenhar = () => {
      const termos = semAcento(busca.value).split(/\s+/).filter(Boolean);
      const so = $("#ad-so-estoque", el).checked;
      const res = [];
      for (const p of E.produtos.values()) {
        if (p.excluido || (so && !(p.quantidade > 0))) continue;
        if (termos.length && !termos.every((t) => E.busca.get(p.id).includes(t))) continue;
        res.push(p);
      }
      res.sort((a, b) => colator.compare(a.nome, b.nome));
      const mostra = res.slice(0, 80);
      const rev = E.revendedores.get(revId);
      const topo = lista.scrollTop;
      lista.innerHTML = mostra.length ? mostra.map((p) => {
        const tem = M.qtdNaMaleta(rev, p.id), pode = p.quantidade > 0;
        return `<div class="ad-item${pode ? "" : " sem"}" data-id="${esc(p.id)}">
          <span class="ad-cod">${esc(p.codigo || p.codigo_fabri || "—")}</span>
          <span class="ad-nome" title="${esc(p.nome)}">${esc(p.nome)}<small>${esc(p.tipo)} · ${esc(C.formatarEuro(precoDe(p.id)))}</small></span>
          <span class="ad-num"><b>${fmtInt.format(p.quantidade)}</b><small>no estoque</small></span>
          <span class="ad-num">${tem ? `<b class="ouro">${fmtInt.format(tem)}</b><small>na maleta</small>` : ""}</span>
          <input class="campo ad-qtd" value="1" inputmode="numeric" aria-label="Quantidade" ${pode ? "" : "disabled"}>
          <button class="btn-ico ad-mais" data-add title="Pôr na maleta" ${pode ? "" : "disabled"}>${ico("mais")}</button></div>`;
      }).join("") + (res.length > mostra.length ? `<p class="nada">A mostrar ${mostra.length} de ${fmtInt.format(res.length)}. Escreva mais para filtrar.</p>` : "")
        : `<p class="nada">Nenhum produto encontrado${so ? " com estoque geral" : ""}.</p>`;
      lista.scrollTop = topo;
    };

    const adicionar = async (id, q) => {
      try {
        const o = M.enviar(E.revendedores.get(revId), E.produtos.get(id), q, ctxMov());
        await registrarMaleta(o.rev, [o]);
        adicionadas += o.mov.qtd;
        $("#ad-res", el).innerHTML = `${ico("check")} <b>${esc(o.mov.qtd)}× ${esc(o.mov.nome)}</b> na maleta · ${fmtInt.format(adicionadas)} peça(s) adicionada(s) agora`;
        desenhar();
      } catch (err) { toast(err.message, "erro"); }
    };
    const qtdDe = (item) => Math.trunc(C.avaliarExpressao($(".ad-qtd", item).value, NaN));

    busca.addEventListener("input", debounce(() => { lista.scrollTop = 0; desenhar(); }, 100));
    $("#ad-so-estoque", el).addEventListener("change", desenhar);
    busca.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault(); e.stopPropagation();
      const txt = semAcento(busca.value.trim());
      if (!txt) return;
      const exato = vivos().filter((p) => [p.codigo, p.codigo_fabri, p.codigo_red].some((c) => c && semAcento(c) === txt));
      const itens = $$(".ad-item:not(.sem)", lista);
      const alvo = exato.length === 1 ? exato[0].id : itens.length === 1 ? itens[0].dataset.id : null;
      if (!alvo) return toast(exato.length > 1 ? "Há vários produtos com esse código." : "Escolha o produto na lista.");
      busca.value = "";
      adicionar(alvo, 1).then(() => busca.focus());
    });
    lista.addEventListener("click", (e) => {
      const b = e.target.closest("[data-add]");
      if (!b) return;
      const item = b.closest(".ad-item");
      adicionar(item.dataset.id, qtdDe(item));
    });
    lista.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || !e.target.classList.contains("ad-qtd")) return;
      e.preventDefault(); e.stopPropagation();
      const item = e.target.closest(".ad-item");
      adicionar(item.dataset.id, qtdDe(item));
    });
    desenhar();
    busca.focus();
  }

  /* ---------- acerto em 3 etapas ----------
   * 1) a loja confere a maleta (conta as peças) e as vendas já registadas;
   * 2) loja e revendedor resolvem juntos o que falta (vendida, já devolvida ou continua em aberto);
   * 3) fechamento: resumo das contas e registo do acerto pago. Nada é gravado antes do passo 3. */
  function registrarAcerto(r) {
    const pendVendas = pendentesDe(r).filter((it) => it.tipo === "venda");
    if (pendVendas.length) {
      return toast(`${r.nome} informou ${pendVendas.length === 1 ? "1 venda" : pendVendas.length + " vendas"} pelo app que ainda não ${pendVendas.length === 1 ? "foi aprovada" : "foram aprovadas"}. Aprove ou recuse antes de fazer o acerto.`, "erro");
    }
    const revId = r.id;
    const eur = (x) => esc(C.formatarEuro(x || 0));
    const nomeP = (x) => (x.p ? x.p.nome : "Produto removido");
    const codP = (x) => (x.p ? (x.p.codigo || x.p.codigo_fabri || "—") : "—");
    const vivo = (x) => x.p && !x.p.excluido;
    const itens = itensMaleta(r).sort((a, b) => colator.compare(nomeP(a), nomeP(b)));
    const contado = new Map();        // id → peças contadas na maleta (vazio = ainda não contado)
    const resol = new Map();          // id → { vend, dev } das peças em falta
    let passo = 1, busca1 = "";       // busca1: pesquisa da etapa 1 (código ou nome)
    const chaveBusca = (x) => semAcento(x.p ? [x.p.codigo, x.p.codigo_fabri, x.p.codigo_red, x.p.nome, x.p.tipo].join(" ") : "");

    const falta = (x) => Math.max(0, x.q - (contado.has(x.id) ? contado.get(x.id) : x.q));
    const comFalta = () => itens.filter((x) => falta(x) > 0);
    const porContar = () => itens.filter((x) => !contado.has(x.id)).length;

    /** Simula as decisões da etapa 2 (sem gravar) e calcula o acerto resultante. */
    function simular() {
      let rev = E.revendedores.get(revId);
      const ops = [];
      let emAberto = 0;
      for (const x of comFalta()) {
        const f = falta(x), d = resol.get(x.id) || { vend: f, dev: 0 };
        if (d.vend > 0) {
          const o = M.vender(rev, x.id, x.p, d.vend, vivo(x) ? C.arred(precoDe(x.id), 2) : 0, ctxMov(), vivo(x) ? C.arred(gastosDe(x.id), 4) : undefined);
          o.mov.conferencia = true; rev = o.rev; ops.push(o);
        }
        if (d.dev > 0) { const o = M.devolver(rev, x.id, x.p, d.dev, ctxMov()); rev = o.rev; ops.push(o); }
        emAberto += f - d.vend - d.dev;
      }
      const movs = [...E.movimentos.values()].concat(ops.filter((o) => o.mov.tipo === "venda").map((o) => o.mov));
      return { rev, ops, emAberto, a: M.acerto(movs, rev, gastosDe) };
    }

    /** Caixa "o que esta etapa faz", no topo de cada etapa. */
    const explica = (titulo, fazer, faz, nota) => `<div class="ac-explica">
        <b class="ac-explica-tit">${titulo}</b>
        <p><span class="ac-rot">O que fazer</span>${fazer}</p>
        <p><span class="ac-rot">O que esta etapa faz</span>${faz}</p>
        ${nota ? `<p class="ac-nota">${nota}</p>` : ""}</div>`;
    const passos = () => `<ol class="ac-passos">${["Conferência da loja", "Conferência com a revendedora", "Fechamento"].map((t, i) =>
      `<li class="${i + 1 === passo ? "atual" : i + 1 < passo ? "feito" : ""}"><b>${i + 1}</b><span>${t}</span></li>`).join("")}</ol>`;

    function htmlPasso1() {
      const a = M.acerto([...E.movimentos.values()], E.revendedores.get(revId), gastosDe);
      return `${passos()}
        ${explica("Etapa 1 de 3 · Conferência da loja",
          `Com a maleta de <b>${esc(r.nome)}</b> à sua frente, procure cada produto (pela pesquisa ou na lista) e escreva em <b>Contadas</b> quantas peças estão lá.
            Se estiver tudo certo, use <b>Tudo confere</b>.`,
          `Compara a sua contagem com o que o sistema diz que está na maleta e mostra a <b>diferença</b> de cada produto
            (a vermelho = faltam peças). Embaixo, mostra as <b>vendas já registadas</b> desde o último fechamento, para conferir também.`,
          `Nada é gravado nesta etapa. As peças que faltarem vão para a etapa 2.`)}
        <label class="busca vidro ac-busca">${ico("busca")}<input id="ac-busca" type="search" placeholder="Pesquisar código ou nome do produto…  (Enter vai para a contagem)" autocomplete="off" spellcheck="false" value="${esc(busca1)}"></label>
        <div class="linha-acoes ac-acoes"><button class="btn pequeno" data-ac="tudo">${ico("check")}<span>Tudo confere</span></button>
          <button class="btn fantasma pequeno" data-ac="limpar">Limpar contagem</button><small id="ac-cont"></small></div>
        <div class="ac-aviso-grande" id="ac-aviso-contagem" hidden></div>
        ${itens.length ? `<div class="tabela-box ac-tabela"><table class="tabela">
          <thead><tr><th>Código</th><th>Produto</th><th class="c">No sistema</th><th class="c">Contadas</th><th class="c">Diferença</th></tr></thead>
          <tbody>${itens.map((x) => `<tr data-id="${esc(x.id)}" data-busca="${esc(chaveBusca(x))}"><td class="cod">${esc(codP(x))}</td><td>${esc(nomeP(x))}</td><td class="c"><b>${fmtInt.format(x.q)}</b></td>
            <td class="c"><input class="campo ac-qtd" inputmode="numeric" placeholder="?" value="${contado.has(x.id) ? contado.get(x.id) : ""}" aria-label="Peças contadas"></td>
            <td class="c ac-dif"></td></tr>`).join("")}</tbody></table></div>
          <p class="nada" id="ac-nada" hidden>Nenhum produto da maleta com essa pesquisa.</p>`
          : `<p class="nada">A maleta está vazia.</p>`}
        <h4 class="ac-sub">Vendas já registadas neste período <small>${fmtInt.format(a.pecas)} peça(s) · ${eur(a.vendido)}</small></h4>
        ${a.vendas.length ? `<div class="historico ac-vendas">${a.vendas.map((m) => `<div><span class="tipo t-venda">Vendido</span>
            <span class="h-nome">${fmtInt.format(m.qtd)}× ${esc(m.nome)}${m.pedidoId ? " · pelo app" : ""}</span><b>${eur(m.total)}</b><i></i><small>${esc(dataHora(m.em))}</small></div>`).join("")}</div>`
          : `<p class="nada">Nenhuma venda registada desde o último acerto.</p>`}`;
    }

    /** Aviso grande nas etapas 2 e 3 quando a contagem ficou incompleta. */
    const avisoNaoContados = () => { const n = porContar(); return n ? `<div class="ac-aviso-grande">${ico("alerta")}<div>
        <b>${n} produto(s) não foram contados na etapa 1</b><span>Foram considerados completos (sem falta). Se quiser contá-los, clique em <b>Voltar</b>.</span></div></div>` : ""; };

    function htmlPasso2() {
      const l = comFalta();
      const extra = itens.filter((x) => contado.has(x.id) && contado.get(x.id) > x.q);
      return `${passos()}
        ${explica("Etapa 2 de 3 · Conferência com a revendedora",
          `Junto com <b>${esc(r.nome)}</b>, veja cada peça que falta e escreva quantas foram <b>Vendidas</b> e quantas <b>Já foram devolvidas à loja</b>.`,
          `<b>Vendidas</b> entram no acerto como vendas, com o preço de venda atual. <b>Já devolvidas</b> voltam ao estoque geral da loja.
            O resto fica <b>em aberto</b>: continua na maleta para resolver num próximo fechamento.`,
          `Nada é gravado ainda: só quando confirmar na etapa 3.`)}
        ${avisoNaoContados()}
        ${l.length ? `
          <div class="tabela-box ac-tabela"><table class="tabela">
          <thead><tr><th>Produto</th><th class="c">Faltam</th><th class="c">Vendidas</th><th class="c">Já devolvidas à loja</th><th class="c">Em aberto</th></tr></thead>
          <tbody>${l.map((x) => { const f = falta(x), d = resol.get(x.id) || { vend: f, dev: 0 };
            return `<tr data-id="${esc(x.id)}" data-f="${f}"><td>${esc(nomeP(x))} <small class="ac-cod">${esc(codP(x))}</small>${vivo(x) ? `<br><small>${eur(precoDe(x.id))} cada</small>` : ""}</td>
              <td class="c"><b class="neg">${fmtInt.format(f)}</b></td>
              <td class="c"><input class="campo ac-vend" inputmode="numeric" value="${d.vend}" aria-label="Vendidas"></td>
              <td class="c"><input class="campo ac-dev" inputmode="numeric" value="${d.dev}" aria-label="Já devolvidas"></td>
              <td class="c ac-aberto"></td></tr>`; }).join("")}</tbody></table></div>`
          : `<div class="aviso info">${ico("check")}<span><b>Nada em falta.</b> Todas as peças da maleta foram encontradas. Clique em <b>Seguinte</b> para ir ao fechamento.</span></div>`}
        ${extra.length ? `<div class="aviso">${ico("alerta")}<span>Há peças <b>a mais</b> na contagem (${extra.map((x) => esc(nomeP(x))).join(", ")}). Confira se vieram de outra maleta ou se o estoque precisa de correção; o acerto não muda por isso.</span></div>` : ""}`;
    }

    function htmlPasso3() {
      const { a, ops, emAberto } = simular();
      const novasV = ops.filter((o) => o.mov.tipo === "venda"), devs = ops.filter((o) => o.mov.tipo === "devolucao");
      return `${passos()}
        ${explica("Etapa 3 de 3 · Fechamento",
          a.vendas.length ? `Confira os valores abaixo. <b>Depois de receber o dinheiro</b>, clique em <b>Confirmar acerto pago</b>.`
            : `Não há vendas para acertar. Clique em <b>Concluir conferência</b> para registar a conferência da maleta.`,
          `Ao confirmar: regista as vendas e devoluções da etapa 2, <b>fecha todas as vendas do período</b> (deixam de poder ser desfeitas)
            e grava o acerto no histórico. As peças que sobram continuam na maleta da revendedora, e o próximo período começa do zero.`,
          `Pode clicar em <b>Voltar</b> para corrigir as etapas anteriores. Fechar a janela agora não grava nada.`)}
        ${avisoNaoContados()}
        ${a.vendas.length ? `<div class="acerto">
            <div><small>Vendido</small><b>${eur(a.vendido)}</b><span>${fmtInt.format(a.pecas)} peça(s)</span></div>
            <div><small>Gastos das peças</small><b>${eur(a.gastos)}</b><span>custo, IVA, frete…</span></div>
            <div><small>Lucro</small><b class="${a.lucro <= 0.005 ? "neg" : ""}">${eur(a.lucro)}</b><span>vendido − gastos</span></div>
            <div><small>Revendedor (${esc(C.formatarPct(r.comissao || 0))} do lucro)</small><b>${eur(a.comissao)}</b><span>fica com ele</span></div>
            <div class="ouro"><small>A receber</small><b>${eur(a.aReceber)}</b><span>gastos + parte da loja</span></div></div>`
          : `<div class="aviso info">${ico("alerta")}<span>Não há vendas neste período: não há valores a acertar. Ao concluir, fica registada no histórico só a <b>conferência da maleta</b> (as devoluções da etapa 2, se houver, também).</span></div>`}
        <ul class="conf-lista ac-resumo">
          <li>Vendas já registadas antes: <b>${fmtInt.format(a.vendas.length - novasV.length)}</b></li>
          ${novasV.length ? `<li>Vendas da conferência (entram agora): ${novasV.map((o) => `${o.mov.qtd}× ${esc(o.mov.nome)}`).join(", ")}</li>` : ""}
          ${devs.length ? `<li>Devolvidas ao estoque geral: ${devs.map((o) => `${o.mov.qtd}× ${esc(o.mov.nome)}`).join(", ")}</li>` : ""}
          ${emAberto ? `<li class="neg">${fmtInt.format(emAberto)} peça(s) em falta continuam na maleta, em aberto.</li>` : ""}
        </ul>
        ${a.semLucro.length ? `<div class="aviso">${ico("alerta")}<span>${a.semLucro.length} venda(s) sem lucro neste acerto: o revendedor não recebe nada por ${a.semLucro.length === 1 ? "ela" : "elas"}.</span></div>` : ""}
`;
    }

    const el = abrirModal({ titulo: `Acerto · ${r.nome}`, icone: "check", largo: true, corpoHtml: `<div id="ac-corpo"></div>`,
      botoes: [{ texto: "Voltar", classe: "fantasma", acao: () => { if (passo === 1) return; passo--; desenhar(); return false; } },
        { texto: "Seguinte", classe: "ouro", acao: avancar }] });
    const [bVoltar, bSeg] = $$(".modal-rodape .btn", el);

    function ler2() {
      $$("#ac-corpo tr[data-f]", el).forEach((tr) => {
        const f = Number(tr.dataset.f);
        const ler = (inp) => { const v = inp.value.trim(), ok = v === "" || /^\d+$/.test(v); inp.classList.toggle("invalido", !ok); return ok ? Number(v) || 0 : 0; };
        let vend = ler($(".ac-vend", tr));
        let dev = ler($(".ac-dev", tr));
        // nunca mais do que as peças em falta: o campo mostra o valor corrigido
        if (vend > f) { vend = f; $(".ac-vend", tr).value = f; }
        if (dev > f - vend) { dev = f - vend; $(".ac-dev", tr).value = dev; }
        resol.set(tr.dataset.id, { vend, dev });
        $(".ac-aberto", tr).innerHTML = f - vend - dev ? `<b class="neg">${f - vend - dev}</b>` : "0";
      });
    }

    function filtrar1() {
      const termos = semAcento(busca1).split(/\s+/).filter(Boolean);
      let n = 0;
      $$("#ac-corpo tr[data-id]", el).forEach((tr) => {
        const ok = !termos.length || termos.every((t) => tr.dataset.busca.includes(t));
        tr.hidden = !ok; if (ok) n++;
      });
      const nada = $("#ac-nada", el);
      if (nada) nada.hidden = n > 0;
    }

    function atualizar1() {
      $$("#ac-corpo tr[data-id]", el).forEach((tr) => {
        const x = itens.find((i) => i.id === tr.dataset.id), inp = $(".ac-qtd", tr), v = inp.value.trim();
        // só números inteiros contam; uma letra por engano não pode virar "0 peças" (tudo em falta)
        const valido = v === "" || /^\d+$/.test(v);
        inp.classList.toggle("invalido", !valido);
        if (!valido || v === "") contado.delete(x.id); else contado.set(x.id, Number(v));
        const d = contado.has(x.id) ? contado.get(x.id) - x.q : null;
        $(".ac-dif", tr).innerHTML = d === null ? "—" : d === 0 ? `<span class="ok">${ico("check")}</span>` : `<b class="${d < 0 ? "neg" : ""}">${d > 0 ? "+" : ""}${d}</b>`;
        tr.classList.toggle("ac-falta", d !== null && d < 0);
      });
      const n = porContar();
      $("#ac-cont", el).textContent = n ? `${n} produto(s) por contar` : "Tudo contado";
      const av = $("#ac-aviso-contagem", el);
      if (av) {
        av.hidden = !n;
        av.innerHTML = n ? `${ico("alerta")}<div><b>${n === itens.length ? "Nenhum produto foi contado" : `${n} de ${itens.length} produto(s) ainda não foram contados`}</b>
          <span>Pode avançar mesmo assim, mas os produtos sem contagem serão considerados <b>completos</b> (sem nenhuma peça em falta) e não aparecem na etapa 2.</span></div>` : "";
      }
    }

    function desenhar() {
      const c = $("#ac-corpo", el);
      c.innerHTML = passo === 1 ? htmlPasso1() : passo === 2 ? htmlPasso2() : htmlPasso3();
      bVoltar.style.visibility = passo === 1 ? "hidden" : "";
      const { a } = passo === 3 ? simular() : { a: null };
      bSeg.textContent = passo < 3 ? "Seguinte" : a && a.vendas.length ? "Confirmar acerto pago" : "Concluir conferência";
      if (passo === 1) {
        c.oninput = (e) => { if (e.target.id === "ac-busca") { busca1 = e.target.value; filtrar1(); } else atualizar1(); };
        // Enter: na pesquisa vai para a contagem do 1.º produto encontrado; numa contagem, vai para a seguinte
        // (nunca avança de etapa sem querer)
        c.onkeydown = (e) => {
          if (e.key !== "Enter") return;
          const visiveis = $$("tr[data-id]:not([hidden]) .ac-qtd", c);
          if (e.target.id === "ac-busca") { e.preventDefault(); e.stopPropagation(); if (visiveis[0]) { visiveis[0].focus(); visiveis[0].select(); } return; }
          if (e.target.classList.contains("ac-qtd")) {
            e.preventDefault(); e.stopPropagation();
            const i = visiveis.indexOf(e.target);
            if (visiveis[i + 1]) { visiveis[i + 1].focus(); visiveis[i + 1].select(); }
            else { const b = $("#ac-busca", c); if (b && b.value) { b.focus(); b.select(); } }
          }
        };
        filtrar1();
        $$("[data-ac]", c).forEach((b) => b.onclick = () => {
          itens.forEach((x) => { if (b.dataset.ac === "tudo") contado.set(x.id, x.q); else contado.delete(x.id); });
          desenhar();
        });
        atualizar1();
      } else if (passo === 2) { c.oninput = ler2; ler2(); }
      else c.oninput = null;
      if (passo !== 1) c.onkeydown = null;
      $("#ac-corpo", el).scrollIntoView({ block: "start" });
    }

    async function avancar() {
      if (passo === 1) {
        atualizar1();
        passo = 2; desenhar(); return false;
      }
      if (passo === 2) { ler2(); passo = 3; desenhar(); return false; }
      // passo 3: gravar
      const atual = E.revendedores.get(revId);
      if (!atual || atual.excluido) throw new Error("Este revendedor já não existe.");
      const { rev, ops, a, emAberto } = simular();
      if (ops.length) await registrarMaleta(rev, ops);
      const conf = { contadas: itens.reduce((s, x) => s + (contado.get(x.id) || 0), 0), faltas: comFalta().reduce((s, x) => s + falta(x), 0), emAberto, naoContados: porContar() };
      if (a.vendas.length) {
        await gravarColecao("movimentos", [Object.assign(M.fecharAcerto(E.revendedores.get(revId), a, ctxMov()), { conferencia: conf })]);
        desenharRevendedores();
        toast(`Acerto registado · a receber ${C.formatarEuro(a.aReceber)}`, "ok");
      } else {
        // sem vendas: fica registada só a conferência da maleta (não fecha nada nem mexe nos valores)
        const atualR = E.revendedores.get(revId), ctx = ctxMov();
        await gravarColecao("movimentos", [{ id: ctx.novoId(), tipo: "conferencia", revendedorId: revId, produtoId: "", nome: "", codigo: "",
          qtd: conf.contadas, em: ctx.agora, atualizadoEm: ctx.agora, dispositivo: ctx.dispositivo || "", conferencia: conf }]);
        if (atualR) desenharRevendedores();
        toast(emAberto ? `Conferência registada · ${emAberto} peça(s) continuam em aberto` : "Conferência registada: nada a acertar", "ok");
      }
    }

    desenhar();
  }

  function romaneio(r) {
    const itens = itensMaleta(r);
    if (!itens.length) return toast("A maleta está vazia.");
    let pecas = 0, total = 0;
    const linhas = itens.map(({ q, p, id }) => {
      const vivo = p && !p.excluido, pr = vivo ? precoDe(id) : 0;
      pecas += q; total += pr * q;
      return `<tr><td>${esc(p ? (p.codigo || p.codigo_fabri || "") : "")}</td><td>${esc(p ? p.nome : "Produto removido")}</td><td>${esc(p ? p.tipo : "")}</td>
        <td class="n">${q}</td><td class="n">${vivo ? esc(C.formatarEuro(pr)) : "—"}</td><td class="n">${vivo ? esc(C.formatarEuro(pr * q)) : "—"}</td></tr>`;
    }).join("");
    const contato = [r.telefone, r.email, r.cidade, r.documento && `Doc. ${r.documento}`].filter(Boolean).map(esc).join(" · ");
    imprimirHtml(`<!doctype html><html lang="pt"><head><meta charset="utf-8"><title>Maleta — ${esc(r.nome)}</title><style>
      body{font:12px/1.4 "Segoe UI",system-ui,sans-serif;color:#111;margin:28px}
      header{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;border-bottom:2px solid #b48a22;padding-bottom:10px;margin-bottom:14px}
      header .logo{height:64px;order:2}
      h1{font:600 24px Georgia,serif;margin:0;color:#8a6812} header p{margin:2px 0 0;color:#555}
      table{width:100%;border-collapse:collapse} th,td{padding:5px 8px;border-bottom:1px solid #e5dfd0;text-align:left}
      th{font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:#666} .n{text-align:right;font-variant-numeric:tabular-nums}
      tfoot td{font-weight:600;border-bottom:0} .ass{display:flex;gap:40px;margin-top:60px} .ass div{flex:1;border-top:1px solid #333;padding-top:6px;color:#444}
      @page{margin:14mm} tr{break-inside:avoid}</style></head><body>
      <header><img class="logo" src="${LOGO_IMPRESSAO()}" alt="Santa Beleza"><div><h1>Maleta de ${esc(r.nome)}</h1><p>${contato}${contato ? " · " : ""}${esc(dataHora(agora()))}</p></div></header>
      <table><thead><tr><th>Código</th><th>Produto</th><th>Categoria</th><th class="n">Qtd.</th><th class="n">Preço</th><th class="n">Total</th></tr></thead>
      <tbody>${linhas}</tbody><tfoot><tr><td></td><td>${itens.length} produto(s)</td><td></td><td class="n">${pecas}</td><td></td><td class="n">${esc(C.formatarEuro(total))}</td></tr></tfoot></table>
      <div class="ass"><div>Entregue por</div><div>Recebido por (${esc(r.nome)})</div></div></body></html>`);
  }

  /* ========================================================================
   * GAVETA (detalhes do produto)
   * ===================================================================== */
  const CORES_COMP = { custo: "#8b8475", equilibrio: "#6f8fb8", lucro: "var(--ouro)", iva: "#b77b5a", frete: "#5f9f80", embalagem: "#9b80b5", alfandega: "#9a9a9a" };
  const ROT_COMP = { custo: "Custo", equilibrio: "Ajuste", lucro: "Lucro", iva: "IVA", frete: "Frete", embalagem: "Embalagem", alfandega: "Alfândega" };

  function abrirGaveta(id) {
    E.gavetaId = id; desenharGaveta();
    $("#gaveta").classList.add("aberta"); $("#gaveta").setAttribute("aria-hidden", "false");
    Voltar.abrir("gaveta", () => fecharGaveta(true));
  }
  function fecharGaveta(deVoltar) {
    const estava = $("#gaveta").classList.contains("aberta");
    E.gavetaId = null; $("#gaveta").classList.remove("aberta"); $("#gaveta").setAttribute("aria-hidden", "true");
    delete $("#gaveta").dataset.pid; // ao abrir de novo, começa no topo
    if (estava && deVoltar !== true) Voltar.fechou("gaveta");
    if (E.vista === "produtos" && !ehToque.matches) grade.focar();
  }

  function htmlComposicao(c) {
    const partes = ["custo", "lucro", "equilibrio", "iva", "frete", "embalagem", "alfandega"];
    const total = c.sugestao || 1;
    return `<div class="barra-comp">${partes.filter((k) => c[k] > 0).map((k) => `<i style="flex:${c[k] / total};background:${CORES_COMP[k]}" title="${ROT_COMP[k]}"></i>`).join("")}</div>
      <div class="legenda">${partes.map((k) => `<div><span class="ponto" style="background:${CORES_COMP[k]}"></span>${ROT_COMP[k]}<b>${esc(C.formatarEuro(c[k]))}</b></div>`).join("")}</div>
      ${c.precoManual ? `<div class="gastos-linha"><span>Preço sugestão <b>${esc(C.formatarEuro(c.sugestao))}</b></span><span>Preço de venda escrito <b>${esc(C.formatarEuro(c.venda))}</b> <small>(${c.venda >= c.sugestao ? "+" : "−"}${esc(C.formatarEuro(Math.abs(c.venda - c.sugestao)))})</small></span></div>` : ""}
      <div class="gastos-linha"><span>Gastos da loja <b>${esc(C.formatarEuro(c.gastos))}</b></span><span>Lucro para o acerto <b class="${c.margem <= 0.005 ? "neg" : ""}">${esc(C.formatarEuro(c.margem))}</b></span></div>
      ${c.margem <= 0.005 ? `<div class="aviso">${ico("alerta")}<span><b>Sem lucro:</b> o preço de venda não passa dos gastos. Aumente o lucro ou o ajuste, senão o revendedor não ganha nada com esta peça.</span></div>` : ""}`;
  }

  /**
   * Redesenha a ficha sem "saltar": se é o mesmo produto, mantém a posição da
   * rolagem e o campo onde a pessoa estava a escrever (e o cursor dentro dele).
   */
  function desenharGaveta() {
    const g = $("#gaveta");
    const mesmo = g.dataset.pid && g.dataset.pid === E.gavetaId;
    const corpo = $(".gav-corpo", g);
    const rolagem = mesmo && corpo ? corpo.scrollTop : 0;
    const ativo = mesmo && document.activeElement && g.contains(document.activeElement) ? document.activeElement : null;
    const campoAtivo = ativo && ativo.dataset ? ativo.dataset.campo : null;
    let sel = null;
    try { if (campoAtivo && ativo.selectionStart != null) sel = [ativo.selectionStart, ativo.selectionEnd]; } catch (_) { /* select/textarea sem seleção */ }
    _desenharGaveta();
    if (!E.gavetaId) return;
    g.dataset.pid = E.gavetaId;
    const novoCorpo = $(".gav-corpo", g);
    if (novoCorpo && rolagem) novoCorpo.scrollTop = rolagem;
    if (campoAtivo) {
      const el = $(`[data-campo="${campoAtivo}"]`, g);
      if (el) { el.focus({ preventScroll: true }); if (sel) { try { el.setSelectionRange(sel[0], sel[1]); } catch (_) { /* */ } } }
    }
  }

  function _desenharGaveta() {
    const p = E.produtos.get(E.gavetaId);
    const g = $("#gaveta");
    if (!p || p.excluido) { delete g.dataset.pid; fecharGaveta(); return; }
    const c = E.calc.get(p.id);
    const campo = (chave, rot, sufixo, largo) => {
      const col = COLUNAS.find((x) => x.chave === chave);
      const v = esc(valorEdicao(p, col));
      const modo = col.tipo === "int" ? "numeric" : ["real", "euro", "pct"].includes(col.tipo) ? "decimal" : "";
      return `<label class="f${largo ? " largo" : ""}"><span>${rot}</span><span class="sufixo"><input class="campo" data-campo="${chave}" value="${v}" autocomplete="off"${modo ? ` inputmode="${modo}"` : ""} enterkeyhint="done">${sufixo ? `<em>${sufixo}</em>` : ""}</span></label>`;
    };
    g.innerHTML = `
      <div class="gav-topo"><div><h2>${esc(p.nome)}</h2><p>Criado ${esc(dataHora(p.criadoEm))} · alterado ${esc(quando(p.atualizadoEm))}</p></div>
        <button class="btn-ico" data-g="fechar" title="Fechar (Esc)">${ico("x")}</button></div>
      <div class="gav-corpo">
        ${Fotos.html(p)}
        <div class="preco-destaque"><small id="g-venda-rot">${c.precoManual ? "Preço de venda" : "Preço de venda (sugestão)"}</small><div class="valor" id="g-venda">${esc(C.formatarEuro(c.venda))}</div><div id="g-comp">${htmlComposicao(c)}</div></div>
        <h3 class="titulo-sec">Identificação</h3>
        <div class="form">
          ${campo("nome", "Nome do produto", "", true)}
          ${campo("codigo", "Cód. interno")}${campo("codigo_fabri", "Cód. fabricante")}
          ${p.codigo && codigoRepetido(p) ? `<div class="f largo nota-dup">${ico("alerta")} Código repetido — também em: ${mesmoCodigo(p).map((o) => esc(o.nome)).join(" · ")}. Próximo livre: <b>${proximoCodigo()}</b></div>` : ""}
          ${campo("codigo_red", "Código RED")}
          <label class="f"><span>Categoria</span><select data-campo="tipo">${E.config.categorias.concat(E.config.categorias.includes(p.tipo) ? [] : [p.tipo])
            .map((x) => `<option ${x === p.tipo ? "selected" : ""}>${esc(x)}</option>`).join("")}</select></label>
          <div class="f largo fb-assoc" id="g-fab">${htmlAssocGaveta(p)}</div>
        </div>
        <h3 class="titulo-sec">Preço</h3>
        <div class="form">
          ${campo("valor_real", "Valor de compra", "R$")}${campo("quantidade", "Estoque geral", "pçs")}
          <label class="f"><span>Preço de venda</span><span class="sufixo"><input class="campo" data-campo="preco_venda" value="${esc(p.preco_venda > 0 ? numEdicao(p.preco_venda) : "")}" placeholder="${esc(numEdicao(c.sugestao, 2))} (sugestão)" autocomplete="off" inputmode="decimal" enterkeyhint="done"><em>€</em></span></label>
          <div class="f"><span>Preço sugestão</span><div class="nota-maleta" id="g-sugestao">${esc(C.formatarEuro(c.sugestao))}</div></div>
          ${E.emMaletas.get(p.id) ? `<div class="f largo"><span>Em maletas (${fmtInt.format(E.emMaletas.get(p.id))} pçs)</span><div class="nota-maleta">${esc(quemTem(p.id))}</div></div>` : ""}
          ${campo("lucro", "Lucro", "%")}${campo("equilibrio", "Ajuste", "€")}
          ${campo("iva", "IVA", "%")}${campo("custo_transporte", "Frete", "€")}
          ${campo("custo_embalagem", "Embalagem", "€")}${campo("iva_alfandega", "IVA alfândega", "€")}
        </div>
        <h3 class="titulo-sec">Observações</h3>
        <textarea class="campo" data-campo="observacao" rows="3">${esc(p.observacao)}</textarea>
      </div>
      <div class="gav-rodape">
        <button class="btn" data-g="duplicar">${ico("copiar")}<span>Duplicar</span></button>
        <button class="btn perigo" data-g="excluir">${ico("lixo")}<span>Excluir</span></button>
      </div>`;
    ligarAssocGaveta(g);
    $$("[data-campo]", g).forEach((inp) => {
      inp.addEventListener("input", () => previsaoGaveta(g));
      // ao escrever o código interno, o Cód. fabricante ou o RED, mostra logo se está no catálogo da fábrica
      if (["codigo", "codigo_fabri", "codigo_red"].includes(inp.dataset.campo)) inp.addEventListener("input", () => {
        const val = (k) => { const el = $(`[data-campo="${k}"]`, g); return el ? el.value : ""; };
        const caixa = $("#g-fab", g);
        if (caixa) { caixa.innerHTML = htmlAssocGaveta({ codigo: val("codigo"), codigo_fabri: val("codigo_fabri"), codigo_red: val("codigo_red") }); ligarAssocGaveta(g); }
      });
      inp.addEventListener("change", () => {
        const atual = E.produtos.get(E.gavetaId);
        try {
          const n = aplicarValor(atual, inp.dataset.campo, inp.value);
          if (n) confirmarMudancas([n], "editar produto", { refiltrar: false });
        } catch (err) { toast(err.message, "erro"); inp.value = valorEdicao(atual, COLUNAS.find((x) => x.chave === inp.dataset.campo)); }
      });
    });
    $("[data-g=fechar]", g).onclick = fecharGaveta;
    Fotos.ligar(p, g);
    $("[data-g=duplicar]", g).onclick = () => { grade.irPara(p.id); duplicar().then(() => abrirGaveta(grade.idAtivo())); };
    $("[data-g=excluir]", g).onclick = () => { grade.irPara(p.id); excluirSelecionados(); };
  }

  /* ========================================================================
   * FOTOS DOS PRODUTOS — só aparecem na ficha do produto (gaveta).
   * Ficheiro no Drive (pasta SBCadastro/Fotos) + cópia local no IndexedDB.
   * ===================================================================== */
  const MAX_FOTOS = 6;
  /** Fotos de um produto (aceita o formato antigo, com uma só foto em `foto`). */
  const fotosDe = (p) => (Array.isArray(p.fotos) ? p.fotos : (p.foto ? [p.foto] : []));
  const comFotos = (p, lista) => { const n = Object.assign({}, p, { fotos: lista }); delete n.foto; return n; };

  const Fotos = {
    urls: new Map(),   // id → URL do objeto já carregado (memória desta sessão)
    LADO: 1200,        // maior lado da foto guardada (px)
    sel: { pid: null, i: 0 }, // foto mostrada em grande na ficha

    atual(p) {
      const l = fotosDe(p);
      if (this.sel.pid !== p.id) this.sel = { pid: p.id, i: 0 };
      if (this.sel.i >= l.length) this.sel.i = Math.max(0, l.length - 1);
      return this.sel.i;
    },

    html(p) {
      const l = fotosDe(p);
      if (!l.length) return `<button class="g-foto-vazia" data-g="foto">${ico("foto")}<span>Adicionar fotos <small>(até ${MAX_FOTOS})</small></span></button>`;
      const i = this.atual(p);
      return `<div class="g-foto" id="g-foto"><span class="carregando">A carregar foto…</span>${l.length > 1 ? `<span class="g-foto-n">${i + 1}/${l.length}</span>` : ""}</div>
        <div class="g-miniaturas">${l.map((id, k) => `<button class="g-mini${k === i ? " ativa" : ""}" data-mini="${k}" title="${k === 0 ? "Foto principal" : "Ver foto " + (k + 1)}"></button>`).join("")}
          ${l.length < MAX_FOTOS ? `<button class="g-mini g-mini-mais" data-g="foto" title="Adicionar fotos">${ico("mais")}</button>` : ""}</div>
        <div class="g-foto-acoes">
          ${i > 0 ? `<button class="btn pequeno" data-g="principal">${ico("check")}<span>Usar como principal</span></button>` : `<span class="g-foto-tag">Foto principal</span>`}
          <button class="btn fantasma pequeno" data-g="sem-foto">${ico("lixo")}<span>Remover</span></button>
          <span class="g-foto-cont">${l.length}/${MAX_FOTOS}</span>
        </div>`;
    },

    ligar(p, g) {
      $$("[data-g=foto]", g).forEach((b) => b.onclick = () => this.escolher(p.id));
      const l = fotosDe(p);
      if (!l.length) return;
      const i = this.atual(p);
      $("[data-g=sem-foto]", g).onclick = () => this.remover(p.id, l[i]);
      if ($("[data-g=principal]", g)) $("[data-g=principal]", g).onclick = () => this.principal(p.id, l[i]);
      $$("[data-mini]", g).forEach((b) => {
        const k = Number(b.dataset.mini);
        this.miniatura(l[k], b);
        b.onclick = () => { this.sel = { pid: p.id, i: k }; desenharGaveta(); };
      });
      this.mostrar(l[i], $("#g-foto", g));
    },

    async obter(id) {
      if (this.urls.has(id)) return this.urls.get(id);
      let blob = await DB.lerFoto(id).catch(() => null);
      if (!blob && Drive.temToken() && navigator.onLine) {
        try { blob = await Drive.baixarFoto(id); DB.gravarFoto(id, blob).catch(() => {}); } catch (_) { blob = null; }
      }
      // foto enviada por outra conta (dados compartilhados): miniatura pública do Drive
      const url = blob ? URL.createObjectURL(blob) : (navigator.onLine ? Drive.urlFotoPublica(id) : "");
      if (url && blob) this.urls.set(id, url);
      return url;
    },

    async miniatura(id, botao) {
      const url = await this.obter(id);
      if (url && botao.isConnected) botao.style.backgroundImage = `url("${url.replace(/"/g, "%22")}")`;
    },

    async mostrar(id, caixa) {
      if (!caixa) return;
      const url = await this.obter(id);
      const p = E.produtos.get(E.gavetaId);
      if (!caixa.isConnected || !p || !fotosDe(p).includes(id)) return;
      const n = caixa.querySelector(".g-foto-n");
      if (!url) { caixa.innerHTML = `<span class="carregando">Foto indisponível sem internet</span>`; return; }
      const img = new Image();
      img.alt = "Foto do produto";
      img.decoding = "async";
      img.onload = () => { caixa.innerHTML = ""; caixa.appendChild(img); if (n) caixa.appendChild(n); };
      img.onerror = () => { caixa.innerHTML = `<span class="carregando">Não foi possível abrir a foto</span>`; };
      img.onclick = () => abrirModal({ titulo: p.nome || "Foto", icone: "foto", largo: true,
        corpoHtml: `<img class="foto-grande" src="${esc(img.src)}" alt="">`, botoes: [{ texto: "Fechar", classe: "fantasma", acao: () => {} }] });
      img.src = url;
    },

    /** Reduz a foto (o telemóvel tira fotos de vários MB) para um JPEG leve. */
    async reduzir(file) {
      let fonte;
      try { fonte = await createImageBitmap(file, { imageOrientation: "from-image" }); }
      catch (_) {
        fonte = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(`“${file.name}” não é uma imagem válida.`)); i.src = URL.createObjectURL(file); });
      }
      const w0 = fonte.width, h0 = fonte.height, k = Math.min(1, this.LADO / Math.max(w0, h0));
      const cv = document.createElement("canvas");
      cv.width = Math.round(w0 * k); cv.height = Math.round(h0 * k);
      const ctx = cv.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.drawImage(fonte, 0, 0, cv.width, cv.height);
      if (fonte.close) fonte.close();
      return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error("Não foi possível processar a foto."))), "image/jpeg", 0.82));
    },

    async escolher(pid) {
      if (!Drive.configurado()) return toast("Ligue o Google Drive (Configurações) para guardar fotos nos outros PCs.", "erro");
      if (!navigator.onLine) return toast("Sem internet: as fotos precisam de ir para o Drive.", "erro");
      const p0 = E.produtos.get(pid);
      if (!p0) return;
      const livres = MAX_FOTOS - fotosDe(p0).length;
      if (livres <= 0) return toast(`Este produto já tem ${MAX_FOTOS} fotos. Remova uma para adicionar outra.`, "erro");
      // o navegador só deixa abrir a janela de login (ou a de escolher ficheiros) logo a seguir a um clique
      if (!Drive.temToken()) {
        try { await Drive.conectar(true); toast("Ligado ao Google. Clique de novo em “Adicionar fotos”.", "ok"); }
        catch (err) { toast(err.message, "erro"); }
        return;
      }
      let files = await escolherArquivos("image/*");
      if (!files.length) return;
      if (files.length > livres) {
        toast(`Só cabem mais ${livres} foto(s) neste produto (máximo ${MAX_FOTOS}). As restantes foram ignoradas.`, "erro");
        files = files.slice(0, livres);
      }
      let feitas = 0;
      for (const [k, file] of files.entries()) {
        toast(files.length > 1 ? `A enviar foto ${k + 1} de ${files.length}…` : "A preparar a foto…");
        try {
          const blob = await this.reduzir(file);
          const base = E.produtos.get(pid);
          if (!base) return;
          const id = await Drive.enviarFoto(blob, (base.codigo ? base.codigo + " " : "") + base.nome + " " + (fotosDe(base).length + 1));
          await DB.gravarFoto(id, blob).catch(() => {});
          this.urls.set(id, URL.createObjectURL(blob));
          const atual = E.produtos.get(pid);
          const lista = fotosDe(atual).concat(id).slice(0, MAX_FOTOS);
          this.sel = { pid, i: lista.length - 1 };
          await confirmarMudancas([comFotos(atual, lista)], "foto do produto", { refiltrar: false, semHistorico: true });
          feitas++;
        } catch (err) {
          console.warn("foto", err);
          toast(err.message || String(err), "erro");
        }
      }
      if (feitas) toast(feitas > 1 ? `${feitas} fotos guardadas` : "Foto guardada", "ok");
    },

    async principal(pid, id) {
      const p = E.produtos.get(pid);
      if (!p) return;
      const lista = [id].concat(fotosDe(p).filter((x) => x !== id));
      this.sel = { pid, i: 0 };
      await confirmarMudancas([comFotos(p, lista)], "foto principal", { refiltrar: false, semHistorico: true });
    },

    async remover(pid, id) {
      const p = E.produtos.get(pid);
      if (!p || !fotosDe(p).includes(id)) return;
      if (!(await confirmar({ titulo: "Remover foto", texto: `Remover esta foto de <b>${esc(p.nome)}</b>?`, botao: "Remover", perigo: true }))) return;
      const atual = E.produtos.get(pid);
      await confirmarMudancas([comFotos(atual, fotosDe(atual).filter((x) => x !== id))], "remover foto", { refiltrar: false, semHistorico: true });
      this.esquecer(id);
    },

    /** Apaga a cópia local e, se der, o ficheiro no Drive. */
    esquecer(id) {
      const u = this.urls.get(id);
      if (u) { URL.revokeObjectURL(u); this.urls.delete(id); }
      DB.apagarFoto(id).catch(() => {});
      if (Drive.temToken()) Drive.apagarFoto(id);
    },
  };

  /**
   * Na ficha do produto da loja: o Cód. fabricante e o Código RED estão no catálogo da fábrica (SKU)?
   * Só informa — não impede usar nenhum código.
   */
  function htmlAssocGaveta(p) {
    const tit = `<span>Catálogo da fábrica${chaveCod(p.codigo) ? ` · cód. interno <b class="fb-cod">${esc(String(p.codigo).trim())}</b>` : ""}</span>`;
    if (!E.fabrica.produtos.length) return `${tit}<div class="fb-assoc-caixa fb-assoc-nada">${ico("caminhao")}<span>O catálogo da fábrica ainda não foi importado (menu <b>Fábrica</b>).</span></div>`;
    const a = associacaoFabrica(p);
    if (!a.cods.length) return `${tit}<div class="fb-assoc-caixa fb-assoc-nada">${ico("alerta")}<span>Sem Cód. fabricante nem Código RED: este produto não tem associação com os registos da fábrica.</span></div>`;
    const linhas = a.cods.map((c) => `<li>${esc(c.rot)} <b class="fb-cod">${esc(c.valor)}</b> → ${c.achados.length
      ? `<span class="fb-ok">${ico("check")}registado no catálogo da fábrica</span>`
      : `<span class="fb-nao">não tem associação com os registos da fábrica</span>`}</li>`).join("");
    const achados = a.achados.map((f) => { const im = imgsFab(f)[0];
      return `<button class="fb-assoc-item" data-abrir-fab="${esc(f.id)}" title="Abrir na área Fábrica">
        <span class="fb-assoc-img">${im ? `<img src="${esc(im)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ico("foto")}</span>
        <span class="fb-assoc-txt"><b>${esc(f.nome || "(sem nome)")}</b><small>Fábrica <b>${esc(f.origem)}</b> · SKU <b class="fb-cod">${esc(f.sku)}</b> · ID ${esc(f.pid || "—")} · ${esc(f.tipo || "")} · ${esc(precoFab(f))}${f.fora ? " · saiu da fábrica" : ""}</small></span>
        <em>Abrir na Fábrica ${ico("abrir")}</em></button>`; }).join("");
    return `${tit}<div class="fb-assoc-caixa${a.achados.length ? " fb-assoc-sim" : " fb-assoc-nada"}"><ul>${linhas}</ul>${achados}</div>`;
  }

  function ligarAssocGaveta(g) {
    $$("[data-abrir-fab]", g).forEach((b) => b.onclick = () => {
      const f = E.fabrica.produtos.find((x) => x.id === b.dataset.abrirFab);
      if (!f) return;
      Object.assign(E.fab, { busca: f.sku, origem: "", tipo: "", fora: !!f.fora, limite: 120 });
      irPara("fabrica");
      if (E.vista === "fabrica") desenharFabrica();
      abrirFichaFabrica(f.id);
    });
  }

  function previsaoGaveta(g) {
    let p = E.produtos.get(E.gavetaId);
    for (const inp of $$("[data-campo]", g)) { try { p = aplicarValor(p, inp.dataset.campo, inp.value) || p; } catch (_) { /* ignora até ficar válido */ } }
    const c = C.calcularPreco(p, E.config);
    $("#g-venda", g).textContent = C.formatarEuro(c.venda);
    if ($("#g-sugestao", g)) $("#g-sugestao", g).textContent = C.formatarEuro(c.sugestao);
    if ($("#g-venda-rot", g)) $("#g-venda-rot", g).textContent = c.precoManual ? "Preço de venda" : "Preço de venda (sugestão)";
    $("#g-comp", g).innerHTML = htmlComposicao(c);
  }

  /* ========================================================================
   * APP DA REVENDA — arquivos por revendedor no Drive + pedidos para aprovar
   * (formato dos arquivos em js/portal.js)
   * ===================================================================== */
  const URL_REVENDA = new URL("revenda/", location.href.replace(/[#?].*$/, "")).href;
  const gmailValido = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || "").trim());
  const pedidosDe = (r) => (((E.pedidos.get(r.id) || {}).doc) || {}).itens || [];
  const pendentesDe = (r) => (r ? P.pendentes(pedidosDe(r), r.decisoes) : []);
  const totalPendentes = () => revVivos().reduce((s, r) => s + pendentesDe(r).length, 0);
  /** Só aceita fotos embutidas (data:image/...) — nunca endereços de fora. */
  const fotoOk = (u) => typeof u === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(u);

  function docMaleta(r) {
    const movs = [...E.movimentos.values()];
    const itens = itensMaleta(r).map(({ id, q, p }) => ({ pid: id, p, q, preco: C.arred(precoDe(id), 2), fotos: p ? fotosDe(p) : [] }));
    const catalogo = vivos().filter((p) => p.quantidade > 0).sort((a, b) => colator.compare(a.nome, b.nome))
      .map((p) => ({ p, preco: C.arred(precoDe(p.id), 2), fotos: fotosDe(p) }));
    return P.montarMaleta({ rev: r, pedidosId: (r.portal || {}).pedidosId, itens, acerto: M.acerto(movs, r, gastosDe),
      acertos: movs.filter((m) => m.revendedorId === r.id && m.tipo === "acerto" && !m.excluido), catalogo, agora: agora() });
  }

  function atualizarSelos() {
    const n = totalPendentes();
    const nav = $('.nav-item[data-vista="revendedores"]');
    if (!nav) return;
    let b = $(".selo", nav);
    if (!n) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement("i"); b.className = "selo"; nav.appendChild(b); }
    b.textContent = n > 99 ? "99+" : String(n);
    b.title = `${n} pedido(s) do app da revenda por aprovar`;
  }

  const Portal = {
    meta: { publicados: {}, ultima: 0, erro: "" },
    emCurso: null,

    async iniciar() {
      this.meta = Object.assign(this.meta, await DB.lerMeta("portal", {}));
      if (!this.meta.publicados) this.meta.publicados = {};
      const ped = await DB.lerMeta("pedidosRevenda", {});
      for (const [id, v] of Object.entries(ped || {})) if (v && v.doc) E.pedidos.set(id, v);
      atualizarSelos();
    },

    /** Há algum revendedor com Gmail (ou com acesso a tirar)? */
    precisa() { return [...E.revendedores.values()].some((r) => (!r.excluido && gmailValido(r.gmail)) || (r.portal && r.portal.perms)); },

    sincronizar() {
      if (!this.precisa()) return Promise.resolve();
      if (this.emCurso) return this.emCurso;
      // PC com os dados compartilhados de outra conta: não cria nem compartilha arquivos (isso é do PC da conta dona),
      // mas lê os pedidos e atualiza a maleta, para os pedidos aparecerem em todos os PCs da loja
      this.emCurso = (Drive.compartilhado() ? this._sincLeitura() : this._sinc()).finally(() => { this.emCurso = null; });
      return this.emCurso;
    },

    /**
     * Vigia rápida (a cada 30 s com o app aberto): só pergunta ao Drive a data de cada arquivo de pedidos.
     * Se a revendedora mudou alguma coisa, sincroniza logo — os pedidos aparecem sem esperar pela sincronização geral.
     */
    vistos: {},
    async vigiar() {
      if (this.emCurso || this.vigiando || Sync.emCurso || !Drive.configurado() || !Drive.temToken() || !navigator.onLine || document.visibilityState !== "visible") return;
      const revs = revVivos().filter((r) => gmailValido(r.gmail) && r.portal && r.portal.pedidosId);
      if (!revs.length) return;
      this.vigiando = true;
      try {
        let mudou = false;
        for (const r of revs) {
          const fp = await Drive.metaArquivo(r.portal.pedidosId, "id,modifiedTime,trashed").catch(() => null);
          if (!fp || fp.trashed || this.vistos[r.id] === fp.modifiedTime) continue;
          this.vistos[r.id] = fp.modifiedTime;   // cada versão nova do arquivo dispara uma só vez
          const local = E.pedidos.get(r.id);
          if (!local || local.mod !== fp.modifiedTime) mudou = true;
        }
        if (mudou) {
          try { await this.sincronizar(); if (this.meta.erro) { this.meta.erro = ""; DB.gravarMeta("portal", this.meta); } }
          catch (err) { console.warn("app da revenda (vigia)", err); }
        }
      } finally { this.vigiando = false; }
    },

    /** Lê o arquivo de pedidos se mudou desde a última leitura neste PC. Devolve os pedidos novos por aprovar. */
    async _lerPedidos(r, modRemoto) {
      const local = E.pedidos.get(r.id);
      if (!modRemoto || (local && local.mod === modRemoto)) return [];
      const d = P.lerDoc(await Drive.lerTexto(r.portal.pedidosId), P.APP_PEDIDOS);
      const antes = new Set(P.pendentes(local ? local.doc.itens : [], r.decisoes).map((it) => it.id));
      E.pedidos.set(r.id, { doc: d, mod: modRemoto });
      return P.pendentes(d.itens, r.decisoes).filter((it) => !antes.has(it.id));
    },

    async _concluir(erros, mudados, novos, quem) {
      this.meta.erros = erros;
      if (mudados.length) await gravarColecao("revendedores", mudados);
      this.meta.ultima = agora();
      await DB.gravarMeta("portal", this.meta);
      await DB.gravarMeta("pedidosRevenda", Object.fromEntries(E.pedidos));
      atualizarSelos();
      if (novos) {
        const r = revVivos().find((x) => x.nome === quem[0]);
        toast(`${quem.join(", ")}: ${novos === 1 ? "1 pedido novo" : novos + " pedidos novos"} pelo app da revenda`, "ok",
          r ? { texto: "Ver", fn: () => { E.revSel = r.id; irPara("revendedores"); desenharRevendedores(); abrirDetalheRev(true); } } : undefined);
      }
      if ((novos || mudados.length) && E.vista === "revendedores") desenharRevendedores();
    },

    /** PC com os dados de outra conta: só lê os pedidos e atualiza a maleta (arquivos já criados pelo PC da conta dona). */
    async _sincLeitura() {
      const erros = {}, quem = [], semAcesso = {};
      let novos = 0;
      for (const r of [...E.revendedores.values()]) {
        const pt = r.portal || {};
        if (r.excluido || !gmailValido(r.gmail) || !pt.pedidosId) continue;
        try {
          // com a permissão drive.file, esta conta só abre os arquivos que escolheu na janela da Google
          const fp = await Drive.metaArquivo(pt.pedidosId, "id,modifiedTime,trashed");
          if (!fp || fp.trashed) {
            semAcesso[r.id] = true;
            erros[r.id] = `Este dispositivo ainda não tem acesso aos arquivos de ${r.nome}. Clique em “Dar acesso neste dispositivo” e escolha “SB Joias - Pedidos - ${r.nome}” (e também “SB Joias - Maleta - ${r.nome}”). Só é preciso uma vez.`;
            continue;
          }
          const chegaram = await this._lerPedidos(r, fp.modifiedTime);
          if (chegaram.length) { novos += chegaram.length; quem.push(r.nome); }
          // a maleta (com as aprovações feitas aqui) — se esta conta puder editar; senão fica para o PC da conta dona
          if (pt.maletaId && pt.perms && await Drive.metaArquivo(pt.maletaId, "id")) {
            const doc = docMaleta(r), ass = P.assinatura(doc);
            if (this.meta.publicados[r.id] !== ass) {
              try { await Drive.atualizarJson(pt.maletaId, JSON.stringify(doc)); this.meta.publicados[r.id] = ass; }
              catch (err) { if (err.precisaLogin) throw err; console.warn("maleta não publicada neste PC", r.nome, err); }
            }
          }
        } catch (err) {
          if (err.precisaLogin) throw err;
          console.warn("app da revenda", r.nome, err);
          erros[r.id] = err.message || String(err);
        }
      }
      this.meta.semAcesso = semAcesso;
      await this._concluir(erros, [], novos, quem);
    },

    async _sinc() {
      const pasta = await Drive.garantirSubpasta("Revendedores");
      const lista = await Drive.listarPasta(pasta);
      const porId = new Map(lista.map((f) => [f.id, f]));
      const achar = (revId, tipo) => lista.find((f) => f.appProperties && f.appProperties.revId === revId && f.appProperties.tipo === tipo);
      const mudados = [], quem = [];
      let novos = 0;
      const erros = {};
      for (const r0 of [...E.revendedores.values()]) {
        const pt = Object.assign({}, r0.portal || {});
        let mudou = false;
        const ativo = !r0.excluido && gmailValido(r0.gmail);
        const gmail = ativo ? r0.gmail.trim().toLowerCase() : "";
        // cada revendedor à parte: um Gmail errado não impede os outros de atualizar
        try {
          // tirar o acesso: revendedor excluído, sem Gmail ou com Gmail trocado
          if (pt.perms && (!ativo || pt.gmail !== gmail)) {
            for (const [fid, permId] of Object.entries(pt.perms)) await Drive.removerPermissao(fid, permId);
            delete pt.perms; delete pt.gmail; mudou = true;
          }
          if (!ativo) continue;
          // os arquivos levam o id do revendedor: dois PCs nunca criam cópias
          if (!pt.maletaId || !porId.has(pt.maletaId)) {
            const f = achar(r0.id, "maleta");
            pt.maletaId = f ? f.id : (await Drive.criarJson(P.nomeArquivo("maleta", r0.nome), pasta, "{}", { revId: r0.id, tipo: "maleta" })).id;
            delete this.meta.publicados[r0.id]; mudou = true;
          }
          if (!pt.pedidosId || !porId.has(pt.pedidosId)) {
            const f = achar(r0.id, "pedidos");
            pt.pedidosId = f ? f.id : (await Drive.criarJson(P.nomeArquivo("pedidos", r0.nome), pasta, JSON.stringify(P.pedidosVazio(r0)), { revId: r0.id, tipo: "pedidos" })).id;
            mudou = true;
          }
          if (!pt.perms) {
            const msg = `Olá, ${r0.nome}! A SB Joias compartilhou a sua maleta com você.\n\nAbra o app da revenda: ${URL_REVENDA}\nEntre com esta conta Google e toque em "Abrir minha maleta".`;
            const perms = {};
            perms[pt.maletaId] = await Drive.compartilhar(pt.maletaId, gmail, "reader", msg);
            perms[pt.pedidosId] = await Drive.compartilhar(pt.pedidosId, gmail, "writer", "");
            Object.assign(pt, { perms, gmail, compartilhadoEm: agora() });
            mudou = true;
          }
          const r = Object.assign({}, r0, { portal: pt });
          // publicar a maleta (só se mudou alguma coisa)
          const doc = docMaleta(r);
          const ass = P.assinatura(doc);
          if (this.meta.publicados[r.id] !== ass) {
            await Drive.atualizarJson(pt.maletaId, JSON.stringify(doc));
            this.meta.publicados[r.id] = ass;
          }
          // ler os pedidos (só se o arquivo mudou)
          const fp = porId.get(pt.pedidosId);
          const chegaram = await this._lerPedidos(r, fp && fp.modifiedTime);
          if (chegaram.length) { novos += chegaram.length; quem.push(r.nome); }
        } catch (err) {
          if (err.precisaLogin) throw err;
          console.warn("app da revenda", r0.nome, err);
          erros[r0.id] = /not.*google account|invalid sharing|valid email/i.test(err.message || "")
            ? `Não foi possível compartilhar com ${gmail}: confirme se é uma conta Google (Gmail).` : (err.message || String(err));
        } finally {
          if (mudou) mudados.push(Object.assign({}, r0, { portal: pt }));
        }
      }
      await this._concluir(erros, mudados, novos, quem);
    },
  };

  function descricaoPedido(it) {
    const eur = (x) => C.formatarEuro(x || 0);
    if (it.tipo === "venda") {
      const preco = E.calc.has(it.pid) ? precoDe(it.pid) : Number(it.preco) || 0;
      return `${fmtInt.format(it.qtd)}× ${it.nome || "Produto"}${it.codigo ? ` (${it.codigo})` : ""} · ${eur(preco * (Number(it.qtd) || 0))}`;
    }
    if (it.tipo === "foto") return `${(it.fotos || []).length || it.fotosRemovidas || 0} foto(s) para ${it.nome || "o produto"}${it.codigo ? ` (${it.codigo})` : ""}`;
    const itens = it.itens || [];
    return itens.length ? itens.map((x) => `${x.qtd}× ${x.nome}`).join(", ") : "Pedido de reposição";
  }

  function htmlRevenda(r) {
    const pend = pendentesDe(r);
    if (!gmailValido(r.gmail) && !pend.length) return "";
    const pt = r.portal || {};
    const estado = Drive.compartilhado() ? (pt.pedidosId ? `Este PC usa os dados de outra conta: lê os pedidos e atualiza a maleta${E.pedidos.get(r.id) ? ` · lido ${quando(Portal.meta.ultima)}` : ""}. Criar e compartilhar os arquivos é feito no PC da conta dona.` : "Este PC usa os dados de outra conta: os arquivos desta revendedora são criados no PC da conta dona na próxima sincronização dele.")
      : !Drive.temToken() ? "Entre no Google Drive para compartilhar a maleta."
      : !pt.perms ? "A preparar: a maleta é compartilhada na próxima sincronização."
      : `Compartilhado com ${pt.gmail}${Portal.meta.publicados[r.id] ? ` · atualizado ${quando(Portal.meta.ultima)}` : ""}`;
    return `<div class="cartao vidro revenda-cartao">
        <div class="cartao-topo"><h3>App da revenda <small>${pend.length ? `${fmtInt.format(pend.length)} por aprovar` : "nenhum pedido por aprovar"}</small></h3>
          <div class="linha-acoes">
            <button class="btn fantasma pequeno" data-sinc-revenda title="Enviar a maleta e ler os pedidos agora">${ico("sync")}<span>Atualizar</span></button>
            <button class="btn fantasma pequeno" data-link-revenda title="Copiar o endereço do app para mandar à revendedora">${ico("copiar")}<span>Link do app</span></button>
          </div></div>
        <p class="ajuda">${esc(estado)}${Portal.meta.erro ? ` <span class="neg">· ${esc(Portal.meta.erro)}</span>` : ""}</p>
        ${(Portal.meta.erros || {})[r.id] ? `<div class="aviso">${ico("alerta")}<span>${esc(Portal.meta.erros[r.id])}</span></div>` : ""}
        ${Drive.compartilhado() && (Portal.meta.semAcesso || {})[r.id] ? `<div class="linha-acoes"><button class="btn ouro pequeno" data-dar-acesso>${ico("pessoas")}<span>Dar acesso neste dispositivo</span></button></div>` : ""}
        ${pend.length ? `<div class="ped-lista">${pend.map((it) => `<div class="ped-item" data-ped="${esc(it.id)}">
            <span class="tipo t-${esc(it.tipo)}">${esc(P.TIPOS[it.tipo] || it.tipo)}</span>
            <div class="ped-txt"><b>${esc(descricaoPedido(it))}</b>
              <small>${esc(dataHora(it.criadoEm || 0))}${it.texto ? " · " + esc(it.texto) : ""}${it.obs ? " · “" + esc(it.obs) + "”" : ""}</small>
              ${(it.fotos || []).filter(fotoOk).length ? `<div class="ped-fotos">${it.fotos.filter(fotoOk).map((u) => `<img src="${esc(u)}" alt="Foto enviada" data-ped-foto>`).join("")}</div>` : ""}</div>
            <div class="ped-acoes"><button class="btn fantasma pequeno" data-recusar>${ico("x")}<span>Recusar</span></button>
              <button class="btn ouro pequeno" data-aprovar>${ico("check")}<span>${it.tipo === "reposicao" ? "Ver e enviar" : "Aprovar"}</span></button></div></div>`).join("")}</div>`
        : ""}
      </div>`;
  }

  function ligarRevenda(box, r) {
    $$("[data-aprovar]", box).forEach((b) => b.onclick = () => aprovarPedido(r.id, b.closest("[data-ped]").dataset.ped));
    $$("[data-recusar]", box).forEach((b) => b.onclick = () => recusarPedido(r.id, b.closest("[data-ped]").dataset.ped));
    $$("[data-ped-foto]", box).forEach((im) => im.onclick = () => abrirModal({ titulo: "Foto enviada pela revendedora", icone: "foto", largo: true,
      corpoHtml: `<img class="foto-grande" src="${esc(im.src)}" alt="">`, botoes: [{ texto: "Fechar", classe: "fantasma" }] }));
    const ln = $("[data-link-revenda]", box);
    if (ln) ln.onclick = async () => {
      try { await navigator.clipboard.writeText(URL_REVENDA); toast("Link do app da revenda copiado", "ok"); }
      catch (_) { toast(URL_REVENDA); }
    };
    const sc = $("[data-sinc-revenda]", box);
    if (sc) sc.onclick = () => Sync.executar(true);
    const da = $("[data-dar-acesso]", box);
    if (da) da.onclick = darAcessoRevenda;
  }

  /**
   * Dispositivo com os dados de outra conta: a permissão drive.file só deixa abrir os arquivos
   * escolhidos na janela da Google. Escolher aqui os arquivos das revendedoras dá esse acesso (uma vez).
   */
  async function darAcessoRevenda() {
    try {
      const docs = await Drive.escolherNoDrive({ titulo: "Escolha os arquivos “SB Joias - Pedidos …” e “SB Joias - Maleta …” das revendedoras",
        consulta: "SB Joias", multiplos: true, chaveApi: window.SBCADASTRO_API_KEY || "" });
      if (!docs.length) return;
      const ids = new Set();
      for (const r of E.revendedores.values()) { const pt = r.portal || {}; if (pt.pedidosId) ids.add(pt.pedidosId); if (pt.maletaId) ids.add(pt.maletaId); }
      const uteis = docs.filter((d) => ids.has(d.id)).length;
      if (!uteis) return toast("Esses arquivos não são das revendedoras cadastradas. Escolha os que começam por “SB Joias - Pedidos” e “SB Joias - Maleta”.", "erro");
      toast(`Acesso dado a ${uteis} arquivo(s). A ler os pedidos…`, "ok");
      await Portal.sincronizar();
      if (E.vista === "revendedores") desenharRevendedores();
      redesenharPortalCfg();
      const falta = Object.keys(Portal.meta.semAcesso || {}).length;
      if (falta) toast(`Ainda falta${falta === 1 ? "" : "m"} ${falta} revendedora(s): clique de novo em “Dar acesso neste dispositivo”.`);
    } catch (err) { toast(err.message || String(err), "erro"); }
  }

  async function decidirPedido(revId, it, estado, extra) {
    const r = E.revendedores.get(revId);
    const decisoes = Object.assign(P.podarDecisoes(r.decisoes, agora()), { [it.id]: Object.assign({ estado, em: agora() }, extra || {}) });
    await gravarColecao("revendedores", [Object.assign({}, r, { decisoes })]);
    atualizarSelos();
    if (E.vista === "revendedores") desenharRevendedores();
  }

  async function aprovarPedido(revId, id) {
    const r = E.revendedores.get(revId);
    const it = pedidosDe(r).find((x) => x.id === id);
    if (!it || P.estado(it, r.decisoes) !== "aguardando") return;
    if (it.tipo === "reposicao") return abrirReposicao(revId, it);
    try {
      if (it.tipo === "venda") {
        const tem = M.qtdNaMaleta(r, it.pid), pedido = Math.trunc(Number(it.qtd) || 0), q = Math.min(pedido, tem);
        if (!q) throw new Error("Esta peça já não está na maleta. Recuse o pedido.");
        const p = E.produtos.get(it.pid), vivo = p && !p.excluido;
        const preco = vivo ? C.arred(precoDe(it.pid), 2) : 0;
        const ok = await confirmar({ titulo: "Aprovar venda", icone: "check", botao: "Aprovar venda",
          texto: `Registar a venda de <b>${fmtInt.format(q)}× ${esc(p ? p.nome : it.nome)}</b> por <b>${esc(r.nome)}</b>, no total de <b>${esc(C.formatarEuro(preco * q))}</b>?`
            + (q < pedido ? `<div class="aviso" style="margin-top:10px">${ico("alerta")}<span>Ela informou ${pedido} peça(s), mas a maleta só tem ${q}. Será aprovado o que existe.</span></div>` : "")
            + (vivo && semLucro(p) ? `<div class="aviso" style="margin-top:10px">${ico("alerta")}<span>Este produto não dá lucro: a revendedora não recebe nada por ele.</span></div>` : "") });
        if (!ok) return;
        const atual = E.revendedores.get(revId);
        const o = M.vender(atual, it.pid, p, q, preco, ctxMov(), vivo ? C.arred(gastosDe(it.pid), 4) : undefined);
        o.mov.pedidoId = it.id;
        await registrarMaleta(o.rev, [o]);
        await decidirPedido(revId, it, "aprovado", q < pedido ? { nota: `Aprovadas ${q} de ${pedido} peças` } : {});
        toast(`Venda aprovada: ${q}× ${o.mov.nome}`, "ok", { texto: "Desfazer", fn: () => desfazerVendas(revId, [o.mov.id], true) });
      } else if (it.tipo === "foto") {
        const p = E.produtos.get(it.pid);
        if (!p || p.excluido) throw new Error("Esse produto já não existe. Recuse o pedido.");
        const fotos = (it.fotos || []).filter(fotoOk);
        if (!fotos.length) throw new Error("As fotos deste pedido já não estão disponíveis. Recuse e peça para enviar de novo.");
        const livres = MAX_FOTOS - fotosDe(p).length;
        if (livres <= 0) throw new Error(`“${p.nome}” já tem ${MAX_FOTOS} fotos. Remova uma na ficha do produto para aprovar.`);
        if (!Drive.temToken()) throw new Error("Entre no Google Drive (botão da nuvem) e tente de novo.");
        const usar = fotos.slice(0, livres);
        const ok = await confirmar({ titulo: "Aprovar fotos", icone: "foto", botao: "Juntar ao produto",
          texto: `Juntar ${usar.length === 1 ? "a foto enviada" : `as ${usar.length} fotos enviadas`} por <b>${esc(r.nome)}</b> às fotos de <b>${esc(p.nome)}</b>?`
            + (fotos.length > usar.length ? `<br><br>Só cabem ${usar.length} (máximo ${MAX_FOTOS} por produto).` : "") });
        if (!ok) return;
        let n = 0;
        for (const u of usar) {
          const blob = await (await fetch(u)).blob();
          const base = E.produtos.get(it.pid);
          const fid = await Drive.enviarFoto(blob, (base.codigo ? base.codigo + " " : "") + base.nome + " (revenda)");
          await DB.gravarFoto(fid, blob).catch(() => {});
          Fotos.urls.set(fid, URL.createObjectURL(blob));
          const atual = E.produtos.get(it.pid);
          await confirmarMudancas([comFotos(atual, fotosDe(atual).concat(fid).slice(0, MAX_FOTOS))], "foto da revenda", { refiltrar: false, semHistorico: true });
          n++;
        }
        await decidirPedido(revId, it, "aprovado", { nota: `${n} foto(s) adicionada(s) ao produto` });
        toast(n > 1 ? `${n} fotos adicionadas a ${p.nome}` : `Foto adicionada a ${p.nome}`, "ok");
      }
    } catch (err) { toast(err.message || String(err), "erro"); }
  }

  function recusarPedido(revId, id) {
    const r = E.revendedores.get(revId);
    const it = pedidosDe(r).find((x) => x.id === id);
    if (!it) return;
    abrirModal({
      titulo: "Recusar pedido", icone: "x",
      corpoHtml: `<p><b>${esc(P.TIPOS[it.tipo] || "Pedido")}</b> de ${esc(r.nome)}: ${esc(descricaoPedido(it))}</p>
        <label class="f"><span>Motivo (ela vê no app)</span><textarea class="campo" id="rc-motivo" rows="2" placeholder="ex.: a peça ainda está na maleta"></textarea></label>`,
      botoes: [
        { texto: "Cancelar", classe: "fantasma" },
        { texto: "Recusar pedido", classe: "perigo", acao: async (el) => {
          await decidirPedido(revId, it, "recusado", { motivo: $("#rc-motivo", el).value.trim().slice(0, 300) });
          toast("Pedido recusado", "ok");
        } },
      ],
    });
  }

  /** Pedido de reposição: escolher quantas peças de cada produto vão para a maleta. */
  function abrirReposicao(revId, it) {
    const r = E.revendedores.get(revId);
    const itens = (it.itens || []).filter((x) => x && x.pid);
    abrirModal({
      titulo: `Reposição · ${r.nome}`, icone: "maleta", largo: true,
      corpoHtml: `${it.texto ? `<p class="obs-ped">“${esc(it.texto)}”</p>` : ""}
        ${itens.length ? `<div class="tabela-box"><table class="tabela"><thead><tr><th>Produto</th><th class="c">Pedido</th><th class="c">No estoque</th><th class="c">Enviar</th></tr></thead>
          <tbody>${itens.map((x) => {
            const p = E.produtos.get(x.pid), vivo = p && !p.excluido, disp = vivo ? Math.max(0, p.quantidade || 0) : 0;
            return `<tr data-pid="${esc(x.pid)}"><td>${esc(vivo ? p.nome : (x.nome || "Produto removido"))} <small class="cod">${esc(vivo ? (p.codigo || p.codigo_fabri || "") : (x.codigo || ""))}</small></td>
              <td class="c">${fmtInt.format(Number(x.qtd) || 0)}</td><td class="c">${fmtInt.format(disp)}</td>
              <td class="c"><input class="campo rp-qtd" inputmode="numeric" value="${Math.min(disp, Math.trunc(Number(x.qtd) || 0))}" ${disp ? "" : "disabled"} aria-label="Peças a enviar"></td></tr>`;
          }).join("")}</tbody></table></div>` : `<p class="nada">O pedido não tem produtos da lista; veja o texto acima.</p>`}
        <p class="ajuda">As peças enviadas saem do estoque geral e entram na maleta, como em <b>Adicionar produtos</b>.</p>`,
      botoes: [
        { texto: "Recusar", classe: "fantasma", acao: () => { setTimeout(() => recusarPedido(revId, it.id), 50); } },
        { texto: itens.length ? "Enviar para a maleta" : "Marcar como atendido", classe: "ouro", acao: async (el) => {
          const lista = $$("tr[data-pid]", el).map((tr) => ({ pid: tr.dataset.pid, q: Math.trunc(Number($(".rp-qtd", tr).value) || 0) })).filter((x) => x.q > 0);
          if (itens.length && !lista.length) throw new Error("Escolha pelo menos 1 peça para enviar, ou recuse o pedido.");
          let rev = E.revendedores.get(revId);
          const ops = [];
          for (const { pid, q } of lista) { const o = M.enviar(rev, E.produtos.get(pid), q, ctxMov()); rev = o.rev; ops.push(o); }
          if (ops.length) await registrarMaleta(rev, ops);
          await decidirPedido(revId, it, "aprovado", { nota: ops.length ? "Enviado: " + ops.map((o) => `${o.mov.qtd}× ${o.mov.nome}`).join(", ") : "Atendido" });
          toast(ops.length ? `${ops.reduce((s, o) => s + o.mov.qtd, 0)} peça(s) enviada(s) para a maleta de ${r.nome}` : "Pedido marcado como atendido", "ok");
        } },
      ],
    });
  }

  /* ========================================================================
   * PAINEL
   * ===================================================================== */
  function desenharPainel() {
    const lista = vivos();
    let pecas = 0, valor = 0, custo = 0, lucro = 0, esg = 0, somaLucro = 0, semL = 0;
    const porCat = new Map();
    for (const p of lista) {
      const c = E.calc.get(p.id), q = Math.max(0, p.quantidade || 0);
      pecas += q; valor += c.venda * q; custo += c.custo * q; lucro += c.margem * q; somaLucro += p.lucro; if (c.margem <= 0.005) semL++;
      if (!(p.quantidade > 0)) esg++;
      const k = porCat.get(p.tipo) || { n: 0, valor: 0, pecas: 0 };
      k.n++; k.valor += c.venda * q; k.pecas += q; porCat.set(p.tipo, k);
    }
    const cats = [...porCat.entries()].sort((a, b) => b[1].valor - a[1].valor || b[1].n - a[1].n);
    const maxCat = Math.max(1, ...cats.map((c) => c[1].valor));
    const topo = lista.slice().sort((a, b) => E.calc.get(b.id).venda - E.calc.get(a.id).venda).slice(0, 8);
    const kpi = (rot, val, sub, icone, extra = "") => `<div class="kpi vidro ${extra}">${ico(icone)}<small>${rot}</small><b>${val}</b><span>${sub}</span></div>`;
    const revs = revVivos().map((r) => ({ r, t: M.totaisMaleta(r, precoDe) })).sort((a, b) => b.t.valor - a.t.valor);
    const malPecas = revs.reduce((s, x) => s + x.t.pecas, 0), malValor = revs.reduce((s, x) => s + x.t.valor, 0);
    $("#vista-painel").innerHTML = `
      <header class="topo"><div class="titulo"><h1>Painel</h1><p>Resumo de todo o inventário · ${esc(Sync.resumo())}</p></div></header>
      <div class="kpis">
        ${kpi("Produtos", fmtInt.format(lista.length), `${porCat.size} categoria(s)`, "diamante")}
        ${kpi("Estoque geral", fmtInt.format(pecas), `média ${lista.length ? fmtInt.format(Math.round(pecas / lista.length)) : 0} peças por produto`, "camadas")}
        <div class="kpi vidro clicavel" id="kpi-mal">${ico("maleta")}<small>Em maletas</small><b>${fmtInt.format(malPecas)}</b><span>${esc(C.formatarEuro(malValor))} · ${revs.length} revendedor(es)</span></div>
        ${kpi("Valor de venda do estoque", esc(C.formatarEuro(valor)), `custo ${esc(C.formatarEuro(custo))}`, "painel", "ouro")}
        ${kpi("Lucro potencial", esc(C.formatarEuro(lucro)), `margem média ${esc(C.formatarPct(lista.length ? somaLucro / lista.length : 0))}`, "calc")}
        <div class="kpi vidro clicavel" id="kpi-esg">${ico("alerta")}<small>Esgotados</small><b>${fmtInt.format(esg)}</b><span>clique para ver a lista</span></div>
        ${totalPendentes() ? `<div class="kpi vidro clicavel kpi-alerta" id="kpi-ped">${ico("maleta")}<small>Pedidos da revenda</small><b>${fmtInt.format(totalPendentes())}</b><span>vendas, fotos e reposições por aprovar</span></div>` : ""}
        ${semL ? `<div class="kpi vidro clicavel kpi-alerta" id="kpi-semlucro">${ico("alerta")}<small>Sem lucro</small><b>${fmtInt.format(semL)}</b><span>preço de venda ≤ gastos · clique para ver</span></div>` : ""}
      </div>
      <div class="painel-grade">
        <div class="cartao vidro"><h3>Estoque por categoria <small>valor de venda</small></h3>
          <div class="barras">${cats.length ? cats.map(([n, k]) => `<div class="barra-linha"><span class="rot" title="${esc(n)}">${esc(n)} <small>(${k.n})</small></span>
            <span class="trilho"><i style="width:${Math.max(2, (k.valor / maxCat) * 100)}%"></i></span><b>${esc(C.formatarEuro(k.valor))}</b></div>`).join("") : `<p class="nada">Sem dados ainda.</p>`}</div></div>
        <div class="cartao vidro"><h3>Peças de maior valor</h3>
          <div class="lista-simples">${topo.length ? topo.map((p) => `<div><span title="${esc(p.nome)}">${esc(p.nome)}</span><b>${esc(C.formatarEuro(E.calc.get(p.id).venda))}</b></div>`).join("") : `<p class="nada">Sem dados ainda.</p>`}</div></div>
        <div class="cartao vidro"><h3>Maletas dos revendedores <small>valor de venda</small></h3>
          <div class="lista-simples">${revs.length ? revs.slice(0, 10).map(({ r, t }) => `<div class="clicavel" data-abrir-rev="${esc(r.id)}"><span title="${esc(r.nome)}">${esc(r.nome)} <small>· ${fmtInt.format(t.pecas)} pçs</small></span><b>${esc(C.formatarEuro(t.valor))}</b></div>`).join("") : `<p class="nada">Nenhum revendedor cadastrado.</p>`}</div></div>
      </div>`;
    $("#vista-painel").insertAdjacentHTML("beforeend", htmlVendas());
    ligarVendas();
    $("#kpi-mal").onclick = () => irPara("revendedores");
    if ($("#kpi-ped")) $("#kpi-ped").onclick = () => { const r = revVivos().find((x) => pendentesDe(x).length); if (r) E.revSel = r.id; irPara("revendedores"); abrirDetalheRev(true); };
    $$("[data-abrir-rev]").forEach((d) => d.onclick = () => { E.revSel = d.dataset.abrirRev; irPara("revendedores"); });
    if ($("#kpi-semlucro")) $("#kpi-semlucro").onclick = () => { limparFiltros(); F.estoque = "semlucro"; $("#f-estoque").value = "semlucro"; irPara("produtos"); aplicarFiltros(); };
    $("#kpi-esg").onclick = () => { limparFiltros(); F.estoque = "sem"; $("#f-estoque").value = "sem"; irPara("produtos"); aplicarFiltros(); };
  }

  /* ---------- Painel: relatório de vendas ---------- */
  const PERIODOS = [["mes", "Este mês"], ["passado", "Mês passado"], ["30", "30 dias"], ["ano", "Este ano"], ["tudo", "Tudo"]];
  function intervaloPeriodo(k) {
    const d = new Date(), ini = (a, m) => new Date(a, m, 1).getTime();
    switch (k) {
      case "mes": return [ini(d.getFullYear(), d.getMonth()), null];
      case "passado": return [ini(d.getFullYear(), d.getMonth() - 1), ini(d.getFullYear(), d.getMonth())];
      case "30": return [agora() - 30 * 86400000, null];
      case "ano": return [ini(d.getFullYear(), 0), null];
      default: return [null, null];
    }
  }
  const revPorId = (id) => E.revendedores.get(id);
  function vendasDoPeriodo() {
    const [de, ate] = intervaloPeriodo(E.relPeriodo);
    return M.vendasNoPeriodo([...E.movimentos.values()], de, ate).sort((a, b) => b.em - a.em);
  }

  function htmlVendas() {
    const vendas = vendasDoPeriodo();
    const r = M.resumoVendas(vendas, revPorId, gastosDe);
    const limite = agora() - E.relParadas * 86400000;
    const paradas = M.pecasNasMaletas([...E.movimentos.values()], revVivos())
      .filter((x) => x.desde !== null && x.desde < limite).sort((a, b) => a.desde - b.desde);
    const pecasParadas = paradas.reduce((s, x) => s + x.qtd, 0);
    const dias = (t) => Math.floor((agora() - t) / 86400000);
    const kpi = (rot, val, sub, icone, extra = "") => `<div class="kpi vidro ${extra}">${ico(icone)}<small>${rot}</small><b>${val}</b><span>${sub}</span></div>`;
    const nada = (t) => `<p class="nada">${t}</p>`;
    return `
      <header class="topo sec-vendas"><div class="titulo"><h2>Vendas</h2><p>Vendas marcadas nas maletas dos revendedores</p></div>
        <div class="grupo"><div class="segmentado" id="rel-periodo">${PERIODOS.map(([k, t]) => `<button data-p="${k}" class="${E.relPeriodo === k ? "ativo" : ""}">${t}</button>`).join("")}</div>
        <button class="btn pequeno" id="rel-csv" ${vendas.length ? "" : "disabled"}>${ico("exportar")}<span>Exportar vendas</span></button></div></header>
      <div class="kpis">
        ${kpi("Vendido", esc(C.formatarEuro(r.total)), `${fmtInt.format(r.n)} registo(s)`, "painel", "ouro")}
        ${kpi("Peças vendidas", fmtInt.format(r.pecas), `${r.porProduto.length} produto(s) diferentes`, "diamante")}
        ${kpi("Parte dos revendedores", esc(C.formatarEuro(r.comissao)), `% do lucro · lucro total ${esc(C.formatarEuro(r.lucro))}`, "pessoas")}
        ${kpi("Fica para a loja", esc(C.formatarEuro(r.aReceber)), r.semLucro ? `${fmtInt.format(r.semLucro)} peça(s) vendidas sem lucro` : "vendido − parte dos revendedores", "calc", r.semLucro ? "kpi-alerta" : "")}
      </div>
      <div class="painel-grade tres">
        <div class="cartao vidro"><h3>Por revendedor</h3>
          <div class="lista-simples">${r.porRevendedor.length ? r.porRevendedor.map((x) => `<div class="clicavel" data-abrir-rev="${esc(x.revendedorId)}"><span title="${esc(x.nome)}">${esc(x.nome)} <small>· ${fmtInt.format(x.pecas)} pçs</small></span><b>${esc(C.formatarEuro(x.total))}</b></div>`).join("") : nada("Nenhuma venda neste período.")}</div></div>
        <div class="cartao vidro"><h3>Mais vendidos <small>peças</small></h3>
          <div class="lista-simples">${r.porProduto.length ? r.porProduto.slice(0, 12).map((x) => `<div><span title="${esc(x.nome)}">${x.codigo ? `<small>${esc(x.codigo)}</small> ` : ""}${esc(x.nome)}</span><b>${fmtInt.format(x.pecas)} · ${esc(C.formatarEuro(x.total))}</b></div>`).join("") : nada("Nenhuma venda neste período.")}</div></div>
        <div class="cartao vidro"><h3>Paradas nas maletas <small><select id="rel-dias" title="Há quanto tempo">${[15, 30, 60, 90, 180].map((n) => `<option value="${n}" ${E.relParadas === n ? "selected" : ""}>há + de ${n} dias</option>`).join("")}</select></small></h3>
          <div class="lista-simples">${paradas.length ? paradas.slice(0, 40).map((x) => { const p = E.produtos.get(x.produtoId), rv = revPorId(x.revendedorId);
            return `<div class="clicavel" data-abrir-rev="${esc(x.revendedorId)}"><span title="${esc(p ? p.nome : "Produto excluído")}">${esc(p ? p.nome : "Produto excluído")} <small>· ${esc(rv ? rv.nome : "")}${x.qtd > 1 ? ` · ${x.qtd} pçs` : ""}</small></span><b>${dias(x.desde)} dias</b></div>`; }).join("")
            + (paradas.length > 40 ? `<p class="nada">e mais ${paradas.length - 40}…</p>` : "")
            : nada(`Nenhuma peça há mais de ${E.relParadas} dias numa maleta.`)}</div>
          ${pecasParadas ? `<p class="ajuda">${fmtInt.format(pecasParadas)} peça(s) paradas no total.</p>` : ""}</div>
      </div>`;
  }

  function ligarVendas() {
    const v = $("#vista-painel");
    $$("#rel-periodo button", v).forEach((b) => b.onclick = () => { E.relPeriodo = b.dataset.p; desenharPainel(); });
    $("#rel-dias", v).onchange = (e) => { E.relParadas = Number(e.target.value); desenharPainel(); };
    $("#rel-csv", v).onclick = exportarVendas;
  }

  function exportarVendas() {
    const d = ";", cel = (x) => { const s = String(x ?? ""); return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const num = (n) => String(C.arred(Number(n) || 0, 2)).replace(".", ",");
    const linhas = [["data", "revendedor", "codigo", "produto", "quantidade", "preco_unitario_eur", "total_eur"].join(d)];
    for (const m of vendasDoPeriodo()) {
      const r = revPorId(m.revendedorId);
      linhas.push([dataHora(m.em), r ? r.nome : "", m.codigo, m.nome, m.qtd, num(m.preco), num(m.total)].map(cel).join(d));
    }
    const nome = PERIODOS.find((p) => p[0] === E.relPeriodo)[1].toLowerCase().replace(/\s+/g, "-");
    baixarArquivo(`vendas-${nome}-${new Date().toISOString().slice(0, 10)}.csv`, "﻿" + linhas.join("\r\n"), "text/csv;charset=utf-8");
  }

  /* ========================================================================
   * HISTÓRICO DE VENDAS (por mês, por fechamento, por maleta…)
   * ===================================================================== */
  const mesChave = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
  const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const nomeMes = (k) => { const [a, m] = k.split("-").map(Number); return `${MESES[m - 1]} de ${a}`; };

  /** Acertos (fechamentos) de cada revendedor, por data: revId → [{ id, em, desde }]. */
  function fechamentosPorRev() {
    const out = new Map();
    for (const m of E.movimentos.values()) {
      if (m.tipo !== "acerto" || m.excluido) continue;
      if (!out.has(m.revendedorId)) out.set(m.revendedorId, []);
      out.get(m.revendedorId).push(m);
    }
    for (const l of out.values()) { l.sort((a, b) => a.em - b.em); l.forEach((a, i) => { a._desde = i ? l[i - 1].em : 0; }); }
    return out;
  }

  /** Em que fechamento entrou a venda (o 1.º acerto do revendedor com data ≥ à da venda) — ou null se está em aberto. */
  function fechamentoDaVenda(v, fech) {
    const l = fech.get(v.revendedorId) || [];
    return l.find((a) => a.em >= v.em) || null;
  }

  function vendasFiltradas(f = E.hv) {
    const fech = fechamentosPorRev();
    const termos = semAcento(f.busca).split(/\s+/).filter(Boolean);
    let de = null, ate = null, acerto = null;
    if (f.modo === "mes") { const [a, m] = f.mes.split("-").map(Number); de = new Date(a, m - 1, 1).getTime(); ate = new Date(a, m, 1).getTime(); }
    else if (f.modo === "intervalo") { de = f.de ? new Date(f.de + "T00:00").getTime() : null; ate = f.ate ? new Date(f.ate + "T00:00").getTime() + 86400000 : null; }
    else if (f.modo === "fechamento" && f.fech && f.fech !== "aberto") acerto = E.movimentos.get(f.fech) || null;
    const out = [];
    for (const m of E.movimentos.values()) {
      if (m.tipo !== "venda" || m.excluido) continue;
      if (f.rev && m.revendedorId !== f.rev) continue;
      if ((de !== null && m.em < de) || (ate !== null && m.em >= ate)) continue;
      const a = fechamentoDaVenda(m, fech);
      if (f.modo === "fechamento") {
        if (f.fech === "aberto") { if (a) continue; }
        else if (!acerto || !a || a.id !== acerto.id) continue;
      }
      if (f.estado === "aberto" && a) continue;
      if (f.estado === "fechado" && !a) continue;
      const origem = m.pedidoId ? "app" : m.conferencia ? "fechamento" : "loja";
      if (f.origem && f.origem !== origem) continue;
      if (termos.length) {
        const r = revPorId(m.revendedorId);
        const txt = semAcento([m.codigo, m.nome, r ? r.nome : ""].join(" "));
        if (!termos.every((t) => txt.includes(t))) continue;
      }
      out.push({ m, a, origem });
    }
    return out.sort((x, y) => y.m.em - x.m.em);
  }

  /* ---------- LISTA PARA A FÁBRICA (por produto) ---------- */
  const ESTADOS_FAB = [["", "—"], ["pedir", "A pedir"], ["pedido", "Pedido à fábrica"], ["recebido", "Recebido"]];
  const itensFab = () => (E.config.fabrica && E.config.fabrica.itens) || {};
  /** Grava a edição de uma linha da lista (fica na configuração: vai para os outros PCs). `null` apaga. */
  async function salvarFab(chave, mud) {
    const itens = Object.assign({}, itensFab());
    if (mud === null) delete itens[chave];
    else itens[chave] = Object.assign({}, itens[chave], mud, { em: agora() });
    await salvarConfig({ fabrica: { itens } });
  }

  /** Início e fim (ms) do período escolhido; null = sem limite. */
  function janelaHv(f) {
    if (f.modo === "mes") { const [a, m] = f.mes.split("-").map(Number); return { de: new Date(a, m - 1, 1).getTime(), ate: new Date(a, m, 1).getTime() }; }
    if (f.modo === "intervalo") return { de: f.de ? new Date(f.de + "T00:00").getTime() : null, ate: f.ate ? new Date(f.ate + "T00:00").getTime() + 86400000 : null };
    if (f.modo === "fechamento" && f.fech && f.fech !== "aberto") {
      const a = E.movimentos.get(f.fech); if (!a) return { de: null, ate: null };
      const l = fechamentosPorRev().get(a.revendedorId) || []; const x = l.find((y) => y.id === a.id);
      return { de: x ? x._desde : null, ate: a.em + 1 };
    }
    return { de: null, ate: null };
  }

  /** Mesmos filtros, mas no período anterior de igual tamanho (para comparar). null = não há comparação. */
  function periodoAnterior(f) {
    if (f.modo === "mes") { const [a, m] = f.mes.split("-").map(Number); return Object.assign({}, f, { mes: mesChave(new Date(a, m - 2, 1).getTime()) }); }
    if (f.modo === "intervalo" && f.de && f.ate) {
      const de = new Date(f.de + "T00:00"), ate = new Date(f.ate + "T00:00");
      const dias = Math.round((ate - de) / 86400000) + 1;
      const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const nAte = new Date(de); nAte.setDate(nAte.getDate() - 1);
      const nDe = new Date(de); nDe.setDate(nDe.getDate() - dias);
      return Object.assign({}, f, { de: iso(nDe), ate: iso(nAte) });
    }
    if (f.modo === "fechamento" && f.fech && f.fech !== "aberto") {
      const a = E.movimentos.get(f.fech); if (!a) return null;
      const l = fechamentosPorRev().get(a.revendedorId) || []; const i = l.findIndex((y) => y.id === a.id);
      return i > 0 ? Object.assign({}, f, { fech: l[i - 1].id }) : null;
    }
    return null;
  }

  /** Uma linha por produto: o que saiu no período, o que entrou, estoque e o que a loja editou. */
  function linhasFabrica() {
    const f = E.hv, base = Object.assign({}, f, { busca: "", estado: "", origem: "" });
    const fa = periodoAnterior(base);
    const ant = new Map();
    if (fa) for (const x of vendasFiltradas(fa)) { const k = x.m.produtoId || "c:" + (x.m.codigo || x.m.nome); ant.set(k, (ant.get(k) || 0) + (Number(x.m.qtd) || 0)); }
    const ultima = new Map(), maletas = new Map();
    for (const m of E.movimentos.values()) if (m.tipo === "venda" && !m.excluido && m.produtoId) ultima.set(m.produtoId, Math.max(ultima.get(m.produtoId) || 0, m.em));
    for (const r of revVivos()) for (const [pid, q] of Object.entries(r.maleta || {})) if (q > 0) maletas.set(pid, (maletas.get(pid) || 0) + q);
    const itens = itensFab(), jan = janelaHv(base);
    const linhas = new Map();
    const nova = (chave, p, m) => {
      const ed = itens[chave] || {};
      return { chave, p: p && !p.excluido ? p : null, ed, qtd: 0, total: 0, revs: new Set(),
        codigo: p ? p.codigo || "" : ed.codigo || (m && m.codigo) || "", fabri: p ? p.codigo_fabri || "" : ed.codigo_fabri || "",
        red: p ? p.codigo_red || "" : ed.codigo_red || "", nome: p ? p.nome || "" : ed.nome || (m && m.nome) || "",
        tipo: p ? p.tipo || "" : ed.tipo || "", fotos: p ? fotosDe(p) : [] };
    };
    for (const x of vendasFiltradas(base)) {
      const m = x.m, k = m.produtoId || "c:" + (m.codigo || m.nome);
      if (!linhas.has(k)) linhas.set(k, nova(k, m.produtoId ? E.produtos.get(m.produtoId) : null, m));
      const l = linhas.get(k); l.qtd += Number(m.qtd) || 0; l.total += Number(m.total) || 0; l.revs.add(m.revendedorId);
    }
    // produtos que a loja juntou à lista à mão, ou com encomenda em curso
    for (const [k, ed] of Object.entries(itens)) {
      if (linhas.has(k) || !(ed.manual || ed.estado)) continue;
      const p = k.startsWith("m:") || k.startsWith("c:") ? null : E.produtos.get(k);
      if (!p && !k.startsWith("m:") && !k.startsWith("c:")) continue;
      if (p && p.excluido) continue;
      linhas.set(k, nova(k, p, null));
    }
    // "parados": todo o catálogo com peças (estoque ou maletas) e sem vendas no período
    for (const p of vivos()) if (!linhas.has(p.id) && ((p.quantidade || 0) > 0 || maletas.get(p.id))) linhas.set(p.id, nova(p.id, p, null));
    const out = [];
    for (const l of linhas.values()) {
      const pid = l.p && l.p.id;
      l.ant = fa ? ant.get(l.chave) || 0 : null;
      l.estoque = l.p ? Math.max(0, Number(l.p.quantidade) || 0) : null;
      l.maletas = pid ? maletas.get(pid) || 0 : 0;
      l.ultima = pid ? ultima.get(pid) || 0 : 0;
      l.entrou = (l.ed.entradas || []).filter((e) => (jan.de === null || e.em >= jan.de) && (jan.ate === null || e.em < jan.ate)).reduce((s, e) => s + (Number(e.qtd) || 0), 0);
      l.sugestao = l.qtd;
      l.pedir = l.ed.pedir !== undefined && l.ed.pedir !== "" ? Number(l.ed.pedir) : l.sugestao;
      l.desemp = l.qtd === 0 ? "parado" : l.ant === null ? "" : l.ant === 0 ? "novo" : l.qtd > l.ant ? "alta" : l.qtd < l.ant ? "queda" : "estavel";
      out.push(l);
    }
    return out;
  }

  const ROT_DESEMP = { alta: "▲ Em alta", queda: "▼ Em queda", estavel: "= Estável", novo: "★ Novo", parado: "Parado" };

  function filtrarFabrica(todas) {
    const f = E.hv, termos = semAcento(f.buscaP).split(/\s+/).filter(Boolean);
    const out = todas.filter((l) => {
      if (f.mostrar === "ocultos") { if (!l.ed.oculto) return false; }
      else if (l.ed.oculto) return false;
      if (!f.mostrar && !l.qtd && !l.ed.manual && !l.ed.estado) return false;
      if (f.mostrar === "vendidos" && !l.qtd) return false;
      if (f.mostrar === "parados" && l.qtd) return false;
      if ((f.mostrar === "pedir" || f.mostrar === "pedido" || f.mostrar === "recebido") && l.ed.estado !== f.mostrar) return false;
      if (f.tipo && l.tipo !== f.tipo) return false;
      if (termos.length) { const t = semAcento([l.codigo, l.fabri, l.red, l.nome, l.tipo, l.ed.nota].join(" ")); if (!termos.every((x) => t.includes(x))) return false; }
      return true;
    });
    const tend = (l) => (l.ant === null ? 0 : l.qtd - l.ant);
    const ord = {
      vendidas: (a, b) => b.qtd - a.qtd || b.total - a.total || colator.compare(a.nome, b.nome),
      menos: (a, b) => a.qtd - b.qtd || (a.ultima || 0) - (b.ultima || 0) || colator.compare(a.nome, b.nome),
      tendencia: (a, b) => tend(b) - tend(a) || b.qtd - a.qtd,
      pedir: (a, b) => b.pedir - a.pedir || b.qtd - a.qtd,
      nome: (a, b) => colator.compare(a.nome, b.nome),
      codigo: (a, b) => colator.compare(a.codigo || "~", b.codigo || "~"),
      tipo: (a, b) => colator.compare(a.tipo, b.tipo) || b.qtd - a.qtd,
    }[f.ordem] || ((a, b) => b.qtd - a.qtd);
    return out.sort(ord);
  }

  function htmlListaFabrica(linhas, todas) {
    const f = E.hv, eur = (n) => esc(C.formatarEuro(n || 0));
    const pecas = linhas.reduce((s, l) => s + l.qtd, 0), entrou = linhas.reduce((s, l) => s + l.entrou, 0);
    const aPedir = linhas.filter((l) => l.ed.estado !== "pedido" && l.ed.estado !== "recebido").reduce((s, l) => s + Math.max(0, l.pedir || 0), 0);
    const parados = todas.filter((l) => !l.qtd && !l.ed.oculto && (!f.tipo || l.tipo === f.tipo)).length;
    const tipos = [...new Set([...E.config.categorias || [], ...todas.map((l) => l.tipo)].filter(Boolean))].sort(colator.compare);
    const kpi = (rot, val, sub, icone, extra = "") => `<div class="kpi vidro ${extra}">${ico(icone)}<small>${rot}</small><b>${val}</b><span>${sub}</span></div>`;
    const tendTxt = (l) => (l.ant === null ? "" : `<small class="fab-ant">antes ${fmtInt.format(l.ant)}</small>`);
    const codigos = (l) => `<span class="fab-cods">${l.codigo ? `<span title="Código interno">Int. <b>${esc(l.codigo)}</b></span>` : ""}${l.fabri ? `<span title="Código do fabricante">Fabr. <b>${esc(l.fabri)}</b></span>` : ""}${l.red ? `<span title="Código RED">RED <b>${esc(l.red)}</b></span>` : ""}${!l.codigo && !l.fabri && !l.red ? `<span class="fraco">sem código</span>` : ""}</span>`;
    return `
      <div class="cartao vidro hv-filtros fab-filtros">
        <div class="hv-linha">
          <label class="f"><span>Tipo</span><select id="fab-tipo"><option value="">Todos</option>${tipos.map((t) => `<option ${f.tipo === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
          <label class="f"><span>Mostrar</span><select id="fab-mostrar">${[["", "Vendidos + lista"], ["vendidos", "Só vendidos no período"], ["parados", "Parados (sem venda no período)"], ["pedir", "Marcados “a pedir”"], ["pedido", "Já pedidos à fábrica"], ["recebido", "Recebidos"], ["ocultos", "Ocultos da lista"]].map(([k, t]) => `<option value="${k}" ${f.mostrar === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
          <label class="f"><span>Ordenar por</span><select id="fab-ordem">${[["vendidas", "Mais vendidos"], ["menos", "Menos vendidos"], ["tendencia", "Maior subida"], ["pedir", "Quantidade a pedir"], ["tipo", "Tipo"], ["nome", "Nome"], ["codigo", "Código interno"]].map(([k, t]) => `<option value="${k}" ${f.ordem === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
          <label class="busca vidro hv-busca">${ico("busca")}<input id="fab-busca" type="search" placeholder="Código interno, fabricante, RED, nome, tipo, nota…" autocomplete="off" spellcheck="false" value="${esc(f.buscaP)}"></label>
        </div>
      </div>
      <div class="kpis">
        ${kpi("Peças vendidas", fmtInt.format(pecas), `${fmtInt.format(linhas.filter((l) => l.qtd).length)} produto(s) diferentes`, "diamante", "ouro")}
        ${kpi("Entraram", fmtInt.format(entrou), "peças recebidas da fábrica no período", "caminhao")}
        ${kpi("A pedir", fmtInt.format(aPedir), "peças na lista (sem as já pedidas)", "recibo")}
        ${kpi("Parados", fmtInt.format(parados), "produtos com peças e sem venda no período", "alerta", parados ? "kpi-alerta" : "")}
      </div>
      <div class="cartao vidro">
        <p class="fab-ajuda">${ico("ajuda")}<span>Cada venda registada numa maleta conta aqui sozinha. Ajuste a coluna <b>Pedir</b> (vem sugerido o que saiu), escolha a situação e escreva notas — tudo fica guardado e passa para os outros PCs. Quando a encomenda chegar, marque <b>Recebido</b> para registar a entrada e somar ao estoque.</span></p>
        ${linhas.length ? `<div class="tabela-box hv-tabela fab-tabela"><table class="tabela">
          <thead><tr><th class="fab-c-foto"></th><th>Produto</th><th class="c" title="Peças vendidas no período">Saiu</th><th class="m-esc">Desempenho</th><th class="c m-esc" title="Peças recebidas da fábrica no período">Entrou</th><th class="c" title="Estoque da loja">Estoque</th><th class="c m-esc" title="Peças nas maletas">Maletas</th><th class="m-esc">Última venda</th><th class="c">Pedir</th><th>Situação</th><th class="m-esc">Nota</th><th></th></tr></thead>
          <tbody>${linhas.map((l) => `<tr data-chave="${esc(l.chave)}" class="${l.ed.estado ? "fab-e-" + l.ed.estado : ""}">
            <td class="fab-c-foto">${l.fotos.length ? `<button class="fab-foto" data-foto="${esc(l.fotos[0])}" data-abrir="${esc(l.p.id)}" title="Ver produto (${l.fotos.length} foto(s))">${l.fotos.length > 1 ? `<i>${l.fotos.length}</i>` : ""}</button>` : `<span class="fab-foto vazia">${ico("foto")}</span>`}</td>
            <td class="fab-prod">${l.p ? `<button class="link" data-abrir="${esc(l.p.id)}">${esc(l.nome || "(sem nome)")}</button>` : `<b>${esc(l.nome || "(sem nome)")}</b>`}
              ${l.tipo ? `<span class="etiqueta">${esc(l.tipo)}</span>` : ""}${l.ed.manual ? `<span class="etiqueta fab-manual" title="Junto à lista à mão">manual</span>` : ""}${!l.p && !l.chave.startsWith("m:") ? `<span class="etiqueta" title="Produto já não existe no catálogo">fora do catálogo</span>` : ""}
              ${codigos(l)}</td>
            <td class="c"><b class="fab-qtd">${fmtInt.format(l.qtd)}</b>${l.total ? `<small class="fab-ant">${eur(l.total)}</small>` : ""}</td>
            <td class="m-esc">${l.desemp ? `<span class="etiqueta fab-d-${l.desemp}">${ROT_DESEMP[l.desemp]}</span>` : ""}${tendTxt(l)}</td>
            <td class="c m-esc">${l.entrou ? fmtInt.format(l.entrou) : "—"}</td>
            <td class="c ${l.estoque === 0 ? "neg" : ""}">${l.estoque === null ? "—" : fmtInt.format(l.estoque)}</td>
            <td class="c m-esc">${l.maletas ? fmtInt.format(l.maletas) : "—"}</td>
            <td class="m-esc">${l.ultima ? esc(quando(l.ultima)) : "nunca"}</td>
            <td class="c"><input class="campo fab-pedir" data-ed="pedir" type="number" min="0" step="1" inputmode="numeric" value="${l.ed.pedir !== undefined && l.ed.pedir !== "" ? esc(l.ed.pedir) : ""}" placeholder="${l.sugestao}" title="Sugestão: ${l.sugestao} (o que saiu no período)"></td>
            <td><select class="fab-estado" data-ed="estado">${ESTADOS_FAB.map(([k, t]) => `<option value="${k}" ${(l.ed.estado || "") === k ? "selected" : ""}>${t}</option>`).join("")}</select>${l.ed.pedidoEm && l.ed.estado === "pedido" ? `<small class="fab-ant">em ${esc(new Date(l.ed.pedidoEm).toLocaleDateString("pt-PT"))}</small>` : ""}</td>
            <td class="m-esc"><input class="campo fab-nota" data-ed="nota" type="text" maxlength="200" value="${esc(l.ed.nota || "")}" placeholder="Nota…"></td>
            <td class="fab-acoes">${l.ed.manual && !l.qtd ? `<button class="btn-ico" data-tirar title="Tirar da lista">${ico("lixo")}</button>` : `<button class="btn-ico" data-ocultar title="${l.ed.oculto ? "Voltar a mostrar" : "Ocultar da lista"}">${ico(l.ed.oculto ? "check" : "x")}</button>`}</td>
          </tr>`).join("")}</tbody>
          <tfoot><tr><td></td><td>Total (${fmtInt.format(linhas.length)} produto(s))</td><td class="c">${fmtInt.format(pecas)}</td><td class="m-esc"></td><td class="c m-esc">${fmtInt.format(entrou)}</td><td></td><td class="m-esc"></td><td class="m-esc"></td><td class="c">${fmtInt.format(aPedir)}</td><td colspan="3"></td></tr></tfoot>
        </table></div>`
        : `<p class="nada">${f.mostrar === "parados" ? "Nenhum produto parado com estes filtros." : "Nenhum produto vendido neste período. Mude o período, veja os “Parados” ou junte produtos com “Adicionar produto”."}</p>`}
      </div>`;
  }

  function ligarListaFabrica(v, linhas) {
    const f = E.hv, re = () => desenharHistoricoVendas();
    for (const [id, k] of [["#fab-tipo", "tipo"], ["#fab-mostrar", "mostrar"], ["#fab-ordem", "ordem"]]) { const el = $(id, v); if (el) el.onchange = () => { f[k] = el.value; re(); }; }
    const bu = $("#fab-busca", v);
    if (bu) bu.oninput = debounce(() => { f.buscaP = bu.value; re(); manterFoco("#fab-busca"); }, 250);
    const porChave = new Map(linhas.map((l) => [l.chave, l]));
    $$("[data-foto]", v).forEach((b) => Fotos.miniatura(b.dataset.foto, b));
    $$("[data-abrir]", v).forEach((b) => b.onclick = () => abrirGaveta(b.dataset.abrir));
    $$("tr[data-chave]", v).forEach((tr) => {
      const l = porChave.get(tr.dataset.chave); if (!l) return;
      const pe = $("[data-ed=pedir]", tr), no = $("[data-ed=nota]", tr), es = $("[data-ed=estado]", tr);
      pe.onchange = () => { const n = pe.value.trim() === "" ? "" : Math.max(0, Math.trunc(Number(pe.value) || 0)); if (n !== "") pe.value = n; salvarFab(l.chave, { pedir: n }); };
      if (no) no.onchange = () => salvarFab(l.chave, { nota: no.value.trim() });
      es.onchange = () => mudarEstadoFab(l, es.value, Number(pe.value.trim() === "" ? l.sugestao : pe.value) || 0);
      const oc = $("[data-ocultar]", tr);
      if (oc) oc.onclick = async () => { await salvarFab(l.chave, { oculto: !l.ed.oculto }); re(); };
      const ti = $("[data-tirar]", tr);
      if (ti) ti.onclick = async () => {
        if (!(await confirmar({ titulo: "Tirar da lista", texto: `Tirar “${esc(l.nome)}” da lista para a fábrica? (as vendas não são apagadas)`, botao: "Tirar", perigo: true }))) return;
        await salvarFab(l.chave, null); re();
      };
    });
    v.querySelectorAll(".fab-pedir").forEach((i) => i.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); i.blur(); } }));
  }

  /** Muda a situação; ao marcar "Recebido" regista a entrada e (se a loja quiser) soma ao estoque. */
  async function mudarEstadoFab(l, estado, qtd) {
    const mud = { estado };
    if (estado === "pedido") { mud.pedidoEm = agora(); mud.pedidoQtd = qtd; }
    if (estado === "recebido") {
      const sug = l.ed.pedidoQtd || qtd || 0;
      const el = abrirModal({ titulo: "Encomenda recebida", icone: "caminhao", corpoHtml: `
        <p>Quantas peças de <b>${esc(l.nome)}</b> chegaram da fábrica?</p>
        <label class="f"><span>Peças recebidas</span><input class="campo" id="fab-rec-q" type="number" min="0" step="1" inputmode="numeric" value="${sug}"></label>
        ${l.p ? `<label class="check"><input type="checkbox" id="fab-rec-est" checked><span>Somar ao estoque da loja (agora ${fmtInt.format(l.estoque || 0)})</span></label>` : `<p class="fraco">Este produto não está no catálogo: a entrada fica só registada na lista.</p>`}`,
        botoes: [{ texto: "Cancelar", classe: "fantasma", acao: () => { desenharHistoricoVendas(); } },
          { texto: "Registar entrada", classe: "ouro", acao: async (m) => {
            const q = Math.max(0, Math.trunc(Number($("#fab-rec-q", m).value) || 0));
            const entradas = [...(l.ed.entradas || []), { em: agora(), qtd: q }].slice(-60);
            await salvarFab(l.chave, { estado: "recebido", recebidoEm: agora(), entradas, pedir: "" });
            const p = l.p && E.produtos.get(l.p.id);
            if (q && p && $("#fab-rec-est", m) && $("#fab-rec-est", m).checked) {
              await confirmarMudancas([Object.assign({}, p, { quantidade: Math.max(0, Number(p.quantidade) || 0) + q })], "entrada da fábrica");
              toast(`${q} peça(s) somadas ao estoque de “${p.nome}”.`, "ok");
            } else toast("Entrada registada.", "ok");
            desenharHistoricoVendas();
          } }] });
      const fundo = $("#modal-fundo"); // fechar com Esc/X também volta a desenhar (desfaz a escolha na lista)
      const obs = new MutationObserver(() => { if (fundo.hidden) { obs.disconnect(); if (E.vista === "vendas") desenharHistoricoVendas(); } });
      obs.observe(fundo, { attributes: true, attributeFilter: ["hidden"] });
      return el;
    }
    await salvarFab(l.chave, mud);
    desenharHistoricoVendas();
  }

  /** Junta à lista um produto do catálogo ou um produto novo (que ainda não existe no catálogo). */
  function adicionarProdutoFab() {
    const prods = vivos();
    const el = abrirModal({ titulo: "Adicionar produto à lista", icone: "mais", largo: true, corpoHtml: `
      <label class="busca vidro">${ico("busca")}<input id="fab-add-busca" type="search" placeholder="Procurar no catálogo: código, nome, tipo…" autocomplete="off"></label>
      <div class="fab-add-lista" id="fab-add-lista"></div>
      <details class="fab-add-novo"><summary>Produto que ainda não está no catálogo</summary>
        <div class="fab-add-grade">
          <label class="f"><span>Nome</span><input class="campo" id="fab-n-nome" maxlength="120"></label>
          <label class="f"><span>Tipo</span><input class="campo" id="fab-n-tipo" maxlength="60" list="fab-n-tipos"><datalist id="fab-n-tipos">${(E.config.categorias || []).map((t) => `<option value="${esc(t)}">`).join("")}</datalist></label>
          <label class="f"><span>Cód. fabricante</span><input class="campo" id="fab-n-fabri" maxlength="60"></label>
          <label class="f"><span>Código RED</span><input class="campo" id="fab-n-red" maxlength="60"></label>
          <label class="f"><span>Cód. interno</span><input class="campo" id="fab-n-cod" maxlength="60"></label>
          <label class="f"><span>Pedir</span><input class="campo" id="fab-n-pedir" type="number" min="0" step="1" inputmode="numeric"></label>
        </div>
        <button class="btn ouro pequeno" id="fab-n-ok">${ico("mais")}<span>Juntar à lista</span></button>
      </details>`,
      botoes: [{ texto: "Fechar", classe: "fantasma" }] });
    const lista = $("#fab-add-lista", el), busca = $("#fab-add-busca", el);
    const ja = itensFab();
    const desenhar = () => {
      const termos = semAcento(busca.value).split(/\s+/).filter(Boolean);
      const achados = (termos.length ? prods.filter((p) => termos.every((t) => (E.busca.get(p.id) || "").includes(t))) : prods).slice(0, 40);
      lista.innerHTML = achados.length ? achados.map((p) => `<button class="fab-add-item" data-pid="${esc(p.id)}">
          <b>${esc(p.nome)}</b><span>${esc([p.codigo && "Int. " + p.codigo, p.codigo_fabri && "Fabr. " + p.codigo_fabri, p.codigo_red && "RED " + p.codigo_red, p.tipo].filter(Boolean).join(" · "))}</span>
          <em>${ja[p.id] && (ja[p.id].manual || ja[p.id].estado) ? "já na lista" : `estoque ${fmtInt.format(Math.max(0, p.quantidade || 0))}`}</em></button>`).join("")
        : `<p class="nada">Nada encontrado no catálogo.</p>`;
      $$("[data-pid]", lista).forEach((b) => b.onclick = async () => {
        await salvarFab(b.dataset.pid, { manual: true, oculto: false, estado: (ja[b.dataset.pid] || {}).estado || "pedir" });
        toast("Produto junto à lista (marcado “a pedir”).", "ok"); fecharModal(); desenharHistoricoVendas();
      });
    };
    busca.addEventListener("input", debounce(desenhar, 150));
    desenhar();
    $("#fab-n-ok", el).onclick = async () => {
      const g = (id) => $(id, el).value.trim();
      if (!g("#fab-n-nome") && !g("#fab-n-fabri") && !g("#fab-n-red")) return toast("Escreva pelo menos o nome ou um código.", "erro");
      const pedir = g("#fab-n-pedir");
      await salvarFab("m:" + novoId(), { manual: true, estado: "pedir", nome: g("#fab-n-nome"), tipo: g("#fab-n-tipo"), codigo_fabri: g("#fab-n-fabri"),
        codigo_red: g("#fab-n-red"), codigo: g("#fab-n-cod"), pedir: pedir === "" ? "" : Math.max(0, Math.trunc(Number(pedir) || 0)) });
      toast("Produto novo junto à lista.", "ok"); fecharModal(); desenharHistoricoVendas();
    };
  }

  /** Linhas que vão no pedido à fábrica: as visíveis com quantidade a pedir e ainda não pedidas/recebidas. */
  const linhasDoPedido = (linhas) => linhas.filter((l) => l.pedir > 0 && l.ed.estado !== "pedido" && l.ed.estado !== "recebido");

  function exportarFabricaCsv(linhas) {
    const d = ";", cel = (x) => { const s = String(x ?? ""); return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const out = [["codigo_interno", "codigo_fabricante", "codigo_red", "produto", "tipo", "saiu_no_periodo", "periodo_anterior", "desempenho", "entrou", "estoque", "nas_maletas", "ultima_venda", "pedir", "situacao", "nota"].join(d)];
    for (const l of linhas) out.push([l.codigo, l.fabri, l.red, l.nome, l.tipo, l.qtd, l.ant === null ? "" : l.ant, l.desemp ? ROT_DESEMP[l.desemp].replace(/^[^A-Za-zÀ-ú]+/, "") : "", l.entrou,
      l.estoque === null ? "" : l.estoque, l.maletas, l.ultima ? dataHora(l.ultima) : "", l.pedir, (ESTADOS_FAB.find((e) => e[0] === (l.ed.estado || "")) || ["", ""])[1].replace("—", ""), l.ed.nota || ""].map(cel).join(d));
    baixarArquivo(`lista-fabrica-${new Date().toISOString().slice(0, 10)}.csv`, "﻿" + out.join("\r\n"), "text/csv;charset=utf-8");
  }

  async function imprimirPedidoFabrica(linhas, descr) {
    const lista = linhasDoPedido(linhas);
    if (!lista.length) return toast("Nenhum produto com quantidade a pedir (as linhas já marcadas como “pedido” ou “recebido” não entram).", "erro");
    const urls = await Promise.all(lista.map((l) => (l.fotos[0] ? Fotos.obter(l.fotos[0]).catch(() => "") : "")));
    const total = lista.reduce((s, l) => s + l.pedir, 0);
    const html = `<!doctype html><html lang="pt"><head><meta charset="utf-8"><title>Pedido à fábrica — SB Joias</title><style>
      body{font:12px/1.4 "Segoe UI",system-ui,sans-serif;color:#111;margin:28px}
      header{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;border-bottom:2px solid #b48a22;padding-bottom:10px;margin-bottom:12px}
      header .logo{height:64px;order:2} h1{font:600 26px Georgia,serif;margin:0;color:#8a6812} header p{margin:0;color:#555}
      table{width:100%;border-collapse:collapse} th,td{padding:6px 8px;border-bottom:1px solid #e5dfd0;text-align:left;vertical-align:middle}
      th{font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:#666} .n{text-align:right;font-variant-numeric:tabular-nums}
      td.f{width:64px} td.f img{width:56px;height:56px;object-fit:cover;border-radius:6px;display:block} .q{font:600 18px Georgia,serif;color:#8a6812}
      .cod{font-family:Consolas,monospace} .nota{color:#555;font-size:11px} tfoot td{font-weight:600;border-bottom:0}
      @page{margin:14mm} tr{break-inside:avoid}</style></head><body>
      <header><img class="logo" src="${LOGO_IMPRESSAO()}" alt="Santa Beleza"><div><h1>Pedido à fábrica</h1><p>${esc(dataHora(agora()))} · vendas de ${esc(descr)}</p></div></header>
      <table><thead><tr><th></th><th>Cód. fabricante</th><th>Código RED</th><th>Cód. interno</th><th>Produto</th><th>Tipo</th><th class="n">Vendidas</th><th class="n">Pedir</th></tr></thead>
      <tbody>${lista.map((l, i) => `<tr><td class="f">${urls[i] ? `<img src="${esc(urls[i])}" alt="">` : ""}</td><td class="cod">${esc(l.fabri || "—")}</td><td class="cod">${esc(l.red || "—")}</td><td class="cod">${esc(l.codigo || "—")}</td>
        <td>${esc(l.nome)}${l.ed.nota ? `<div class="nota">${esc(l.ed.nota)}</div>` : ""}</td><td>${esc(l.tipo)}</td><td class="n">${fmtInt.format(l.qtd)}</td><td class="n q">${fmtInt.format(l.pedir)}</td></tr>`).join("")}</tbody>
      <tfoot><tr><td colspan="6">${fmtInt.format(lista.length)} produto(s)</td><td></td><td class="n q">${fmtInt.format(total)}</td></tr></tfoot></table></body></html>`;
    imprimirHtml(html);
    const ok = await confirmar({ titulo: "Marcar como pedido?", icone: "caminhao", texto: `Marcar os ${fmtInt.format(lista.length)} produto(s) desta lista como <b>pedidos à fábrica</b>? Assim não entram de novo no próximo pedido.`, botao: "Marcar como pedido" });
    if (!ok) return;
    const itens = Object.assign({}, itensFab()), t = agora();
    for (const l of lista) itens[l.chave] = Object.assign({}, itens[l.chave], { estado: "pedido", pedidoEm: t, pedidoQtd: l.pedir, em: t });
    await salvarConfig({ fabrica: { itens } });
    toast(`${fmtInt.format(lista.length)} produto(s) marcados como pedidos.`, "ok");
    desenharHistoricoVendas();
  }

  function desenharHistoricoVendas() {
    const v = $("#vista-vendas"), f = E.hv, produtos = f.aba !== "vendas";
    const fech = fechamentosPorRev();
    // meses: do mais antigo com vendas até hoje
    const vendasTodas = [...E.movimentos.values()].filter((m) => m.tipo === "venda" && !m.excluido);
    const primeiro = vendasTodas.reduce((a, m) => Math.min(a, m.em), agora());
    const meses = [];
    for (let d = new Date(new Date(primeiro).getFullYear(), new Date(primeiro).getMonth(), 1); d.getTime() <= agora(); d.setMonth(d.getMonth() + 1)) meses.unshift(mesChave(d.getTime()));
    if (!meses.includes(f.mes)) meses.unshift(f.mes);
    // fechamentos (do revendedor escolhido, ou de todos)
    const listaFech = [];
    for (const [rid, l] of fech) if (!f.rev || f.rev === rid) for (const a of l) listaFech.push(a);
    listaFech.sort((a, b) => b.em - a.em);
    const revs = [...E.revendedores.values()].filter((r) => !r.excluido || vendasTodas.some((m) => m.revendedorId === r.id)).sort((a, b) => colator.compare(a.nome, b.nome));
    const todasFab = produtos ? linhasFabrica() : [], linhasFab = produtos ? filtrarFabrica(todasFab) : [];
    const linhas = produtos ? [] : vendasFiltradas();
    let total = 0, pecas = 0, lucro = 0, parte = 0, gastos = 0;
    const contas = linhas.map((x) => { const r = revPorId(x.m.revendedorId); const c = M.contaVenda(x.m, r && r.comissao, gastosDe);
      total += c.vendido; pecas += Number(x.m.qtd) || 0; lucro += c.lucro; parte += c.parte; gastos += c.gastos; return c; });
    const eur = (n) => esc(C.formatarEuro(n || 0));
    const kpi = (rot, val, sub, icone, extra = "") => `<div class="kpi vidro ${extra}">${ico(icone)}<small>${rot}</small><b>${val}</b><span>${sub}</span></div>`;
    const ROT_ORIGEM = { app: "App da revenda", loja: "Loja", fechamento: "No fechamento" };
    const MAX = 400, mostra = linhas.slice(0, MAX);
    const descr = f.modo === "mes" ? nomeMes(f.mes) : f.modo === "fechamento" ? (f.fech === "aberto" ? "vendas em aberto (ainda sem fechamento)" : (() => { const a = E.movimentos.get(f.fech); const r = a && revPorId(a.revendedorId); return a ? `fechamento de ${dataHora(a.em)}${r ? " · " + r.nome : ""}` : "escolha um fechamento"; })())
      : f.modo === "intervalo" ? `${f.de || "início"} a ${f.ate || "hoje"}` : "todas as vendas";
    pintarMantendoCampo(v, `
      <header class="topo"><div class="titulo"><h1>${produtos ? "Lista para a fábrica" : "Registo de vendas"}</h1><p>${produtos ? "o que saiu, o que entrou e o que pedir · " : ""}${esc(descr)}${f.rev ? ` · ${esc((revPorId(f.rev) || {}).nome || "")}` : ""}</p></div>
        <div class="grupo"><div class="segmentado" id="hv-aba"><button data-a="produtos" class="${produtos ? "ativo" : ""}">${ico("caminhao")}<span>Lista para a fábrica</span></button><button data-a="vendas" class="${produtos ? "" : "ativo"}">${ico("recibo")}<span>Registo de vendas</span></button></div>
        ${produtos ? `<button class="btn" id="fab-add">${ico("mais")}<span>Adicionar produto</span></button>
          <button class="btn ouro" id="fab-imprimir" ${linhasDoPedido(linhasFab).length ? "" : "disabled"} title="Imprime (ou guarda em PDF) a lista a pedir, com fotos e códigos">${ico("imprimir")}<span>Pedido à fábrica</span></button>
          <button class="btn" id="fab-csv" ${linhasFab.length ? "" : "disabled"}>${ico("exportar")}<span>CSV</span></button>`
        : `<button class="btn" id="hv-csv" ${linhas.length ? "" : "disabled"}>${ico("exportar")}<span>Exportar CSV</span></button>`}</div></header>
      <div class="cartao vidro hv-filtros">
        <div class="segmentado" id="hv-modo">${[["mes", "Por mês"], ["fechamento", "Por fechamento"], ["intervalo", "Entre datas"], ["tudo", "Tudo"]].map(([k, t]) => `<button data-m="${k}" class="${f.modo === k ? "ativo" : ""}">${t}</button>`).join("")}</div>
        <div class="hv-linha">
          ${f.modo === "mes" ? `<div class="hv-mes"><button class="btn-ico" data-mes="-1" title="Mês anterior">${ico("voltar")}</button>
              <select id="hv-mes">${meses.map((k) => `<option value="${k}" ${k === f.mes ? "selected" : ""}>${esc(nomeMes(k))}</option>`).join("")}</select>
              <button class="btn-ico hv-prox" data-mes="1" title="Mês seguinte">${ico("voltar")}</button></div>` : ""}
          ${f.modo === "fechamento" ? `<label class="f"><span>Fechamento</span><select id="hv-fech">
              <option value="aberto" ${f.fech === "aberto" ? "selected" : ""}>Em aberto (desde o último fechamento)</option>
              ${listaFech.map((a) => { const r = revPorId(a.revendedorId); return `<option value="${esc(a.id)}" ${f.fech === a.id ? "selected" : ""}>${esc(dataHora(a.em))} · ${esc(r ? r.nome : "Revendedor excluído")} · ${eur(a.total)}</option>`; }).join("")}
            </select></label>` : ""}
          ${f.modo === "intervalo" ? `<label class="f"><span>De</span><input class="campo" type="date" id="hv-de" value="${esc(f.de)}"></label><label class="f"><span>Até</span><input class="campo" type="date" id="hv-ate" value="${esc(f.ate)}"></label>` : ""}
          <label class="f"><span>Maleta (revendedora)</span><select id="hv-rev"><option value="">Todas</option>${revs.map((r) => `<option value="${esc(r.id)}" ${f.rev === r.id ? "selected" : ""}>${esc(r.nome)}${r.excluido ? " (excluída)" : ""}</option>`).join("")}</select></label>
          ${produtos ? "" : `<label class="f"><span>Situação</span><select id="hv-estado">${[["", "Todas"], ["aberto", "Em aberto"], ["fechado", "Já fechadas"]].map(([k, t]) => `<option value="${k}" ${f.estado === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
          <label class="f"><span>Origem</span><select id="hv-origem">${[["", "Todas"], ["app", "App da revenda"], ["loja", "Loja"], ["fechamento", "No fechamento"]].map(([k, t]) => `<option value="${k}" ${f.origem === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
          <label class="busca vidro hv-busca">${ico("busca")}<input id="hv-busca" type="search" placeholder="Código, produto ou revendedora…" autocomplete="off" spellcheck="false" value="${esc(f.busca)}"></label>
          `}${(produtos ? f.rev || f.tipo || f.mostrar || f.buscaP : f.rev || f.estado || f.origem || f.busca) ? `<button class="btn fantasma pequeno" id="hv-limpar">${ico("x")}<span>Limpar filtros</span></button>` : ""}
          ${(() => { const n = (produtos ? [f.rev, f.tipo, f.mostrar] : [f.rev, f.estado, f.origem]).filter(Boolean).length;
            return `<button class="btn pequeno hv-abrir-filtros" id="hv-filtros-tel" aria-expanded="${f.filtrosAbertos ? "true" : "false"}">${ico("filtro")}<span>${f.filtrosAbertos ? "Esconder filtros" : `Filtros${n ? ` (${n})` : ""}`}</span></button>`; })()}
        </div>
      </div>
      ${produtos ? htmlListaFabrica(linhasFab, todasFab) : `<div class="kpis">
        ${kpi("Vendido", eur(total), `${fmtInt.format(linhas.length)} venda(s)`, "painel", "ouro")}
        ${kpi("Peças", fmtInt.format(pecas), "vendidas", "diamante")}
        ${kpi("Lucro", eur(lucro), `gastos ${eur(gastos)}`, "calc")}
        ${kpi("Parte das revendedoras", eur(parte), `fica para a loja ${eur(total - parte)}`, "pessoas")}
      </div>
      <div class="cartao vidro">
        ${linhas.length ? `<div class="tabela-box hv-tabela"><table class="tabela">
          <thead><tr><th>Data</th><th>Revendedora</th><th class="m-esc">Código</th><th>Produto</th><th class="c">Qtd.</th><th class="n m-esc">Preço</th><th class="n">Total</th><th class="n m-esc">Lucro</th><th class="n m-esc">Parte rev.</th><th class="m-esc">Origem</th><th>Fechamento</th></tr></thead>
          <tbody>${mostra.map((x, i) => { const r = revPorId(x.m.revendedorId), c = contas[i];
            return `<tr><td>${esc(dataHora(x.m.em))}</td>
              <td><button class="link" data-abrir-rev="${esc(x.m.revendedorId)}">${esc(r ? r.nome : "Revendedor excluído")}</button></td>
              <td class="cod m-esc">${esc(x.m.codigo || "—")}</td><td>${esc(x.m.nome || "")}</td><td class="c">${fmtInt.format(x.m.qtd)}</td>
              <td class="n m-esc">${eur(x.m.preco)}</td><td class="n"><b>${eur(c.vendido)}</b></td>
              <td class="n m-esc ${c.semLucro ? "neg" : ""}">${eur(c.lucro)}</td><td class="n m-esc">${eur(c.parte)}</td>
              <td class="m-esc"><span class="etiqueta hv-o-${x.origem}">${ROT_ORIGEM[x.origem]}</span></td>
              <td>${x.a ? `<button class="link" data-fech="${esc(x.a.id)}" title="Ver só este fechamento">${esc(new Date(x.a.em).toLocaleDateString("pt-PT"))}</button>` : `<span class="etiqueta hv-aberto">em aberto</span>`}</td></tr>`; }).join("")}</tbody>
          <tfoot><tr><td colspan="4">Total</td><td class="c">${fmtInt.format(pecas)}</td><td class="m-esc"></td><td class="n">${eur(total)}</td><td class="n m-esc">${eur(lucro)}</td><td class="n m-esc">${eur(parte)}</td><td class="m-esc"></td><td></td></tr></tfoot>
        </table></div>
        ${linhas.length > MAX ? `<p class="nada">A mostrar as ${MAX} mais recentes de ${fmtInt.format(linhas.length)}. Use os filtros ou exporte o CSV para ver todas.</p>` : ""}`
        : `<p class="nada">Nenhuma venda com estes filtros.</p>`}
      </div>`}`);
    v.classList.toggle("hv-fechado", !f.filtrosAbertos);
    $("#hv-filtros-tel", v).onclick = () => { f.filtrosAbertos = !f.filtrosAbertos; desenharHistoricoVendas(); };
    ligarHistoricoVendas(v, meses);
    if (produtos) {
      ligarListaFabrica(v, linhasFab);
      $("#fab-add", v).onclick = adicionarProdutoFab;
      $("#fab-csv", v).onclick = () => exportarFabricaCsv(linhasFab);
      $("#fab-imprimir", v).onclick = () => imprimirPedidoFabrica(linhasFab, descr);
    }
  }

  /**
   * Redesenha a vista sem tirar do sítio o campo que está a ser escrito (no telemóvel o teclado não fecha
   * e o cursor fica onde estava). Se a estrutura à volta mudar, faz o redesenho normal.
   */
  function pintarMantendoCampo(alvo, html) {
    const campo = document.activeElement;
    if (!campo || !campo.id || campo.tagName !== "INPUT" || !alvo.contains(campo)) { alvo.innerHTML = html; return; }
    const t = document.createElement("div"); t.innerHTML = html;
    const novo = t.querySelector("#" + CSS.escape(campo.id));
    const cadeia = (el, raiz) => { const c = []; while (el && el !== raiz) { c.unshift(el); el = el.parentElement; } return el === raiz ? c : null; };
    const cv = cadeia(campo, alvo), cn = novo && cadeia(novo, t);
    if (!cv || !cn || cv.length !== cn.length || cv.some((e, i) => e.tagName !== cn[i].tagName)) { alvo.innerHTML = html; return; }
    let P = alvo, Q = t;
    cv.forEach((mo, i) => {
      const mn = cn[i];
      [...P.childNodes].forEach((n) => { if (n !== mo) n.remove(); });
      let antes = true;
      [...Q.childNodes].forEach((n) => { if (n === mn) antes = false; else if (antes) P.insertBefore(n, mo); else P.appendChild(n); });
      if (i < cv.length - 1) { // os contentores à volta ficam com os atributos novos
        for (const a of [...mo.attributes]) if (!mn.hasAttribute(a.name)) mo.removeAttribute(a.name);
        for (const a of [...mn.attributes]) mo.setAttribute(a.name, a.value);
      }
      P = mo; Q = mn;
    });
  }
  /** Só volta a pôr o foco se o redesenho o tiver perdido (sem mexer no cursor quando o campo se manteve). */
  const manterFoco = (sel) => { const n = $(sel); if (n && document.activeElement !== n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } };

  function ligarHistoricoVendas(v, meses) {
    const f = E.hv, re = () => desenharHistoricoVendas();
    $$("#hv-modo button", v).forEach((b) => b.onclick = () => { f.modo = b.dataset.m; re(); });
    $$("#hv-aba button", v).forEach((b) => b.onclick = () => { f.aba = b.dataset.a; re(); });
    const sm = $("#hv-mes", v);
    if (sm) sm.onchange = () => { f.mes = sm.value; re(); };
    $$("[data-mes]", v).forEach((b) => b.onclick = () => {
      const [a, m] = f.mes.split("-").map(Number);
      f.mes = mesChave(new Date(a, m - 1 + Number(b.dataset.mes), 1).getTime()); re();
    });
    const sf = $("#hv-fech", v);
    if (sf) sf.onchange = () => { f.fech = sf.value; re(); };
    for (const [id, k] of [["#hv-de", "de"], ["#hv-ate", "ate"], ["#hv-rev", "rev"], ["#hv-estado", "estado"], ["#hv-origem", "origem"]]) {
      const el = $(id, v);
      if (el) el.onchange = () => { f[k] = el.value; if (k === "rev" && f.modo === "fechamento") f.fech = "aberto"; re(); };
    }
    const bu = $("#hv-busca", v);
    if (bu) bu.oninput = debounce(() => { f.busca = bu.value; re(); manterFoco("#hv-busca"); }, 250);
    const li = $("#hv-limpar", v);
    if (li) li.onclick = () => { Object.assign(f, f.aba === "vendas" ? { rev: "", estado: "", origem: "", busca: "" } : { rev: "", tipo: "", mostrar: "", buscaP: "" }); re(); };
    $$("[data-fech]", v).forEach((b) => b.onclick = () => { f.modo = "fechamento"; f.fech = b.dataset.fech; re(); window.scrollTo(0, 0); });
    $$("[data-abrir-rev]", v).forEach((b) => b.onclick = () => { E.revSel = b.dataset.abrirRev; irPara("revendedores"); desenharRevendedores(); abrirDetalheRev(true); });
    if ($("#hv-csv", v)) $("#hv-csv", v).onclick = () => {
      const d = ";", cel = (x) => { const s = String(x ?? ""); return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
      const num = (n) => String(C.arred(Number(n) || 0, 2)).replace(".", ",");
      const rot = { app: "app da revenda", loja: "loja", fechamento: "no fechamento" };
      const out = [["data", "revendedora", "codigo", "produto", "quantidade", "preco_unitario_eur", "total_eur", "gastos_eur", "lucro_eur", "parte_revendedora_eur", "origem", "fechamento"].join(d)];
      for (const x of vendasFiltradas()) {
        const r = revPorId(x.m.revendedorId), c = M.contaVenda(x.m, r && r.comissao, gastosDe);
        out.push([dataHora(x.m.em), r ? r.nome : "", x.m.codigo, x.m.nome, x.m.qtd, num(x.m.preco), num(c.vendido), num(c.gastos), num(c.lucro), num(c.parte), rot[x.origem], x.a ? dataHora(x.a.em) : "em aberto"].map(cel).join(d));
      }
      baixarArquivo(`historico-vendas-${new Date().toISOString().slice(0, 10)}.csv`, "﻿" + out.join("\r\n"), "text/csv;charset=utf-8");
    };
  }

  /* ========================================================================
   * FÁBRICA — catálogo dos produtos das fábricas (CSV → js/fabrica.js)
   * ===================================================================== */
  const FB = window.SBFabrica;
  const fmtReal = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const precoFab = (p) => (p.preco === null || p.preco === undefined ? "—" : fmtReal.format(p.preco) + (p.precoMax ? " a " + fmtReal.format(p.precoMax) : ""));
  const imgsFab = (p) => (p.imgs || []).map((i) => FB.urlImagem(E.fabrica, p, i));

  const chaveCod = (c) => String(c == null ? "" : c).trim().toUpperCase();
  /** Produtos da fábrica com este SKU (comparação exata, sem diferença de maiúsculas). */
  const fabPorSku = (c) => (chaveCod(c) && E.fabSku.get(chaveCod(c))) || [];

  /** Associação de um produto da loja com o catálogo da fábrica: o Cód. fabr. e o Código RED são comparados com o SKU. */
  function associacaoFabrica(p) {
    const cods = [["Cód. fabricante", p.codigo_fabri], ["Código RED", p.codigo_red]]
      .filter(([, v]) => chaveCod(v)).map(([rot, v]) => ({ rot, valor: String(v).trim(), achados: fabPorSku(v) }));
    const vistos = new Set(), achados = [];
    for (const c of cods) for (const f of c.achados) if (!vistos.has(f.id)) { vistos.add(f.id); achados.push(f); }
    return { cods, achados };
  }

  function indexarFabrica() {
    E.fabSku = new Map();
    for (const p of E.fabrica.produtos) {
      const k = chaveCod(p.sku); if (!k) continue;
      if (!E.fabSku.has(k)) E.fabSku.set(k, []);
      E.fabSku.get(k).push(p);
    }
    for (const l of E.fabSku.values()) l.sort((a, b) => (a.fora ? 1 : 0) - (b.fora ? 1 : 0));
    E.fabIdx = new Map();
    for (const p of E.fabrica.produtos) E.fabIdx.set(p.id, { txt: semAcento([p.nome, p.tipo, (p.variacoes || []).map((v) => v.nome).join(" ")].join(" ")), sku: String(p.sku || ""), pid: String(p.pid || "") });
  }

  /** Números curtos ("10") só casam com o número inteiro no nome ou com o começo do SKU — senão quase todos os SKUs casariam. */
  function casaTermoFab(ix, t) {
    if (/^\d+$/.test(t)) return ix.sku.startsWith(t) || (t.length >= 4 && ix.sku.includes(t)) || ix.pid === t || new RegExp("(^|\\D)" + t + "(\\D|$)").test(ix.txt);
    return ix.txt.includes(t) || ix.sku.toLowerCase().includes(t);
  }

  /**
   * Ponte "código interno da loja → catálogo da fábrica": se o que se escreveu é exatamente o código
   * interno de produto(s) da loja, procura o Cód. fabr. e o Código RED deles no SKU da fábrica.
   */
  function ponteCodigoInterno(q) {
    const k = chaveCod(q);
    if (!k || /\s/.test(k)) return null;
    const loja = vivos().filter((p) => chaveCod(p.codigo) === k);
    if (!loja.length) return null;
    return { codigo: q.trim(), loja: loja.map((p) => Object.assign({ p }, associacaoFabrica(p))) };
  }

  function fabricaFiltrada() {
    const f = E.fab, termos = semAcento(f.busca).split(/\s+/).filter(Boolean);
    const soDigitos = /^\d+$/.test(f.busca.trim());
    const ponte = E.fabPonte = ponteCodigoInterno(f.busca);
    const daPonte = new Set(ponte ? ponte.loja.flatMap((x) => x.achados.map((a) => a.id)) : []);
    const out = E.fabrica.produtos.filter((p) => {
      if (f.origem && p.origem !== f.origem) return false;
      if (f.tipo && p.tipo !== f.tipo) return false;
      if (p.fora && !f.fora && !daPonte.has(p.id)) return false;
      if (daPonte.has(p.id)) return true;
      if (termos.length) { const ix = E.fabIdx.get(p.id); if (!ix || !termos.every((x) => casaTermoFab(ix, x))) return false; }
      return true;
    });
    const pr = (p) => (p.preco === null || p.preco === undefined ? Infinity : p.preco);
    const ord = { nome: (a, b) => colator.compare(a.nome, b.nome), sku: (a, b) => colator.compare(a.sku, b.sku),
      menor: (a, b) => pr(a) - pr(b) || colator.compare(a.nome, b.nome), maior: (a, b) => (pr(b) === Infinity ? -1 : pr(b)) - (pr(a) === Infinity ? -1 : pr(a)) || colator.compare(a.nome, b.nome),
      tipo: (a, b) => colator.compare(a.tipo, b.tipo) || colator.compare(a.nome, b.nome) }[f.ordem] || ((a, b) => colator.compare(a.nome, b.nome));
    out.sort(ord);
    // pesquisa por SKU exato (ou começo do SKU) aparece primeiro
    if (soDigitos) { const q = f.busca.trim(); out.sort((a, b) => (b.sku === q) - (a.sku === q) || (b.sku.startsWith(q)) - (a.sku.startsWith(q))); }
    // os encontrados pelo código interno da loja vêm primeiro
    if (daPonte.size) out.sort((a, b) => daPonte.has(b.id) - daPonte.has(a.id));
    return out;
  }

  function desenharFabrica() {
    const v = $("#vista-fabrica"), f = E.fab, fab = E.fabrica;
    const origens = Object.keys(fab.origens || {}).sort(colator.compare);
    const total = fab.produtos.filter((p) => !p.fora).length;
    const contTipos = new Map();
    for (const p of fab.produtos) if ((!f.origem || p.origem === f.origem) && (!p.fora || f.fora)) contTipos.set(p.tipo, (contTipos.get(p.tipo) || 0) + 1);
    const tipos = [...contTipos.keys()].filter(Boolean).sort(colator.compare);
    const ult = origens.map((o) => `${esc(o)}: ${fmtInt.format(fab.origens[o].n || 0)} produtos · importado ${esc(quando(fab.origens[o].importadoEm))}`).join(" · ");
    v.innerHTML = `
      <header class="topo"><div class="titulo"><h1>Fábrica</h1><p>${total ? ult : "Catálogo dos produtos das fábricas"}</p></div>
        <div class="grupo">
          <button class="btn" id="fb-csv" disabled title="Exporta a lista filtrada (SKU, nome, tipo, preço, variações e links das imagens)">${ico("exportar")}<span>Exportar CSV</span></button>
          <button class="btn ouro" id="fb-importar">${ico("importar")}<span>Importar CSV da fábrica</span></button></div></header>
      ${total ? `<div class="cartao vidro fb-filtros">
        <label class="busca vidro fb-busca">${ico("busca")}<input id="fb-busca" type="search" placeholder="SKU, nome ou código interno da loja…" autocomplete="off" spellcheck="false" value="${esc(f.busca)}" enterkeyhint="search"></label>
        <div class="fb-linha">
          ${origens.length > 1 ? `<label class="f"><span>Origem</span><select id="fb-origem"><option value="">Todas</option>${origens.map((o) => `<option ${f.origem === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select></label>` : ""}
          <label class="f"><span>Tipo</span><select id="fb-tipo"><option value="">Todos (${fmtInt.format([...contTipos.values()].reduce((s, n) => s + n, 0))})</option>${tipos.map((t) => `<option value="${esc(t)}" ${f.tipo === t ? "selected" : ""}>${esc(t)} (${contTipos.get(t)})</option>`).join("")}</select></label>
          <label class="f"><span>Ordenar</span><select id="fb-ordem">${[["nome", "Nome"], ["sku", "SKU"], ["tipo", "Tipo"], ["menor", "Menor preço"], ["maior", "Maior preço"]].map(([k, t]) => `<option value="${k}" ${f.ordem === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>
          ${fab.produtos.some((p) => p.fora) ? `<label class="check fb-fora"><input type="checkbox" id="fb-fora" ${f.fora ? "checked" : ""}><span>Mostrar os que saíram da fábrica</span></label>` : ""}
          <span class="fb-conta"></span>
        </div></div>
      <div id="fb-res"></div>`
      : `<div class="cartao vidro fb-vazio">${ico("caminhao")}<h2>Ainda não há catálogo da fábrica</h2>
          <p>Importe o CSV que tirou do site da fábrica. Do arquivo usamos só: <b>SKU</b> (o nosso código do fabricante), <b>nome</b>, <b>tipo</b>, <b>preço</b> (R$), <b>variações</b>, <b>imagens</b> e o <b>ID do produto</b>. A lista fica guardada no Drive e passa para os outros PCs.</p>
          <button class="btn ouro" id="fb-importar2">${ico("importar")}<span>Importar CSV da fábrica</span></button></div>`}`;
    ligarFabrica(v);
    if (total) resultadosFabrica();
  }

  /**
   * Só a parte dos resultados: a pesquisa não redesenha o campo (no telemóvel o teclado não fecha).
   * Os cartões entram aos poucos (120 de cada vez) sem recarregar as imagens que já estão à vista.
   */
  function resultadosFabrica() {
    const v = $("#vista-fabrica"), res = $("#fb-res", v);
    if (!res) return;
    const lista = E.fabLista = fabricaFiltrada();
    E.fabMostrados = 0;
    // nova pesquisa/filtro: volta ao topo dos resultados (sem esconder o campo de pesquisa)
    const filtros = $(".fb-filtros", v);
    if (filtros && v.scrollTop > filtros.offsetTop) v.scrollTop = filtros.offsetTop - 8;
    $(".fb-conta", v).textContent = `${fmtInt.format(lista.length)} produto(s)`;
    $("#fb-csv", v).disabled = !lista.length;
    res.innerHTML = `${E.fabPonte ? htmlPonteFabrica(E.fabPonte) : ""}
      ${lista.length ? `<div class="fb-grade"></div><div class="fb-mais"><button class="btn" id="fb-mais" hidden></button></div>` : `<p class="nada cartao vidro">Nenhum produto encontrado.</p>`}`;
    $$(".fb-ponte [data-loja]", res).forEach((b) => b.onclick = (e) => { e.stopPropagation(); irPara("produtos"); abrirGaveta(b.dataset.loja); });
    if (!lista.length) return;
    const ma = $("#fb-mais", res);
    ma.onclick = (e) => { e.stopPropagation(); maisCartoesFabrica(); };
    maisCartoesFabrica();
  }

  /** Carrega mais cartões sozinho quando se chega perto do fim (a vista rola por dentro no PC e no telemóvel). */
  const fabPertoDoFim = () => {
    if (E.vista !== "fabrica") return;
    const ma = $("#fb-mais");
    if (ma && !ma.hidden && ma.getBoundingClientRect().top < innerHeight + 900) maisCartoesFabrica();
  };

  function maisCartoesFabrica() {
    const v = $("#vista-fabrica"), grade = $(".fb-grade", v), ma = $("#fb-mais", v), lista = E.fabLista || [];
    if (!grade || !ma) return;
    const varias = Object.keys(E.fabrica.origens || {}).length > 1;
    const de = E.fabMostrados || 0, ate = Math.min(lista.length, de + 120);
    grade.insertAdjacentHTML("beforeend", lista.slice(de, ate).map((p) => { const im = imgsFab(p);
      return `<button class="fb-card vidro${p.fora ? " fb-saiu" : ""}" data-fb="${esc(p.id)}">
          <span class="fb-img">${im[0] ? `<img src="${esc(im[0])}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ico("foto")}${im.length > 1 ? `<i>${im.length}</i>` : ""}</span>
          <span class="fb-nome">${esc(p.nome || "(sem nome)")}</span>
          <span class="fb-sku">SKU <b>${esc(p.sku || "—")}</b>${p.skuRepetido ? ` <em title="Este SKU aparece em mais de um produto da fábrica">repetido</em>` : ""}</span>
          <span class="fb-rodape"><span class="etiqueta">${esc(p.tipo || "—")}</span><b class="fb-preco">${esc(precoFab(p))}</b></span>
          ${(p.variacoes || []).length ? `<span class="fb-var">${p.variacoes.length === 1 ? esc(p.variacoes[0].nome) : `${p.variacoes.length} variações`}</span>` : ""}
          ${varias ? `<span class="fb-origem">${esc(p.origem)}</span>` : ""}${p.fora ? `<span class="fb-origem fb-o-saiu">saiu da fábrica</span>` : ""}
        </button>`; }).join(""));
    E.fabMostrados = ate;
    ma.hidden = ate >= lista.length;
    ma.textContent = `Mostrar mais (${fmtInt.format(lista.length - ate)} restantes)`;
  }

  /** Faixa que explica a ligação: código interno → produto da loja → Cód. fabr./RED → SKU da fábrica. */
  function htmlPonteFabrica(ponte) {
    const linhas = ponte.loja.map((x) => {
      const cods = x.cods.length ? x.cods.map((c) => `${esc(c.rot)} <b class="fb-cod">${esc(c.valor)}</b> ${c.achados.length ? `<span class="fb-ok">${ico("check")}${c.achados.length === 1 ? "no catálogo" : c.achados.length + " no catálogo"}</span>` : `<span class="fb-nao">sem correspondência</span>`}`).join(" · ")
        : `<span class="fb-nao">não tem Cód. fabricante nem Código RED preenchidos</span>`;
      return `<li><span>Código interno <b class="fb-cod">${esc(ponte.codigo)}</b> → <button class="link" data-loja="${esc(x.p.id)}">${esc(x.p.nome)}</button> (loja)</span><span>${cods}</span></li>`;
    }).join("");
    const algum = ponte.loja.some((x) => x.achados.length);
    return `<div class="cartao vidro fb-ponte${algum ? "" : " fb-ponte-nada"}">${ico(algum ? "check" : "alerta")}<div><b>${algum ? "Encontrado pelo código interno da loja" : "O código interno existe na loja, mas não tem associação com o catálogo da fábrica"}</b><ul>${linhas}</ul></div></div>`;
  }

  function ligarFabrica(v) {
    const f = E.fab, re = () => desenharFabrica();
    $("#fb-importar", v).onclick = importarCsvFabrica;
    if ($("#fb-importar2", v)) $("#fb-importar2", v).onclick = importarCsvFabrica;
    $("#fb-csv", v).onclick = () => exportarCsvFabrica(E.fabLista || []);
    const bu = $("#fb-busca", v);
    if (bu) {
      bu.addEventListener("input", debounce(() => { f.busca = bu.value; resultadosFabrica(); }, 200));
      // "Pesquisar" no teclado do telemóvel fecha o teclado para ver os resultados
      bu.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); if (ehToque.matches) bu.blur(); } });
    }
    for (const [id, k] of [["#fb-origem", "origem"], ["#fb-tipo", "tipo"], ["#fb-ordem", "ordem"]]) { const el = $(id, v); if (el) el.onchange = () => { f[k] = el.value; if (k === "origem") re(); else resultadosFabrica(); }; }
    const fo = $("#fb-fora", v); if (fo) fo.onchange = () => { f.fora = fo.checked; re(); };
    // um só ouvinte para todos os cartões (também os que entram depois)
    v.onclick = (e) => { const c = e.target.closest("[data-fb]"); if (c && v.contains(c)) abrirFichaFabrica(c.dataset.fb); };
    if (!v.dataset.imgErro) {
      v.dataset.imgErro = "1";
      v.addEventListener("scroll", fabPertoDoFim, { passive: true });
      window.addEventListener("scroll", fabPertoDoFim, { passive: true });
      v.addEventListener("error", (e) => { const i = e.target; if (i && i.tagName === "IMG" && i.closest(".fb-img")) i.replaceWith(document.createRange().createContextualFragment(ico("foto"))); }, true);
    }
  }

  function textoFichaFabrica(p) {
    return [p.nome, `SKU (cód. fábrica): ${p.sku || "—"}`, `Tipo: ${p.tipo || "—"}`, `Preço: ${precoFab(p)}`,
      (p.variacoes || []).length ? `Variações: ${p.variacoes.map((x) => x.nome + (x.preco != null ? ` (${fmtReal.format(x.preco)})` : "")).join(", ")}` : "",
      `Origem: ${p.origem}`, `ID do produto: ${p.pid || "—"}`, ...imgsFab(p).map((u, i) => `Imagem ${i + 1}: ${u}`)].filter(Boolean).join("\n");
  }

  function abrirFichaFabrica(id) {
    const p = E.fabrica.produtos.find((x) => x.id === id);
    if (!p) return;
    const im = imgsFab(p), base = FB.nomeArquivo(`${p.sku || p.pid}-${p.nome}`);
    const lojaIgual = chaveCod(p.sku) ? vivos().filter((x) => chaveCod(x.codigo_fabri) === chaveCod(p.sku) || chaveCod(x.codigo_red) === chaveCod(p.sku)) : [];
    const el = abrirModal({ titulo: p.nome || "Produto da fábrica", icone: "caminhao", largo: true, corpoHtml: `
      <div class="fb-ficha">
        <div class="fb-galeria">
          <div class="fb-grande">${im[0] ? `<img id="fb-grande" src="${esc(im[0])}" alt="" referrerpolicy="no-referrer">` : `<span class="nada">Sem imagem</span>`}</div>
          ${im.length > 1 ? `<div class="fb-minis">${im.map((u, i) => `<button class="fb-mini${i ? "" : " ativo"}" data-i="${i}"><img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer"></button>`).join("")}</div>` : ""}
          ${im.length ? `<div class="fb-baixar">
            <a class="btn pequeno" id="fb-baixar-img" href="${esc(im[0])}" download="${esc(base)}-1.webp" target="_blank" rel="noopener noreferrer">${ico("exportar")}<span>Baixar esta imagem</span></a>
            <span class="ajuda">Abre a imagem (WebP) noutra aba se o navegador não a descarregar direto: aí clique com o botão direito — ou toque e segure no telemóvel — e escolha <b>Guardar imagem</b>.</span></div>` : ""}
        </div>
        <dl class="fb-dados">
          <dt>SKU (cód. fábrica)</dt><dd><b class="fb-cod">${esc(p.sku || "—")}</b>${p.sku ? ` <button class="btn-ico" data-copiar="${esc(p.sku)}" title="Copiar SKU">${ico("copiar")}</button>` : ""}${p.skuRepetido ? ` <span class="etiqueta">repetido noutro produto</span>` : ""}</dd>
          <dt>Tipo</dt><dd>${esc(p.tipo || "—")}</dd>
          <dt>Preço (fábrica)</dt><dd><b class="fb-preco">${esc(precoFab(p))}</b></dd>
          ${(p.variacoes || []).length ? `<dt>Variações</dt><dd><div class="fb-vars">${p.variacoes.map((x) => `<span class="etiqueta">${esc(x.nome)}${x.preco != null ? ` · ${esc(fmtReal.format(x.preco))}` : ""}</span>`).join("")}</div></dd>` : ""}
          <dt>Origem</dt><dd>${esc(p.origem)}${p.fora ? ` <span class="etiqueta fb-o-saiu">já não vem no CSV da fábrica</span>` : ""}</dd>
          <dt>ID do produto</dt><dd>${esc(p.pid || "—")}</dd>
          ${lojaIgual.length ? `<dt>Na loja</dt><dd>${lojaIgual.map((x) => `<button class="link" data-loja="${esc(x.id)}">${esc(x.nome)}</button>${x.codigo ? ` · cód. interno <b class="fb-cod">${esc(x.codigo)}</b>` : ""} · estoque ${fmtInt.format(Math.max(0, x.quantidade || 0))}`).join("<br>")}</dd>` : ""}
        </dl>
      </div>`,
      botoes: [{ texto: "Copiar informações", classe: "fantasma", acao: async () => { await copiarTexto(textoFichaFabrica(p)); toast("Informações copiadas", "ok"); return false; } },
        { texto: "Baixar ficha (PDF)", classe: "ouro", acao: () => { imprimirFichasFabrica([p]); return false; } }] });
    let atual = 0;
    $$(".fb-mini", el).forEach((b) => b.onclick = () => {
      atual = Number(b.dataset.i);
      $("#fb-grande", el).src = im[atual];
      const a = $("#fb-baixar-img", el); a.href = im[atual]; a.download = `${base}-${atual + 1}.webp`;
      $$(".fb-mini", el).forEach((x) => x.classList.toggle("ativo", x === b));
    });
    $$("[data-copiar]", el).forEach((b) => b.onclick = async () => { await copiarTexto(b.dataset.copiar); toast("SKU copiado", "ok"); });
    $$("[data-loja]", el).forEach((b) => b.onclick = () => { fecharModal(); irPara("produtos"); abrirGaveta(b.dataset.loja); });
  }

  async function copiarTexto(t) {
    try { await navigator.clipboard.writeText(t); }
    catch (_) { const a = document.createElement("textarea"); a.value = t; a.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(a); a.select(); document.execCommand("copy"); a.remove(); }
  }

  /** Ficha(s) para imprimir ou guardar em PDF, com todas as imagens e as informações. */
  function imprimirFichasFabrica(lista) {
    const html = `<!doctype html><html lang="pt"><head><meta charset="utf-8"><title>${esc(lista.length === 1 ? `${lista[0].sku} - ${lista[0].nome}` : "Produtos da fábrica")}</title><style>
      body{font:12px/1.45 "Segoe UI",system-ui,sans-serif;color:#111;margin:24px}
      header{display:flex;justify-content:space-between;align-items:flex-end;gap:20px;border-bottom:2px solid #b48a22;padding-bottom:10px;margin-bottom:14px}
      header .logo{height:56px;order:2} h1{font:600 22px Georgia,serif;margin:0;color:#8a6812} header p{margin:0;color:#555}
      .ficha{break-inside:avoid;border-bottom:1px solid #e5dfd0;padding:12px 0 16px;margin-bottom:6px} h2{font:600 16px Georgia,serif;margin:0 0 8px}
      .imgs{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0} .imgs img{width:${lista.length === 1 ? "220px" : "120px"};height:${lista.length === 1 ? "220px" : "120px"};object-fit:cover;border-radius:8px;border:1px solid #e5dfd0}
      dl{display:grid;grid-template-columns:150px 1fr;gap:3px 12px;margin:0} dt{color:#666} dd{margin:0} .cod{font-family:Consolas,monospace;font-weight:600}
      @page{margin:12mm}</style></head><body>
      <header><img class="logo" src="${LOGO_IMPRESSAO()}" alt="Santa Beleza"><div><h1>${lista.length === 1 ? "Ficha do produto da fábrica" : "Produtos da fábrica"}</h1><p>${esc(dataHora(agora()))}</p></div></header>
      ${lista.map((p) => `<div class="ficha"><h2>${esc(p.nome)}</h2>
        <div class="imgs">${imgsFab(p).map((u) => `<img src="${esc(u)}" alt="" referrerpolicy="no-referrer">`).join("")}</div>
        <dl><dt>SKU (cód. fábrica)</dt><dd class="cod">${esc(p.sku || "—")}</dd><dt>Tipo</dt><dd>${esc(p.tipo || "—")}</dd><dt>Preço (fábrica)</dt><dd>${esc(precoFab(p))}</dd>
        ${(p.variacoes || []).length ? `<dt>Variações</dt><dd>${esc(p.variacoes.map((x) => x.nome + (x.preco != null ? ` (${fmtReal.format(x.preco)})` : "")).join(", "))}</dd>` : ""}
        <dt>Origem</dt><dd>${esc(p.origem)}</dd><dt>ID do produto</dt><dd>${esc(p.pid || "—")}</dd></dl></div>`).join("")}
      </body></html>`;
    imprimirHtml(html);
  }

  function exportarCsvFabrica(lista) {
    const d = ";", cel = (x) => { const s = String(x ?? ""); return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const num = (n) => (n === null || n === undefined ? "" : String(n).replace(".", ","));
    const out = [["origem", "produto_id", "sku", "nome_produto", "tipo", "preco_rs", "preco_max_rs", "variacoes", "imagens"].join(d)];
    for (const p of lista) out.push([p.origem, p.pid, p.sku, p.nome, p.tipo, num(p.preco), num(p.precoMax), (p.variacoes || []).map((x) => x.nome).join(" | "), imgsFab(p).join(" | ")].map(cel).join(d));
    baixarArquivo(`fabrica-${new Date().toISOString().slice(0, 10)}.csv`, "﻿" + out.join("\r\n"), "text/csv;charset=utf-8");
  }

  async function importarCsvFabrica() {
    const file = await escolherArquivo(".csv,text/csv");
    if (!file) return;
    let texto;
    try { texto = await lerTexto(file); } catch (err) { return toast(err.message, "erro"); }
    const origens = Object.keys(E.fabrica.origens || {});
    const el = abrirModal({ titulo: "Importar CSV da fábrica", icone: "importar", corpoHtml: `
      <p>Arquivo: <b>${esc(file.name)}</b></p>
      <label class="f"><span>Origem (de que fábrica é este catálogo)</span><input class="campo" id="fb-imp-origem" maxlength="40" value="${esc(origens[0] || "Mari")}" list="fb-imp-origens">
        <datalist id="fb-imp-origens">${origens.map((o) => `<option value="${esc(o)}">`).join("")}</datalist></label>
      <div id="fb-imp-resumo" class="fb-resumo"></div>`,
      botoes: [{ texto: "Cancelar", classe: "fantasma" }, { texto: "Importar", classe: "ouro", acao: async (m) => {
        const origem = $("#fb-imp-origem", m).value.trim();
        if (!origem) throw new Error("Escreva a origem (ex.: Mari).");
        const lidos = FB.lerCsv(texto, origem);
        if (!lidos.produtos.length) throw new Error("Nenhum produto no CSV.");
        const r = FB.importar(E.fabrica, origem, lidos.produtos, agora());
        E.fabrica = r.fabrica; indexarFabrica();
        await DB.gravarMeta("fabrica", E.fabrica);
        Sync.marcarSujo();
        E.fab.origem = ""; E.fab.limite = 120;
        desenharFabrica();
        toast(`${origem}: ${fmtInt.format(lidos.produtos.length)} produtos · ${fmtInt.format(r.novos)} novos, ${fmtInt.format(r.atualizados)} atualizados${r.saiu ? `, ${fmtInt.format(r.saiu)} saíram` : ""}`, "ok");
      } }] });
    const resumo = () => {
      const origem = $("#fb-imp-origem", el).value.trim() || "?";
      try {
        const l = FB.lerCsv(texto, origem), r = FB.importar(E.fabrica, origem, l.produtos, agora());
        $("#fb-imp-resumo", el).innerHTML = `<p><b>${fmtInt.format(l.produtos.length)}</b> produtos (${fmtInt.format(l.linhas)} linhas: cada variação vem numa linha).
          ${E.fabrica.origens && E.fabrica.origens[origem] ? `Em relação ao catálogo atual de <b>${esc(origem)}</b>: ${fmtInt.format(r.novos)} novos, ${fmtInt.format(r.atualizados)} atualizados, ${fmtInt.format(r.saiu)} saíram (ficam marcados, não se apagam).` : "Origem nova."}</p>
          <p class="ajuda">Usamos só SKU, nome, tipo, preço (R$), variações, imagens e ID do produto; as outras colunas são ignoradas.</p>
          ${l.avisos.length ? `<div class="aviso info">${ico("alerta")}<span>${l.avisos.map(esc).join("<br>")}</span></div>` : ""}`;
      } catch (err) { $("#fb-imp-resumo", el).innerHTML = `<div class="aviso">${ico("alerta")}<span>${esc(err.message)}</span></div>`; }
    };
    $("#fb-imp-origem", el).addEventListener("input", debounce(resumo, 300));
    resumo();
  }

  /* ========================================================================
   * AJUDA (conteúdo em js/ajuda.js)
   * ===================================================================== */
  function desenharAjuda() {
    const v = $("#vista-ajuda");
    if (!v.dataset.pronta) { v.innerHTML = window.SBAjuda.html(ico); v.dataset.pronta = "1"; ligarAjuda(v); }
  }

  function ligarAjuda(v) {
    const busca = $("#ajuda-busca", v);
    busca.placeholder = dicaTecla(busca.placeholder);
    const topicos = $$(".ajuda-topico", v);
    const textos = topicos.map((d) => semAcento(d.textContent));
    busca.addEventListener("input", debounce(() => {
      const termos = semAcento(busca.value).split(/\s+/).filter(Boolean);
      let algum = false;
      topicos.forEach((d, i) => {
        const ok = !termos.length || termos.every((t) => textos[i].includes(t));
        d.hidden = !ok; algum = algum || ok;
        if (termos.length) d.open = ok;
      });
      $(".ajuda-vazio", v).hidden = algum;
    }, 120));
    $$("[data-aj]", v).forEach((a) => a.onclick = (e) => {
      e.preventDefault();
      const d = $("#aj-" + a.dataset.aj, v);
      d.hidden = false; d.open = true;
      d.scrollIntoView({ block: "start", behavior: document.documentElement.classList.contains("leve") ? "auto" : "smooth" });
    });
  }

  /* ========================================================================
   * CONFIGURAÇÕES
   * ===================================================================== */
  function desenharConfig() {
    const c = E.config, pr = E.prefs;
    const pct = (k) => esc(numEdicao(c[k] * 100));
    const eur = (k) => esc(numEdicao(c[k]));
    const ficheiro = location.protocol === "file:";
    const comp = Drive.compartilhado();
    $("#vista-config").innerHTML = `
      <header class="topo"><div class="titulo"><h1>Configurações</h1><p>Fórmula, aparência, sincronização e dados</p></div>
        <button class="btn" id="c-ajuda">${ico("ajuda")}<span>Ajuda</span></button></header>
      <div class="cfg">
        <div class="cartao vidro">
          <h3>Fórmula e valores padrão</h3>
          <p class="ajuda">Usados em produtos novos. A cotação vale para todos os produtos. Partilhado entre os PCs.</p>
          <div class="formula-box">Custo (€) = Valor (R$) ÷ <b>Cotação</b><br>Venda (€) = Custo × (1 + <b>Lucro</b> + <b>IVA</b>) + <b>Frete</b> + <b>Embalagem</b> + <b>Alfândega</b> + <b>Ajuste</b></div>
          <div class="form">
            <label class="f"><span>Cotação (R$ por 1 €)</span><span class="sufixo"><input class="campo" data-cfg="cotacao" data-t="num" inputmode="decimal" value="${eur("cotacao")}"><em>R$</em></span></label>
            <label class="f" title="Valor em € somado ao preço final dos produtos novos, fora o lucro"><span>Ajuste padrão</span><span class="sufixo"><input class="campo" data-cfg="equilibrio" data-t="num" inputmode="decimal" value="${eur("equilibrio")}"><em>€</em></span></label>
            <label class="f"><span>Lucro padrão</span><span class="sufixo"><input class="campo" data-cfg="lucro" data-t="pct" inputmode="decimal" value="${pct("lucro")}"><em>%</em></span></label>
            <label class="f"><span>IVA padrão</span><span class="sufixo"><input class="campo" data-cfg="iva" data-t="pct" inputmode="decimal" value="${pct("iva")}"><em>%</em></span></label>
            <label class="f"><span>Frete padrão</span><span class="sufixo"><input class="campo" data-cfg="custo_transporte" data-t="num" inputmode="decimal" value="${eur("custo_transporte")}"><em>€</em></span></label>
            <label class="f"><span>Embalagem padrão</span><span class="sufixo"><input class="campo" data-cfg="custo_embalagem" data-t="num" inputmode="decimal" value="${eur("custo_embalagem")}"><em>€</em></span></label>
            <label class="f"><span>IVA alfândega padrão</span><span class="sufixo"><input class="campo" data-cfg="iva_alfandega" data-t="num" inputmode="decimal" value="${eur("iva_alfandega")}"><em>€</em></span></label>
            <label class="f" title="Usado ao criar ou duplicar produtos. Códigos já usados são saltados. Deixe 0 para usar o maior código + 1."><span>Próximo código interno</span><input class="campo" data-cfg="proximoCodigo" data-t="int" inputmode="numeric" value="${proximoCodigo()}"></label>
          </div>
          <div class="linha-acoes"><button class="btn" id="c-aplicar-padroes">${ico("camadas")}<span>Aplicar padrões aos produtos existentes…</span></button></div>
        </div>

        <div class="cartao vidro">
          <h3>Aparência</h3>
          <div class="f"><span>Tema</span><div class="segmentado" id="c-tema">
            <button data-tema="escuro" class="${pr.tema === "escuro" ? "ativo" : ""}">Preto & dourado</button>
            <button data-tema="claro" class="${pr.tema === "claro" ? "ativo" : ""}">Branco & dourado</button></div></div>
          <label class="check"><input type="checkbox" id="c-leve" ${pr.modoLeve ? "checked" : ""}> Modo leve (sem desfoque nem animações — para PCs mais fracos)</label>
          <h3 style="margin-top:8px">Categorias</h3>
          <div class="chips" id="c-cats">${c.categorias.map((x, i) => `<span class="chip">${esc(x)}<button data-rm="${i}" title="Remover">${ico("x")}</button></span>`).join("")}</div>
          <div class="linha-acoes"><input class="campo" id="c-nova-cat" placeholder="Nova categoria" style="flex:1"><button class="btn pequeno" id="c-add-cat">${ico("mais")}<span>Adicionar</span></button></div>
        </div>

        <div class="cartao vidro">
          <h3>Materiais (referência)</h3>
          <p class="ajuda">Tabela de referência: número → material. Partilhada entre os PCs.</p>
          <div class="tabela-box"><table class="tabela materiais" id="c-mat">
            <thead><tr><th class="c">Número</th><th>Material</th><th></th></tr></thead>
            <tbody>${listaMateriais().map((m, i) => `<tr data-i="${i}">
              <td class="c"><input class="campo mat-n" data-mat="n" value="${esc(m.n)}" inputmode="numeric" aria-label="Número"></td>
              <td><input class="campo" data-mat="nome" value="${esc(m.nome)}" aria-label="Material"></td>
              <td class="c"><button class="btn-ico" data-rm-mat="${i}" title="Remover">${ico("x")}</button></td></tr>`).join("")}</tbody>
          </table></div>
          <div class="linha-acoes"><input class="campo mat-n" id="c-mat-n" placeholder="Nº" inputmode="numeric"><input class="campo" id="c-mat-nome" placeholder="Novo material" style="flex:1"><button class="btn pequeno" id="c-add-mat">${ico("mais")}<span>Adicionar</span></button></div>
        </div>

        <div class="cartao vidro" id="c-drive">
          <h3>Google Drive</h3>
          <p class="ajuda">Os dados ficam sempre gravados neste PC. Com o Drive ligado, são enviados e recebidos dos outros PCs automaticamente.</p>
          <div class="estado-drive ${Sync.estado === "ok" ? "ok" : ""}">${ico(Drive.temToken() ? "nuvem-ok" : "nuvem")}<div><b>${esc(Sync.textoEstado())}</b><span>Última sincronização: ${esc(quando(Sync.meta.ultima))} · backups diários na pasta “SBCadastro/Backups”</span></div></div>
          ${ficheiro ? `<div class="aviso">${ico("alerta")}<span>Aberto como ficheiro local: o Google não permite login assim. Abra pelo endereço do site/app instalado para sincronizar.</span></div>` : ""}
          <label class="f"><span>ID do cliente OAuth (Google Cloud)</span><input class="campo" id="c-client" value="${esc(pr.clientId)}" placeholder="0000000000-xxxx.apps.googleusercontent.com" spellcheck="false"></label>
          <div class="form">
            <label class="f"><span>Nome deste PC</span><input class="campo" id="c-nome-pc" value="${esc(pr.nomeDispositivo)}" placeholder="ex.: PC da loja"></label>
            <label class="f"><span>Sincronizar a cada</span><select id="c-intervalo">${[1, 2, 3, 5, 10, 15, 30].map((m) => `<option value="${m}" ${pr.intervalo === m ? "selected" : ""}>${m} min</option>`).join("")}</select></label>
          </div>
          <div class="linha-acoes">
            <button class="btn ouro" id="c-sync">${ico("sync")}<span>${Drive.temToken() ? "Sincronizar agora" : "Conectar e sincronizar"}</span></button>
            ${Drive.temToken() ? `<button class="btn fantasma" id="c-sair">${ico("nuvem-off")}<span>Desligar</span></button>` : ""}
          </div>
          ${comp ? `<div class="aviso info">${ico("pessoas")}<span>Usando os dados compartilhados por <b>${esc(comp.dono || "outra conta")}</b>. Os backups desta conta ficam na pasta SBCadastro/Backups dela.</span></div>
          <div class="linha-acoes"><button class="btn fantasma" id="c-desvincular">${ico("x")}<span>Desvincular dados compartilhados</span></button></div>`
          : `<p class="ajuda">Outra conta Google compartilhou a pasta SBCadastro com você?</p>
          <div class="linha-acoes"><button class="btn" id="c-compartilhado">${ico("pessoas")}<span>Usar dados compartilhados…</span></button></div>`}
        </div>

        <div class="cartao vidro" id="c-portal">${htmlConexaoRevenda()}</div>

        <div class="cartao vidro">
          <h3>Dados e cópias de segurança</h3>
          <p class="ajuda">${fmtInt.format(E.calc.size)} produtos neste PC. Exporte uma cópia de vez em quando, além dos backups do Drive.</p>
          <div class="linha-acoes">
            <button class="btn" id="c-exp-json">${ico("exportar")}<span>Exportar cópia completa (.json)</span></button>
            <button class="btn" id="c-imp-json">${ico("importar")}<span>Restaurar cópia (.json)</span></button>
          </div>
          <div class="linha-acoes">
            <button class="btn" id="c-exp-csv">${ico("exportar")}<span>Exportar CSV</span></button>
            <button class="btn" id="c-imp-csv">${ico("importar")}<span>Importar CSV</span></button>
          </div>
          <div class="linha-acoes"><button class="btn perigo" id="c-zerar">${ico("lixo")}<span>Apagar todos os produtos…</span></button></div>
          <p class="ajuda">SB Joias ${VERSAO} · dispositivo ${esc(E.dispositivo.slice(0, 8))}</p>
        </div>
      </div>`;
    ligarConfig();
  }

  /* ---------- Configurações: estado dos arquivos do app da revenda ---------- */
  const VerifPortal = { res: {}, em: 0, aVerificar: false };

  function htmlConexaoRevenda() {
    const lista = [...E.revendedores.values()].filter((r) => !r.excluido && (gmailValido(r.gmail) || r.portal))
      .sort((a, b) => colator.compare(a.nome, b.nome));
    const linha = (ok, txt) => `<span class="pc-${ok === null ? "neutro" : ok ? "ok" : "mal"}">${ico(ok === null ? "sync" : ok ? "check" : "alerta")}${txt}</span>`;
    const comp = Drive.compartilhado();
    return `<h3>App da revenda · conexão com o Drive</h3>
      <p class="ajuda">Os 2 arquivos de cada revendedora (Maleta e Pedidos), com quem estão compartilhados e quando o app dela esteve ligado pela última vez.
        <b>Verificar agora</b> confirma no Drive.</p>
      ${comp ? `<div class="aviso">${ico("alerta")}<span>Este dispositivo usa os dados compartilhados de outra conta: os arquivos das revendedoras são criados e compartilhados só no PC da conta dona.
        Para ver e aprovar os pedidos aqui, este dispositivo precisa de acesso aos arquivos de cada revendedora (uma vez).</span></div>
        <div class="linha-acoes"><button class="btn ouro" id="c-dar-acesso">${ico("pessoas")}<span>Dar acesso neste dispositivo</span></button>
          <small class="ajuda">${Object.keys(Portal.meta.semAcesso || {}).length ? `${Object.keys(Portal.meta.semAcesso).length} revendedora(s) ainda sem acesso` : Portal.meta.ultima ? "Todas as revendedoras com acesso" : ""}</small></div>` : ""}
      ${lista.length ? `<div class="tabela-box"><table class="tabela portal-con">
        <thead><tr><th>Revendedora</th><th>Arquivo da maleta</th><th>Arquivo de pedidos</th><th>App dela</th></tr></thead>
        <tbody>${lista.map((r) => {
          const pt = r.portal || {}, v = VerifPortal.res[r.id] || {}, erro = (Portal.meta.erros || {})[r.id];
          const ped = E.pedidos.get(r.id), doc = ped && ped.doc;
          const gm = gmailValido(r.gmail) ? r.gmail.trim().toLowerCase() : "";
          const partilhado = pt.perms && pt.gmail === gm;
          const mal = !pt.maletaId ? linha(false, "ainda não criado — sincronize")
            : v.maleta === false ? linha(false, "não encontrado no Drive")
            : v.maleta ? linha(v.maleta.leitor, v.maleta.leitor ? `compartilhado (leitura) · publicado ${esc(quando(v.maleta.mod))}` : "sem permissão para o Gmail dela")
            : linha(partilhado ? true : false, partilhado ? `compartilhado ${esc(quando(pt.compartilhadoEm))}` : "por compartilhar — sincronize");
          const pd = !pt.pedidosId ? linha(false, "ainda não criado — sincronize")
            : v.pedidos === false ? linha(false, "não encontrado no Drive")
            : v.pedidos ? linha(v.pedidos.escritor, v.pedidos.escritor ? "compartilhado (edição)" : "sem permissão de edição para o Gmail dela")
            : linha(partilhado ? true : false, partilhado ? "compartilhado (edição)" : "por compartilhar — sincronize");
          const visto = doc && doc.atualizadoEm && doc.revendedor ? doc.atualizadoEm : 0;
          const app = !gm ? linha(false, "sem Gmail no cadastro")
            : v.pedidos && v.pedidos.porEla ? linha(true, `ligado · ${esc(quando(v.pedidos.modEla))}`)
            : visto ? linha(true, `ligado · ${esc(quando(visto))}${doc.app_versao ? ` · v${esc(doc.app_versao)}` : ""}`)
            : linha(null, "ainda não abriu o app");
          return `<tr><td><b>${esc(r.nome)}</b><br><small>${esc(gm || "—")}</small></td><td>${mal}</td><td>${pd}</td><td>${app}</td></tr>
            ${erro ? `<tr class="portal-erro"><td colspan="4"><div class="aviso">${ico("alerta")}<span>${esc(erro)}</span></div></td></tr>` : ""}`;
        }).join("")}</tbody></table></div>`
        : `<p class="nada">Nenhuma revendedora com Gmail. Edite um revendedor e preencha <b>Gmail para o app da revenda</b>.</p>`}
      <div class="linha-acoes">
        <button class="btn" id="c-portal-ver" ${lista.length && Drive.temToken() && !comp ? "" : "disabled"}>${ico("sync")}<span>${VerifPortal.aVerificar ? "A verificar…" : "Verificar agora"}</span></button>
        <small class="ajuda">${VerifPortal.em ? `Verificado ${esc(quando(VerifPortal.em))}` : Drive.temToken() ? "" : "Ligue o Google Drive para verificar."}</small>
      </div>`;
  }

  async function verificarConexoesRevenda() {
    if (VerifPortal.aVerificar) return;
    VerifPortal.aVerificar = true; redesenharPortalCfg();
    const campos = "id,trashed,modifiedTime,permissions(emailAddress,role),lastModifyingUser(emailAddress)";
    try {
      await Drive.conectar(true);
      for (const r of E.revendedores.values()) {
        if (r.excluido || !r.portal) continue;
        const pt = r.portal, gm = gmailValido(r.gmail) ? r.gmail.trim().toLowerCase() : "", res = {};
        const papel = (f) => ((f.permissions || []).find((p) => (p.emailAddress || "").toLowerCase() === gm) || {}).role || "";
        if (pt.maletaId) {
          const m = await Drive.metaArquivo(pt.maletaId, campos);
          res.maleta = !m || m.trashed ? false : { leitor: !!papel(m), mod: Date.parse(m.modifiedTime) };
        }
        if (pt.pedidosId) {
          const p = await Drive.metaArquivo(pt.pedidosId, campos);
          const quem = ((p && p.lastModifyingUser && p.lastModifyingUser.emailAddress) || "").toLowerCase();
          res.pedidos = !p || p.trashed ? false
            : { escritor: ["writer", "owner"].includes(papel(p)), porEla: !!gm && quem === gm, modEla: Date.parse(p.modifiedTime) };
        }
        VerifPortal.res[r.id] = res;
      }
      VerifPortal.em = agora();
    } catch (err) { toast(err.message || String(err), "erro"); }
    finally { VerifPortal.aVerificar = false; redesenharPortalCfg(); }
  }

  function redesenharPortalCfg() {
    const box = $("#c-portal");
    if (!box) return;
    box.innerHTML = htmlConexaoRevenda();
    const b = $("#c-portal-ver", box);
    if (b) b.onclick = verificarConexoesRevenda;
    const d = $("#c-dar-acesso", box);
    if (d) d.onclick = darAcessoRevenda;
  }

  function ligarConfig() {
    const v = $("#vista-config");
    $$("[data-cfg]", v).forEach((inp) => inp.addEventListener("change", async () => {
      const k = inp.dataset.cfg;
      const val = inp.dataset.t === "pct" ? C.parsePercentagem(inp.value, NaN) : C.avaliarExpressao(inp.value, NaN);
      if (!Number.isFinite(val) || val < 0 || (k === "cotacao" && val <= 0)) {
        toast("Valor inválido.", "erro");
        inp.value = inp.dataset.t === "pct" ? numEdicao(E.config[k] * 100) : numEdicao(E.config[k]);
        return;
      }
      if (k === "proximoCodigo") {
        await salvarConfig({ proximoCodigo: Math.trunc(val) });
        const n = proximoCodigo();
        inp.value = n;
        return toast(n === Math.trunc(val) || !Math.trunc(val) ? `Próximo código: ${n}` : `Esse código já está em uso — o próximo livre é ${n}`, "ok");
      }
      await salvarConfig({ [k]: C.arred(val, 6) });
      if (k === "cotacao") { reindexarTudo(); aplicarFiltros(); toast(`Cotação atualizada: preços de ${fmtInt.format(E.calc.size)} produtos recalculados`, "ok"); }
      else toast("Padrão guardado", "ok");
    }));
    $("#c-aplicar-padroes", v).onclick = aplicarPadroesExistentes;
    redesenharPortalCfg();
    $$("#c-tema button", v).forEach((b) => b.onclick = () => { definirTema(b.dataset.tema); desenharConfig(); });
    $("#c-leve", v).onchange = (e) => { E.prefs.modoLeve = e.target.checked; salvarPrefs(); document.documentElement.classList.toggle("leve", E.prefs.modoLeve); };
    $$("[data-rm]", v).forEach((b) => b.onclick = async () => {
      const cat = E.config.categorias[Number(b.dataset.rm)];
      const emUso = vivos().filter((p) => p.tipo === cat).length;
      if (emUso && !(await confirmar({ titulo: "Remover categoria", texto: `<b>${esc(cat)}</b> está em ${emUso} produto(s). Eles continuam com essa categoria, mas ela deixa de aparecer na lista. Remover?`, botao: "Remover" }))) return;
      await salvarConfig({ categorias: E.config.categorias.filter((x) => x !== cat) });
      montarFiltroCategorias(); desenharConfig();
    });
    const addCat = async () => {
      const nome = $("#c-nova-cat", v).value.trim();
      if (!nome) return;
      if (E.config.categorias.some((x) => semAcento(x) === semAcento(nome))) return toast("Essa categoria já existe.");
      await salvarConfig({ categorias: [...E.config.categorias, nome] });
      montarFiltroCategorias(); desenharConfig();
    };
    $("#c-add-cat", v).onclick = addCat;
    // materiais
    const gravarMateriais = async (lista) => { await salvarConfig({ materiais: lista.slice().sort((a, b) => a.n - b.n) }); desenharConfig(); };
    const numMat = (x) => { const n = Math.trunc(Number(String(x).trim())); return Number.isFinite(n) && n >= 0 && String(x).trim() !== "" ? n : NaN; };
    $$("#c-mat [data-mat]", v).forEach((inp) => inp.addEventListener("change", async () => {
      const lista = listaMateriais(), i = Number(inp.closest("tr").dataset.i), m = Object.assign({}, lista[i]);
      if (inp.dataset.mat === "n") {
        const n = numMat(inp.value);
        if (Number.isNaN(n)) { toast("Número inválido.", "erro"); inp.value = m.n; return; }
        if (lista.some((x, j) => j !== i && x.n === n)) { toast(`O número ${n} já está na tabela.`, "erro"); inp.value = m.n; return; }
        m.n = n;
      } else {
        const nome = inp.value.trim();
        if (!nome) { toast("Escreva o nome do material.", "erro"); inp.value = m.nome; return; }
        m.nome = nome;
      }
      lista[i] = m; await gravarMateriais(lista); toast("Material guardado", "ok");
    }));
    $$("[data-rm-mat]", v).forEach((b) => b.onclick = async () => {
      const lista = listaMateriais(), m = lista[Number(b.dataset.rmMat)];
      if (!(await confirmar({ titulo: "Remover material", texto: `Remover <b>${esc(m.n)} - ${esc(m.nome)}</b> da tabela?`, botao: "Remover" }))) return;
      await gravarMateriais(lista.filter((x) => x !== m));
    });
    const addMat = async () => {
      const n = numMat($("#c-mat-n", v).value), nome = $("#c-mat-nome", v).value.trim();
      if (Number.isNaN(n)) return toast("Escreva o número do material.", "erro");
      if (!nome) return toast("Escreva o nome do material.", "erro");
      const lista = listaMateriais();
      if (lista.some((x) => x.n === n)) return toast(`O número ${n} já está na tabela.`, "erro");
      await gravarMateriais([...lista, { n, nome }]);
    };
    $("#c-add-mat", v).onclick = addMat;
    $("#c-mat-nome", v).onkeydown = (e) => { if (e.key === "Enter") addMat(); };
    $("#c-mat-n", v).onkeydown = (e) => { if (e.key === "Enter") $("#c-mat-nome", v).focus(); };
    $("#c-nova-cat", v).onkeydown = (e) => { if (e.key === "Enter") addCat(); };
    $("#c-client", v).onchange = (e) => { E.prefs.clientId = e.target.value.trim(); salvarPrefs(); Drive.configurar(E.prefs.clientId); Sync.atualizarPill(); };
    $("#c-nome-pc", v).onchange = (e) => { E.prefs.nomeDispositivo = e.target.value.trim(); salvarPrefs(); };
    $("#c-intervalo", v).onchange = (e) => { E.prefs.intervalo = Number(e.target.value); salvarPrefs(); };
    $("#c-sync", v).onclick = async () => {
      E.prefs.clientId = $("#c-client", v).value.trim(); salvarPrefs(); Drive.configurar(E.prefs.clientId);
      await Sync.executar(true); desenharConfig();
    };
    if ($("#c-compartilhado", v)) $("#c-compartilhado", v).onclick = usarCompartilhado;
    if ($("#c-desvincular", v)) $("#c-desvincular", v).onclick = desvincularCompartilhado;
    if ($("#c-sair", v)) $("#c-sair", v).onclick = () => { Drive.desconectar(); Sync.definirEstado("pronto"); desenharConfig(); toast("Drive desligado neste PC. Os dados continuam guardados aqui."); };
    $("#c-exp-json", v).onclick = exportarJSON;
    $("#c-ajuda", v).onclick = () => irPara("ajuda");
    $("#c-imp-json", v).onclick = restaurarJSON;
    $("#c-exp-csv", v).onclick = () => { const vis = E.visiveis; E.visiveis = []; exportarCSV(); E.visiveis = vis; };
    $("#c-imp-csv", v).onclick = importarCSV;
    $("#c-zerar", v).onclick = zerarTudo;
  }

  async function usarCompartilhado() {
    if (location.protocol === "file:") return toast("Abra pelo endereço do site para usar o Google Drive.", "erro");
    E.prefs.clientId = ($("#c-client") ? $("#c-client").value.trim() : E.prefs.clientId); salvarPrefs(); Drive.configurar(E.prefs.clientId);
    if (!Drive.configurado()) return toast("Cole primeiro o ID do cliente OAuth do Google.", "erro");
    const ok = await confirmar({
      titulo: "Usar dados compartilhados",
      texto: `Use isto quando o dono do sistema compartilhou com você a pasta <b>SBCadastro</b> do Google Drive dele, como <b>Editor</b>.<br><br>
        1. Entre com a <b>sua</b> conta Google.<br>2. No seletor, abra <b>Compartilhados comigo → SBCadastro</b> e escolha <b>sbcadastro-dados.json</b>.<br><br>
        O que já estiver neste PC é juntado aos dados compartilhados.`,
      botao: "Escolher arquivo",
    });
    if (!ok) return;
    try {
      const c = await Drive.escolherCompartilhado(window.SBCADASTRO_API_KEY || "");
      if (!c) return;
      Sync.meta.modificadoEm = null; Sync.meta.sujo = true; await DB.gravarMeta("sync", Sync.meta);
      await Sync.executar(true);
      toast(`Vinculado aos dados de ${c.dono || "outra conta"}`, "ok");
    } catch (err) {
      console.warn("compartilhado", err);
      toast(err.message || String(err), "erro");
    }
    desenharConfig();
  }

  async function desvincularCompartilhado() {
    const c = Drive.compartilhado();
    const ok = await confirmar({
      titulo: "Desvincular dados compartilhados",
      texto: `Este PC deixa de sincronizar com os dados de <b>${esc((c && c.dono) || "outra conta")}</b>. Os dados que já estão aqui continuam, e na próxima sincronização vão para a pasta SBCadastro da <b>sua</b> conta. Desvincular?`,
      botao: "Desvincular",
    });
    if (!ok) return;
    Drive.desvincularCompartilhado();
    Sync.meta.modificadoEm = null; await DB.gravarMeta("sync", Sync.meta);
    desenharConfig();
    toast("Desvinculado. Os dados continuam neste PC.");
  }

  function aplicarPadroesExistentes() {
    const campos = [["equilibrio", "Ajuste"], ["lucro", "Lucro"], ["iva", "IVA"], ["custo_transporte", "Frete"], ["custo_embalagem", "Embalagem"], ["iva_alfandega", "IVA alfândega"]];
    abrirModal({
      titulo: "Aplicar padrões aos produtos", icone: "camadas",
      corpoHtml: `<p>Escolha quais valores padrão substituem os valores atuais dos produtos.</p>
        <div class="lista-colunas">${campos.map(([k, r]) => `<label class="check"><input type="checkbox" data-k="${k}"> ${r} <b>(${esc(k.startsWith("custo") || k === "iva_alfandega" ? C.formatarEuro(E.config[k]) : C.formatarPct(E.config[k]))})</b></label>`).join("")}</div>
        ${htmlEscopo()}`,
      botoes: [
        { texto: "Cancelar", classe: "fantasma" },
        {
          texto: "Aplicar", classe: "ouro", acao: async (el) => {
            const ks = $$("[data-k]:checked", el).map((i) => i.dataset.k);
            if (!ks.length) throw new Error("Escolha pelo menos um valor.");
            const novos = [];
            for (const id of idsDoEscopo($("input[name=escopo]:checked", el).value)) {
              const p = E.produtos.get(id); const n = Object.assign({}, p); let mud = false;
              for (const k of ks) if (n[k] !== E.config[k]) { n[k] = E.config[k]; mud = true; }
              if (mud) novos.push(n);
            }
            await confirmarMudancas(novos, "aplicar padrões");
            toast(`${fmtInt.format(novos.length)} produto(s) atualizado(s)`, "ok", { texto: "Desfazer", fn: desfazer });
          },
        },
      ],
    });
  }

  function exportarJSON() {
    const pac = SC.montarPacote([...E.produtos.values()], E.config, { revendedores: [...E.revendedores.values()], movimentos: [...E.movimentos.values()], fabrica: E.fabrica });
    baixarArquivo(`sbcadastro-copia-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(pac), "application/json");
    toast("Cópia completa exportada", "ok");
  }

  async function restaurarJSON() {
    const file = await escolherArquivo(".json,application/json");
    if (!file) return;
    let pac;
    try { pac = SC.lerPacote(await lerTexto(file)); } catch (err) { return toast(err.message, "erro"); }
    const prods = pac.produtos.filter((p) => !p.excluido).map((p) => C.normalizarProduto(p, E.config));
    const revs = pac.revendedores.filter((r) => !r.excluido);
    const ok = await confirmar({
      titulo: "Restaurar cópia", perigo: true, botao: "Restaurar",
      texto: `A cópia de <b>${esc(dataHora(pac.geradoEm))}</b> tem <b>${fmtInt.format(prods.length)}</b> produtos e <b>${fmtInt.format(revs.length)}</b> revendedores. Os produtos e revendedores atuais que não estão na cópia serão excluídos (também nos outros PCs). Continuar?`,
    });
    if (!ok) return;
    const ids = new Set(prods.map((p) => p.id));
    const lista = prods.concat(vivos().filter((p) => !ids.has(p.id)).map((p) => Object.assign({}, p, { excluido: true })));
    const idsRev = new Set(revs.map((r) => r.id));
    await gravarColecao("revendedores", revs.map((r) => Object.assign({}, r))
      .concat(revVivos().filter((r) => !idsRev.has(r.id)).map((r) => Object.assign({}, r, { excluido: true }))));
    await gravarColecao("movimentos", pac.movimentos.filter((m) => !E.movimentos.has(m.id)).map((m) => Object.assign({}, m)));
    if (pac.config) await salvarConfig(Object.assign({}, configPadrao(), pac.config));
    if (pac.fabrica && Array.isArray(pac.fabrica.produtos)) { E.fabrica = Object.assign(SBFabrica.vazio(), pac.fabrica, { origens: Object.fromEntries(Object.entries(pac.fabrica.origens || {}).map(([k, o]) => [k, Object.assign({}, o, { importadoEm: agora() })])) }); indexarFabrica(); await DB.gravarMeta("fabrica", E.fabrica); }
    reindexarTudo(); montarFiltroCategorias();
    await confirmarMudancas(lista, "restaurar cópia");
    toast("Cópia restaurada", "ok", { texto: "Desfazer", fn: desfazer });
    if (E.vista === "config") desenharConfig();
  }

  async function zerarTudo() {
    const n = E.calc.size;
    if (!n) return toast("Não há produtos para apagar.");
    abrirModal({
      titulo: "Apagar todos os produtos", icone: "alerta", perigo: true,
      corpoHtml: `<p>Isto exclui os <b>${fmtInt.format(n)}</b> produtos deste PC <b>e dos outros PCs</b> na próxima sincronização,
        e esvazia as maletas dos revendedores (os revendedores e o histórico ficam).
        Os backups diários do Drive continuam disponíveis. Escreva <b>APAGAR</b> para confirmar.</p>
        <input class="campo" id="z-conf" placeholder="APAGAR" autocomplete="off">`,
      botoes: [
        { texto: "Cancelar", classe: "fantasma" },
        {
          texto: "Apagar tudo", classe: "perigo", acao: async (el) => {
            if ($("#z-conf", el).value.trim().toUpperCase() !== "APAGAR") throw new Error("Escreva APAGAR para confirmar.");
            await gravarColecao("revendedores", revVivos().filter((r) => Object.keys(r.maleta || {}).length).map((r) => Object.assign({}, r, { maleta: {} })));
            await confirmarMudancas(vivos().map((p) => Object.assign({}, p, { excluido: true })), "apagar todos", { semHistorico: true });
            E.historico = []; $("#btn-desfazer").disabled = true;
            toast(`${fmtInt.format(n)} produtos apagados`, "ok");
            desenharConfig();
          },
        },
      ],
    });
  }

  /* ========================================================================
   * SINCRONIZAÇÃO COM O GOOGLE DRIVE
   * ===================================================================== */
  const Sync = {
    estado: "desligado",   // desligado | pronto | login | ativo | ok | pendente | erro | offline
    erro: "",
    meta: { ultima: 0, modificadoEm: null, sujo: false },
    emCurso: null,
    edicoes: 0,
    ultimaEdicao: 0,

    async iniciar() {
      this.meta = Object.assign(this.meta, await DB.lerMeta("sync", {}));
      Drive.configurar(E.prefs.clientId);
      this.definirEstado(Drive.configurado() ? (Drive.temToken() ? (this.meta.sujo ? "pendente" : "ok") : "login") : "desligado");
      setInterval(() => this.tique(), 15000);
      setInterval(() => Portal.vigiar(), 30000);   // pedidos novos do app da revenda chegam em ~30 s
      window.addEventListener("online", () => this.tique());
      window.addEventListener("offline", () => this.definirEstado("offline"));
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden" && this.meta.sujo) this.executar(false);
        else if (document.visibilityState === "visible") { this.tique(); setTimeout(() => Portal.vigiar(), 1500); }
      });
      if (Drive.temToken()) this.executar(false);
      Drive.preparar();
      // Renovação automática do login: o navegador só deixa pedir um token novo
      // dentro de um clique, por isso aproveita o próximo clique do utilizador
      // quando faltam menos de 5 minutos (ou já expirou). A janela da Google fecha sozinha.
      let ultimaTentativa = 0;
      document.addEventListener("click", (ev) => {
        if (!navigator.onLine || this.emCurso || !Drive.precisaRenovar(5 * 60000)) return;
        if (ev.target.closest && ev.target.closest("#c-sync, #sync-pill, #c-compartilhado, #c-sair")) return; // esses já pedem login
        if (agora() - ultimaTentativa < 5 * 60000) return;
        ultimaTentativa = agora();
        const pedido = Drive.renovarSilencioso();
        if (!pedido) return;
        pedido.then(() => { window.focus(); this.executar(false); })
          .catch(() => { if (!Drive.temToken()) this.definirEstado("login"); });
      }, true);
    },

    marcarSujo() {
      this.edicoes++; this.ultimaEdicao = agora();
      if (!this.meta.sujo) { this.meta.sujo = true; DB.gravarMeta("sync", this.meta); }
      if (this.estado === "ok") this.definirEstado("pendente");
    },

    tique() {
      if (!Drive.configurado() || this.emCurso) return;
      if (!navigator.onLine) return this.definirEstado("offline");
      if (!Drive.temToken()) { if (this.estado !== "erro") this.definirEstado("login"); return; }
      const intervalo = (E.prefs.intervalo || 3) * 60000;
      const devido = agora() - (this.meta.ultima || 0) > intervalo;
      const enviar = this.meta.sujo && agora() - this.ultimaEdicao > 60000; // envia 1 minuto depois da última alteração
      if (devido || enviar) this.executar(false);
      else this.atualizarPill();
    },

    executar(interativo) {
      if (this.emCurso) return this.emCurso;
      if (!Drive.configurado()) {
        if (interativo) { irPara("config"); setTimeout(() => { const el = $("#c-client"); if (el) { el.focus(); el.scrollIntoView({ block: "center" }); } }, 80); toast("Cole o ID do cliente OAuth do Google para ligar o Drive."); }
        return Promise.resolve();
      }
      this.emCurso = this._executar(interativo).finally(() => { this.emCurso = null; });
      return this.emCurso;
    },

    async _executar(interativo) {
      const edicoesInicio = this.edicoes;
      this.definirEstado("ativo");
      try {
        await Drive.conectar(interativo);
        const r = await Drive.baixar(this.meta.sujo ? null : this.meta.modificadoEm);
        let recebidos = 0;
        if (!r.inalterado) {
          const remoto = r.texto ? SC.lerPacote(r.texto) : null;
          const fusao = SC.fundirProdutos([...E.produtos.values()], remoto ? remoto.produtos : []);
          const fc = SC.fundirConfig(E.config, remoto && remoto.config);
          // aplicar o que veio de fora
          if (fusao.paraGravarLocal.length || fusao.paraApagarLocal.length) {
            for (const p of fusao.paraGravarLocal) E.produtos.set(p.id, p);
            for (const id of fusao.paraApagarLocal) E.produtos.delete(id);
            await DB.gravarProdutos(fusao.paraGravarLocal);
            await DB.apagarProdutos(fusao.paraApagarLocal);
            recebidos = fusao.paraGravarLocal.length;
          }
          // revendedores e movimentos: mesma regra (vence a alteração mais recente)
          const extra = {};
          let remotoExtra = false, recebidosRev = 0;
          for (const nome of ["revendedores", "movimentos"]) {
            const f = SC.fundirRegistros([...E[nome].values()], remoto ? remoto[nome] : []);
            for (const r of f.paraGravarLocal) E[nome].set(r.id, r);
            for (const id of f.paraApagarLocal) E[nome].delete(id);
            await DB.gravar(nome, f.paraGravarLocal);
            await DB.apagar(nome, f.paraApagarLocal);
            recebidosRev += f.paraGravarLocal.length;
            remotoExtra = remotoExtra || f.remotoDesatualizado;
            extra[nome] = f.produtos;
          }
          // catálogo das fábricas: vence a importação mais recente
          const ff = SBFabrica.fundir(E.fabrica, remoto && remoto.fabrica);
          if (ff.mudouLocal) {
            E.fabrica = Object.assign(SBFabrica.vazio(), ff.fabrica); indexarFabrica();
            await DB.gravarMeta("fabrica", E.fabrica);
            if (E.vista === "fabrica") desenharFabrica();
          }
          extra.fabrica = E.fabrica;
          remotoExtra = remotoExtra || ff.remotoDesatualizado;
          if (recebidosRev) recalcularMaletas();
          recebidos += recebidosRev;
          if (fc.mudouLocal) { E.config = Object.assign(configPadrao(), fc.config); await DB.gravarMeta("config", E.config); montarFiltroCategorias(); }
          if (recebidos || fc.mudouLocal) { reindexarTudo(); aplicarFiltros(); if (E.gavetaId) desenharGaveta(); }
          if (recebidos && E.vista === "revendedores") desenharRevendedores();
          if (!remoto || fusao.remotoDesatualizado || fc.remotoDesatualizado || remotoExtra) {
            const texto = JSON.stringify(SC.montarPacote(fusao.produtos, E.config, extra));
            this.meta.modificadoEm = await Drive.enviar(texto);
          } else this.meta.modificadoEm = r.modificadoEm;
          try { await Drive.backupDiario(); } catch (err) { console.warn("backup diário falhou", err); }
        }
        try { await Portal.sincronizar(); if (Portal.meta.erro) { Portal.meta.erro = ""; DB.gravarMeta("portal", Portal.meta); } }
        catch (err) {
          console.warn("app da revenda", err);
          Portal.meta.erro = "App da revenda: " + (err.message || String(err));
          DB.gravarMeta("portal", Portal.meta);
          if (err.precisaLogin) throw err;
        }
        this.meta.ultima = agora();
        if (this.edicoes === edicoesInicio) this.meta.sujo = false;
        await DB.gravarMeta("sync", this.meta);
        this.erro = "";
        this.definirEstado(this.meta.sujo ? "pendente" : "ok");
        if (recebidos) toast(`${fmtInt.format(recebidos)} alteração(ões) recebida(s) de outro PC`, "ok");
        else if (interativo) toast("Sincronizado com o Google Drive", "ok");
        if (E.vista === "painel") desenharPainel();
      } catch (err) {
        console.warn("sync", err);
        this.erro = err.message || String(err);
        if (err.precisaLogin) this.definirEstado("login");
        else if (!navigator.onLine) this.definirEstado("offline");
        else this.definirEstado("erro");
        if (interativo || !err.precisaLogin) toast(this.erro, "erro");
      }
    },

    definirEstado(s) { this.estado = s; this.atualizarPill(); },

    textoEstado() {
      switch (this.estado) {
        case "desligado": return "Drive não configurado";
        case "login": return "Entrar no Google Drive";
        case "ativo": return "A sincronizar…";
        case "ok": return `Sincronizado ${quando(this.meta.ultima)}`;
        case "pendente": return "Alterações por enviar";
        case "offline": return "Sem internet · guardado no PC";
        case "erro": return "Erro — clique para tentar";
        default: return "Pronto para sincronizar";
      }
    },
    resumo() { return Drive.configurado() ? this.textoEstado().toLowerCase() : "Drive não configurado"; },

    atualizarPill() {
      const pill = $("#sync-pill");
      const icone = { desligado: "nuvem-off", login: "nuvem", ativo: "sync", ok: "nuvem-ok", pendente: "nuvem", offline: "nuvem-off", erro: "alerta", pronto: "nuvem" }[this.estado] || "nuvem";
      pill.className = "sync-pill " + ({ ok: "ok", ativo: "ativo", erro: "erro", login: "atencao", pendente: "atencao" }[this.estado] || "");
      pill.innerHTML = ico(icone) + `<span>${esc(this.textoEstado())}</span>`;
      pill.title = this.erro || "Sincronização com o Google Drive (Ctrl+S)";
    },
  };

  /* ========================================================================
   * NAVEGAÇÃO, TEMA, ATALHOS
   * ===================================================================== */
  function irPara(vista) {
    if (E.vista === vista) return;
    E.vista = vista;
    $$(".nav-item").forEach((b) => b.classList.toggle("ativo", b.dataset.vista === vista));
    $$(".vista").forEach((s) => s.classList.toggle("ativa", s.id === "vista-" + vista));
    if (vista === "painel") desenharPainel();
    if (vista === "vendas") { if (!E.hv.mes) E.hv.mes = mesChave(agora()); desenharHistoricoVendas(); }
    if (vista === "config") desenharConfig();
    if (vista === "fabrica") desenharFabrica();
    if (vista === "revendedores") desenharRevendedores();
    if (vista === "ajuda") { desenharAjuda(); Voltar.abrir("ajuda", () => irPara("config")); }
    else Voltar.fechou("ajuda");
    if (vista === "produtos") { grade.redesenhar(); ListaMobile.redesenhar(); if (!ehMobile.matches) grade.focar(); } else fecharGaveta();
  }

  function definirTema(t) {
    E.prefs.tema = t; salvarPrefs();
    document.documentElement.dataset.theme = t;
    $('meta[name="theme-color"]').content = t === "claro" ? "#f4f0e6" : "#0b0b0d";
  }

  function ligarEventos() {
    $$(".nav-item").forEach((b) => b.onclick = () => irPara(b.dataset.vista));
    $("#btn-tema").onclick = () => definirTema(E.prefs.tema === "claro" ? "escuro" : "claro");
    $("#sync-pill").onclick = () => (Sync.estado === "desligado" ? Sync.executar(true) : Sync.executar(true));
    $("#btn-novo").onclick = novo;
    $("#btn-duplicar").onclick = duplicar;
    $("#btn-excluir").onclick = excluirSelecionados;
    $("#btn-desfazer").onclick = desfazer;
    $("#btn-lote").onclick = abrirLote;
    $("#btn-substituir").onclick = abrirSubstituir;
    $("#btn-frete").onclick = abrirFrete;
    $("#btn-colunas").onclick = abrirColunas;
    $("#btn-importar").onclick = importarCSV;
    $("#btn-exportar").onclick = exportarCSV;
    $("#btn-relatorio").onclick = relatorio;
    $("#btn-limpar-filtros").onclick = limparFiltros;
    $("#btn-filtros").onclick = () => {
      const aberto = $("#vista-produtos").classList.toggle("filtros-abertos");
      $("#btn-filtros").setAttribute("aria-expanded", String(aberto));
      ListaMobile.agendar();
    };
    $$("#vazio [data-acao]").forEach((b) => b.onclick = () => (b.dataset.acao === "novo" ? novo() : importarCSV()));

    const buscar = debounce(() => { F.busca = $("#busca").value; aplicarFiltros(); }, 120);
    $("#busca-col").innerHTML = `<option value="">Todas as colunas</option>` +
      COLUNAS.filter((c) => c.chave !== "_n").map((c) => `<option value="${esc(c.chave)}">${esc(c.titulo)}</option>`).join("");
    $("#busca-col").addEventListener("change", (e) => { F.col = e.target.value; ajustarBuscaCol(); aplicarFiltros(); $("#busca").focus(); });
    $("#busca").addEventListener("input", buscar);
    $("#busca").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); grade.focar(); }
      if (e.key === "Escape") { $("#busca").value = ""; F.busca = ""; aplicarFiltros(); grade.focar(); }
    });
    for (const [id, k] of [["#f-cat", "cat"], ["#f-preco", "preco"], ["#f-lucro", "lucro"], ["#f-estoque", "estoque"]]) {
      $(id).addEventListener("change", (e) => { F[k] = e.target.value; aplicarFiltros(); });
    }

    document.addEventListener("keydown", (e) => {
      const ctrl = e.ctrlKey || e.metaKey;
      const emCampo = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) || grade.editando();
      if (e.key === "Escape") {
        if (!$("#modal-fundo").hidden) { e.preventDefault(); return fecharModal(); }
        if (E.gavetaId && !grade.editando()) { e.preventDefault(); return fecharGaveta(); }
      }
      if (!$("#modal-fundo").hidden) return;
      if (e.altKey && ["1", "2", "3", "4", "5", "6", "7"].includes(e.key)) { e.preventDefault(); return irPara(["produtos", "revendedores", "painel", "config", "ajuda", "vendas", "fabrica"][Number(e.key) - 1]); }
      // Ctrl+N é reservado pelo Chrome (janela nova) — Alt+N funciona sempre
      if (e.altKey && !ctrl && e.key.toLowerCase() === "n") { e.preventDefault(); return E.vista === "revendedores" ? editarRevendedor(null) : novo(); }
      if (!ctrl) return;
      const k = e.key.toLowerCase();
      if (k === "s") { e.preventDefault(); return Sync.executar(true); }
      if (k === "n") { e.preventDefault(); return novo(); }
      if (k === "f" && E.vista === "revendedores") { e.preventDefault(); return $("#rev-busca").focus(); }
      if (k === "f") { e.preventDefault(); irPara("produtos"); return $("#busca").focus(); }
      if (E.vista !== "produtos") return;
      if (k === "d" && !emCampo) { e.preventDefault(); return duplicar(); }
      if (k === "h") { e.preventDefault(); return abrirSubstituir(); }
      if (k === "z" && !emCampo) { e.preventDefault(); return desfazer(); }
    });
  }

  /* ========================================================================
   * INÍCIO
   * ===================================================================== */
  async function iniciar() {
    $("#busca").placeholder = dicaTecla($("#busca").placeholder);
    let prefsGuardadas = {};
    try { prefsGuardadas = JSON.parse(localStorage.getItem("sbcadastro.prefs") || "{}") || {}; } catch (_) { /* usa os padrões */ }
    E.prefs = Object.assign({}, PREFS_PADRAO, prefsGuardadas);
    if (prefsGuardadas.modoLeve === undefined) {
      // 1.ª vez neste aparelho: o index.html já decidiu pelo hardware
      E.prefs.modoLeve = document.documentElement.classList.contains("leve");
      salvarPrefs();
      if (E.prefs.modoLeve) setTimeout(() => toast("Modo leve ligado (aparelho com poucos recursos). Pode mudar em Configurações."), 1500);
    }
    if (!E.prefs.clientId && window.SBCADASTRO_CLIENT_ID) E.prefs.clientId = window.SBCADASTRO_CLIENT_ID;
    E.dispositivo = localStorage.getItem("sbcadastro.dispositivo") || novoId();
    localStorage.setItem("sbcadastro.dispositivo", E.dispositivo);
    definirTema(E.prefs.tema);

    E.config = Object.assign(configPadrao(), await DB.lerMeta("config", {}));
    E.fabrica = Object.assign(SBFabrica.vazio(), await DB.lerMeta("fabrica", {}));
    indexarFabrica();
    const lista = await DB.todosProdutos();
    for (const p of lista) E.produtos.set(p.id, p);
    for (const r of await DB.todos("revendedores")) E.revendedores.set(r.id, r);
    for (const m of await DB.todos("movimentos")) E.movimentos.set(m.id, m);
    recalcularMaletas();
    reindexarTudo();
    await Portal.iniciar();

    montarFiltroCategorias();
    criarGrade();
    ListaMobile.iniciar();
    ligarFx();
    ligarEventos();
    aplicarFiltros();
    grade.focar();
    await Sync.iniciar();
    DB.pedirPersistencia();

    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW", e));
    }
    window.SBCadastro = { E, Sync, Portal, docMaleta, aplicarFiltros, confirmarMudancas, produtoNovo, versao: VERSAO }; // para diagnóstico na consola
  }

  iniciar().catch((err) => {
    console.error(err);
    document.body.insertAdjacentHTML("beforeend", `<div class="toasts"><div class="toast erro">${ico("alerta")}<span>Falha ao iniciar: ${esc(err.message)}</span></div></div>`);
  });
})();
