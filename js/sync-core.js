/* =============================================================================
 * SBCadastro — Lógica de fusão entre PCs (pura, testável no Node).
 *
 * Vale para produtos, revendedores e movimentos.
 * Cada registo tem `atualizadoEm` (ms). Ao sincronizar, para cada id vence a
 * versão mais recente. Exclusões viram "lápides" (excluido: true) para que um
 * PC não ressuscite um produto apagado noutro. Lápides com mais de
 * LAPIDE_DIAS são descartadas.
 * ========================================================================== */
(function (root) {
  "use strict";

  const LAPIDE_DIAS = 180;
  const FORMATO = 2; // 2: + revendedores e movimentos (lê também o formato 1)

  /** true se `a` deve vencer `b`. Desempate determinístico em todos os PCs. */
  function venceA(a, b) {
    if (!b) return true;
    if (!a) return false;
    const ta = Number(a.atualizadoEm) || 0, tb = Number(b.atualizadoEm) || 0;
    if (ta !== tb) return ta > tb;
    const da = String(a.dispositivo || ""), db = String(b.dispositivo || "");
    if (da !== db) return da > db;
    return JSON.stringify(a) > JSON.stringify(b);
  }

  function iguais(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  /**
   * Funde a lista local com a remota.
   * Devolve:
   *   produtos      – lista final (inclui lápides ainda válidas)
   *   paraGravarLocal – registos que mudaram/chegaram e devem ser gravados no PC
   *   paraApagarLocal – ids de lápides expiradas a remover do PC
   *   remotoDesatualizado – true se o ficheiro do Drive precisa de ser reenviado
   */
  function fundirProdutos(locais, remotos, agora = Date.now()) {
    const limite = agora - LAPIDE_DIAS * 86400000;
    const mapaL = new Map(locais.map((p) => [p.id, p]));
    const mapaR = new Map(remotos.map((p) => [p.id, p]));
    const ids = new Set([...mapaL.keys(), ...mapaR.keys()]);
    const produtos = [], paraGravarLocal = [], paraApagarLocal = [];
    let remotoDesatualizado = false;

    for (const id of ids) {
      const l = mapaL.get(id), r = mapaR.get(id);
      const vencedor = venceA(l, r) ? l : r;
      if (vencedor.excluido && (Number(vencedor.atualizadoEm) || 0) < limite) {
        if (l) paraApagarLocal.push(id);
        if (r) remotoDesatualizado = true;
        continue;
      }
      produtos.push(vencedor);
      if (!l || !iguais(l, vencedor)) paraGravarLocal.push(vencedor);
      if (!r || !iguais(r, vencedor)) remotoDesatualizado = true;
    }
    return { produtos, paraGravarLocal, paraApagarLocal, remotoDesatualizado };
  }

  /** Configuração partilhada: vence a mais recente. */
  function fundirConfig(local, remoto) {
    if (!remoto) return { config: local, mudouLocal: false, remotoDesatualizado: true };
    if (!local) return { config: remoto, mudouLocal: true, remotoDesatualizado: false };
    if (venceA(local, remoto)) {
      return { config: local, mudouLocal: false, remotoDesatualizado: !iguais(local, remoto) };
    }
    return { config: remoto, mudouLocal: true, remotoDesatualizado: false };
  }

  function montarPacote(produtos, config, extra) {
    const x = extra || {};
    const pac = { app: "SBCadastro", formato: FORMATO, geradoEm: Date.now(), config, produtos,
      revendedores: x.revendedores || [], movimentos: x.movimentos || [] };
    if (x.fabrica && Array.isArray(x.fabrica.produtos) && x.fabrica.produtos.length) pac.fabrica = x.fabrica; // catálogo das fábricas (js/fabrica.js)
    return pac;
  }

  function lerPacote(json) {
    const obj = typeof json === "string" ? JSON.parse(json) : json;
    if (!obj || obj.app !== "SBCadastro" || !Array.isArray(obj.produtos)) {
      throw new Error("Ficheiro do Drive não é um pacote SBCadastro válido.");
    }
    if (obj.formato > FORMATO) {
      throw new Error("Os dados no Drive foram gravados por uma versão mais nova do SBCadastro. Atualize este PC (Ctrl+F5).");
    }
    if (!Array.isArray(obj.revendedores)) obj.revendedores = [];
    if (!Array.isArray(obj.movimentos)) obj.movimentos = [];
    return obj;
  }

  const api = { LAPIDE_DIAS, venceA, fundirProdutos, fundirRegistros: fundirProdutos, fundirConfig, montarPacote, lerPacote };
  root.SBSyncCore = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
