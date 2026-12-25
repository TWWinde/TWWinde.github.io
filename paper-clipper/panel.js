// The extension's one UI: the toolbar popup, and the same page inside the floating button's iframe
// (panel.html?embed=1). All API calls happen here, with the token from chrome.storage.local.
// Everything from the page or the API is untrusted: it reaches the DOM only via textContent/properties.
(function () {
  "use strict";

  const lib = globalThis.TwwPapersLib;
  const EMBED = new URLSearchParams(location.search).get("embed") === "1";
  const POLL_MS = 3000;
  const POLL_MAX_MS = 90000;

  const view = document.getElementById("view");
  const closeBtn = document.getElementById("close");
  const prefFab = document.getElementById("pref-fab");
  const backendEl = document.getElementById("backend");

  let conn = null;      // { api, site, token, exp }
  let prefs = { summarize: true, fab: true };
  let pollTimer = null;
  let hostTabId = null; // embed mode: the tab hosting the iframe

  // ---------- tiny DOM helper (never sets HTML) ----------
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
        else if (k in el && typeof v !== "string") el[k] = v;
        else el.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    }
    return el;
  }

  function show(...nodes) {
    stopPolling();
    view.replaceChildren(...nodes.filter(Boolean));
    reportSize();
  }

  // ---------- host frame (embed mode) ----------
  async function askHost(payload) {
    if (hostTabId == null) {
      try {
        const tab = await chrome.tabs.getCurrent();
        if (tab && typeof tab.id === "number") hostTabId = tab.id;
      } catch (_) { /* fall back to the relay */ }
    }
    if (hostTabId != null) return chrome.tabs.sendMessage(hostTabId, payload, { frameId: 0 });
    return chrome.runtime.sendMessage({ type: "twp-relay", payload });
  }

  let sizeQueued = false;
  function reportSize() {
    if (!EMBED || sizeQueued) return;
    sizeQueued = true;
    // setTimeout, not requestAnimationFrame: rAF is paused while the hosting tab is in the background.
    setTimeout(() => {
      sizeQueued = false;
      askHost({ type: "twp-resize", height: document.documentElement.scrollHeight }).catch(() => {});
    }, 0);
  }

  function closeEmbedded() { askHost({ type: "twp-close" }).catch(() => {}); }

  // ---------- storage ----------
  async function loadState() {
    const r = await chrome.storage.local.get(["conn", "prefs"]);
    conn = r.conn || null;
    if (r.prefs && typeof r.prefs === "object") prefs = Object.assign(prefs, r.prefs);
  }
  async function savePrefs(patch) {
    prefs = Object.assign({}, prefs, patch);
    await chrome.storage.local.set({ prefs });
  }

  // ---------- API ----------
  class ApiError extends Error {
    constructor(status, error) { super(lib.errorMessage(status, error)); this.status = status; this.error = error || ""; }
  }

  async function api(method, path, body) {
    const headers = { Authorization: "Bearer " + conn.token };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res;
    try {
      res = await fetch(conn.api + path, {
        method, headers, cache: "no-store", credentials: "omit",
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (_) {
      throw new ApiError(0);
    }
    let data = null;
    try { data = await res.json(); } catch (_) { /* non-JSON */ }
    if (!res.ok) {
      const err = new ApiError(res.status, data && typeof data.error === "string" ? data.error : "");
      if (res.status === 401) await onUnauthorized();
      throw err;
    }
    return data || {};
  }

  async function onUnauthorized() {
    try { await chrome.storage.local.remove("conn"); } catch (_) { /* ignore */ }
    renderNotConnected(true);
  }

  // ---------- page metadata ----------
  function sanitizeMeta(m, fallbackUrl) {
    const s = (v, n) => (typeof v === "string" ? lib.cleanText(v).slice(0, n) : "");
    m = m && typeof m === "object" ? m : {};
    return {
      url: s(m.url, 2000) || fallbackUrl || "",
      title: s(m.title, 500),
      authors: Array.isArray(m.authors) ? m.authors.filter((a) => typeof a === "string").map((a) => s(a, 120)).filter(Boolean).slice(0, 100) : [],
      abstract: typeof m.abstract === "string" ? m.abstract.slice(0, 12000) : "",
      year: Number.isInteger(m.year) ? m.year : null,
      venue: s(m.venue, 200),
      pdf: s(m.pdf, 2000),
      doi: s(m.doi, 200),
      arxivId: s(m.arxivId, 40),
    };
  }

  async function getPageMeta() {
    if (EMBED) {
      const r = await askHost({ type: "twp-extract" });
      if (!r || !r.meta) throw new Error((r && r.error) || "no answer from page");
      return { meta: sanitizeMeta(r.meta), injected: true };
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error("no active tab");
    const url = tab.url || tab.pendingUrl || "";
    const ok = lib.savableUrl(url);
    if (!ok.ok) return { unsavable: ok.reason };
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["extract.js"] });
      const [res] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => globalThis.twwPapersExtract(document, location.href),
      });
      if (res && res.result) return { meta: sanitizeMeta(res.result, url), injected: true };
    } catch (_) { /* PDF viewer, Web Store, error pages: fall through */ }
    // Fallback: URL and tab title only. The server derives arXiv metadata from the URL itself.
    // A PDF viewer's tab title is usually the file name: leave the title to the server then.
    const t = tab.title || "";
    const useful = t && t !== url && !/\.pdf$/i.test(t) && !/^[\w.\-]+$/.test(t);
    const meta = sanitizeMeta({ url, title: useful ? t : "" }, url);
    meta.url = url.split("#")[0];
    return { meta, injected: false };
  }

  // ---------- views ----------
  function siteLink(id) {
    const site = conn && typeof conn.site === "string" ? conn.site : lib.DEFAULT_SITE;
    const ok = lib.SITE_ORIGINS.some((o) => site.startsWith(o + "/"));
    return (ok ? site : lib.DEFAULT_SITE) + (id ? "#p=" + encodeURIComponent(id) : "");
  }

  function openTab(url) {
    chrome.tabs.create({ url });
    if (EMBED) closeEmbedded(); else window.close();
  }

  function renderLoading(text) {
    show(h("p", { class: "muted" }, h("span", { class: "spinner", "aria-hidden": "true" }), text || "加载中…"));
  }

  function renderNotConnected(expired) {
    const btn = h("button", { type: "button", class: "primary", text: "打开文献库", onclick: () => openTab(siteLink("")) });
    show(
      h("p", { text: expired
        ? "插件的连接已失效:请在文献库页面重新登录,插件会自动重新连接。"
        : "插件还没有连接到你的文献库:在文献库页面登录后会自动连接。" }),
      btn);
    btn.focus();
    updateBackendLabel();
  }

  function renderMessage(text) {
    show(h("p", { text }));
  }

  function renderError(err, retry) {
    const msg = err instanceof ApiError ? err.message : "出错了:" + lib.truncate(String((err && err.message) || err), 120);
    const nodes = [h("div", { class: "msg error", role: "alert", text: msg })];
    if (retry) nodes.push(h("div", { class: "links" }, h("button", { type: "button", class: "secondary", text: "重试", onclick: retry })));
    show(...nodes);
  }

  // Category chips + inline "新建分类". `selected` is a Set of ids, mutated in place.
  // onToggle(ids) is awaited (for saved papers); while it runs the chips are disabled.
  function categoryEditor(state, selected, onToggle) {
    const wrap = h("div");
    const chips = h("div", { class: "chips", role: "group", "aria-label": "分类" });
    const msgEl = h("div", { class: "msg error", role: "alert", hidden: true });
    let busy = false;

    function drawChips() {
      chips.replaceChildren();
      if (!state.categories.length) chips.appendChild(h("span", { class: "empty-cats", text: "还没有分类,可在下方新建。" }));
      for (const c of state.categories) {
        const b = h("button", { type: "button", class: "chip", title: c.name, text: lib.truncate(c.name, 24) });
        b.setAttribute("aria-pressed", selected.has(c.id) ? "true" : "false");
        b.disabled = busy;
        b.addEventListener("click", async () => {
          if (busy) return;
          const had = selected.has(c.id);
          if (had) selected.delete(c.id); else selected.add(c.id);
          drawChips();
          if (onToggle) {
            setBusy(true);
            try { await onToggle([...selected]); hideMsg(); } catch (e) {
              if (had) selected.add(c.id); else selected.delete(c.id);
              showMsg(e);
            } finally { setBusy(false); drawChips(); }
          }
        });
        chips.appendChild(b);
      }
      reportSize();
    }

    const input = h("input", { type: "text", placeholder: "新建分类", maxlength: "60", "aria-label": "新建分类名称" });
    const addBtn = h("button", { type: "button", class: "secondary", text: "添加" });
    async function add() {
      if (busy) return;
      const n = lib.normCategoryName(input.value);
      if (!n.ok) { showMsg(n.reason); return; }
      setBusy(true);
      try {
        const r = await api("POST", "/papers/categories", { name: n.value });
        if (Array.isArray(r.categories)) state.categories = r.categories;
        else if (r.category && !state.categories.some((c) => c.id === r.category.id)) state.categories.push(r.category);
        if (r.category && r.category.id && !selected.has(r.category.id)) {
          selected.add(r.category.id);
          if (onToggle) {
            try { await onToggle([...selected]); } catch (e) { selected.delete(r.category.id); throw e; }
          }
        }
        input.value = "";
        hideMsg();
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) showMsg(e);
      } finally {
        setBusy(false);
        drawChips();
      }
    }
    addBtn.addEventListener("click", add);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); add(); }
    });

    function setBusy(v) { busy = v; addBtn.disabled = v; input.disabled = v; for (const b of chips.querySelectorAll("button")) b.disabled = v; }
    function showMsg(e) { msgEl.textContent = typeof e === "string" ? e : (e && e.message) || String(e); msgEl.hidden = false; reportSize(); }
    function hideMsg() { msgEl.hidden = true; }

    drawChips();
    wrap.append(chips, h("div", { class: "newcat" }, input, addBtn), msgEl);
    return wrap;
  }

  function statusSelect(value, onChange) {
    const sel = h("select", { "aria-label": "阅读状态" });
    for (const [k, label] of Object.entries(lib.STATUS_LABELS)) {
      const o = h("option", { value: k, text: label });
      if (k === value) o.selected = true;
      sel.appendChild(o);
    }
    if (onChange) {
      let prev = sel.value;
      sel.addEventListener("change", async () => {
        sel.disabled = true;
        try { await onChange(sel.value); prev = sel.value; } catch (_) { sel.value = prev; } finally { sel.disabled = false; }
      });
    }
    return sel;
  }

  function renderNew(meta, data, injected) {
    const state = { categories: Array.isArray(data.categories) ? data.categories.slice() : [] };
    const selected = new Set();
    const form = h("form", { novalidate: true });
    const titleIn = h("textarea", { rows: "2", maxlength: "500", id: "f-title", placeholder: "留空则由文献库自动获取标题" });
    titleIn.defaultValue = meta.title;
    titleIn.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
    });
    const status = statusSelect("unread");
    const sumBox = data.ai ? h("input", { type: "checkbox", id: "f-sum" }) : null;
    if (sumBox) sumBox.checked = prefs.summarize !== false;
    const saveBtn = h("button", { type: "submit", class: "primary", text: "保存到文献库" });
    const errEl = h("div", { class: "msg error", role: "alert", hidden: true });
    let saving = false;

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (saving) return;
      saving = true;
      const controls = [...form.querySelectorAll("button, input, select, textarea")];
      for (const c of controls) c.disabled = true;
      saveBtn.textContent = "保存中…";
      errEl.hidden = true;
      const body = { url: meta.url };
      const title = lib.cleanText(titleIn.value);
      if (title) body.title = title.slice(0, 500);
      if (meta.authors.length) body.authors = meta.authors;
      for (const k of ["abstract", "venue", "pdf", "doi", "arxivId"]) if (meta[k]) body[k] = meta[k];
      if (meta.year) body.year = meta.year;
      body.cats = [...selected];
      body.status = status.value;
      if (sumBox) {
        body.summarize = sumBox.checked;
        if (sumBox.checked !== (prefs.summarize !== false)) savePrefs({ summarize: sumBox.checked }).catch(() => {});
      }
      try {
        const r = await api("POST", "/papers/items", body);
        renderSaved(r.paper, { categories: state.categories, ai: data.ai, created: r.created === true });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        saving = false;
        for (const c of controls) c.disabled = false;
        saveBtn.textContent = "保存到文献库";
        errEl.textContent = err.message || String(err);
        errEl.hidden = false;
        reportSize();
      }
    });

    form.append(...[
      h("label", { class: "field", for: "f-title", text: "标题" }),
      titleIn,
      meta.authors.length ? h("div", { class: "authors", title: meta.authors.join(", "), text: lib.authorLine(meta.authors, 3) }) : null,
      !injected ? h("div", { class: "msg info", text: "无法读取此页内容,将只保存网址;arXiv 等常见来源会由文献库自动补全信息。" }) : null,
      h("label", { class: "field", text: "分类" }),
      categoryEditor(state, selected, null),
      h("div", { class: "row" },
        h("label", null, "状态", status),
        sumBox ? h("label", null, sumBox, "生成中文总结") : null),
      saveBtn,
      errEl,
    ].filter(Boolean));
    show(form);
    saveBtn.focus();
  }

  function summaryBlock(paper, startedAt) {
    const box = h("div", { class: "tldr" });
    function paint(p) {
      box.className = "tldr";
      if (p.sum === "done") {
        box.textContent = p.tldr ? p.tldr : "总结已生成,可在文献库中查看。";
      } else if (p.sum === "pending" && !lib.summaryStalled(p, Date.now(), POLL_MAX_MS) && Date.now() - startedAt < POLL_MAX_MS) {
        box.classList.add("pending");
        box.replaceChildren(h("span", { class: "spinner", "aria-hidden": "true" }), "总结生成中…");
      } else if (p.sum === "pending" || p.sum === "failed") {
        box.classList.add("failed");
        box.textContent = "总结未完成,可在文献库中重试。";
      } else {
        box.hidden = true;
        return;
      }
      box.hidden = false;
      reportSize();
    }
    paint(paper);
    return { box, paint };
  }

  function renderSaved(paper, ctx) {
    if (!paper || typeof paper.id !== "string") { renderError(new Error("服务器返回的数据不完整")); return; }
    const state = { categories: ctx.categories || [] };
    const selected = new Set(Array.isArray(paper.cats) ? paper.cats : []);
    const errEl = h("div", { class: "msg error", role: "alert", hidden: true });
    const showErr = (e) => {
      if (e instanceof ApiError && e.status === 401) return;
      errEl.textContent = (e && e.message) || String(e); errEl.hidden = false; reportSize();
    };
    const put = async (patch) => {
      const r = await api("PUT", "/papers/items/" + encodeURIComponent(paper.id), patch);
      if (r.paper) paper = r.paper;
      errEl.hidden = true;
      return r;
    };
    const sel = statusSelect(paper.status || "unread", (v) => put({ status: v }).catch((e) => { showErr(e); throw e; }));
    const startedAt = Date.now();
    const sum = summaryBlock(paper, startedAt);
    const viewLink = h("a", { href: siteLink(paper.id), text: "在文献库中查看" });
    viewLink.addEventListener("click", (e) => { e.preventDefault(); openTab(siteLink(paper.id)); });

    show(
      h("span", { class: "badge", text: ctx.created ? "已保存到文献库" : "已在文献库" }),
      h("div", { class: "title-ro", text: paper.title || paper.url || "" }),
      paper.authors ? h("div", { class: "authors", text: paper.authors }) : null,
      h("label", { class: "field", text: "分类" }),
      categoryEditor(state, selected, (ids) => put({ cats: ids })),
      h("div", { class: "row" }, h("label", null, "状态", sel)),
      sum.box,
      errEl,
      h("div", { class: "links" }, viewLink),
    );

    if (paper.sum === "pending" && !lib.summaryStalled(paper, Date.now(), POLL_MAX_MS)) {
      const id = paper.id;
      const tick = async () => {
        if (Date.now() - startedAt >= POLL_MAX_MS) { stopPolling(); sum.paint(paper); return; }
        try {
          const r = await api("GET", "/papers/items/" + encodeURIComponent(id));
          if (r.paper) {
            paper = r.paper;
            if (!paper.tldr && r.item && r.item.summary && typeof r.item.summary.tldr === "string") paper.tldr = r.item.summary.tldr;
          }
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) { stopPolling(); return; }
          // transient errors: keep polling until the deadline
        }
        if (paper.sum !== "pending" || Date.now() - startedAt >= POLL_MAX_MS) stopPolling();
        sum.paint(paper);
      };
      pollTimer = setInterval(tick, POLL_MS);
    }
  }

  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

  function updateBackendLabel() {
    backendEl.textContent = conn && conn.api && conn.api.startsWith("http://localhost") ? "本地开发后端" : "";
  }

  // ---------- main ----------
  async function main() {
    renderLoading("正在读取页面…");
    try { await loadState(); } catch (_) { /* treat as empty */ }
    prefFab.checked = prefs.fab !== false;
    updateBackendLabel();
    if (!lib.connectionUsable(conn, Math.floor(Date.now() / 1000))) {
      renderNotConnected(!!conn);
      return;
    }
    let page;
    try {
      page = await getPageMeta();
    } catch (e) {
      renderError(new Error("无法读取当前页面,请刷新页面后重试。"), main);
      return;
    }
    if (page.unsavable) { renderMessage(page.unsavable); return; }
    const ok = lib.savableUrl(page.meta.url);
    if (!ok.ok) { renderMessage(ok.reason); return; }

    renderLoading("正在查询文献库…");
    let data;
    try {
      data = await api("GET", "/papers/lookup?url=" + encodeURIComponent(page.meta.url));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return;
      renderError(e, main);
      return;
    }
    if (data.paper) renderSaved(data.paper, { categories: data.categories || [], ai: !!data.ai, created: false });
    else renderNew(page.meta, { categories: data.categories || [], ai: !!data.ai }, page.injected);
  }

  if (EMBED) {
    document.body.classList.add("embed");
    closeBtn.hidden = false;
    closeBtn.addEventListener("click", closeEmbedded);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); closeEmbedded(); } });
    new ResizeObserver(reportSize).observe(document.body);
  }
  prefFab.addEventListener("change", () => { savePrefs({ fab: prefFab.checked }).catch(() => {}); });
  window.addEventListener("pagehide", stopPolling);

  main();
})();
