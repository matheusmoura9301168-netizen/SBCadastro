/* =============================================================================
 * SBCadastro — Armazenamento local (IndexedDB do navegador).
 * Tudo é gravado na hora no PC; a sincronização com o Drive é feita à parte.
 *   store "produtos": { id, ...campos }
 *   store "meta":     chave → valor  (config, prefs, sync, dispositivo)
 * ========================================================================== */
(function (root) {
  "use strict";
  const NOME = "sbcadastro";
  const VERSAO = 1;
  let dbPromise = null;

  function abrir() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(NOME, VERSAO);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("produtos")) db.createObjectStore("produtos", { keyPath: "id" });
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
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

  async function todosProdutos() {
    const db = await abrir();
    return prom(db.transaction("produtos").objectStore("produtos").getAll());
  }

  /** Grava vários produtos numa única transação (rápido mesmo com milhares). */
  async function gravarProdutos(lista) {
    if (!lista.length) return;
    const db = await abrir();
    const tx = db.transaction("produtos", "readwrite");
    const st = tx.objectStore("produtos");
    for (const p of lista) st.put(p);
    return fim(tx);
  }

  async function apagarProdutos(ids) {
    if (!ids.length) return;
    const db = await abrir();
    const tx = db.transaction("produtos", "readwrite");
    const st = tx.objectStore("produtos");
    for (const id of ids) st.delete(id);
    return fim(tx);
  }

  async function limparProdutos() {
    const db = await abrir();
    const tx = db.transaction("produtos", "readwrite");
    tx.objectStore("produtos").clear();
    return fim(tx);
  }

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

  /** Pede ao navegador para não apagar os dados quando o disco estiver cheio. */
  async function pedirPersistencia() {
    try {
      if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist();
    } catch (_) { /* sem suporte */ }
    return false;
  }

  root.SBDB = { abrir, todosProdutos, gravarProdutos, apagarProdutos, limparProdutos, lerMeta, gravarMeta, pedirPersistencia };
})(globalThis);
