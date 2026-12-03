/* =============================================================================
 * SBCadastro — Cliente do Google Drive (REST v3 + Google Identity Services).
 * Permissão usada: drive.file → o app só vê os ficheiros que ele próprio criou.
 * Estrutura no Drive do cliente:
 *   SBCadastro/
 *     sbcadastro-dados.json          ← dados atuais (partilhado entre os PCs)
 *     Backups/sbcadastro-AAAA-MM-DD.json  ← 1 cópia por dia, guarda as últimas 30
 *     Fotos/<produto>.jpg            ← fotos dos produtos (leitura por link, para as contas que partilham os dados)
 * Modo compartilhado: outra conta escolhe (no seletor da Google) o
 * sbcadastro-dados.json que o dono partilhou com ela; o app passa a ler e gravar
 * esse ficheiro. Os backups dessa conta vão para a pasta SBCadastro/Backups dela.
 * ========================================================================== */
(function (root) {
  "use strict";
  const SCOPE = "https://www.googleapis.com/auth/drive.file";
  const API = "https://www.googleapis.com/drive/v3";
  const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
  const PASTA = "SBCadastro";
  const PASTA_BACKUP = "Backups";
  const PASTA_FOTOS = "Fotos";
  const ARQUIVO = "sbcadastro-dados.json";
  const MANTER_BACKUPS = 30;
  // prefixo das chaves no localStorage: o app da revenda usa outro, para não misturar
  // contas quando a mesma pessoa abre os dois apps no mesmo navegador
  let PREF = "sbcadastro";
  const K = (s) => PREF + "." + s;

  let clientId = "";
  let tokenClient = null;
  let gisPromise = null;
  let pickerPromise = null;
  let cacheIds = {}; // pasta, backup, arquivo

  function carregarGIS() {
    if (root.google && root.google.accounts && root.google.accounts.oauth2) return Promise.resolve();
    if (gisPromise) return gisPromise;
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { gisPromise = null; reject(new Error("Sem ligação à Google. Verifique a internet.")); };
      document.head.appendChild(s);
    });
    return gisPromise;
  }

  function lerToken() {
    try {
      const t = JSON.parse(localStorage.getItem(K("token")) || "null");
      if (t && t.access_token && t.expira > Date.now() + 60000) return t;
    } catch (_) { /* ignorar */ }
    return null;
  }

  function configurar(id) {
    if (id !== clientId) { tokenClient = null; cacheIds = {}; }
    clientId = (id || "").trim();
  }

  function compartilhado() {
    try { const c = JSON.parse(localStorage.getItem(K("compartilhado")) || "null"); return c && c.id ? c : null; }
    catch (_) { return null; }
  }

  function configurado() { return !!clientId; }
  function temToken() { return !!lerToken(); }

  const jaAutorizou = () => !!localStorage.getItem(K("jaAutorizou"));

  /**
   * Abre o pedido de token da Google. Tem de ser chamado de forma síncrona dentro
   * de um clique (o navegador só deixa abrir a janela nesse caso) e com o GIS já
   * carregado. `silencioso` = conta já autorizada: a janela fecha sozinha.
   */
  function pedirToken(silencioso) {
    return new Promise((resolve, reject) => {
      if (!tokenClient) {
        tokenClient = root.google.accounts.oauth2.initTokenClient({ client_id: clientId, scope: SCOPE, callback: () => {} });
      }
      tokenClient.callback = (resp) => {
        if (resp.error) {
          const e = new Error(resp.error === "interaction_required" || resp.error === "login_required"
            ? "A Google pediu para entrar de novo — clique em Sincronizar." : "Login Google recusado: " + resp.error);
          e.precisaLogin = true;
          return reject(e);
        }
        if (!root.google.accounts.oauth2.hasGrantedAllScopes(resp, SCOPE)) {
          return reject(new Error("É preciso autorizar o acesso ao Google Drive para sincronizar."));
        }
        const tok = { access_token: resp.access_token, expira: Date.now() + (Number(resp.expires_in) || 3600) * 1000 };
        localStorage.setItem(K("token"), JSON.stringify(tok));
        localStorage.setItem(K("jaAutorizou"), "1");
        resolve(tok.access_token);
        if (!localStorage.getItem(K("conta"))) lembrarConta();
      };
      tokenClient.error_callback = (err) => {
        const e = new Error(
          err && err.type === "popup_closed" ? "Janela de login fechada antes de terminar." :
          err && err.type === "popup_failed_to_open" ? "O navegador bloqueou a janela de login. Permita pop-ups para este site." :
          "Falha no login Google.");
        e.precisaLogin = true;
        reject(e);
      };
      const conta = localStorage.getItem(K("conta")) || "";
      const op = { prompt: silencioso ? "none" : (jaAutorizou() ? "" : "consent") };
      if (conta) op.login_hint = conta;
      tokenClient.requestAccessToken(op);
    });
  }

  /** Guarda o e-mail da conta (para a renovação automática não perguntar a conta). */
  async function lembrarConta() {
    try {
      const j = await (await pedido(`${API}/about?fields=user(emailAddress)`)).json();
      if (j.user && j.user.emailAddress) localStorage.setItem(K("conta"), j.user.emailAddress);
    } catch (_) { /* não é essencial */ }
  }

  /**
   * Obtém um token de acesso. `interativo` = foi um clique do utilizador
   * (o navegador só permite abrir a janela da Google nesse caso).
   */
  async function conectar(interativo) {
    const t = lerToken();
    if (t) return t.access_token;
    if (!clientId) throw new Error("Configure o ID do cliente Google em Configurações → Google Drive.");
    if (!interativo) {
      const e = new Error("Sessão Google expirada — clique em Sincronizar para entrar.");
      e.precisaLogin = true;
      throw e;
    }
    await carregarGIS();
    return pedirToken(false);
  }

  /** Falta pouco (ou já passou) para o login expirar, numa conta que já autorizou o app. */
  function precisaRenovar(margemMs) {
    if (!clientId || !jaAutorizou()) return false;
    try {
      const t = JSON.parse(localStorage.getItem(K("token")) || "null");
      return !t || !t.access_token || t.expira < Date.now() + margemMs;
    } catch (_) { return true; }
  }

  /** Carrega o script da Google antes de ser preciso, para a renovação caber num clique. */
  function preparar() { if (clientId && jaAutorizou()) carregarGIS().catch(() => {}); }

  /**
   * Renova o login sem perguntar nada. Chamar dentro de um clique.
   * Devolve uma Promise, ou null se ainda não for possível (script por carregar).
   */
  function renovarSilencioso() {
    if (!(root.google && root.google.accounts && root.google.accounts.oauth2)) { preparar(); return null; }
    return pedirToken(true);
  }

  function desconectar() {
    const t = lerToken();
    localStorage.removeItem(K("token"));
    localStorage.removeItem(K("jaAutorizou"));
    localStorage.removeItem(K("compartilhado"));
    localStorage.removeItem(K("conta"));
    cacheIds = {};
    if (t && root.google && root.google.accounts) root.google.accounts.oauth2.revoke(t.access_token, () => {});
  }

  async function pedido(url, opcoes = {}, tentativa = 0) {
    const t = lerToken();
    if (!t) { const e = new Error("Sessão Google expirada."); e.precisaLogin = true; throw e; }
    const resp = await fetch(url, Object.assign({}, opcoes, {
      headers: Object.assign({ Authorization: "Bearer " + t.access_token }, opcoes.headers || {}),
    }));
    if (resp.status === 401) {
      localStorage.removeItem(K("token"));
      const e = new Error("Sessão Google expirada — clique em Sincronizar para entrar.");
      e.precisaLogin = true;
      throw e;
    }
    if ((resp.status === 429 || resp.status >= 500) && tentativa < 3) {
      await new Promise((r) => setTimeout(r, 800 * 2 ** tentativa));
      return pedido(url, opcoes, tentativa + 1);
    }
    if (!resp.ok) {
      const comp = compartilhado();
      if (comp && (resp.status === 403 || resp.status === 404) && url.indexOf(comp.id) >= 0) {
        const e = new Error("Sem acesso aos dados compartilhados de " + (comp.dono || "outra conta") +
          ". Peça para compartilhar a pasta SBCadastro de novo (como Editor) ou desvincule em Configurações.");
        e.semAcessoCompartilhado = true;
        throw e;
      }
      let msg = resp.status + " " + resp.statusText;
      try { const j = await resp.json(); msg = (j.error && j.error.message) || msg; } catch (_) { /* */ }
      const e = new Error("Google Drive: " + msg);
      e.status = resp.status;
      throw e;
    }
    return resp;
  }

  const q = (s) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

  async function procurar(nome, paiId, pasta) {
    let consulta = `name='${q(nome)}' and trashed=false`;
    consulta += pasta ? " and mimeType='application/vnd.google-apps.folder'" : " and mimeType!='application/vnd.google-apps.folder'";
    if (paiId) consulta += ` and '${paiId}' in parents`;
    const url = `${API}/files?q=${encodeURIComponent(consulta)}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=10&spaces=drive`;
    const j = await (await pedido(url)).json();
    return j.files && j.files[0] ? j.files[0] : null;
  }

  async function criarPasta(nome, paiId) {
    const corpo = { name: nome, mimeType: "application/vnd.google-apps.folder" };
    if (paiId) corpo.parents = [paiId];
    const r = await pedido(`${API}/files?fields=id`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo),
    });
    return (await r.json()).id;
  }

  async function garantirPastas() {
    if (!cacheIds.pasta) {
      const p = await procurar(PASTA, null, true);
      cacheIds.pasta = p ? p.id : await criarPasta(PASTA);
    }
    if (!cacheIds.backup) {
      const b = await procurar(PASTA_BACKUP, cacheIds.pasta, true);
      cacheIds.backup = b ? b.id : await criarPasta(PASTA_BACKUP, cacheIds.pasta);
    }
    return cacheIds;
  }

  /**
   * Devolve { texto, modificadoEm } do ficheiro de dados, { texto: null } se ainda não existe,
   * ou { inalterado: true } se a data de modificação no Drive for igual a `jaVisto`.
   */
  async function baixar(jaVisto) {
    const comp = compartilhado();
    if (comp) {
      const f = await (await pedido(`${API}/files/${comp.id}?fields=id,modifiedTime,trashed&supportsAllDrives=true`, { cache: "no-store" })).json();
      if (f.trashed) throw new Error("O arquivo compartilhado foi para a lixeira do dono. Peça para restaurá-lo ou desvincule em Configurações.");
      cacheIds.arquivo = f.id;
      if (jaVisto && f.modifiedTime === jaVisto) return { inalterado: true, modificadoEm: f.modifiedTime };
      const r = await pedido(`${API}/files/${f.id}?alt=media&supportsAllDrives=true`, { cache: "no-store" });
      return { texto: await r.text(), modificadoEm: f.modifiedTime };
    }
    await garantirPastas();
    const f = await procurar(ARQUIVO, cacheIds.pasta, false);
    if (!f) { cacheIds.arquivo = null; return { texto: null, modificadoEm: null }; }
    cacheIds.arquivo = f.id;
    if (jaVisto && f.modifiedTime === jaVisto) return { inalterado: true, modificadoEm: f.modifiedTime };
    const r = await pedido(`${API}/files/${f.id}?alt=media`, { cache: "no-store" });
    return { texto: await r.text(), modificadoEm: f.modifiedTime };
  }

  /** Envia o pacote. Devolve a nova data de modificação do ficheiro no Drive. */
  async function enviar(texto) {
    const comp = compartilhado();
    if (comp) cacheIds.arquivo = comp.id;
    else await garantirPastas();
    if (cacheIds.arquivo) {
      const r = await pedido(`${UPLOAD}/files/${cacheIds.arquivo}?uploadType=media&fields=id,modifiedTime&supportsAllDrives=true`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: texto,
      });
      return (await r.json()).modifiedTime;
    }
    const limite = "sbcadastro" + Math.random().toString(36).slice(2);
    const meta = { name: ARQUIVO, parents: [cacheIds.pasta], mimeType: "application/json" };
    const corpo = `--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
      `--${limite}\r\nContent-Type: application/json\r\n\r\n${texto}\r\n--${limite}--`;
    const r = await pedido(`${UPLOAD}/files?uploadType=multipart&fields=id,modifiedTime`, {
      method: "POST", headers: { "Content-Type": `multipart/related; boundary=${limite}` }, body: corpo,
    });
    const j = await r.json();
    cacheIds.arquivo = j.id;
    return j.modifiedTime;
  }

  /** Faz 1 cópia por dia do ficheiro de dados e apaga as mais antigas. */
  async function backupDiario() {
    if (!cacheIds.arquivo) return false;
    await garantirPastas();
    const hoje = new Date().toISOString().slice(0, 10);
    const nome = `sbcadastro-${hoje}.json`;
    if (await procurar(nome, cacheIds.backup, false)) return false;
    await pedido(`${API}/files/${cacheIds.arquivo}/copy?fields=id&supportsAllDrives=true`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: nome, parents: [cacheIds.backup] }),
    });
    const consulta = `'${cacheIds.backup}' in parents and trashed=false`;
    const j = await (await pedido(`${API}/files?q=${encodeURIComponent(consulta)}&fields=files(id,name)&orderBy=name desc&pageSize=200`)).json();
    for (const f of (j.files || []).slice(MANTER_BACKUPS)) {
      await pedido(`${API}/files/${f.id}`, { method: "DELETE" });
    }
    return true;
  }

  /* ---------- seletor da Google (para usar dados compartilhados por outra conta) ---------- */
  function carregarPicker() {
    if (root.google && root.google.picker) return Promise.resolve();
    if (pickerPromise) return pickerPromise;
    pickerPromise = new Promise((resolve, reject) => {
      const falhou = () => { pickerPromise = null; reject(new Error("Não foi possível abrir o seletor do Google. Verifique a internet.")); };
      const s = document.createElement("script");
      s.src = "https://apis.google.com/js/api.js";
      s.async = true;
      s.onload = () => root.gapi.load("picker", { callback: resolve, onerror: falhou });
      s.onerror = falhou;
      document.head.appendChild(s);
    });
    return pickerPromise;
  }

  /**
   * Abre o seletor da Google para a pessoa escolher o sbcadastro-dados.json que
   * foi compartilhado com ela. Ao escolher, o Google dá a este app acesso a esse
   * ficheiro (a permissão drive.file só vale para ficheiros autorizados assim).
   * Devolve { id, nome, dono } ou null se cancelar.
   */
  async function escolherCompartilhado(chaveApi) {
    const token = await conectar(true);
    await carregarPicker();
    const P = root.google.picker;
    const doc = await new Promise((resolve) => {
      const vista = new P.DocsView(P.ViewId.DOCS)
        .setMimeTypes("application/json")
        .setOwnedByMe(false)
        .setIncludeFolders(true)
        .setMode(P.DocsViewMode.LIST);
      const b = new P.PickerBuilder()
        .addView(vista)
        .setAppId(clientId.split("-")[0])        // nº do projeto Google Cloud
        .setOAuthToken(token)
        .setLocale("pt-BR")
        .setTitle("Escolha o arquivo sbcadastro-dados.json compartilhado com você")
        .setCallback((d) => {
          if (d.action === P.Action.PICKED) resolve(d.docs && d.docs[0]);
          else if (d.action === P.Action.CANCEL) resolve(null);
        });
      if (chaveApi) b.setDeveloperKey(chaveApi);
      b.build().setVisible(true);
    });
    if (!doc) return null;
    const f = await (await pedido(`${API}/files/${doc.id}?fields=id,name,ownedByMe,owners(displayName,emailAddress),capabilities(canEdit)&supportsAllDrives=true`)).json();
    if (f.name !== ARQUIVO) throw new Error(`Escolha o arquivo “${ARQUIVO}” (dentro da pasta SBCadastro), não “${f.name}”.`);
    if (f.ownedByMe) throw new Error("Esse arquivo já é seu — não precisa vincular. Use “Conectar e sincronizar”.");
    if (!f.capabilities || !f.capabilities.canEdit) throw new Error("Você só tem permissão de leitura. Peça para compartilhar a pasta SBCadastro como Editor.");
    const dono = f.owners && f.owners[0] ? (f.owners[0].displayName || f.owners[0].emailAddress) : "";
    const c = { id: f.id, nome: f.name, dono };
    localStorage.setItem(K("compartilhado"), JSON.stringify(c));
    cacheIds = {};
    return c;
  }

  function desvincularCompartilhado() {
    localStorage.removeItem(K("compartilhado"));
    cacheIds = {};
  }

  /* ---------- fotos dos produtos ---------- */
  async function garantirPastaFotos() {
    await garantirPastas();
    if (!cacheIds.fotos) {
      const f = await procurar(PASTA_FOTOS, cacheIds.pasta, true);
      cacheIds.fotos = f ? f.id : await criarPasta(PASTA_FOTOS, cacheIds.pasta);
    }
    return cacheIds.fotos;
  }

  /** Envia uma foto (JPEG). Fica legível por quem tiver o link, para as outras contas que usam os dados a verem. Devolve o id. */
  async function enviarFoto(blob, nome) {
    const pasta = await garantirPastaFotos();
    const limite = "sbfoto" + Math.random().toString(36).slice(2);
    const meta = { name: (nome || "foto") + ".jpg", parents: [pasta], mimeType: "image/jpeg" };
    const corpo = new Blob([
      `--${limite}
