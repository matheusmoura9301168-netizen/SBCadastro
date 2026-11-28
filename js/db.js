/* =============================================================================
 * SBCadastro — Armazenamento local (IndexedDB do navegador).
 * Tudo é gravado na hora no PC; a sincronização com o Drive é feita à parte.
 *   store "produtos":     { id, ...campos }
 *   store "revendedores": { id, nome, ..., maleta: { produtoId: qtd } }
 *   store "movimentos":   { id, tipo, revendedorId, produtoId, qtd, em, ... }
 *   store "meta":         chave → valor  (config, sync)
 *   store "fotos":        id da foto no Drive → Blob (cópia local, para abrir rápido e sem internet)
 * ========================================================================== */
(function (root) {
  "use strict";
  const NOME = "sbcadastro";
  const VERSAO = 3;
  const COLECOES = ["produtos", "revendedores", "movimentos"];
  let dbPromise = null;

  function abrir() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(NOME, VERSAO);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const c of COLECOES) if (!db.objectStoreNames.contains(c)) db.createObjectStore(c, { keyPath: "id" });
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
        if (!db.objectStoreNames.contains("fotos")) db.createObjectStore("fotos");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error("Feche as outras janelas do SBCadastro e recarregue."));
    });
    return dbPromise;
  }

  function prom(req) {
    return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  }
  function fim(tx) {
    return new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); });
  }

  async function todos(colecao) {
    const db = await abrir();
    return prom(db.transaction(colecao).objectStore(colecao).getAll());
  }

  /** Grava vários registos numa única transação (rápido mesmo com milhares). */
  async function gravar(colecao, lista) {
    if (!lista.length) return;
    const db = await abrir();
    const tx = db.transaction(colecao, "readwrite");
    const st = tx.objectStore(colecao);
    for (const p of lista) st.put(p);
    return fim(tx);
  }

  async function apagar(colecao, ids) {
    if (!ids.length) return;
    const db = await abrir();
    const tx = db.transaction(colecao, "readwrite");
    const st = tx.objectStore(colecao);
    for (const id of ids) st.delete(id);
    return fim(tx);
  }

  const todosProdutos = () => todos("produtos");
  const gravarProdutos = (lista) => gravar("produtos", lista);
  const apagarProdutos = (ids) => apagar("produtos", ids);

  async function lerMeta(chave, padrao) {
    const db = await abrir();
    const v = await prom(db.transaction("meta").objectStore("meta").get(chave));
    return v === undefined ? padrao : v;
  }

  async function gravarMeta(chave, valor) {
    const db = await abrir();
    const tx = db.transaction("meta", "readwrite");
    tx.objectStore("meta").put(valor, chave);
    return fim(tx);
  }

  async function lerFoto(id) {
    const db = await abrir();
    return (await prom(db.transaction("fotos").objectStore("fotos").get(id))) || null;
  }
  async function gravarFoto(id, blob) {
    const db = await abrir();
    const tx = db.transaction("fotos", "readwrite");
    tx.objectStore("fotos").put(blob, id);
    return fim(tx);
  }
  async function apagarFoto(id) {
    const db = await abrir();
    const tx = db.transaction("fotos", "readwrite");
    tx.objectStore("fotos").delete(id);
    return fim(tx);
  }

  /** Pede ao navegador para não apagar os dados quando o disco estiver cheio. */
  async function pedirPersistencia() {
    try {
      if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
    } catch (_) { /* sem suporte */ }
    return false;
  }

  root.SBDB = { abrir, COLECOES, todos, gravar, apagar, todosProdutos, gravarProdutos, apagarProdutos, lerMeta, gravarMeta, lerFoto, gravarFoto, apagarFoto, pedirPersistencia };
})(globalThis);
