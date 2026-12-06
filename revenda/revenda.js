/* =============================================================================
 * SB Joias — App da revenda (só para quem tem maleta).
 *
 * Sem servidor: a loja compartilha com o Gmail da revendedora 2 arquivos no Drive
 * (ver js/portal.js). Este app lê a maleta (só leitura) e escreve os pedidos dela
 * (vendas informadas, fotos, reposição), que a loja aprova no app principal.
 * Guarda uma cópia no aparelho para abrir sem internet.
 * ========================================================================== */
(function () {
  "use strict";
  const C = window.SBCalc, Drive = window.SBDrive, P = window.SBPortal;
  const VERSAO = "1.5.0";
  Drive.usarPrefixo("sbrevenda");           // login separado do app da loja
  Drive.configurar(window.SBCADASTRO_CLIENT_ID || "");
  const CHAVE_API = window.SBCADASTRO_API_KEY || "";

  /* ---------------- utilitários ---------------- */
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ico = (n) => `<svg><use href="#i-${n}"/></svg>`;
  const agora = () => Date.now();
  const semAcento = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const fmtInt = new Intl.NumberFormat("pt-PT");
  const eur = (n) => C.formatarEuro(Number(n) || 0);
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const data = (t) => (t ? new Date(t).toLocaleDateString("pt-PT", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—");
  const dataHora = (t) => (t ? new Date(t).toLocaleString("pt-PT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—");
  function quando(t) {
    if (!t) return "nunca";
    const s = Math.round((agora() - t) / 1000);
    if (s < 45) return "agora mesmo";
    if (s < 3600) return `há ${Math.round(s / 60)} min`;
    if (s < 86400) return "às " + new Date(t).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" });
    return dataHora(t);
  }
  function novoId() {
    const a = new Uint8Array(8); crypto.getRandomValues(a);
    return agora().toString(36) + [...a].map((b) => b.toString(36).padStart(2, "0")).join("").slice(0, 10);
  }
  const miniatura = (id, w = 400) => `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w${w}`;
  const fotoOk = (u) => typeof u === "string" && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(u);

  /* ---------------- guardado no aparelho (IndexedDB) ---------------- */
  const KV = {
    db: null,
    abrir() {
      if (!this.db) this.db = new Promise((res, rej) => {
        const r = indexedDB.open("sbrevenda", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("kv");
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      });
      return this.db;
    },
    async ler(k) {
      const db = await this.abrir();
      return new Promise((res, rej) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    },
    async gravar(k, v) {
      const db = await this.abrir();
      return new Promise((res, rej) => { const tx = db.transaction("kv", "readwrite"); tx.objectStore("kv").put(v, k); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); });
    },
  };

  const PADRAO = { maletaId: "", pedidosId: "", maleta: null, maletaMod: "", pedidosMod: "", itens: [], sujo: false, versao: 0, enviadoEm: 0, ultima: 0, conta: "" };
  let S = Object.assign({}, PADRAO);
  const salvar = () => KV.gravar("estado", S).catch((e) => console.warn("guardar", e));

  // estado da tela (não é guardado)
  const U = { aba: "maleta", busca: "", buscaCat: "", carrinho: new Map(), sync: "pronto", erro: "", parcial: {}, emCurso: null };
  const dec = () => (S.maleta && S.maleta.decisoes) || {};
  const nome = () => (S.maleta && S.maleta.revendedor && S.maleta.revendedor.nome) || "";

  /* ---------------- avisos e janelas ---------------- */
  function toast(msg, tipo = "", acao) {
    const t = document.createElement("div");
    t.className = "toast " + tipo;
    t.innerHTML = ico(tipo === "erro" ? "alerta" : tipo === "ok" ? "check" : "diamante") + `<span>${esc(msg)}</span>`;
    if (acao) { const b = document.createElement("button"); b.textContent = acao.texto; b.onclick = () => { acao.fn(); fechar(); }; t.appendChild(b); }
    $("#toasts").appendChild(t);
    const fechar = () => { t.classList.add("sai"); setTimeout(() => t.remove(), 220); };
    setTimeout(fechar, acao || tipo === "erro" ? 6000 : 2800);
  }

  let modalHist = false;
  function abrirModal({ titulo, icone = "diamante", perigo = false, corpoHtml, botoes = [], aoAbrir }) {
    const fundo = $("#modal-fundo");
    fundo.innerHTML = `<div class="modal vidro forte" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
        <div class="modal-topo"><span class="ico${perigo ? " perigo" : ""}">${ico(icone)}</span><h2>${esc(titulo)}</h2>
          <button class="btn-ico" data-fechar title="Fechar">${ico("x")}</button></div>
        <div class="modal-corpo">${corpoHtml}</div><div class="modal-rodape"></div></div>`;
    const el = $(".modal", fundo), rod = $(".modal-rodape", el);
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
      rod.appendChild(btn);
    }
    if (!botoes.length) rod.remove();
    $("[data-fechar]", el).onclick = () => fecharModal();
    fundo.onmousedown = (e) => { if (e.target === fundo) fecharModal(); };
    fundo.hidden = false;
    document.documentElement.classList.add("rv-modal");   // a página por trás não rola
    // o botão "voltar" do telemóvel fecha a janela em vez de sair do app
    if (!modalHist) { history.pushState({ rvModal: 1 }, ""); modalHist = true; }
    if (aoAbrir) aoAbrir(el);
    return el;
  }
  function fecharModal(deVoltar) {
    const fundo = $("#modal-fundo");
    if (fundo.hidden) return;
    fundo.hidden = true; fundo.innerHTML = "";
    document.documentElement.classList.remove("rv-modal");
    if (modalHist && !deVoltar) { modalHist = false; history.back(); }
  }
  window.addEventListener("popstate", () => { if (modalHist) { modalHist = false; fecharModal(true); } });

  function confirmar({ titulo, texto, botao = "Confirmar", perigo = false, icone }) {
    return new Promise((res) => {
      let feito = false;
      abrirModal({ titulo, perigo, icone: icone || (perigo ? "alerta" : "diamante"), corpoHtml: `<p>${texto}</p>`,
        botoes: [{ texto: "Cancelar", classe: "fantasma", acao: () => { feito = true; res(false); } },
          { texto: botao, classe: perigo ? "perigo" : "ouro", acao: () => { feito = true; res(true); } }] });
      const f = $("#modal-fundo");
      const obs = new MutationObserver(() => { if (f.hidden) { obs.disconnect(); if (!feito) res(false); } });
      obs.observe(f, { attributes: true, attributeFilter: ["hidden"] });
    });
  }

  /* ---------------- fotos ---------------- */
  function escolherImagens(multiplas) {
    return new Promise((res) => {
      const inp = $("#arquivo");
      inp.value = ""; inp.multiple = !!multiplas;
      inp.onchange = () => res([...inp.files]);
      inp.click();
    });
  }

  /** Reduz a foto do telemóvel (vários MB) para um JPEG leve, embutido no pedido. */
  async function reduzirFoto(file, lado = 1000) {
    let fonte;
    try { fonte = await createImageBitmap(file, { imageOrientation: "from-image" }); }
    catch (_) {
      fonte = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("Esse arquivo não é uma imagem.")); i.src = URL.createObjectURL(file); });
    }
    const k = Math.min(1, lado / Math.max(fonte.width, fonte.height));
    const cv = document.createElement("canvas");
    cv.width = Math.round(fonte.width * k); cv.height = Math.round(fonte.height * k);
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(fonte, 0, 0, cv.width, cv.height);
    if (fonte.close) fonte.close();
    return cv.toDataURL("image/jpeg", 0.78);
  }

  /** Tenta baixar a foto pública de um produto (para partilhar o ficheiro no WhatsApp). */
  async function blobDaFoto(id) {
    const urls = [`https://lh3.googleusercontent.com/d/${encodeURIComponent(id)}=w1200`];
    if (CHAVE_API) urls.push(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media&key=${encodeURIComponent(CHAVE_API)}`);
    for (const u of urls) {
      try {
        const r = await fetch(u, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer" });
        if (r.ok) { const b = await r.blob(); if (b.type.startsWith("image/")) return b; }
      } catch (_) { /* tenta a seguinte */ }
    }
    return null;
  }

  /* ---------------- pedidos (o que ela informa à loja) ---------------- */
  function adicionarPedido(it) {
    const t = agora();
    S.itens = P.fundirPedidos(S.itens, [Object.assign({ id: novoId(), criadoEm: t, atualizadoEm: t }, it)]);
    S.sujo = true; S.versao++;
    salvar();
    desenharConteudo(); atualizarNav(); atualizarPill();
    sincronizar(false, true);   // envia já para a loja
  }

  function cancelarPedido(id) {
    const it = S.itens.find((x) => x.id === id);
    if (!it || P.estado(it, dec()) !== "aguardando") return;
    confirmar({ titulo: "Cancelar pedido", texto: `Cancelar o pedido <b>${esc(descricao(it))}</b>?`, botao: "Cancelar pedido", perigo: true }).then((ok) => {
      if (!ok) return;
      S.itens = S.itens.map((x) => (x.id === id ? Object.assign({}, x, { cancelado: true, atualizadoEm: agora() }) : x));
      S.sujo = true; S.versao++; salvar();
      desenharConteudo(); atualizarNav();
      toast("Pedido cancelado · a avisar a loja…");
      sincronizar(false, true);
    });
  }

  function descricao(it) {
    if (it.tipo === "venda") return `${fmtInt.format(it.qtd)}× ${it.nome || "Produto"}`;
    if (it.tipo === "foto") return `${(it.fotos || []).length || it.fotosRemovidas || 0} foto(s) de ${it.nome || "produto"}`;
    const l = it.itens || [];
    return l.length ? l.map((x) => `${x.qtd}× ${x.nome}`).join(", ") : (it.texto || "Pedido de reposição");
  }

  /* ---------------- sincronização com o Drive ---------------- */
  const contaItens = (l) => l.length + "|" + l.reduce((s, i) => s + ((i.fotos || []).length), 0) + "|" + l.filter((i) => i.cancelado).length;

  /**
   * `aviso` = veio de uma ação dela (venda, fotos, reposição, cancelar): envia logo e diz quando a loja já recebeu.
   * Se já houver uma sincronização a meio, corre outra logo a seguir (o que ela acabou de fazer não fica à espera).
   * Se falhar, tenta de novo sozinho (5 s, 10 s, 20 s… até 1 min) enquanto houver pedidos por enviar.
   */
  function sincronizar(interativo, aviso) {
    if (aviso) U.avisar = true;
    if (U.emCurso) { if (S.sujo) U.denovo = true; return U.emCurso; }
    if (!S.maletaId) return Promise.resolve();
    if (U.renovando) { const r = U.renovando; return r.then(() => {}, () => {}).then(() => sincronizar(interativo)); }
    clearTimeout(U.tentativa);
    if (!navigator.onLine) {
      U.sync = "offline"; atualizarPill();
      if (U.avisar) { U.avisar = false; U.faltaAvisar = true; toast("Sem internet: ficou guardado no telemóvel e vai para a loja assim que voltar a ligação."); }
      return Promise.resolve();
    }
    U.emCurso = _sincronizar(interativo).finally(() => {
      U.emCurso = null; atualizarPill();
      if (U.denovo && S.sujo) { U.denovo = false; setTimeout(() => sincronizar(false), 150); return; }
      U.denovo = false;
      if (!S.sujo) {
        U.espera = 0;
        if (U.avisar || U.faltaAvisar) { U.avisar = U.faltaAvisar = false; toast("Enviado à loja ✓", "ok"); }
        return;
      }
      if (U.avisar) {
        U.avisar = false; U.faltaAvisar = true;   // avisa quando finalmente chegar
        toast(U.sync === "login" ? "Guardado no telemóvel. Toque em “Entrar” para enviar à loja." : "Guardado no telemóvel. Ainda não chegou à loja: vamos tentar de novo sozinhos.");
      }
      if (U.sync !== "login" && navigator.onLine) {
        U.espera = Math.min((U.espera || 2500) * 2, 60000);
        U.tentativa = setTimeout(() => { if (S.sujo) sincronizar(false); }, U.espera);
      }
    });
    return U.emCurso;
  }

  async function _sincronizar(interativo) {
    const versaoInicio = S.versao;
    U.sync = "ativo"; atualizarPill();
    try {
      await Drive.conectar(interativo);
      // 1) a maleta (escrita pela loja)
      const m = await Drive.metaArquivo(S.maletaId, "id,modifiedTime,trashed");
      if (!m || m.trashed) throw new Error("Sem acesso à maleta. Fale com a loja (o seu Gmail pode ter mudado).");
      const decAntes = dec();
      if (m.modifiedTime !== S.maletaMod) {
        S.maleta = P.lerDoc(await Drive.lerTexto(S.maletaId), P.APP_MALETA);
        S.maletaMod = m.modifiedTime;
      }
      // 2) os pedidos (escritos por ela)
      const pm = await Drive.metaArquivo(S.pedidosId, "id,modifiedTime,trashed");
      if (!pm || pm.trashed) throw new Error("Sem acesso ao arquivo de pedidos. Fale com a loja.");
      let itens = S.itens;
      if (pm.modifiedTime !== S.pedidosMod) {
        const remoto = P.lerDoc(await Drive.lerTexto(S.pedidosId), P.APP_PEDIDOS);
        itens = P.fundirPedidos(itens, remoto.itens);
        S.pedidosMod = pm.modifiedTime;
      }
      const podados = P.podar(itens, dec(), agora());
      const sinal = agora() - (S.enviadoEm || 0) > 12 * 3600e3;   // a loja vê quando o app esteve ligado
      if (S.sujo || sinal || contaItens(podados) !== contaItens(itens)) {
        const doc = { app: P.APP_PEDIDOS, formato: P.FORMATO, revendedorId: S.maleta.revendedor.id, revendedor: nome(), atualizadoEm: agora(),
          app_versao: VERSAO, conta: S.conta || "", itens: podados };
        S.pedidosMod = await Drive.atualizarJson(S.pedidosId, JSON.stringify(doc));
        S.enviadoEm = agora();
      }
      // o que ela acrescentou enquanto sincronizava fica para a próxima
      S.itens = P.fundirPedidos(podados, S.itens.filter((x) => (x.atualizadoEm || 0) > S.enviadoEm));
      if (S.versao === versaoInicio) S.sujo = false;
      S.ultima = agora();
      U.sync = S.sujo ? "pendente" : "ok"; U.erro = "";
      await salvar();
      // respostas novas da loja
      const novas = Object.entries(dec()).filter(([id]) => !decAntes[id] && S.itens.some((x) => x.id === id));
      if (novas.length) {
        const ap = novas.filter(([, d]) => d.estado === "aprovado").length, rc = novas.length - ap;
        const voltaram = novas.filter(([id, d]) => d.estado === "recusado" && (S.itens.find((x) => x.id === id) || {}).tipo === "venda").length;
        toast([ap && `${ap} pedido(s) aprovado(s)`, rc && `${rc} recusado(s)`].filter(Boolean).join(" · ") + " pela loja"
          + (voltaram ? ` · ${voltaram === 1 ? "1 venda não confirmada: as peças voltaram" : voltaram + " vendas não confirmadas: as peças voltaram"} para a maleta` : ""), rc ? "" : "ok",
          { texto: "Ver", fn: () => irPara("pedidos") });
      }
      desenhar();
      if (interativo) toast("Atualizado", "ok");
    } catch (err) {
      console.warn("sync", err);
      U.erro = err.message || String(err);
      U.sync = err.precisaLogin ? "login" : !navigator.onLine ? "offline" : "erro";
      if (interativo || !err.precisaLogin) toast(U.erro, "erro");
    }
  }

  function textoPill() {
    switch (U.sync) {
      case "ativo": return "A atualizar…";
      case "login": return "Entrar para atualizar";
      case "offline": return S.sujo ? "Sem internet · por enviar" : "Sem internet";
      case "erro": return "Erro · tocar para tentar";
      case "pendente": return "Por enviar";
      default: return S.ultima ? `Atualizado ${quando(S.ultima)}` : "Atualizar";
    }
  }
  function atualizarPill() {
    const b = $("#rv-sync");
    if (!b) return;
    const icone = { ativo: "sync", login: "nuvem", offline: "nuvem-off", erro: "alerta", pendente: "nuvem" }[U.sync] || "nuvem-ok";
    b.className = "sync-pill " + ({ ok: "ok", ativo: "ativo", erro: "erro", login: "atencao", pendente: "atencao" }[U.sync] || "");
    b.innerHTML = ico(icone) + `<span>${esc(textoPill())}</span>`;
    b.title = U.erro || "Atualizar com a loja";
  }

  /* ---------------- entrar e escolher os arquivos ---------------- */
  async function entrar() {
    try {
      await Drive.conectar(true);
      S.conta = await Drive.contaAtual().catch(() => "");
      await salvar();
      U.erro = "";
      desenhar();
    } catch (err) { toast(err.message || String(err), "erro"); }
  }

  async function escolherArquivos() {
    try {
      // No telemóvel a janela da Google só deixa marcar 1 arquivo: pede-se um de cada vez
      // (Maleta, depois Pedidos). No PC pode marcar os dois de uma vez.
      let mal = U.parcial.mal || null, ped = U.parcial.ped || null;
      const ler = async (docs) => {
        for (const d of docs) {
          try {
            const j = JSON.parse(await Drive.lerTexto(d.id));
            if (j && j.app === P.APP_MALETA) mal = { id: d.id, doc: j };
            else if (j && j.app === P.APP_PEDIDOS) ped = { id: d.id, doc: j };
          } catch (err) { console.warn(d.name, err); }
        }
      };
      // o arquivo da maleta indica o de pedidos: às vezes a Google já deixa abri-lo direto
      const tentarPedidosDireto = async () => {
        if (!mal || ped || !mal.doc.pedidosId) return;
        try { const j = JSON.parse(await Drive.lerTexto(mal.doc.pedidosId)); if (j.app === P.APP_PEDIDOS) ped = { id: mal.doc.pedidosId, doc: j }; } catch (_) { /* precisa escolher */ }
      };
      for (let tentativa = 0; tentativa < 3 && (!mal || !ped); tentativa++) {
        const qual = !mal ? "Maleta" : "Pedidos";
        if (tentativa) toast(qual === "Pedidos" ? "Falta só mais um: agora o arquivo de Pedidos" : "Agora o arquivo da Maleta");
        const docs = await Drive.escolherNoDrive({
          titulo: `${!mal && !ped ? "Passo 1 de 2" : "Passo 2 de 2"}: toque em “SB Joias - ${qual} - …” e depois em Selecionar`,
          consulta: `SB Joias ${qual}`, multiplos: true, chaveApi: CHAVE_API });
        if (!docs.length) break;                     // fechou a janela
        toast("A abrir…");
        await ler(docs);
        await tentarPedidosDireto();
      }
      if (!mal && !ped) return;
      if (!mal || !ped) {
        U.parcial = { mal, ped };
        U.erro = !mal ? "Falta o arquivo “SB Joias - Maleta - …”. Toque de novo em Abrir minha maleta para o escolher."
          : "Falta o arquivo “SB Joias - Pedidos - …”. Toque de novo em Abrir minha maleta para o escolher.";
        return desenhar();
      }
      if (ped.doc.revendedorId && mal.doc.revendedor && ped.doc.revendedorId !== mal.doc.revendedor.id) {
        U.parcial = {};
        U.erro = "Os dois arquivos não são da mesma maleta. Escolha os que têm o seu nome.";
        return desenhar();
      }
      const mesma = S.maleta && S.maleta.revendedor && S.maleta.revendedor.id === mal.doc.revendedor.id;
      Object.assign(S, { maletaId: mal.id, pedidosId: ped.id, maleta: mal.doc, maletaMod: "", pedidosMod: "", enviadoEm: 0,
        itens: P.fundirPedidos(mesma ? S.itens : [], ped.doc.itens) });
      U.parcial = {}; U.erro = ""; U.aba = "maleta";
      await salvar();
      desenhar();
      toast(`Olá, ${nome()}! A sua maleta está aberta.`, "ok");
      sincronizar(false);
    } catch (err) { toast(err.message || String(err), "erro"); }
  }

  function telaEntrada() {
    const logado = Drive.temToken() || S.conta;
    return `<div class="rv-entrada">
      <div class="cartao vidro forte rv-boas">
        <img class="so-escuro rv-marca-g" src="../icons/marca-escuro.png" alt="SB Joias"><img class="so-claro rv-marca-g" src="../icons/marca-claro.png" alt="SB Joias">
        <h1>SB Joias · Revenda</h1>
        <p>Veja a sua maleta, informe as vendas, envie fotos e peça reposição — tudo pelo telemóvel.</p>
        ${!logado ? `<button class="btn ouro grande" id="rv-entrar">${ico("nuvem")}<span>Entrar com Google</span></button>
          <p class="ajuda">Use o Gmail que deu à loja.</p>`
        : `<ol class="rv-passos">
            <li>Toque em <b>Abrir minha maleta</b>.</li>
            <li>A janela da Google abre duas vezes: primeiro toque em <b>“SB Joias - Maleta - …”</b> e em <b>Selecionar</b>; depois em <b>“SB Joias - Pedidos - …”</b> e em <b>Selecionar</b>.</li>
            <li>Toque em <b>Selecionar</b>. Só é preciso fazer isto uma vez.</li></ol>
          <button class="btn ouro grande" id="rv-abrir">${ico("maleta")}<span>Abrir minha maleta</span></button>
          <p class="ajuda">${S.conta ? `Conta: <b>${esc(S.conta)}</b> · ` : ""}<button class="link" id="rv-trocar">trocar de conta</button></p>
          <p class="ajuda">Não aparecem os arquivos? Confirme com a loja se o seu Gmail está certo no cadastro.</p>`}
        ${U.erro ? `<div class="aviso">${ico("alerta")}<span>${esc(U.erro)}</span></div>` : ""}
      </div></div>`;
  }

  /* ---------------- tela principal ---------------- */
  const ABAS = [["maleta", "Maleta", "maleta"], ["pedidos", "Pedidos", "lista"], ["repor", "Reposição", "mais"], ["acertos", "Acertos", "calc"]];

  function desenhar() {
    const app = $("#rv-app");
    if (!S.maletaId || !S.maleta) {
      app.innerHTML = telaEntrada();
      if ($("#rv-entrar")) $("#rv-entrar").onclick = entrar;
      if ($("#rv-abrir")) $("#rv-abrir").onclick = escolherArquivos;
      if ($("#rv-trocar")) $("#rv-trocar").onclick = sair;
      return;
    }
    if (!$(".rv-topo", app)) {
      app.innerHTML = `
        <header class="rv-topo vidro">
          <img class="so-escuro rv-marca" src="../icons/marca-escuro.png" alt=""><img class="so-claro rv-marca" src="../icons/marca-claro.png" alt="">
          <div class="rv-ola"><small>Maleta de</small><b id="rv-nome"></b></div>
          <button class="sync-pill" id="rv-sync"></button>
        </header>
        <main class="rv-conteudo" id="rv-conteudo"></main>
        <nav class="rv-nav vidro" aria-label="Secções">${ABAS.map(([k, t, i]) => `<button data-aba="${k}">${ico(i)}<span>${t}</span></button>`).join("")}
          <button id="rv-menu" title="Opções">${ico("config")}<span>Opções</span></button></nav>`;
      $("#rv-sync").onclick = () => sincronizar(true);
      $("#rv-menu").onclick = abrirMenu;
      $$("[data-aba]").forEach((b) => b.onclick = () => irPara(b.dataset.aba));
    }
    $("#rv-nome").textContent = nome();
    atualizarPill(); atualizarNav(); desenharConteudo();
  }

  /**
   * Barras do navegador e teclado no telemóvel (Safari e Chrome): a área realmente visível vem do
   * visualViewport. Com o teclado aberto a barra de baixo esconde-se e as janelas ficam acima do teclado.
   */
  function vigiarEcra() {
    const raiz = document.documentElement, vv = window.visualViewport;
    const medir = () => {
      const alt = vv ? vv.height : window.innerHeight;
      const teclado = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
      raiz.style.setProperty("--vvh", alt + "px");
      raiz.style.setProperty("--teclado", (teclado > 80 ? teclado : 0) + "px");
      const ativo = document.activeElement;
      const escrevendo = ativo && (ativo.tagName === "INPUT" || ativo.tagName === "TEXTAREA") && !["checkbox", "radio", "file", "button"].includes(ativo.type);
      raiz.classList.toggle("rv-teclado", escrevendo && (teclado > 80 || (vv && vv.height < window.screen.height * 0.6)));
    };
    medir();
    if (vv) { vv.addEventListener("resize", medir); vv.addEventListener("scroll", medir); }
    window.addEventListener("resize", medir);
    window.addEventListener("orientationchange", () => setTimeout(medir, 300));
    document.addEventListener("focusin", () => setTimeout(medir, 350));
    document.addEventListener("focusout", () => setTimeout(medir, 350));
  }

  function irPara(aba) { document.documentElement.classList.remove("rv-com-carrinho"); U.aba = aba; atualizarNav(); desenharConteudo(); window.scrollTo(0, 0); }

  function atualizarNav() {
    const aguard = P.pendentes(S.itens, dec()).length;
    $$("[data-aba]").forEach((b) => {
      b.classList.toggle("ativo", b.dataset.aba === U.aba);
      let s = $(".selo", b);
      const n = b.dataset.aba === "pedidos" ? aguard : b.dataset.aba === "repor" ? [...U.carrinho.values()].reduce((a, x) => a + x, 0) : 0;
      if (!n) { if (s) s.remove(); return; }
      if (!s) { s = document.createElement("i"); s.className = "selo"; b.appendChild(s); }
      s.textContent = n;
    });
  }

  function desenharConteudo() {
    const box = $("#rv-conteudo");
    if (!box) return;
    if (U.aba === "pedidos") return desenharPedidos(box);
    if (U.aba === "repor") return desenharRepor(box);
    if (U.aba === "acertos") return desenharAcertos(box);
    return desenharMaleta(box);
  }

  const kpi = (rot, val, sub, extra = "") => `<div class="kpi vidro ${extra}"><small>${rot}</small><b>${val}</b><span>${sub}</span></div>`;

  /* ---------- Maleta ---------- */
  function desenharMaleta(box) {
    const m = S.maleta, per = m.periodo || {};
    // as vendas à espera de aprovação já saem da maleta (voltam se a loja recusar)
    const d0 = dec(), livre = (x) => disponivel(x, d0);
    const pecas = m.itens.reduce((s, x) => s + livre(x), 0), valor = m.itens.reduce((s, x) => s + livre(x) * x.preco, 0);
    const pendV = P.pendentes(S.itens, d0).filter((x) => x.tipo === "venda");
    box.innerHTML = `
      <div class="rv-kpis">
        ${kpi("Na maleta", `${fmtInt.format(pecas)} pçs`, `${fmtInt.format(m.itens.length)} produto(s)`)}
        ${kpi("Valor da maleta", esc(eur(valor)), "preço de venda")}
        ${kpi("Vendido no período", esc(eur(per.vendido)), `${fmtInt.format(per.pecas || 0)} peça(s)${per.desde ? " desde " + data(per.desde) : ""}`)}
        ${kpi("A sua parte", esc(eur(per.parte)), "no período", "ouro")}
      </div>
      ${pendV.length ? `<div class="aviso info">${ico("alerta")}<span>${pendV.length === 1 ? "1 venda está" : pendV.length + " vendas estão"} à espera da aprovação da loja: as peças já saíram da maleta, mas só ${pendV.length === 1 ? "entra" : "entram"} no vendido e na sua parte depois de aprovada${pendV.length === 1 ? "" : "s"}. Se a loja recusar, as peças voltam para a maleta.</span></div>` : ""}
      <label class="busca vidro rv-busca">${ico("busca")}<input id="rv-busca" type="search" placeholder="Procurar código ou nome…" autocomplete="off" value="${esc(U.busca)}"></label>
      <div class="rv-lista" id="rv-lista"></div>`;
    $("#rv-busca").addEventListener("input", debounce((e) => { U.busca = e.target.value; listaMaleta(); }, 120));
    $("#rv-lista").onclick = (e) => {
      const card = e.target.closest("[data-pid]");
      if (!card) return;
      const it = S.maleta.itens.find((x) => x.pid === card.dataset.pid);
      if (!it) return;
      if (e.target.closest("[data-vendi]")) informarVenda(it);
      else if (e.target.closest("[data-whats]")) enviarCliente(it);
      else if (e.target.closest("[data-foto]")) enviarFotos(it);
      else if (e.target.closest("[data-ver]")) verFotos(it);
    };
    listaMaleta();
  }

  /** Peças na maleta menos as vendas que ela informou e ainda esperam aprovação. */
  function disponivel(x, d) {
    return Math.max(0, (Number(x.qtd) || 0) - P.pecasPendentes(S.itens, d || dec(), x.pid));
  }

  function listaMaleta() {
    const termos = semAcento(U.busca).split(/\s+/).filter(Boolean);
    const itens = S.maleta.itens.filter((x) => !termos.length || termos.every((t) => semAcento([x.codigo, x.nome, x.tipo].join(" ")).includes(t)))
      .slice().sort((a, b) => a.nome.localeCompare(b.nome, "pt"));
    const d = dec();
    $("#rv-lista").innerHTML = itens.length ? itens.map((x) => {
      const pend = P.pecasPendentes(S.itens, d, x.pid);
      const foto = x.fotos && x.fotos[0];
      return `<div class="rv-item vidro" data-pid="${esc(x.pid)}">
        <button class="rv-foto" data-ver ${foto ? "" : "disabled"} aria-label="Ver fotos">${foto ? `<img src="${esc(miniatura(foto, 300))}" loading="lazy" alt="" referrerpolicy="no-referrer">` : ico("diamante")}</button>
        <div class="rv-txt"><b>${esc(x.nome)}</b><small>${esc([x.codigo, x.tipo].filter(Boolean).join(" · "))}</small>
          <div class="rv-linha"><span class="rv-preco">${esc(eur(x.preco))}</span><span class="rv-q">${fmtInt.format(Math.max(0, x.qtd - pend))} na maleta</span>
            ${pend ? `<span class="rv-pend" title="Já descontada(s) da maleta. Volta(m) se a loja recusar.">${fmtInt.format(pend)} vendida(s) · aguardando</span>` : ""}</div></div>
        <div class="rv-acoes">
          <button class="btn ouro pequeno" data-vendi>${ico("check")}<span>Vendi</span></button>
          <button class="btn pequeno" data-whats title="Enviar para cliente (WhatsApp)">${ico("whats")}<span>Cliente</span></button>
          <button class="btn-ico" data-foto title="Enviar foto à loja">${ico("foto")}</button>
        </div></div>`;
    }).join("") : `<p class="nada">${S.maleta.itens.length ? "Nenhuma peça encontrada." : "A sua maleta está vazia. Peça reposição na aba Reposição."}</p>`;
  }

  function verFotos(it) {
    const l = (it.fotos || []).slice(0, 6);
    if (!l.length) return;
    abrirModal({ titulo: it.nome, icone: "foto",
      corpoHtml: `<div class="rv-galeria">${l.map((id) => `<img src="${esc(miniatura(id, 1000))}" alt="" referrerpolicy="no-referrer">`).join("")}</div>
        <p class="rv-preco-g">${esc(eur(it.preco))}${it.codigo ? ` · ${esc(it.codigo)}` : ""}</p>`,
      botoes: [{ texto: "Enviar para cliente", classe: "ouro", acao: () => { enviarCliente(it); } }] });
  }

  function campoFotos(el, max, lista) {
    const prev = $(".rv-fotos-prev", el);
    const desenharPrev = () => {
      prev.innerHTML = lista.map((u, i) => `<span><img src="${esc(u)}" alt=""><button class="btn-ico" data-rm="${i}" title="Tirar">${ico("x")}</button></span>`).join("");
      $("[data-add-foto]", el).hidden = lista.length >= max;
    };
    prev.onclick = (e) => { const b = e.target.closest("[data-rm]"); if (b) { lista.splice(Number(b.dataset.rm), 1); desenharPrev(); } };
    $("[data-add-foto]", el).onclick = async () => {
      const files = (await escolherImagens(true)).slice(0, max - lista.length);
      for (const f of files) {
        try { lista.push(await reduzirFoto(f)); } catch (err) { toast(err.message, "erro"); }
      }
      desenharPrev();
    };
    desenharPrev();
  }

  function informarVenda(it) {
    const disp = disponivel(it);
    if (!disp) return toast("Todas as peças deste item já foram informadas e esperam aprovação.", "erro");
    const fotos = [];
    abrirModal({
      titulo: "Informar venda", icone: "check",
      corpoHtml: `<p><b>${esc(it.nome)}</b>${it.codigo ? ` · ${esc(it.codigo)}` : ""} · ${esc(eur(it.preco))}</p>
        <div class="f"><span>Quantas peças vendeu?</span>
          <div class="rv-passo"><button class="btn-ico" data-menos>${ico("menos")}</button><input class="campo" id="v-qtd" value="1" inputmode="numeric"><button class="btn-ico" data-mais>${ico("mais")}</button>
          <small>de ${fmtInt.format(disp)} disponível(is)</small></div></div>
        <label class="f"><span>Observação (opcional)</span><input class="campo" id="v-obs" maxlength="200" placeholder="ex.: vendido à cliente Ana"></label>
        <div class="f"><span>Foto (opcional)</span><div class="rv-fotos-prev"></div><button class="btn pequeno" data-add-foto>${ico("foto")}<span>Tirar ou anexar foto</span></button></div>
        <p class="ajuda">A loja confirma a venda. Até lá ela aparece como <b>aguardando</b>.</p>`,
      botoes: [{ texto: "Cancelar", classe: "fantasma" }, { texto: "Enviar para aprovação", classe: "ouro", acao: (el) => {
        const q = Math.trunc(Number($("#v-qtd", el).value) || 0);
        if (!(q >= 1 && q <= disp)) throw new Error(`Escolha de 1 a ${disp} peça(s).`);
        adicionarPedido({ tipo: "venda", pid: it.pid, codigo: it.codigo, nome: it.nome, preco: it.preco, qtd: q, obs: $("#v-obs", el).value.trim(), fotos: fotos.slice() });
        toast("Venda registada · a enviar à loja…");
      } }],
      aoAbrir: (el) => {
        const inp = $("#v-qtd", el);
        const mudar = (d) => { inp.value = Math.max(1, Math.min(disp, (Math.trunc(Number(inp.value) || 1)) + d)); };
        $("[data-menos]", el).onclick = () => mudar(-1);
        $("[data-mais]", el).onclick = () => mudar(1);
        campoFotos(el, 1, fotos);
      },
    });
  }

  function enviarFotos(it) {
    const fotos = [];
    abrirModal({
      titulo: "Enviar fotos à loja", icone: "foto",
      corpoHtml: `<p>Fotos de <b>${esc(it.nome)}</b>${it.codigo ? ` · ${esc(it.codigo)}` : ""}. A loja vê e, se aprovar, ficam nas fotos do produto.</p>
        <div class="f"><span>Fotos (até ${P.MAX_FOTOS_PEDIDO})</span><div class="rv-fotos-prev"></div><button class="btn" data-add-foto>${ico("foto")}<span>Tirar ou escolher fotos</span></button></div>
        <label class="f"><span>Mensagem (opcional)</span><input class="campo" id="f-obs" maxlength="200" placeholder="ex.: foto com luz natural"></label>`,
      botoes: [{ texto: "Cancelar", classe: "fantasma" }, { texto: "Enviar", classe: "ouro", acao: (el) => {
        if (!fotos.length) throw new Error("Escolha pelo menos 1 foto.");
        adicionarPedido({ tipo: "foto", pid: it.pid, codigo: it.codigo, nome: it.nome, fotos: fotos.slice(), obs: $("#f-obs", el).value.trim() });
        toast("Fotos registadas · a enviar à loja…");
      } }],
      aoAbrir: (el) => campoFotos(el, P.MAX_FOTOS_PEDIDO, fotos),
    });
  }

  /** WhatsApp: com foto (partilha do telemóvel) ou, se não der, só o texto com o link da foto. */
  async function enviarCliente(it) {
    const texto = `Nome: *${it.nome}*\n${it.codigo ? "Código: " + it.codigo + "\n" : ""}Preço: *${eur(it.preco)}*`;
    const foto = it.fotos && it.fotos[0];
    if (foto && navigator.canShare) {
      toast("A preparar a foto…");
      const b = await blobDaFoto(foto);
      if (b) {
        const f = new File([b], (it.codigo || "joia").replace(/[^\w-]+/g, "_") + ".jpg", { type: b.type || "image/jpeg" });
        if (navigator.canShare({ files: [f] })) {
          try { await navigator.share({ files: [f], text: texto }); return; }
          catch (err) { if (err.name === "AbortError") return; }
        }
      }
    }
    const link = foto ? `\n\nFoto: ${miniatura(foto, 1200)}` : "";
    window.open("https://wa.me/?text=" + encodeURIComponent(texto + link), "_blank", "noopener");
  }

  /* ---------- Pedidos ---------- */
  const ROTULO = { aguardando: "Aguardando aprovação", aprovado: "Aprovado", recusado: "Recusado", cancelado: "Cancelado" };

  function desenharPedidos(box) {
    const d = dec();
    const l = S.itens.slice().sort((a, b) => (b.criadoEm || 0) - (a.criadoEm || 0));
    box.innerHTML = `
      <div class="rv-barra"><h2>Os seus pedidos</h2><button class="btn ouro pequeno" data-ir-repor>${ico("mais")}<span>Pedir reposição</span></button></div>
      <p class="ajuda">Vendas, fotos e reposições que enviou à loja. A loja aprova ou recusa; a resposta aparece aqui.</p>
      <div class="rv-peds">${l.length ? l.map((it) => {
        const e = P.estado(it, d), dd = d[it.id];
        const porEnviar = S.sujo && (it.atualizadoEm || 0) > S.enviadoEm;
        const fotos = (it.fotos || []).filter(fotoOk);
        return `<div class="rv-ped vidro">
          <div class="rv-ped-topo"><span class="tipo t-${esc(it.tipo)}">${esc(P.TIPOS[it.tipo] || it.tipo)}</span><span class="rv-estado e-${e}">${esc(ROTULO[e] || e)}</span></div>
          <b>${esc(descricao(it))}</b>
          <small>${esc(dataHora(it.criadoEm))}${it.obs ? " · “" + esc(it.obs) + "”" : ""}${it.texto && it.itens && it.itens.length ? " · “" + esc(it.texto) + "”" : ""}</small>
          ${it.tipo === "venda" && (e === "recusado" || e === "cancelado") ? `<p class="rv-retorno">${ico("sync")}<span><b>Não vendido:</b> ${fmtInt.format(it.qtd)} peça(s) ${e === "recusado" ? "retornou(aram)" : "voltou(aram)"} para a maleta${e === "recusado" && dd && dd.em ? " em " + esc(dataHora(dd.em)) : ""}.</span></p>` : ""}
          ${it.tipo === "venda" && e === "aprovado" ? `<p class="rv-resposta">Venda confirmada: a peça saiu da maleta.</p>` : ""}
          ${dd && (dd.motivo || dd.nota) ? `<p class="rv-resposta">${e === "recusado" ? "Motivo: " : ""}${esc(dd.motivo || dd.nota)}</p>` : ""}
          ${fotos.length ? `<div class="ped-fotos">${fotos.map((u) => `<img src="${esc(u)}" alt="">`).join("")}</div>` : ""}
          <div class="rv-ped-rodape">${porEnviar ? `<small class="rv-por-enviar">${ico("nuvem")} por enviar</small>` : "<span></span>"}
            ${e === "aguardando" ? `<button class="btn fantasma pequeno" data-cancelar="${esc(it.id)}">${ico("x")}<span>Cancelar</span></button>` : ""}</div>
        </div>`;
      }).join("") : `<p class="nada">Ainda não enviou nenhum pedido. Na aba <b>Maleta</b>, toque em <b>Vendi</b> quando vender uma peça.</p>`}</div>`;
    $("[data-ir-repor]", box).onclick = () => irPara("repor");
    $$("[data-cancelar]", box).forEach((b) => b.onclick = () => cancelarPedido(b.dataset.cancelar));
  }

  /* ---------- Reposição ---------- */
  function desenharRepor(box) {
    const cat = S.maleta.catalogo || [];
    box.innerHTML = `
      <div class="rv-barra"><h2>Pedir reposição</h2><button class="btn pequeno" data-escrito>${ico("lista")}<span>Pedir por escrito</span></button></div>
      <p class="ajuda">Escolha as peças que quer receber (${fmtInt.format(cat.length)} produto(s) com estoque na loja). Toque num produto para ver as fotos.
        O pedido só fica confirmado quando a loja aceitar: ela pode enviar menos peças ou recusar.</p>
      <label class="busca vidro rv-busca">${ico("busca")}<input id="rv-busca-cat" type="search" placeholder="Procurar código ou nome…" autocomplete="off" value="${esc(U.buscaCat)}"></label>
      <div class="rv-lista" id="rv-cat"></div>
      <div class="rv-carrinho vidro forte" id="rv-carrinho" hidden>
        <span id="rv-car-txt"></span>
        <button class="btn fantasma pequeno" data-limpar>Limpar</button>
        <button class="btn ouro pequeno" data-enviar>${ico("check")}<span>Enviar pedido</span></button>
      </div>`;
    $("#rv-busca-cat").addEventListener("input", debounce((e) => { U.buscaCat = e.target.value; listaCatalogo(); }, 120));
    $("#rv-cat").onclick = (e) => {
      const card = e.target.closest("[data-pid]");
      if (!card) return;
      const pid = card.dataset.pid;
      if (e.target.closest("[data-mais]")) mudarCarrinho(pid, +1);
      else if (e.target.closest("[data-menos]")) mudarCarrinho(pid, -1);
      else { const x = (S.maleta.catalogo || []).find((c) => c.pid === pid); if (x) verProdutoLoja(x); }
    };
    $("[data-limpar]", box).onclick = () => { U.carrinho.clear(); listaCatalogo(); atualizarCarrinho(); };
    $("[data-enviar]", box).onclick = enviarReposicao;
    $("[data-escrito]", box).onclick = () => enviarReposicao(true);
    listaCatalogo(); atualizarCarrinho();
  }

  /** Estoque da loja (arquivos antigos não traziam: aí não limita). */
  const estoqueLoja = (x) => (typeof x.qtd === "number" ? x.qtd : Infinity);

  function mudarCarrinho(pid, delta) {
    const x = (S.maleta.catalogo || []).find((c) => c.pid === pid);
    const n = (U.carrinho.get(pid) || 0) + delta;
    if (x && delta > 0 && n > estoqueLoja(x)) return toast(`A loja tem só ${fmtInt.format(x.qtd)} disponível(is) deste produto.`, "erro");
    if (n <= 0) U.carrinho.delete(pid); else U.carrinho.set(pid, n);
    listaCatalogo(); atualizarCarrinho();
  }

  /** Fotos e dados de um produto do estoque da loja. */
  function verProdutoLoja(x) {
    const l = (x.fotos && x.fotos.length ? x.fotos : x.foto ? [x.foto] : []).slice(0, 6);
    const n = U.carrinho.get(x.pid) || 0;
    abrirModal({ titulo: x.nome || "Produto", icone: "foto",
      corpoHtml: `${l.length ? `<div class="rv-galeria">${l.map((id) => `<img src="${esc(miniatura(id, 1000))}" alt="" referrerpolicy="no-referrer">`).join("")}</div>`
          : `<p class="nada">Este produto ainda não tem fotos.</p>`}
        <dl class="rv-ficha">
          <dt>Código</dt><dd>${esc(x.codigo || "—")}</dd>
          <dt>Tipo</dt><dd>${esc(x.tipo || "—")}</dd>
          <dt>Valor</dt><dd><b>${esc(eur(x.preco))}</b></dd>
          ${typeof x.qtd === "number" ? `<dt>Disponível na loja</dt><dd>${fmtInt.format(x.qtd)}</dd>` : ""}
          ${n ? `<dt>No seu pedido</dt><dd>${fmtInt.format(n)}</dd>` : ""}
        </dl>`,
      botoes: [{ texto: "Fechar", classe: "fantasma" }, { texto: "Adicionar ao pedido", classe: "ouro", acao: () => { mudarCarrinho(x.pid, +1); } }] });
  }

  function listaCatalogo() {
    const cat = S.maleta.catalogo || [];
    const termos = semAcento(U.buscaCat).split(/\s+/).filter(Boolean);
    const res = cat.filter((x) => !termos.length || termos.every((t) => semAcento([x.codigo, x.nome, x.tipo].join(" ")).includes(t)));
    const mostra = res.slice(0, 80);
    $("#rv-cat").innerHTML = mostra.length ? mostra.map((x) => {
      const n = U.carrinho.get(x.pid) || 0;
      return `<div class="rv-item rv-cat vidro${n ? " escolhido" : ""}" data-pid="${esc(x.pid)}">
        <span class="rv-foto" title="Ver fotos">${x.foto ? `<img src="${esc(miniatura(x.foto, 300))}" loading="lazy" alt="" referrerpolicy="no-referrer">` : ico("diamante")}${(x.fotos || []).length > 1 ? `<i class="rv-nfotos">${x.fotos.length}</i>` : ""}</span>
        <div class="rv-txt"><b>${esc(x.nome)}</b><small>${esc(["Cód. " + (x.codigo || "—"), x.tipo].filter(Boolean).join(" · "))}</small>
          <div class="rv-linha"><span class="rv-preco">${esc(eur(x.preco))}</span>${typeof x.qtd === "number" ? `<span class="rv-q">${fmtInt.format(x.qtd)} disponível(is) na loja</span>` : ""}</div></div>
        <div class="rv-passo">${n ? `<button class="btn-ico" data-menos title="Menos">${ico("menos")}</button><b>${n}</b>` : ""}<button class="btn-ico${n ? "" : " ouro-ico"}" data-mais title="Quero esta" ${n >= estoqueLoja(x) ? "disabled" : ""}>${ico("mais")}</button></div>
      </div>`;
    }).join("") + (res.length > mostra.length ? `<p class="nada">A mostrar ${mostra.length} de ${fmtInt.format(res.length)}. Escreva para filtrar.</p>` : "")
      : `<p class="nada">${cat.length ? "Nenhuma peça encontrada." : "A loja ainda não publicou o catálogo."}</p>`;
  }

  function atualizarCarrinho() {
    const car = $("#rv-carrinho");
    if (!car) return;
    const pecas = [...U.carrinho.values()].reduce((s, x) => s + x, 0);
    car.hidden = !pecas;
    document.documentElement.classList.toggle("rv-com-carrinho", !!pecas);   // espaço no fim da lista para o carrinho não tapar a última peça
    $("#rv-car-txt").innerHTML = `<b>${fmtInt.format(pecas)}</b> peça(s) em ${fmtInt.format(U.carrinho.size)} produto(s)`;
    atualizarNav();
  }

  function enviarReposicao(soTexto) {
    const cat = new Map((S.maleta.catalogo || []).map((x) => [x.pid, x]));
    const itens = soTexto === true ? [] : [...U.carrinho.entries()].map(([pid, qtd]) => { const x = cat.get(pid) || {}; return { pid, qtd, nome: x.nome || "", codigo: x.codigo || "" }; });
    abrirModal({
      titulo: itens.length ? "Enviar pedido de reposição" : "Pedido por escrito", icone: "maleta",
      corpoHtml: `${itens.length ? `<ul class="conf-lista">${itens.map((x) => `<li>${x.qtd}× ${esc(x.nome)}${x.codigo ? ` <small>(${esc(x.codigo)})</small>` : ""}</li>`).join("")}</ul>` : ""}
        <label class="f"><span>${itens.length ? "Mensagem (opcional)" : "O que precisa?"}</span><textarea class="campo" id="r-txt" rows="3" maxlength="500" placeholder="${itens.length ? "ex.: preciso até sexta" : "ex.: mais 3 anéis dourados tamanho 16"}"></textarea></label>`,
      botoes: [{ texto: "Cancelar", classe: "fantasma" }, { texto: "Enviar à loja", classe: "ouro", acao: (el) => {
        const txt = $("#r-txt", el).value.trim();
        if (!itens.length && !txt) throw new Error("Escreva o que precisa.");
        adicionarPedido({ tipo: "reposicao", itens, texto: txt });
        U.carrinho.clear();
        toast("Pedido de reposição registado · a enviar à loja…");
        irPara("pedidos");
      } }],
    });
  }

  /* ---------- Acertos ---------- */
  function desenharAcertos(box) {
    const m = S.maleta, per = m.periodo || {};
    box.innerHTML = `
      <div class="cartao vidro"><h3>Período atual <small>${per.desde ? "desde o acerto de " + data(per.desde) : "desde o início"}</small></h3>
        <div class="acerto">
          <div><small>Vendido</small><b>${esc(eur(per.vendido))}</b><span>${fmtInt.format(per.pecas || 0)} peça(s) aprovadas</span></div>
          <div class="ouro"><small>A sua parte</small><b>${esc(eur(per.parte))}</b><span>fica consigo</span></div>
          <div><small>A entregar à loja</small><b>${esc(eur(per.aEntregar))}</b><span>no próximo acerto</span></div>
        </div></div>
      <div class="cartao vidro"><h3>Vendas aprovadas no período</h3>
        ${(m.vendas || []).length ? `<div class="rv-tabela">${m.vendas.map((v) => `<div><span>${esc(data(v.em))}</span><span class="rv-t-nome">${fmtInt.format(v.qtd)}× ${esc(v.nome)}</span><b>${esc(eur(v.total))}</b></div>`).join("")}</div>`
          : `<p class="nada">Nenhuma venda aprovada desde o último acerto.</p>`}</div>
      <div class="cartao vidro"><h3>Acertos anteriores</h3>
        ${(m.acertos || []).length ? `<div class="tabela-box"><table class="tabela"><thead><tr><th>Data</th><th class="c">Peças</th><th class="n">Vendido</th><th class="n">A sua parte</th><th class="n">Entregue</th></tr></thead>
          <tbody>${m.acertos.map((a) => `<tr><td>${esc(data(a.em))}</td><td class="c">${fmtInt.format(a.pecas)}</td><td class="n">${esc(eur(a.vendido))}</td><td class="n"><b>${esc(eur(a.parte))}</b></td><td class="n">${esc(eur(a.entregue))}</td></tr>`).join("")}</tbody></table></div>`
          : `<p class="nada">Ainda não houve acertos.</p>`}</div>`;
  }

  /* ---------- opções ---------- */
  function definirTema(t) {
    document.documentElement.dataset.theme = t;
    localStorage.setItem("sbrevenda.tema", t);
    const meta = $('meta[name="theme-color"]'); if (meta) meta.content = t === "claro" ? "#f4f0e6" : "#0b0b0d";
  }

  function abrirMenu() {
    const tema = document.documentElement.dataset.theme;
    abrirModal({
      titulo: "Opções", icone: "config",
      corpoHtml: `<div class="rv-menu">
        <p class="ajuda">${S.conta ? `Conta Google: <b>${esc(S.conta)}</b><br>` : ""}Última atualização: ${esc(quando(S.ultima))}${S.maleta ? ` · maleta gerada ${esc(quando(S.maleta.geradoEm))}` : ""}</p>
        <button class="btn" data-m="sync">${ico("sync")}<span>Atualizar agora</span></button>
        <button class="btn" data-m="tema">${ico(tema === "claro" ? "lua" : "sol")}<span>${tema === "claro" ? "Tema escuro" : "Tema claro"}</span></button>
        <button class="btn" data-m="ajuda">${ico("ajuda")}<span>Como funciona</span></button>
        <button class="btn" data-m="conexao">${ico("nuvem-ok")}<span>Conexão com o Drive</span></button>
        <button class="btn" data-m="arquivos">${ico("maleta")}<span>Escolher os arquivos de novo</span></button>
        <button class="btn perigo" data-m="sair">${ico("sair")}<span>Sair desta conta</span></button>
        <p class="ajuda">SB Joias Revenda ${VERSAO}</p></div>`,
      aoAbrir: (el) => {
        $("[data-m=sync]", el).onclick = () => { fecharModal(); sincronizar(true); };
        $("[data-m=tema]", el).onclick = () => { definirTema(tema === "claro" ? "escuro" : "claro"); fecharModal(); };
        $("[data-m=ajuda]", el).onclick = abrirAjuda;
        $("[data-m=arquivos]", el).onclick = () => { fecharModal(); escolherArquivos(); };
        $("[data-m=conexao]", el).onclick = verConexao;
        $("[data-m=sair]", el).onclick = sair;
      },
    });
  }

  /** Testa os 2 arquivos no Drive: a maleta (só leitura) e os pedidos (leitura e escrita). */
  function verConexao() {
    const linha = (ok, titulo, txt) => `<div class="rv-con ${ok === null ? "" : ok ? "ok" : "mal"}">${ico(ok === null ? "sync" : ok ? "check" : "alerta")}<div><b>${titulo}</b><span>${txt}</span></div></div>`;
    const corpo = (l) => `<div class="rv-cons">${l.join("")}</div>
      <p class="ajuda">Última atualização: ${esc(quando(S.ultima))}${S.sujo ? " · há pedidos por enviar" : ""} · app ${VERSAO}</p>`;
    const el = abrirModal({ titulo: "Conexão com o Drive", icone: "nuvem-ok",
      corpoHtml: `<div id="rv-con-corpo">${corpo([linha(null, "A verificar…", "Aguarde um momento.")])}</div>`,
      botoes: [{ texto: "Fechar", classe: "fantasma" }, { texto: "Verificar de novo", classe: "ouro", acao: () => { testar(); return false; } }] });
    async function testar() {
      const box = $("#rv-con-corpo", el);
      if (!box) return;
      box.innerHTML = corpo([linha(null, "A verificar…", "Aguarde um momento.")]);
      const l = [];
      try {
        if (!navigator.onLine) throw new Error("Sem internet neste aparelho.");
        await Drive.conectar(false);
        l.push(linha(true, "Conta Google", esc(S.conta || await Drive.contaAtual() || "ligada")));
        const campos = "id,name,modifiedTime,trashed,capabilities(canEdit)";
        if (!S.maletaId) l.push(linha(false, "Arquivo da maleta", "Ainda não foi escolhido. Toque em Abrir minha maleta."));
        else {
          const m = await Drive.metaArquivo(S.maletaId, campos);
          l.push(!m || m.trashed ? linha(false, "Arquivo da maleta", "Sem acesso. Peça à loja para confirmar o seu Gmail e escolha os arquivos de novo.")
            : linha(true, "Arquivo da maleta", `${esc(m.name)}<br>Pode ler · atualizado pela loja ${esc(quando(Date.parse(m.modifiedTime)))}`));
        }
        if (!S.pedidosId) l.push(linha(false, "Arquivo de pedidos", "Ainda não foi escolhido. Toque em Abrir minha maleta."));
        else {
          const p = await Drive.metaArquivo(S.pedidosId, campos);
          l.push(!p || p.trashed ? linha(false, "Arquivo de pedidos", "Sem acesso. Peça à loja para confirmar o seu Gmail e escolha os arquivos de novo.")
            : p.capabilities && p.capabilities.canEdit === false ? linha(false, "Arquivo de pedidos", `${esc(p.name)}<br>Pode ler, mas <b>não pode escrever</b>: a loja precisa de dar permissão de edição.`)
            : linha(true, "Arquivo de pedidos", `${esc(p.name)}<br>Pode ler e escrever · último envio ${esc(quando(S.enviadoEm))}`));
        }
      } catch (err) {
        l.push(linha(false, err.precisaLogin ? "Sessão Google expirada" : "Sem ligação", esc(err.precisaLogin ? "Toque em Atualizar agora para entrar de novo." : err.message || String(err))));
      }
      if ($("#rv-con-corpo", el)) $("#rv-con-corpo", el).innerHTML = corpo(l);
    }
    testar();
  }

  function abrirAjuda() {
    abrirModal({ titulo: "Como funciona", icone: "ajuda", corpoHtml: `<div class="rv-ajuda">
      <h4>Maleta</h4><p>As peças que estão consigo, com o preço de venda. Os totais mostram o que vendeu desde o último acerto e <b>a sua parte</b>.</p>
      <h4>Vendi</h4><p>Quando vender, toque em <b>Vendi</b> na peça. A venda vai para a loja aprovar e aparece como <b>aguardando</b> em Pedidos. Só depois de aprovada entra no acerto.</p>
      <h4>Cliente (WhatsApp)</h4><p>Envia a foto, o nome e o preço da peça para uma cliente. No telemóvel abre a partilha com a foto; no computador abre o WhatsApp com o texto e o link da foto.</p>
      <h4>Fotos</h4><p>O ícone da câmara envia fotos de uma peça à loja. Se a loja aprovar, ficam nas fotos do produto.</p>
      <h4>Reposição</h4><p>Escolha peças do catálogo da loja (ou escreva o que precisa) e envie. A loja confirma e põe na sua maleta.</p>
      <h4>Acertos</h4><p>O período atual e o histórico de acertos já feitos.</p>
      <h4>Sem internet</h4><p>A maleta abre com a última cópia. O que informar fica guardado e é enviado quando voltar a internet.</p></div>`,
      botoes: [{ texto: "Fechar", classe: "fantasma" }] });
  }

  async function sair() {
    fecharModal();
    const ok = await confirmar({ titulo: "Sair desta conta", texto: "Sair da conta Google neste aparelho? A cópia da maleta guardada aqui é apagada." + (S.sujo ? "<br><br><b>Atenção:</b> há pedidos ainda por enviar à loja." : ""), botao: "Sair", perigo: true });
    if (!ok) return;
    Drive.desconectar();
    S = Object.assign({}, PADRAO);
    U.carrinho.clear(); U.erro = ""; U.parcial = {}; U.aba = "maleta";
    await salvar();
    desenhar();
  }

  /* ---------------- início ---------------- */
  async function iniciar() {
    try { S = Object.assign({}, PADRAO, (await KV.ler("estado")) || {}); } catch (err) { console.warn("estado", err); }
    if (!Array.isArray(S.itens)) S.itens = [];
    U.sync = !Drive.temToken() && S.maletaId ? "login" : S.sujo ? "pendente" : "ok";
    vigiarEcra();
    desenhar();
    Drive.preparar();
    if (S.maletaId && Drive.temToken()) sincronizar(false);
    // atualiza sozinho (com o app aberto) e quando volta a internet
    setInterval(() => {
      if (document.visibilityState !== "visible" || !S.maletaId || !Drive.temToken()) { atualizarPill(); return; }
      if (agora() - (S.ultima || 0) > 60000 || S.sujo) sincronizar(false); else atualizarPill();
    }, 15000);
    window.addEventListener("online", () => sincronizar(false));
    window.addEventListener("offline", () => { U.sync = "offline"; atualizarPill(); });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") { if (S.sujo && Drive.temToken()) sincronizar(false); }   // ao sair do app, envia o que faltar
      else if (agora() - (S.ultima || 0) > 30000 || S.sujo) sincronizar(false);
    });
    // renova o login da Google no próximo toque, sem perguntar nada (o navegador só deixa dentro de um clique)
    let ultimaTentativa = 0;
    document.addEventListener("click", (ev) => {
      if (!S.maletaId || !navigator.onLine || U.emCurso || !Drive.precisaRenovar(5 * 60000)) return;
      if (ev.target.closest && ev.target.closest("#rv-entrar, #rv-abrir")) return;
      if (agora() - ultimaTentativa < 5 * 60000) return;
      ultimaTentativa = agora();
      const p = Drive.renovarSilencioso();
      if (p) {
        U.renovando = p;   // uma ação deste mesmo toque espera pelo login novo antes de enviar
        p.then(() => { U.renovando = null; sincronizar(false); }, () => { U.renovando = null; U.sync = "login"; atualizarPill(); });
      }
    }, true);
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW", e));
    }
    window.SBRevenda = { get S() { return S; }, U, sincronizar, desenhar, versao: VERSAO, _definir: (o) => { Object.assign(S, o); desenhar(); } }; // diagnóstico
  }

  iniciar().catch((err) => { console.error(err); $("#rv-app").innerHTML = `<p class="nada">Falha ao abrir: ${esc(err.message)}</p>`; });
})();
