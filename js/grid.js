/* =============================================================================
 * SBCadastro — Grade virtualizada estilo Excel.
 * Só desenha as linhas visíveis (≈30), por isso 10 000+ produtos rolam lisos.
 * Teclado: setas, Enter/F2 editar, Tab, Esc, Home/End, PgUp/PgDn,
 *          digitar = começa a editar, Ctrl+A, Ctrl+C (TSV), Ctrl+V (cola em coluna).
 * ========================================================================== */
(function (root) {
  "use strict";

  const BUFFER = 8;

  class SBGrid {
    constructor(el, opcoes) {
      this.el = el;
      this.o = opcoes;
      this.colunas = [];
      this.dados = [];
      this.linhaH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--linha")) || 38;
      this.cabH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--cab")) || 42;
      this.ativa = { i: -1, c: 1 };
      this.ancora = -1;
      this.selecao = new Set();
      this.ordem = { chave: null, desc: false };
      this.pool = [];
      this.editor = null;
      this._raf = 0;

      this.interno = document.createElement("div");
      this.interno.className = "grade-interno";
      this.cab = document.createElement("div");
      this.cab.className = "g-cab";
      this.camada = document.createElement("div");
      this.interno.append(this.cab, this.camada);
      el.appendChild(this.interno);

      el.addEventListener("scroll", () => this._agendar(), { passive: true });
      new ResizeObserver(() => { this._ajustarPool(); this._agendar(); }).observe(el);
      this.camada.addEventListener("mousedown", (e) => this._mouseDown(e));
      this.camada.addEventListener("dblclick", (e) => this._duploClique(e));
      this.cab.addEventListener("click", (e) => {
        const cel = e.target.closest(".g-cel");
        if (cel && cel.dataset.chave && this.o.onOrdenar) this.o.onOrdenar(cel.dataset.chave);
      });
      el.addEventListener("keydown", (e) => this._tecla(e));
      el.addEventListener("copy", (e) => this._copiar(e));
      el.addEventListener("paste", (e) => this._colar(e));
    }

    /* ---------------- API ---------------- */
    definirColunas(colunas) {
      this.fecharEditor(false);
      this.colunas = colunas;
      this.offsets = [];
      let x = 0;
      for (const c of colunas) { this.offsets.push(x); x += c.larg; }
      this.larguraTotal = x;
      this.template = colunas.map((c) => c.larg + "px").join(" ");
      this.cab.style.gridTemplateColumns = this.template;
      this.cab.style.width = x + "px";
      this.interno.style.width = x + "px";
      this._desenharCabecalho();
      for (const r of this.pool) r.remove();
      this.pool = [];
      this._ajustarPool();
      if (this.ativa.c >= colunas.length) this.ativa.c = colunas.length - 1;
      this._agendar(true);
    }

    definirDados(dados, manterPosicao = true) {
      this.fecharEditor(false);
      const idAtivo = this.idAtivo();
      this.dados = dados;
      this.interno.style.height = this.cabH + dados.length * this.linhaH + "px";
      const vivos = new Set(dados.map((p) => p.id));
      for (const id of this.selecao) if (!vivos.has(id)) this.selecao.delete(id);
      if (manterPosicao && idAtivo) {
        const i = dados.findIndex((p) => p.id === idAtivo);
        this.ativa.i = i >= 0 ? i : Math.min(this.ativa.i, dados.length - 1);
      } else if (this.ativa.i >= dados.length) this.ativa.i = dados.length - 1;
      if (this.ativa.i < 0 && dados.length) this.ativa.i = 0;
      this._agendar(true);
      this._notificar();
    }

    definirOrdem(chave, desc) { this.ordem = { chave, desc }; this._desenharCabecalho(); }

    /** Substitui um produto (já atualizado) e redesenha só a linha dele. */
    atualizarProduto(p) {
      const i = this.dados.findIndex((x) => x.id === p.id);
      if (i >= 0) { this.dados[i] = p; this._agendar(true); }
    }

    redesenhar() { this._agendar(true); }

    idAtivo() { const p = this.dados[this.ativa.i]; return p ? p.id : null; }
    produtoAtivo() { return this.dados[this.ativa.i] || null; }
    colunaAtiva() { return this.colunas[this.ativa.c] || null; }

    /** ids selecionados; sem seleção múltipla devolve só a linha ativa. */
    selecionados() {
      if (this.selecao.size) return this.dados.filter((p) => this.selecao.has(p.id)).map((p) => p.id);
      const id = this.idAtivo();
      return id ? [id] : [];
    }

    limparSelecao() { this.selecao.clear(); this._agendar(true); this._notificar(); }

    focar() { this.el.focus({ preventScroll: true }); }

    irPara(id, chave, editar) {
      const i = this.dados.findIndex((p) => p.id === id);
      if (i < 0) return;
      const c = chave ? Math.max(0, this.colunas.findIndex((x) => x.chave === chave)) : this.ativa.c;
      this.selecao.clear();
      this.ancora = i;
      this._ativar(i, c);
      this.focar();
      if (editar) requestAnimationFrame(() => this.abrirEditor());
    }

    /* ---------------- desenho ---------------- */
    _desenharCabecalho() {
      this.cab.textContent = "";
      for (const c of this.colunas) {
        const d = document.createElement("div");
        d.className = "g-cel " + (c.alin || "") + ((c.destaque ?? c.calc) ? " calc" : "");
        d.dataset.chave = c.ordenavel === false ? "" : c.chave;
        d.title = c.dica || c.titulo;
        const s = document.createElement("span");
        s.textContent = c.titulo;
        d.appendChild(s);
        if (this.ordem.chave === c.chave) {
          const seta = document.createElement("span");
          seta.className = "seta";
          seta.textContent = this.ordem.desc ? "▼" : "▲";
          d.appendChild(seta);
        }
        this.cab.appendChild(d);
      }
    }

    _ajustarPool() {
      if (!this.colunas.length) return;
      const precisa = Math.ceil((this.el.clientHeight || 800) / this.linhaH) + BUFFER * 2;
      while (this.pool.length < precisa) {
        const r = document.createElement("div");
        r.className = "g-linha";
        r.style.gridTemplateColumns = this.template;
        r.style.width = this.larguraTotal + "px";
        r._cels = this.colunas.map((c, ci) => {
          const d = document.createElement("div");
          d.dataset.c = ci;
          r.appendChild(d);
          return d;
        });
        r._i = -1;
        r.style.display = "none";
        this.camada.appendChild(r);
        this.pool.push(r);
      }
    }

    _agendar(forcar) {
      if (forcar) this._forcar = true;
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = 0; this._render(); });
    }

    _render() {
      const forcar = this._forcar; this._forcar = false;
      const n = this.dados.length;
      const topo = Math.max(0, this.el.scrollTop - this.cabH);
      const primeiro = Math.max(0, Math.floor(topo / this.linhaH) - BUFFER);
      for (let k = 0; k < this.pool.length; k++) {
        const r = this.pool[k];
        const i = primeiro + k;
        if (i >= n) { if (r._i !== -1) { r.style.display = "none"; r._i = -1; r._p = null; } continue; }
        const p = this.dados[i];
        if (r._i === i && r._p === p && !forcar) continue;
        if (r._i === -1) r.style.display = "";
        r._i = i; r._p = p;
        r.style.transform = `translateY(${this.cabH + i * this.linhaH}px)`;
        this._pintarLinha(r, p, i);
      }
    }

    _pintarLinha(r, p, i) {
      const sel = this.selecao.has(p.id) || i === this.ativa.i;
      r.className = "g-linha" + (i % 2 ? " par" : "") + (sel ? " sel" : "") + (this.o.classeLinha ? this.o.classeLinha(p) : "");
      for (let ci = 0; ci < this.colunas.length; ci++) {
        const col = this.colunas[ci];
        const d = r._cels[ci];
        const f = this.o.formatar(p, col, i);
        d.className = "g-cel " + (col.alin || "") + (f.classe ? " " + f.classe : "") +
          (i === this.ativa.i && ci === this.ativa.c ? " ativa" : "");
        if (f.html !== undefined) d.innerHTML = f.html;      // só usado com conteúdo fixo da app
        else d.textContent = f.texto;
        if (f.dica) d.title = f.dica; else if (d.title) d.removeAttribute("title");
      }
    }

    /* ---------------- ativação / seleção ---------------- */
    _ativar(i, c) {
      const n = this.dados.length;
      if (!n) { this.ativa.i = -1; this._notificar(); return; }
      this.ativa.i = Math.max(0, Math.min(n - 1, i));
      this.ativa.c = Math.max(0, Math.min(this.colunas.length - 1, c));
      this._garantirVisivel(this.ativa.i, this.ativa.c);
      this._agendar(true);
      this._notificar();
    }

    _notificar() {
      if (this.o.onAtivar) this.o.onAtivar(this.produtoAtivo(), this.colunaAtiva(), this.selecao.size);
    }

    _garantirVisivel(i, c) {
      const el = this.el;
      const y = this.cabH + i * this.linhaH;
      if (y - this.cabH < el.scrollTop) el.scrollTop = y - this.cabH;
      else if (y + this.linhaH > el.scrollTop + el.clientHeight) el.scrollTop = y + this.linhaH - el.clientHeight;
      const x = this.offsets[c] || 0, w = this.colunas[c] ? this.colunas[c].larg : 0;
      if (x < el.scrollLeft) el.scrollLeft = x;
      else if (x + w > el.scrollLeft + el.clientWidth) el.scrollLeft = x + w - el.clientWidth;
    }

    _alvo(e) {
      const cel = e.target.closest(".g-cel");
      const r = e.target.closest(".g-linha");
      if (!cel || !r || r._i < 0) return null;
      return { i: r._i, c: Number(cel.dataset.c), p: r._p };
    }

    _mouseDown(e) {
      if (e.button !== 0) return;
      const a = this._alvo(e);
      if (!a) return;
      if (this.editor) this.fecharEditor(true);
      if (e.target.closest(".btn-abrir")) {
        e.preventDefault();
        this.selecao.clear();
        this._ativar(a.i, this.ativa.c);
        if (this.o.onAbrir) this.o.onAbrir(a.p.id);
        return;
      }
      e.preventDefault();
      this.focar();
      if (e.shiftKey && this.ancora >= 0) {
        this.selecao.clear();
        const de = Math.min(this.ancora, a.i), ate = Math.max(this.ancora, a.i);
        for (let k = de; k <= ate; k++) this.selecao.add(this.dados[k].id);
      } else if (e.ctrlKey || e.metaKey) {
        if (!this.selecao.size && this.ativa.i >= 0 && this.dados[this.ativa.i]) this.selecao.add(this.dados[this.ativa.i].id);
        if (this.selecao.has(a.p.id)) this.selecao.delete(a.p.id); else this.selecao.add(a.p.id);
        this.ancora = a.i;
      } else {
        this.selecao.clear();
        this.ancora = a.i;
      }
      this._ativar(a.i, a.c);
    }

    _duploClique(e) {
      const a = this._alvo(e);
      if (!a || e.target.closest(".btn-abrir")) return;
      this._ativar(a.i, a.c);
      this.abrirEditor();
    }

    _tecla(e) {
      if (this.editor || e.target !== this.el) return;
      const { i, c } = this.ativa;
      const pag = Math.max(1, Math.floor(this.el.clientHeight / this.linhaH) - 1);
      const ctrl = e.ctrlKey || e.metaKey;
      const vertical = ["ArrowUp", "ArrowDown", "PageUp", "PageDown"].includes(e.key);
      const mover = (ni, nc) => {
        e.preventDefault();
        if (e.shiftKey && vertical) {
          if (this.ancora < 0) this.ancora = Math.max(0, i);
          this.selecao.clear();
          const alvo = Math.max(0, Math.min(this.dados.length - 1, ni));
          for (let k = Math.min(this.ancora, alvo); k <= Math.max(this.ancora, alvo); k++) this.selecao.add(this.dados[k].id);
        } else if (vertical || e.key === "Home" || e.key === "End") {
          this.selecao.clear();
          this.ancora = Math.max(0, Math.min(this.dados.length - 1, ni));
        }
        this._ativar(ni, nc);
      };
      switch (e.key) {
        case "ArrowDown": return mover(i + 1, c);
        case "ArrowUp": return mover(i - 1, c);
        case "ArrowRight": return mover(i, c + 1);
        case "ArrowLeft": return mover(i, c - 1);
        case "PageDown": return mover(i + pag, c);
        case "PageUp": return mover(i - pag, c);
        case "Home": return mover(ctrl ? 0 : i, ctrl ? c : 1);
        case "End": return mover(ctrl ? this.dados.length - 1 : i, ctrl ? c : this.colunas.length - 1);
        case "Tab": return mover(i, c + (e.shiftKey ? -1 : 1));
        case "Enter": case "F2": e.preventDefault(); return this.abrirEditor();
        case "Escape": if (this.selecao.size) { e.preventDefault(); this.limparSelecao(); } return;
        case "Delete": e.preventDefault(); return this.o.onExcluir && this.o.onExcluir();
      }
      if (ctrl && e.key.toLowerCase() === "a") {
        e.preventDefault();
        for (const p of this.dados) this.selecao.add(p.id);
        this._agendar(true); this._notificar();
        return;
      }
      if (!ctrl && !e.altKey && e.key.length === 1 && i >= 0) {
        const col = this.colunaAtiva();
        if (col && col.editavel && col.tipo !== "opcao") { e.preventDefault(); this.abrirEditor(e.key); }
      }
    }

    /* ---------------- edição ---------------- */
    abrirEditor(textoInicial) {
      const p = this.produtoAtivo(), col = this.colunaAtiva();
      if (!p || !col) return;
      if (!col.editavel) { if (this.o.onSomenteLeitura) this.o.onSomenteLeitura(p, col); return; }
      this._garantirVisivel(this.ativa.i, this.ativa.c);
      let ed;
      if (col.tipo === "opcao") {
        ed = document.createElement("select");
        for (const op of col.opcoes()) {
          const o = document.createElement("option");
          o.value = o.textContent = op;
          ed.appendChild(o);
        }
        const atual = String(p[col.chave] ?? "");
        if (![...ed.options].some((o) => o.value === atual)) {
          const o = document.createElement("option"); o.value = o.textContent = atual; ed.prepend(o);
        }
        ed.value = atual;
        ed.addEventListener("change", () => this.fecharEditor(true, "baixo"));
      } else {
        ed = document.createElement("input");
        ed.value = textoInicial !== undefined ? textoInicial : this.o.valorEdicao(p, col);
        ed.spellcheck = false;
        ed.autocomplete = "off";
      }
      ed.className = "g-editor";
      if (col.alin === "d") ed.style.textAlign = "right";
      Object.assign(ed.style, {
        left: this.offsets[this.ativa.c] + "px",
        top: this.cabH + this.ativa.i * this.linhaH + "px",
        width: Math.max(col.larg, 120) + "px",
        height: this.linhaH + "px",
      });
      ed.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); this.fecharEditor(true, e.shiftKey ? "cima" : "baixo"); }
        else if (e.key === "Tab") { e.preventDefault(); this.fecharEditor(true, e.shiftKey ? "esq" : "dir"); }
        else if (e.key === "Escape") { e.preventDefault(); this.fecharEditor(false); }
        e.stopPropagation();
      });
      ed.addEventListener("blur", () => this.fecharEditor(true));
      ed.addEventListener("input", () => { if (this.o.onDigitar) this.o.onDigitar(ed.value); });
      this.editor = { el: ed, id: p.id, col };
      this.interno.appendChild(ed);
      ed.focus({ preventScroll: true });
      if (ed.tagName === "INPUT" && textoInicial === undefined) ed.select();
      if (this.o.onDigitar) this.o.onDigitar(ed.value);
    }

    editando() { return !!this.editor; }
    valorEditor() { return this.editor ? this.editor.el.value : null; }
    definirValorEditor(v) { if (this.editor) this.editor.el.value = v; }

    fecharEditor(salvar, mover) {
      const ed = this.editor;
      if (!ed) return;
      this.editor = null;
      const valor = ed.el.value;
      ed.el.remove();
      if (salvar) this.o.onEditar(ed.id, ed.col.chave, valor);
      if (mover === "baixo") this._ativar(this.ativa.i + 1, this.ativa.c);
      else if (mover === "cima") this._ativar(this.ativa.i - 1, this.ativa.c);
      else if (mover === "dir") this._ativar(this.ativa.i, this.ativa.c + 1);
      else if (mover === "esq") this._ativar(this.ativa.i, this.ativa.c - 1);
      if (mover !== undefined || !salvar) this.focar();
    }

    /* ---------------- área de transferência ---------------- */
    _copiar(e) {
      if (this.editor) return;
      const ids = this.selecao.size > 1 ? this.selecionados() : null;
      let texto;
      if (ids) {
        const linhas = [this.colunas.map((c) => c.titulo).join("\t")];
        const conj = new Set(ids);
        for (const p of this.dados) {
          if (conj.has(p.id)) linhas.push(this.colunas.map((c) => this.o.valorCopia(p, c)).join("\t"));
        }
        texto = linhas.join("\r\n");
      } else {
        const p = this.produtoAtivo(), c = this.colunaAtiva();
        if (!p || !c) return;
        texto = this.o.valorCopia(p, c);
      }
      e.preventDefault();
      e.clipboardData.setData("text/plain", texto);
      if (this.o.onAviso) this.o.onAviso(ids ? `${ids.length} linhas copiadas` : "Célula copiada");
    }

    _colar(e) {
      if (this.editor || this.ativa.i < 0) return;
      const txt = e.clipboardData.getData("text/plain");
      if (!txt) return;
      e.preventDefault();
      const matriz = txt.replace(/\r?\n$/, "").split(/\r?\n/).map((l) => l.split("\t"));
      if (this.o.onColar) this.o.onColar(this.ativa.i, this.ativa.c, matriz);
    }
  }

  root.SBGrid = SBGrid;
})(globalThis);
