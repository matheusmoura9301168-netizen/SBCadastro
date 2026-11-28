/* =============================================================================
 * SBCadastro — Cliente do Google Drive (REST v3 + Google Identity Services).
 * Permissão usada: drive.file → o app só vê os ficheiros que ele próprio criou.
 * Estrutura no Drive do cliente:
 *   SBCadastro/
 *     sbcadastro-dados.json          ← dados atuais (partilhado entre os PCs)
 *     Backups/sbcadastro-AAAA-MM-DD.json  ← 1 cópia por dia, guarda as últimas 30
 * ========================================================================== */
(function (root) {
  "use strict";
  const SCOPE = "https://www.googleapis.com/auth/drive.file";
  const API = "https://www.googleapis.com/drive/v3";
  const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
  const PASTA = "SBCadastro";
  const PASTA_BACKUP = "Backups";
  const ARQUIVO = "sbcadastro-dados.json";
  const MANTER_BACKUPS = 30;
  const CHAVE_TOKEN = "sbcadastro.token";

  let clientId = "";
  let tokenClient = null;
  let gisPromise = null;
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
      const t = JSON.parse(localStorage.getItem(CHAVE_TOKEN) || "null");
      if (t && t.access_token && t.expira > Date.now() + 60000) return t;
    } catch (_) { /* ignorar */ }
    return null;
  }

  function configurar(id) {
    if (id !== clientId) { tokenClient = null; cacheIds = {}; }
    clientId = (id || "").trim();
  }

  function configurado() { return !!clientId; }
  function temToken() { return !!lerToken(); }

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
    return new Promise((resolve, reject) => {
      if (!tokenClient) {
        tokenClient = root.google.accounts.oauth2.initTokenClient({ client_id: clientId, scope: SCOPE, callback: () => {} });
      }
      tokenClient.callback = (resp) => {
        if (resp.error) return reject(new Error("Login Google recusado: " + resp.error));
        if (!root.google.accounts.oauth2.hasGrantedAllScopes(resp, SCOPE)) {
          return reject(new Error("É preciso autorizar o acesso ao Google Drive para sincronizar."));
        }
        const tok = { access_token: resp.access_token, expira: Date.now() + (Number(resp.expires_in) || 3600) * 1000 };
        localStorage.setItem(CHAVE_TOKEN, JSON.stringify(tok));
        resolve(tok.access_token);
      };
      tokenClient.error_callback = (err) => reject(new Error(
        err && err.type === "popup_closed" ? "Janela de login fechada antes de terminar." :
        err && err.type === "popup_failed_to_open" ? "O navegador bloqueou a janela de login. Permita pop-ups para este site." :
        "Falha no login Google."));
      tokenClient.requestAccessToken({ prompt: localStorage.getItem("sbcadastro.jaAutorizou") ? "" : "consent" });
    }).then((tok) => { localStorage.setItem("sbcadastro.jaAutorizou", "1"); return tok; });
  }

  function desconectar() {
    const t = lerToken();
    localStorage.removeItem(CHAVE_TOKEN);
    localStorage.removeItem("sbcadastro.jaAutorizou");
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
      localStorage.removeItem(CHAVE_TOKEN);
      const e = new Error("Sessão Google expirada — clique em Sincronizar para entrar.");
      e.precisaLogin = true;
      throw e;
    }
    if ((resp.status === 429 || resp.status >= 500) && tentativa < 3) {
      await new Promise((r) => setTimeout(r, 800 * 2 ** tentativa));
      return pedido(url, opcoes, tentativa + 1);
    }
    if (!resp.ok) {
      let msg = resp.status + " " + resp.statusText;
      try { const j = await resp.json(); msg = (j.error && j.error.message) || msg; } catch (_) { /* */ }
      throw new Error("Google Drive: " + msg);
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
    await garantirPastas();
    if (cacheIds.arquivo) {
      const r = await pedido(`${UPLOAD}/files/${cacheIds.arquivo}?uploadType=media&fields=id,modifiedTime`, {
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
    await pedido(`${API}/files/${cacheIds.arquivo}/copy?fields=id`, {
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

  root.SBDrive = { configurar, configurado, temToken, conectar, desconectar, baixar, enviar, backupDiario };
})(globalThis);