Content-Type: application/json; charset=UTF-8

${JSON.stringify(meta)}
--${limite}
Content-Type: image/jpeg

`,
      blob, `
--${limite}--`]);
    const r = await pedido(`${UPLOAD}/files?uploadType=multipart&fields=id`, {
      method: "POST", headers: { "Content-Type": `multipart/related; boundary=${limite}` }, body: corpo,
    });
    const id = (await r.json()).id;
    try {
      await pedido(`${API}/files/${id}/permissions?fields=id`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role: "reader", type: "anyone" }),
      });
    } catch (err) { console.warn("foto sem link público", err); }
    return id;
  }

  /** Baixa uma foto que este app consegue ler (as criadas por esta conta). */
  async function baixarFoto(id) {
    const r = await pedido(`${API}/files/${id}?alt=media&supportsAllDrives=true`);
    return r.blob();
  }

  /** Endereço público da miniatura (para fotos criadas por outra conta). */
  const urlFotoPublica = (id, largura = 1000) => `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w${largura}`;

  async function apagarFoto(id) {
    try { await pedido(`${API}/files/${id}`, { method: "DELETE" }); } catch (err) { console.warn("apagar foto", err); }
  }

  /* ---------- arquivos do app da revenda ---------- */
  function multipart(meta, texto) {
    const limite = "sbjson" + Math.random().toString(36).slice(2);
    return { tipo: `multipart/related; boundary=${limite}`,
      corpo: `--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
        `--${limite}\r\nContent-Type: application/json\r\n\r\n${texto}\r\n--${limite}--` };
  }

  /** Subpasta dentro de SBCadastro (cria se não existir). */
  async function garantirSubpasta(nome) {
    await garantirPastas();
    const k = "sub:" + nome;
    if (!cacheIds[k]) {
      const f = await procurar(nome, cacheIds.pasta, true);
      cacheIds[k] = f ? f.id : await criarPasta(nome, cacheIds.pasta);
    }
    return cacheIds[k];
  }

  /** Ficheiros de uma pasta: [{ id, name, modifiedTime, appProperties }]. */
  async function listarPasta(pastaId) {
    const consulta = `'${pastaId}' in parents and trashed=false`;
    let out = [], pag = "";
    do {
      const url = `${API}/files?q=${encodeURIComponent(consulta)}&fields=nextPageToken,files(id,name,modifiedTime,appProperties)&pageSize=200${pag ? "&pageToken=" + encodeURIComponent(pag) : ""}`;
      const j = await (await pedido(url, { cache: "no-store" })).json();
      out = out.concat(j.files || []); pag = j.nextPageToken || "";
    } while (pag);
    return out;
  }

  /** Cria um JSON numa pasta. `props` = appProperties (para o achar depois). Devolve { id, modifiedTime }. */
  async function criarJson(nome, pastaId, texto, props) {
    const m = multipart({ name: nome, parents: [pastaId], mimeType: "application/json", appProperties: props || {} }, texto);
    const r = await pedido(`${UPLOAD}/files?uploadType=multipart&fields=id,modifiedTime`, { method: "POST", headers: { "Content-Type": m.tipo }, body: m.corpo });
    return r.json();
  }

  /** Substitui o conteúdo de um JSON. Devolve a nova data de modificação. */
  async function atualizarJson(id, texto) {
    const r = await pedido(`${UPLOAD}/files/${id}?uploadType=media&fields=id,modifiedTime&supportsAllDrives=true`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: texto,
    });
    return (await r.json()).modifiedTime;
  }

  async function lerTexto(id) {
    return (await pedido(`${API}/files/${id}?alt=media&supportsAllDrives=true`, { cache: "no-store" })).text();
  }

  /** Metadados de um ficheiro, ou null se não existir / sem acesso. */
  async function metaArquivo(id, campos) {
    try {
      return await (await pedido(`${API}/files/${id}?fields=${encodeURIComponent(campos || "id,name,modifiedTime,trashed")}&supportsAllDrives=true`, { cache: "no-store" })).json();
    } catch (err) {
      if (err.status === 404 || err.status === 403) return null;
      throw err;
    }
  }

  /** Dá acesso a um e-mail. papel = "reader" | "writer". Com `mensagem`, a Google envia um e-mail à pessoa. Devolve o id da permissão. */
  async function compartilhar(id, email, papel, mensagem) {
    const notificar = !!mensagem;
    const url = `${API}/files/${id}/permissions?fields=id&sendNotificationEmail=${notificar}` + (notificar ? "&emailMessage=" + encodeURIComponent(mensagem) : "");
    const r = await pedido(url, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "user", role: papel, emailAddress: email }) });
    return (await r.json()).id;
  }

  async function removerPermissao(id, permId) {
    try { await pedido(`${API}/files/${id}/permissions/${permId}`, { method: "DELETE" }); }
    catch (err) { if (err.status !== 404 && err.status !== 403) throw err; }
  }

  /**
   * Seletor da Google para escolher ficheiros compartilhados com esta conta.
   * Devolve [{ id, name }] (vazio se cancelar). Escolher dá a este app acesso a eles.
   */
  async function escolherNoDrive({ titulo, consulta, multiplos, chaveApi }) {
    const token = await conectar(true);
    await carregarPicker();
    const P = root.google.picker;
    return new Promise((resolve) => {
      const vista = new P.DocsView(P.ViewId.DOCS).setMimeTypes("application/json").setOwnedByMe(false).setMode(P.DocsViewMode.LIST);
      if (consulta) vista.setQuery(consulta);
      const b = new P.PickerBuilder().addView(vista).setAppId(clientId.split("-")[0]).setOAuthToken(token)
        .setLocale("pt-BR").setTitle(titulo || "Escolha os arquivos")
        .setCallback((d) => {
          if (d.action === P.Action.PICKED) resolve((d.docs || []).map((x) => ({ id: x.id, name: x.name })));
          else if (d.action === P.Action.CANCEL) resolve([]);
        });
      if (multiplos) b.enableFeature(P.Feature.MULTISELECT_ENABLED);
      if (chaveApi) b.setDeveloperKey(chaveApi);
      b.build().setVisible(true);
    });
  }

  /** E-mail da conta Google ligada (guardado depois do 1.º login). */
  async function contaAtual() {
    const c = localStorage.getItem(K("conta"));
    if (c) return c;
    const j = await (await pedido(`${API}/about?fields=user(emailAddress)`)).json();
    const e = (j.user && j.user.emailAddress) || "";
    if (e) localStorage.setItem(K("conta"), e);
    return e;
  }

  /** Muda o prefixo das chaves guardadas no navegador (o app da revenda usa "sbrevenda"). */
  function usarPrefixo(p) { PREF = p; cacheIds = {}; tokenClient = null; }

  root.SBDrive = { usarPrefixo, garantirSubpasta, listarPasta, criarJson, atualizarJson, lerTexto, metaArquivo, compartilhar, removerPermissao, escolherNoDrive, contaAtual, configurar, configurado, temToken, conectar, desconectar, precisaRenovar, preparar, renovarSilencioso, baixar, enviar, backupDiario,
    compartilhado, escolherCompartilhado, desvincularCompartilhado, enviarFoto, baixarFoto, urlFotoPublica, apagarFoto };
})(globalThis);
