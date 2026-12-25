/* Literature library ("文献库") front end: talks to the notes-service Worker under /papers/.
 * Shares the notebook's session token (localStorage "nb_token"). All data goes into the DOM through
 * textContent / properties, never innerHTML. */
(function () {
  "use strict";

  const root = document.getElementById("papers");
  if (!root) return;

  const API = (root.dataset.api || "").replace(/\/+$/, "");
  const TOKEN_KEY = "nb_token";
  const AI_KEY = "pp_ai";
  const SORT_KEY = "pp_sort";
  const MODE_KEY = "pp_sum_mode";
  const POLL_MS = 3000;
  const STALL_MS = 90000;
  const NOTE_DEBOUNCE_MS = 1500;
  const NARROW = window.matchMedia("(max-width: 1100px)");

  const STATUS = [
    ["unread", "未读"],
    ["reading", "在读"],
    ["done", "已读"],
  ];
  const STATUS_LABEL = Object.fromEntries(STATUS);

  const $ = (id) => document.getElementById(id);
  const el = {
    signin: $("pp-signin"), signinError: $("pp-signin-error"), login: $("pp-login"),
    app: $("pp-app"), side: $("pp-side"), filters: $("pp-filters"), ext: $("pp-ext"),
    user: $("pp-user"), logout: $("pp-logout"), sideOpen: $("pp-side-open"), sideClose: $("pp-side-close"),
    main: $("pp-main"), add: $("pp-add"), addUrl: $("pp-add-url"), addBtn: $("pp-add-btn"),
    addAi: $("pp-add-ai"), addAiWrap: $("pp-add-ai-wrap"),
    search: $("pp-search"), sort: $("pp-sort"), filterName: $("pp-filter-name"), count: $("pp-count"), list: $("pp-list"),
    detail: $("pp-detail"), detailBody: $("pp-detail-body"), detailBack: $("pp-detail-back"), detailClose: $("pp-detail-close"),
    catDialog: $("pp-cat-dialog"), catList: $("pp-cat-list"), catNew: $("pp-cat-new"), catAdd: $("pp-cat-add"),
    catError: $("pp-cat-error"), catCancel: $("pp-cat-cancel"), catSave: $("pp-cat-save"),
    toasts: $("pp-toasts"),
  };

  const state = {
    signedIn: false,
    login: "",
    ai: false,
    categories: [],
    papers: [],
    byId: new Map(),
    hay: new Map(), // id -> lowercase search haystack
    items: new Map(), // id -> item file
    filter: { kind: "all" },
    q: "",
    sort: "added",
    selected: null,
    editing: false,
    adding: false,
    summarizing: new Map(), // id -> start time (ms) of a manual summary request
    pendingFields: new Map(), // id -> Map(field -> in-flight count): local edits not yet confirmed
    queues: new Map(), // id -> promise chain, serialises PUTs per paper
    freshPending: "", // ids of pending papers that are still being polled, to notice when one stalls
  };

  /* -------------------------------------------------------------- storage */
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
  };

  /* ---------------------------------------------------------------- utils */
  function h(tag, props, ...children) {
    const n = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === "class") n.className = v;
        else if (k === "dataset") Object.assign(n.dataset, v);
        else if (k === "on") for (const [ev, fn] of Object.entries(v)) n.addEventListener(ev, fn);
        else if (k in n && typeof v !== "string") n[k] = v;
        else if (k in n && !k.startsWith("aria") && k !== "role") n[k] = v;
        else n.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      n.append(c instanceof Node ? c : String(c));
    }
    return n;
  }

  function safeUrl(u) {
    if (typeof u !== "string" || !u) return "";
    try {
      const x = new URL(u);
      return x.protocol === "http:" || x.protocol === "https:" ? x.href : "";
    } catch { return ""; }
  }

  function extLink(href, text, cls) {
    const u = safeUrl(href);
    if (!u) return null;
    return h("a", { href: u, target: "_blank", rel: "noopener noreferrer", class: cls || "" }, text);
  }

  const debounce = (fn, ms) => {
    let t = null;
    const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
    d.cancel = () => clearTimeout(t);
    return d;
  };

  const ageMs = (iso) => {
    const t = Date.parse(iso || "");
    return Number.isFinite(t) ? Date.now() - t : Infinity;
  };
  const isFreshPending = (p) => p.sum === "pending" && ageMs(p.updated) < STALL_MS;

  function fmtDate(iso) {
    const t = new Date(iso || "");
    if (Number.isNaN(t.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
  }

  const catName = (id) => (state.categories.find((c) => c.id === id) || {}).name;

  /* ---------------------------------------------------------------- toast */
  function toast(msg, kind, ms) {
    const t = h("div", { class: "pp-toast", role: kind === "error" ? "alert" : "status", dataset: { kind: kind || "info" } },
      h("span", { class: "pp-toast__msg" }, msg),
      h("button", { type: "button", class: "pp-toast__x", "aria-label": "关闭提示", on: { click: () => t.remove() } }, "×"));
    el.toasts.append(t);
    while (el.toasts.children.length > 4) el.toasts.firstElementChild.remove();
    setTimeout(() => t.remove(), ms || (kind === "error" ? 8000 : 4000));
  }

  /* ------------------------------------------------------------------ api */
  class ApiError extends Error {
    constructor(status, message) { super(message); this.status = status; }
  }

  async function api(method, path, body) {
    const token = store.get(TOKEN_KEY);
    let res;
    try {
      res = await fetch(API + path, {
        method,
        headers: { Authorization: "Bearer " + token, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(0, "offline");
    }
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      signedOut("登录已过期,请重新登录。");
      throw new ApiError(401, "unauthorized");
    }
    if (!res.ok) throw new ApiError(res.status, data.error || "HTTP " + res.status);
    return data;
  }

  // Readable Chinese message for an API error. ctx may override per-status text.
  function errText(e, ctx) {
    if (ctx && ctx[e.status]) return ctx[e.status];
    switch (e.status) {
      case 0: return "网络连接失败,请检查网络后重试";
      case 400: return "输入无效:" + e.message;
      case 403: return "没有权限(请求来源不被允许)";
      case 404: return "找不到这篇论文(可能已被删除)";
      case 409: return "保存冲突,请重试";
      case 413: return "内容太长,超出了限制";
      case 422: return "没有可用于生成总结的内容";
      case 429: return "请求过于频繁,请稍后再试";
      case 502: return "上游服务出错(GitHub 或语言模型),请稍后重试" + (e.message && !/^HTTP /.test(e.message) ? "(" + e.message + ")" : "");
      case 503: return "总结服务不可用(未配置或密钥无效)";
      default: return `出错了(${e.status}):${e.message}`;
    }
  }

  // Shows the error unless it was a 401 (the sign-in card already says why).
  function reportError(e, prefix, ctx) {
    if (e.status === 401) return;
    toast((prefix ? prefix + ":" : "") + errText(e, ctx), "error");
  }

  /* ----------------------------------------------------------------- auth */
  function takeTokenFromHash() {
    const m = location.hash.match(/nb_token=([A-Za-z0-9_.-]+)/);
    if (!m) return false;
    store.set(TOKEN_KEY, m[1]);
    history.replaceState(null, "", location.pathname + location.search);
    return true;
  }

  function signedOut(message) {
    store.del(TOKEN_KEY);
    state.signedIn = false;
    ext.connected = false;
    ext.connecting = false;
    renderExt();
    el.app.hidden = true;
    el.signin.hidden = false;
    el.signinError.hidden = !message;
    el.signinError.textContent = message || "";
  }

  el.login.addEventListener("click", () => {
    if (!API || API.includes("REPLACE-ME")) {
      el.signinError.hidden = false;
      el.signinError.textContent = "笔记服务地址尚未配置(_config.yml 中的 notes_api)。";
      return;
    }
    location.href = API + "/auth/login?return=" + encodeURIComponent(location.origin + location.pathname);
  });

  el.logout.addEventListener("click", async () => {
    await flushNote();
    postToExt({ type: "disconnect" });
    signedOut();
  });

  /* ------------------------------------------------- extension handshake */
  const ext = { seen: false, version: "", connecting: false, connected: false, rejected: "", failed: "" };

  function postToExt(msg) {
    window.postMessage({ source: "twwinde-papers-page", ...msg }, location.origin);
  }

  function renderExt() {
    let text = "未检测到插件";
    let kind = "none";
    if (ext.connected) { text = "浏览器插件:已连接"; kind = "ok"; }
    else if (ext.rejected) { text = "浏览器插件拒绝连接:" + ext.rejected; kind = "error"; }
    else if (ext.failed) { text = "浏览器插件连接失败:" + ext.failed; kind = "error"; }
    else if (ext.connecting) { text = "浏览器插件:连接中…"; kind = "busy"; }
    else if (ext.seen) { text = state.signedIn ? "浏览器插件:已检测到" : "浏览器插件:登录后连接"; kind = "busy"; }
    el.ext.textContent = text;
    el.ext.dataset.kind = kind;
    el.ext.title = ext.version ? "插件版本 " + ext.version : "";
  }

  async function connectExt() {
    if (!ext.seen || !state.signedIn || ext.connecting || ext.connected) return;
    ext.connecting = true;
    ext.failed = "";
    ext.rejected = "";
    renderExt();
    try {
      const r = await api("POST", "/papers/token");
      if (!state.signedIn) return;
      postToExt({
        type: "connect",
        api: new URL(API).origin,
        site: location.origin + "/papers/",
        token: r.token,
        exp: r.exp,
      });
    } catch (e) {
      ext.connecting = false;
      if (e.status !== 401) ext.failed = errText(e);
      renderExt();
    }
  }

  window.addEventListener("message", (ev) => {
    if (ev.source !== window || ev.origin !== location.origin) return;
    const m = ev.data;
    if (!m || typeof m !== "object" || m.source !== "twwinde-papers-ext") return;
    if (m.type === "hello") {
      ext.seen = true;
      ext.version = typeof m.version === "string" ? m.version : "";
      renderExt();
      connectExt();
    } else if (m.type === "connected") {
      ext.connecting = false;
      ext.connected = true;
      renderExt();
    } else if (m.type === "rejected") {
      ext.connecting = false;
      ext.connected = false;
      ext.rejected = typeof m.reason === "string" && m.reason ? m.reason : "未知原因";
      renderExt();
    }
  });

  /* --------------------------------------------------------------- papers */
  function indexPapers() {
    state.byId = new Map(state.papers.map((p) => [p.id, p]));
    state.hay = new Map();
  }

  function haystack(p) {
    let s = state.hay.get(p.id);
    if (s === undefined) {
      s = [p.title, p.authors, p.venue, p.tldr].filter(Boolean).join("\n").toLowerCase();
      state.hay.set(p.id, s);
    }
    return s;
  }

  // Merges a paper from the server. Fields with local edits still in flight keep their local value,
  // so an earlier response cannot undo a later click.
  function upsertPaper(p) {
    if (!p || !p.id) return;
    const pend = state.pendingFields.get(p.id);
    const old = state.byId.get(p.id);
    const merged = { ...p };
    if (old && pend) for (const [f, n] of pend) if (n > 0) merged[f] = old[f];
    if (old) {
      const i = state.papers.indexOf(old);
      state.papers[i] = merged;
    } else {
      state.papers.push(merged);
    }
    state.byId.set(p.id, merged);
    state.hay.delete(p.id);
  }

  function removePaper(id) {
    const p = state.byId.get(id);
    if (p) state.papers.splice(state.papers.indexOf(p), 1);
    state.byId.delete(id);
    state.hay.delete(id);
    state.items.delete(id);
  }

  function applyItemResponse(r) {
    if (!r || !r.paper) return;
    upsertPaper(r.paper);
    if (r.item) state.items.set(r.paper.id, r.item);
  }

  /* ------------------------------------------------------------- filtering */
  function matchesFilter(p, f) {
    switch (f.kind) {
      case "uncat": return !p.cats || !p.cats.length;
      case "star": return !!p.star;
      case "status": return p.status === f.value;
      case "cat": return (p.cats || []).includes(f.id);
      default: return true;
    }
  }

  function filterLabel(f) {
    switch (f.kind) {
      case "uncat": return "未分类";
      case "star": return "星标";
      case "status": return STATUS_LABEL[f.value] || "";
      case "cat": return catName(f.id) || "";
      default: return "全部";
    }
  }

  const collator = new Intl.Collator("zh-CN", { sensitivity: "base", numeric: true });

  function visiblePapers() {
    const q = state.q.trim().toLowerCase();
    const terms = q ? q.split(/\s+/) : [];
    const out = state.papers.filter((p) => {
      if (!matchesFilter(p, state.filter)) return false;
      if (!terms.length) return true;
      const s = haystack(p);
      return terms.every((t) => s.includes(t));
    });
    const byAdded = (a, b) => (b.added || "").localeCompare(a.added || "");
    if (state.sort === "year") out.sort((a, b) => (b.year || -1) - (a.year || -1) || byAdded(a, b));
    else if (state.sort === "title") out.sort((a, b) => collator.compare(a.title || "", b.title || ""));
    else out.sort(byAdded);
    return out;
  }

  /* --------------------------------------------------------------- sidebar */
  function renderSide() {
    const counts = { all: state.papers.length, uncat: 0, star: 0, unread: 0, reading: 0, done: 0 };
    const catCounts = new Map();
    for (const p of state.papers) {
      if (!p.cats || !p.cats.length) counts.uncat++;
      else for (const c of p.cats) catCounts.set(c, (catCounts.get(c) || 0) + 1);
      if (p.star) counts.star++;
      if (counts[p.status] !== undefined) counts[p.status]++;
    }
    const f = state.filter;
    const item = (filter, label, n, extraClass) => {
      const on = filter.kind === f.kind && filter.value === f.value && filter.id === f.id;
      return h("button", {
        type: "button", class: "pp-filter" + (extraClass ? " " + extraClass : ""),
        "aria-current": on ? "true" : "false",
        on: { click: () => setFilter(filter) },
      }, h("span", { class: "pp-filter__name" }, label), h("span", { class: "pp-filter__n" }, String(n)));
    };
    const frag = document.createDocumentFragment();
    frag.append(
      item({ kind: "all" }, "全部", counts.all),
      item({ kind: "uncat" }, "未分类", counts.uncat),
      item({ kind: "star" }, "★ 星标", counts.star),
      h("div", { class: "pp-filters__label" }, "阅读状态"),
      ...STATUS.map(([v, label]) => item({ kind: "status", value: v }, label, counts[v], "pp-filter--" + v)),
      h("div", { class: "pp-filters__label" }, "分类",
        h("button", { type: "button", class: "pp-link pp-filters__manage", on: { click: openCatEditor } }, "管理分类")),
    );
    if (!state.categories.length) frag.append(h("p", { class: "pp-filters__empty" }, "还没有分类。"));
    for (const c of state.categories) frag.append(item({ kind: "cat", id: c.id }, c.name, catCounts.get(c.id) || 0));
    el.filters.textContent = "";
    el.filters.append(frag);
  }

  function setFilter(f) {
    state.filter = f;
    root.classList.remove("pp--side-open");
    renderSide();
    renderList();
    el.list.scrollTop = 0;
  }

  /* ------------------------------------------------------------------ list */
  function statusBadge(status) {
    return h("span", { class: "pp-badge pp-badge--" + (status || "unread") }, STATUS_LABEL[status] || "未读");
  }

  function sumMarker(p) {
    if (state.summarizing.has(p.id) || isFreshPending(p)) return h("span", { class: "pp-sum pp-sum--busy" }, "总结生成中…");
    if (p.sum === "pending") return h("span", { class: "pp-sum pp-sum--stalled" }, "总结未完成");
    if (p.sum === "failed") return h("span", { class: "pp-sum pp-sum--failed" }, "总结失败");
    return null;
  }

  function starButton(p, cls) {
    return h("button", {
      type: "button", class: "pp-star " + (cls || ""), "aria-pressed": p.star ? "true" : "false",
      "aria-label": p.star ? "取消星标" : "加星标", title: p.star ? "取消星标" : "加星标",
      dataset: { star: p.id },
    }, p.star ? "★" : "☆");
  }

  function renderRow(p) {
    const meta = [p.authors, [p.year, p.venue].filter(Boolean).join(" · ")].filter(Boolean).join(" — ");
    const chips = (p.cats || []).map((id) => catName(id)).filter(Boolean).map((n) => h("span", { class: "pp-chip" }, n));
    return h("li", {
      class: "pp-row", tabIndex: 0, role: "button", dataset: { id: p.id },
      "aria-current": state.selected === p.id ? "true" : "false",
    },
    h("div", { class: "pp-row__head" },
      starButton(p),
      h("span", { class: "pp-row__title" }, p.title || p.url || "(无标题)"),
      statusBadge(p.status)),
    meta ? h("div", { class: "pp-row__meta" }, meta) : null,
    p.tldr ? h("div", { class: "pp-row__tldr" }, p.tldr) : null,
    chips.length || sumMarker(p) ? h("div", { class: "pp-row__foot" }, chips, sumMarker(p)) : null);
  }

  function renderList() {
    const list = visiblePapers();
    el.filterName.textContent = filterLabel(state.filter) + (state.q.trim() ? " · 搜索结果" : "");
    el.count.textContent = list.length + " 篇";
    el.list.textContent = "";
    if (!list.length) {
      let msg;
      if (!state.papers.length) msg = "文献库还是空的。在上方粘贴一个论文链接(例如 arXiv 地址)开始收藏。";
      else if (state.q.trim()) msg = "没有匹配「" + state.q.trim() + "」的论文。";
      else msg = "这个筛选下还没有论文。";
      el.list.append(h("li", { class: "pp-empty" }, msg));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const p of list) frag.append(renderRow(p));
    el.list.append(frag);
  }

  function renderAll() {
    renderSide();
    renderList();
    if (state.selected) renderDetail();
  }

  const searchLater = debounce(() => renderList(), 120);
  el.search.addEventListener("input", () => { state.q = el.search.value; searchLater(); });
  el.search.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && el.search.value) { e.stopPropagation(); el.search.value = ""; state.q = ""; renderList(); }
  });
  el.sort.addEventListener("change", () => {
    state.sort = el.sort.value;
    store.set(SORT_KEY, state.sort);
    renderList();
  });

  el.list.addEventListener("click", (e) => {
    const star = e.target.closest("[data-star]");
    if (star) {
      const p = state.byId.get(star.dataset.star);
      if (p) patchPaper(p.id, { star: !p.star });
      return;
    }
    const row = e.target.closest(".pp-row");
    if (row) selectPaper(row.dataset.id);
  });
  el.list.addEventListener("keydown", (e) => {
    const row = e.target.closest(".pp-row");
    if (!row || e.target !== row) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      selectPaper(row.dataset.id);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = e.key === "ArrowDown" ? row.nextElementSibling : row.previousElementSibling;
      if (next && next.classList.contains("pp-row")) next.focus();
    }
  });

  /* ------------------------------------------------------------ mutations */
  function markPending(id, fields, delta) {
    let m = state.pendingFields.get(id);
    if (!m) state.pendingFields.set(id, (m = new Map()));
    for (const f of fields) {
      const n = (m.get(f) || 0) + delta;
      if (n > 0) m.set(f, n); else m.delete(f);
    }
    if (!m.size) state.pendingFields.delete(id);
  }

  function enqueue(id, fn) {
    const prev = state.queues.get(id) || Promise.resolve();
    const next = prev.catch(() => {}).then(fn);
    state.queues.set(id, next);
    next.finally(() => { if (state.queues.get(id) === next) state.queues.delete(id); }).catch(() => {});
    return next;
  }

  // Optimistic update of index fields (cats, status, star): applies locally at once, rolls back on error.
  function patchPaper(id, fields) {
    const p = state.byId.get(id);
    if (!p) return Promise.resolve();
    const keys = Object.keys(fields);
    const before = {};
    for (const k of keys) before[k] = p[k];
    Object.assign(p, fields);
    state.hay.delete(id);
    markPending(id, keys, +1);
    renderAll();
    return enqueue(id, async () => {
      try {
        const r = await api("PUT", "/papers/items/" + encodeURIComponent(id), fields);
        markPending(id, keys, -1);
        applyItemResponse(r);
      } catch (e) {
        markPending(id, keys, -1);
        const cur = state.byId.get(id);
        if (cur) {
          // Roll back only the fields this request changed, and only if nothing newer is in flight.
          const pend = state.pendingFields.get(id);
          for (const k of keys) if (!pend || !pend.get(k)) cur[k] = before[k];
          state.hay.delete(id);
        }
        reportError(e, "保存失败");
      }
      renderAll();
    });
  }

  /* ------------------------------------------------------------------ add */
  function normaliseInput(s) {
    s = s.trim();
    if (!s) return "";
    if (/^10\.\d{4,9}\/\S+$/.test(s)) return "https://doi.org/" + s;
    if (/^doi:\s*10\./i.test(s)) return "https://doi.org/" + s.replace(/^doi:\s*/i, "");
    if (/^(arxiv:)?\d{4}\.\d{4,5}(v\d+)?$/i.test(s)) return "https://arxiv.org/abs/" + s.replace(/^arxiv:/i, "");
    if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(s) && !/^https?:/i.test(s)) return "https://" + s;
    return s;
  }

  el.addAi.checked = store.get(AI_KEY) !== "0";
  el.addAi.addEventListener("change", () => store.set(AI_KEY, el.addAi.checked ? "1" : "0"));

  el.add.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.adding) return;
    const url = normaliseInput(el.addUrl.value);
    if (!url) { el.addUrl.focus(); return; }
    if (!safeUrl(url)) { toast("请输入以 http:// 或 https:// 开头的论文链接、DOI 或 arXiv 编号", "error"); return; }
    const body = { url, summarize: state.ai && el.addAi.checked };
    const intoCat = state.filter.kind === "cat" && state.byId && catName(state.filter.id) ? state.filter.id : null;
    if (intoCat) body.cats = [intoCat];
    state.adding = true;
    el.addBtn.disabled = true;
    el.addUrl.disabled = true;
    el.addBtn.textContent = "添加中…";
    try {
      const r = await api("POST", "/papers/items", body);
      upsertPaper(r.paper);
      el.addUrl.value = "";
      if (!matchesFilter(r.paper, state.filter)) state.filter = { kind: "all" };
      if (state.q) { state.q = ""; el.search.value = ""; }
      if (r.created) toast(intoCat ? "已添加到「" + catName(intoCat) + "」" : "已添加", "ok");
      else toast("这篇论文已在文献库中" + (intoCat ? ",已加入「" + catName(intoCat) + "」" : ""), "info");
      renderSide();
      renderList();
      selectPaper(r.paper.id);
      const row = el.list.querySelector(`.pp-row[data-id="${CSS.escape(r.paper.id)}"]`);
      if (row) row.scrollIntoView({ block: "nearest" });
    } catch (err) {
      reportError(err, "添加失败");
    } finally {
      state.adding = false;
      el.addBtn.disabled = false;
      el.addUrl.disabled = false;
      el.addBtn.textContent = "添加";
      if (!state.selected || !NARROW.matches) el.addUrl.focus();
    }
  });

  /* --------------------------------------------------------------- detail */
  // The detail panel is rebuilt from state, except the note box, which lives across rebuilds of the
  // same paper so typing is never interrupted.
  const note = { id: null, box: null, status: null, section: null, saved: "", saving: null, dirty: false };
  const slots = { id: null, head: null, top: null, note: null, actions: null, editForm: null, abstractOpen: null };
  let newCatDraft = "";
  const saveNoteLater = debounce(() => saveNote(), NOTE_DEBOUNCE_MS);
  let summaryTimer = null;

  function selectPaper(id, opts) {
    if (!state.byId.has(id)) {
      toast("找不到这篇论文", "error");
      return;
    }
    if (state.selected !== id) {
      flushNote();
      state.selected = id;
      state.editing = false;
      note.id = null;
    }
    root.classList.add("pp--detail-open");
    el.detail.hidden = false;
    for (const r of el.list.querySelectorAll(".pp-row[aria-current='true']")) r.setAttribute("aria-current", "false");
    const row = el.list.querySelector(`.pp-row[data-id="${CSS.escape(id)}"]`);
    if (row) row.setAttribute("aria-current", "true");
    if (location.hash !== "#p=" + id) history.replaceState(null, "", location.pathname + location.search + "#p=" + id);
    renderDetail();
    el.detailBody.scrollTop = 0;
    loadItem(id);
    if (!(opts && opts.keepFocus) && NARROW.matches) el.detailBack.focus();
  }

  function closeDetail() {
    if (!state.selected) return;
    const id = state.selected;
    flushNote();
    state.selected = null;
    state.editing = false;
    note.id = null;
    root.classList.remove("pp--detail-open");
    el.detail.hidden = true;
    el.detailBody.textContent = "";
    slots.id = null;
    clearInterval(summaryTimer);
    summaryTimer = null;
    history.replaceState(null, "", location.pathname + location.search);
    const row = el.list.querySelector(`.pp-row[data-id="${CSS.escape(id)}"]`);
    if (row) { row.setAttribute("aria-current", "false"); row.focus(); }
  }
  el.detailBack.addEventListener("click", closeDetail);
  el.detailClose.addEventListener("click", closeDetail);

  async function loadItem(id) {
    try {
      const r = await api("GET", "/papers/items/" + encodeURIComponent(id));
      applyItemResponse(r);
      if (state.selected === id) renderAll();
      else { renderSide(); renderList(); }
    } catch (e) {
      if (e.status === 404) {
        removePaper(id);
        if (state.selected === id) closeDetail();
        renderSide();
        renderList();
      }
      reportError(e, "加载论文失败");
    }
  }

  function section(title, ...children) {
    return h("section", { class: "pp-sec" }, h("h3", { class: "pp-sec__title" }, title), ...children);
  }

  function renderDetail() {
    const id = state.selected;
    const p = state.byId.get(id);
    if (!p) return;
    const item = state.items.get(id);
    const scroll = el.detailBody.scrollTop;
    // Keep focus on the same control after a rebuild when possible.
    const focusKey = document.activeElement && el.detailBody.contains(document.activeElement)
      ? document.activeElement.dataset.fk : null;

    // Stable slots per paper: the edit form and the note box are never rebuilt while in use.
    if (slots.id !== id) {
      slots.id = id;
      slots.head = h("div", { class: "pp-slot" });
      slots.top = h("div", { class: "pp-slot" });
      slots.note = h("div", { class: "pp-slot" });
      slots.actions = h("div", { class: "pp-slot" });
      slots.editForm = null;
      slots.abstractOpen = null;
      el.detailBody.textContent = "";
      el.detailBody.append(slots.head, slots.top, slots.note, slots.actions);
    }
    if (state.editing && item) {
      if (!slots.editForm) slots.editForm = renderEditForm(p, item);
      if (slots.head.firstChild !== slots.editForm) slots.head.replaceChildren(slots.editForm);
    } else {
      slots.editForm = null;
      slots.head.replaceChildren(renderHead(p, item));
    }

    const top = [renderControls(p), renderCats(p), renderSummary(p, item)];
    if (item && item.abstract) {
      const det = h("details", { class: "pp-abstract" }, h("summary", null, "原文摘要"), h("p", null, item.abstract));
      det.open = slots.abstractOpen === null ? !item.summary : slots.abstractOpen;
      det.addEventListener("toggle", () => { slots.abstractOpen = det.open; });
      top.push(det);
    }
    slots.top.replaceChildren(...top);

    if (item) {
      const sec = renderNote(p, item);
      if (slots.note.firstChild !== sec) slots.note.replaceChildren(sec);
    } else if (!slots.note.firstChild) {
      slots.note.replaceChildren(h("p", { class: "pp-muted pp-loading" }, "正在加载摘要和笔记…"));
    }
    slots.actions.replaceChildren(renderActions(p, item));

    el.detailBody.scrollTop = scroll;
    if (focusKey) {
      const f = el.detailBody.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`);
      if (f) f.focus({ preventScroll: true });
    }
    syncSummaryTimer();
  }

  function renderHead(p, item) {
    const authors = item && Array.isArray(item.authors) && item.authors.length ? item.authors.join(", ") : p.authors;
    const meta = [p.year, p.venue].filter(Boolean).join(" · ");
    const links = h("div", { class: "pp-links" },
      extLink(p.url, "原文", "pp-btn pp-btn--small"),
      item ? extLink(item.pdf, "PDF", "pp-btn pp-btn--small") : null,
      item && item.doi ? extLink("https://doi.org/" + item.doi, "DOI", "pp-btn pp-btn--small") : null,
      item ? h("button", { type: "button", class: "pp-btn pp-btn--small", dataset: { fk: "edit" }, on: { click: () => { state.editing = true; renderDetail(); focusFirstEdit(); } } }, "编辑信息") : null);
    return h("header", { class: "pp-head" },
      h("h2", { class: "pp-head__title" }, p.title || p.url || "(无标题)"),
      authors ? h("p", { class: "pp-head__authors" }, authors) : null,
      meta ? h("p", { class: "pp-head__meta" }, meta) : null,
      h("p", { class: "pp-head__added pp-muted" }, "添加于 " + fmtDate(p.added)),
      links);
  }

  function focusFirstEdit() {
    const f = el.detailBody.querySelector(".pp-edit input");
    if (f) f.focus();
  }

  function renderEditForm(p, item) {
    const field = (label, input) => h("label", { class: "pp-field" }, h("span", { class: "pp-field__label" }, label), input);
    const title = h("textarea", { class: "pp-input", rows: 2, maxLength: 500, value: item.title || p.title || "" });
    const authors = h("textarea", { class: "pp-input", rows: 3, value: (item.authors || []).join("\n"), placeholder: "每行一位作者" });
    const year = h("input", { class: "pp-input", type: "number", min: 1000, max: 3000, step: 1, value: p.year == null ? "" : String(p.year) });
    const venue = h("input", { class: "pp-input", type: "text", maxLength: 200, value: p.venue || "", placeholder: "例如 NeurIPS 2024" });
    const pdf = h("input", { class: "pp-input", type: "url", value: item.pdf || "", placeholder: "https://…" });
    const abstract = h("textarea", { class: "pp-input", rows: 6, maxLength: 12000, value: item.abstract || "" });
    const err = h("p", { class: "pp-edit__error", hidden: true });
    const save = h("button", { type: "submit", class: "pp-btn pp-btn--primary" }, "保存");
    const cancel = h("button", { type: "button", class: "pp-btn", on: { click: () => { state.editing = false; renderDetail(); } } }, "取消");
    const form = h("form", { class: "pp-edit" },
      h("h3", { class: "pp-sec__title" }, "编辑信息"),
      field("标题", title), field("作者", authors), field("年份", year), field("会议 / 期刊", venue),
      field("PDF 链接", pdf), field("摘要", abstract), err,
      h("div", { class: "pp-edit__actions" }, cancel, save));
    form.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.stopPropagation(); state.editing = false; renderDetail(); }
    });
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const body = {
        title: title.value.trim(),
        authors: authors.value.split("\n").map((s) => s.trim()).filter(Boolean),
        venue: venue.value.trim(),
        abstract: abstract.value.trim(),
      };
      const y = year.value.trim();
      body.year = y ? Number(y) : null;
      const pdfUrl = pdf.value.trim();
      body.pdf = pdfUrl;
      const fail = (m) => { err.hidden = false; err.textContent = m; };
      if (!body.title) return fail("标题不能为空。");
      if (y && !(Number.isInteger(body.year) && body.year >= 1000 && body.year <= 3000)) return fail("年份必须是四位整数。");
      if (pdfUrl && !safeUrl(pdfUrl)) return fail("PDF 链接必须以 http:// 或 https:// 开头。");
      if (body.authors.length > 100) return fail("作者最多 100 位。");
      save.disabled = true;
      save.textContent = "保存中…";
      const id = p.id;
      try {
        const r = await enqueue(id, () => api("PUT", "/papers/items/" + encodeURIComponent(id), body));
        applyItemResponse(r);
        if (state.selected === id) state.editing = false;
        toast("信息已保存", "ok");
        renderAll();
      } catch (ex) {
        save.disabled = false;
        save.textContent = "保存";
        if (ex.status !== 401) fail(errText(ex));
      }
    });
    return form;
  }

  function renderControls(p) {
    const seg = h("div", { class: "pp-seg", role: "group", "aria-label": "阅读状态" },
      STATUS.map(([v, label]) => h("button", {
        type: "button", "aria-pressed": p.status === v ? "true" : "false", dataset: { fk: "st-" + v },
        on: { click: () => { if (p.status !== v) patchPaper(p.id, { status: v }); } },
      }, label)));
    const star = h("button", {
      type: "button", class: "pp-btn pp-btn--small pp-star-btn" + (p.star ? " is-on" : ""), dataset: { fk: "star" },
      "aria-pressed": p.star ? "true" : "false",
      on: { click: () => patchPaper(p.id, { star: !p.star }) },
    }, p.star ? "★ 已加星标" : "☆ 加星标");
    return h("div", { class: "pp-controls" }, seg, star);
  }

  function toggleCat(p, catId, on) {
    const cur = p.cats || [];
    if (on && cur.includes(catId)) return;
    if (on && cur.length >= 20) { toast("每篇论文最多 20 个分类", "error"); renderDetail(); return; }
    const cats = on ? [...cur, catId] : cur.filter((c) => c !== catId);
    patchPaper(p.id, { cats });
  }

  function renderCats(p) {
    const box = h("div", { class: "pp-cats" });
    if (!state.categories.length) box.append(h("p", { class: "pp-muted" }, "还没有分类。"));
    for (const c of state.categories) {
      const cb = h("input", { type: "checkbox", checked: (p.cats || []).includes(c.id), dataset: { fk: "cat-" + c.id } });
      cb.addEventListener("change", () => toggleCat(p, c.id, cb.checked));
      box.append(h("label", { class: "pp-check pp-cats__item" }, cb, " ", c.name));
    }
    const input = h("input", { type: "text", class: "pp-input pp-cats__new", placeholder: "新建分类并加入", maxLength: 60, "aria-label": "新建分类", dataset: { fk: "newcat" }, value: newCatDraft });
    input.addEventListener("input", () => { newCatDraft = input.value; });
    const addBtn = h("button", { type: "submit", class: "pp-btn pp-btn--small" }, "新建");
    const form = h("form", { class: "pp-cats__add" }, input, addBtn);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      if (name.length > 60) { toast("分类名称最多 60 个字", "error"); return; }
      addBtn.disabled = true;
      try {
        const r = await api("POST", "/papers/categories", { name });
        state.categories = r.categories || state.categories;
        input.value = "";
        newCatDraft = "";
        renderSide();
        const cur = state.byId.get(p.id);
        if (cur && r.category) toggleCat(cur, r.category.id, true);
        else renderAll();
      } catch (ex) {
        reportError(ex, "新建分类失败");
        addBtn.disabled = false;
      }
    });
    return section("分类", box, form);
  }

  function summaryMode() {
    return store.get(MODE_KEY) === "full" ? "full" : "abstract";
  }

  function renderSummary(p, item) {
    const sec = h("section", { class: "pp-sec pp-summary" }, h("h3", { class: "pp-sec__title" }, "中文总结"));
    const running = state.summarizing.get(p.id);
    const s = item && item.summary;

    if (running) {
      sec.append(h("p", { class: "pp-progress" }, h("span", { class: "pp-spinner", "aria-hidden": "true" }),
        h("span", { class: "pp-progress__text", dataset: { started: String(running) } }, progressText(running))));
    } else if (isFreshPending(p)) {
      sec.append(h("p", { class: "pp-progress" }, h("span", { class: "pp-spinner", "aria-hidden": "true" }), "正在后台生成总结,完成后会自动显示…"));
    } else if (p.sum === "pending") {
      sec.append(h("p", { class: "pp-warn" }, "总结未完成:后台任务可能已中断" + (state.ai ? ",可以手动重新生成。" : "。")));
    } else if (p.sum === "failed") {
      sec.append(h("p", { class: "pp-warn" }, "总结生成失败" + (item && item.summaryError ? ":" + item.summaryError : "。")));
    }

    if (s) {
      const block = (label, text) => (text ? h("div", { class: "pp-sum-block" }, h("div", { class: "pp-sum-block__label" }, label), h("p", null, text)) : null);
      sec.append(...[
        block("一句话", s.tldr),
        block("问题", s.problem),
        block("方法", s.method),
        block("结果", s.results),
        block("局限", s.limitations),
      ].filter(Boolean));
      if (Array.isArray(s.keywords) && s.keywords.length) {
        sec.append(h("div", { class: "pp-sum-block" }, h("div", { class: "pp-sum-block__label" }, "关键词"),
          h("div", { class: "pp-chips" }, s.keywords.map((k) => h("span", { class: "pp-chip pp-chip--kw" }, k)))));
      }
      const sugg = (Array.isArray(s.suggest) ? s.suggest : []).filter((cid) => catName(cid));
      if (sugg.length) {
        sec.append(h("div", { class: "pp-sum-block" }, h("div", { class: "pp-sum-block__label" }, "建议分类"),
          h("div", { class: "pp-chips" }, sugg.map((cid) => {
            const has = (p.cats || []).includes(cid);
            return has
              ? h("span", { class: "pp-chip pp-chip--done", title: "已在此分类中" }, "✓ " + catName(cid))
              : h("button", { type: "button", class: "pp-chip pp-chip--add", title: "加入此分类", dataset: { fk: "sug-" + cid },
                on: { click: () => toggleCat(state.byId.get(p.id) || p, cid, true) } }, "+ " + catName(cid));
          }))));
      }
      const how = s.mode === "full" ? "全文" : "摘要";
      sec.append(h("p", { class: "pp-muted pp-sum-meta" }, ["根据" + how + "生成", s.model, fmtDate(s.at)].filter(Boolean).join(" · ")));
    } else if (item && !running && !isFreshPending(p) && p.sum !== "pending" && p.sum !== "failed") {
      sec.append(h("p", { class: "pp-muted" }, "还没有总结。"));
    }

    if (!state.ai) {
      sec.append(h("p", { class: "pp-muted" }, "总结服务未配置,暂时不能生成中文总结。"));
      return sec;
    }
    const mode = summaryMode();
    const radios = h("div", { class: "pp-seg pp-seg--small", role: "radiogroup", "aria-label": "总结依据" },
      [["abstract", "摘要"], ["full", "全文"]].map(([v, label]) => h("button", {
        type: "button", role: "radio", "aria-checked": mode === v ? "true" : "false", "aria-pressed": mode === v ? "true" : "false",
        dataset: { fk: "mode-" + v }, disabled: !!running,
        on: { click: () => { store.set(MODE_KEY, v); renderDetail(); } },
      }, label)));
    const btn = h("button", {
      type: "button", class: "pp-btn pp-btn--primary pp-btn--small", disabled: !!running || isFreshPending(p), dataset: { fk: "sumbtn" },
      on: { click: () => summarize(p.id, summaryMode()) },
    }, s ? "重新生成" : "生成总结");
    sec.append(h("div", { class: "pp-sum-actions" }, h("span", { class: "pp-muted" }, "依据"), radios, btn));
    return sec;
  }

  function progressText(start) {
    const s = Math.max(0, Math.round((Date.now() - start) / 1000));
    return `正在生成总结(可能需要一分钟),已用 ${s} 秒…`;
  }

  function syncSummaryTimer() {
    const running = state.selected && state.summarizing.has(state.selected);
    if (running && !summaryTimer) {
      summaryTimer = setInterval(() => {
        const t = el.detailBody.querySelector(".pp-progress__text");
        if (t) t.textContent = progressText(Number(t.dataset.started));
      }, 1000);
    } else if (!running && summaryTimer) {
      clearInterval(summaryTimer);
      summaryTimer = null;
    }
  }

  async function summarize(id, mode) {
    if (state.summarizing.has(id)) return;
    state.summarizing.set(id, Date.now());
    renderList();
    if (state.selected === id) renderDetail();
    try {
      const r = await api("POST", "/papers/items/" + encodeURIComponent(id) + "/summary", { mode });
      state.summarizing.delete(id);
      applyItemResponse(r);
      const p = state.byId.get(id);
      if (state.selected !== id && p) toast("《" + p.title + "》的总结已生成", "ok");
      else toast("总结已生成", "ok");
    } catch (e) {
      state.summarizing.delete(id);
      reportError(e, "生成总结失败", {
        422: mode === "full" ? "这篇论文没有可用的全文版本" : "没有可总结的内容(这篇论文缺少摘要,可以在「编辑信息」里补上)",
      });
      if (e.status === 404) removePaper(id);
      // The server may have marked the paper "failed" with a reason: fetch it so the panel shows that.
      else if (e.status !== 401 && e.status !== 0) loadItem(id);
    }
    if (!state.byId.has(id) && state.selected === id) closeDetail();
    renderAll();
  }

  /* ----------------------------------------------------------------- note */
  function renderNote(p, item) {
    if (note.id !== p.id) {
      note.id = p.id;
      note.saved = item.note || "";
      note.dirty = false;
      note.box = h("textarea", { class: "pp-input pp-note", rows: 8, maxLength: 50000, placeholder: "写下你对这篇论文的想法、要点、待办…", "aria-label": "我的笔记" });
      note.box.value = note.saved;
      note.status = h("span", { class: "pp-note__status", "aria-live": "polite" });
      note.box.addEventListener("input", () => {
        note.dirty = note.box.value !== note.saved;
        setNoteStatus(note.dirty ? "未保存" : "已保存", note.dirty ? "dirty" : "ok");
        if (note.dirty) saveNoteLater();
      });
      note.box.addEventListener("blur", () => { if (note.dirty) { saveNoteLater.cancel(); saveNote(); } });
      setNoteStatus(note.saved ? "已保存" : "", "ok");
      note.section = h("section", { class: "pp-sec" },
        h("h3", { class: "pp-sec__title" }, "我的笔记 ", note.status), note.box);
    } else if (!note.dirty && !note.saving && (item.note || "") !== note.saved) {
      // Changed elsewhere (another device) and nothing typed here: show the newer text.
      note.saved = item.note || "";
      note.box.value = note.saved;
    }
    return note.section;
  }

  function setNoteStatus(text, kind) {
    if (!note.status) return;
    note.status.textContent = text;
    note.status.dataset.kind = kind || "";
  }

  async function saveNote() {
    if (!note.id || !note.box) return;
    // Capture the paper first: the panel may switch to another paper while we wait below.
    const id = note.id;
    const box = note.box;
    if (note.saving) {
      await note.saving.catch(() => {});
      if (note.id === id && !note.dirty) return;
    }
    const text = box.value;
    if (note.id === id && text === note.saved) { note.dirty = false; return; }
    if (note.id === id) setNoteStatus("保存中…", "busy");
    const run = enqueue(id, () => api("PUT", "/papers/items/" + encodeURIComponent(id), { note: text }));
    note.saving = run;
    try {
      const r = await run;
      const item = state.items.get(id);
      if (r && r.item) state.items.set(id, r.item);
      else if (item) item.note = text;
      if (r && r.paper) upsertPaper(r.paper);
      if (note.id === id) {
        note.saved = text;
        note.dirty = box.value !== text;
        setNoteStatus(note.dirty ? "未保存" : "已保存", note.dirty ? "dirty" : "ok");
        if (note.dirty) saveNoteLater();
      }
    } catch (e) {
      if (note.id === id) setNoteStatus("保存失败", "error");
      reportError(e, "笔记保存失败");
    } finally {
      if (note.saving === run) note.saving = null;
    }
  }

  // Saves a dirty note before the panel switches away from it.
  function flushNote() {
    saveNoteLater.cancel();
    if (note.id && note.dirty) return saveNote();
    return note.saving || Promise.resolve();
  }

  window.addEventListener("beforeunload", (e) => {
    if (note.dirty || note.saving) {
      saveNote();
      e.preventDefault();
      e.returnValue = "";
    }
  });

  /* -------------------------------------------------------------- actions */
  function renderActions(p, item) {
    return h("div", { class: "pp-actions" },
      h("button", { type: "button", class: "pp-btn pp-btn--small", disabled: !item, dataset: { fk: "bib" }, on: { click: () => copyBibtex(p, item) } }, "复制 BibTeX"),
      h("span", { class: "pp-detail__spacer" }),
      h("button", { type: "button", class: "pp-btn pp-btn--small pp-btn--danger", dataset: { fk: "del" }, on: { click: () => deletePaper(p) } }, "删除"));
  }

  async function deletePaper(p) {
    if (!window.confirm("确定删除《" + (p.title || p.url) + "》吗?\n它的中文总结和笔记会一起删除,不能撤销。")) return;
    const id = p.id;
    await flushNote();
    try {
      await enqueue(id, () => api("DELETE", "/papers/items/" + encodeURIComponent(id)));
      if (state.selected === id) {
        note.id = null;
        note.dirty = false;
        closeDetail();
      }
      removePaper(id);
      toast("已删除", "ok");
      renderSide();
      renderList();
    } catch (e) {
      reportError(e, "删除失败");
    }
  }

  /* --------------------------------------------------------------- bibtex */
  const STOP = new Set("a an the on of for in to and with towards toward via is are from at by as do does can we our your its into using what when why how beyond".split(" "));
  const fold = (s) => String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/æ/gi, "ae").replace(/ø/gi, "o").replace(/ł/gi, "l");

  function familyName(name) {
    name = String(name || "").trim();
    if (!name) return "";
    if (name.includes(",")) return name.split(",")[0].trim();
    const parts = name.split(/\s+/);
    return parts[parts.length - 1];
  }

  function citeKey(authors, year, title) {
    const fam = fold(familyName(authors[0])).replace(/[^A-Za-z0-9]/g, "").toLowerCase() || "anon";
    const words = fold(title).split(/[^A-Za-z0-9]+/).filter(Boolean);
    const w = (words.find((x) => !STOP.has(x.toLowerCase()) && x.length > 1) || words[0] || "paper").toLowerCase();
    return fam + (year || "") + w;
  }

  const bibEsc = (s) => String(s || "").replace(/\s+/g, " ").trim().replace(/([&%#_$])/g, "\\$1").replace(/[{}]/g, "");

  function buildBibtex(p, item) {
    const authors = item && Array.isArray(item.authors) && item.authors.length
      ? item.authors
      : String(p.authors || "").replace(/\s+et al\.?$/, "").split(/,\s*/).filter(Boolean);
    const title = (item && item.title) || p.title || "";
    const year = p.year || (item && item.year) || "";
    const venue = (p.venue || "").trim();
    const arxivId = (item && item.arxivId) || ((p.key || "").startsWith("arxiv:") ? p.key.slice(6) : "");
    const doi = item && item.doi;
    const isArxivOnly = arxivId && (!venue || /^arxiv$/i.test(venue));
    const type = venue && !isArxivOnly ? "article" : "misc";
    const fields = [["title", "{" + bibEsc(title) + "}"]];
    if (authors.length) fields.push(["author", authors.map(bibEsc).join(" and ")]);
    if (year) fields.push(["year", String(year)]);
    if (type === "article") fields.push(["journal", bibEsc(venue)]);
    if (arxivId) {
      fields.push(["eprint", arxivId], ["archivePrefix", "arXiv"]);
    } else if (type === "misc" && venue) {
      fields.push(["howpublished", bibEsc(venue)]);
    }
    if (doi) fields.push(["doi", bibEsc(doi)]);
    const url = safeUrl(p.url);
    if (url) fields.push(["url", url]);
    const key = citeKey(authors, year, title);
    return "@" + type + "{" + key + ",\n" + fields.map(([k, v]) => `  ${k} = {${v}}`).join(",\n") + "\n}\n";
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const ta = h("textarea", { value: text, readOnly: true, style: "position:fixed;left:-9999px;top:0" });
      document.body.append(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } catch { ok = false; }
      ta.remove();
      return ok;
    }
  }

  async function copyBibtex(p, item) {
    const bib = buildBibtex(p, item);
    if (await copyText(bib)) toast("BibTeX 已复制到剪贴板", "ok");
    else toast("复制失败:浏览器不允许访问剪贴板", "error");
  }

  /* ---------------------------------------------------- category editor */
  let catDraft = [];

  function openCatEditor() {
    catDraft = state.categories.map((c) => ({ id: c.id, name: c.name }));
    el.catError.hidden = true;
    el.catNew.value = "";
    el.catSave.disabled = false;
    el.catSave.textContent = "保存";
    renderCatEditor();
    root.classList.remove("pp--side-open");
    el.catDialog.showModal();
    el.catNew.focus();
  }

  function paperCountIn(id) {
    let n = 0;
    for (const p of state.papers) if ((p.cats || []).includes(id)) n++;
    return n;
  }

  function renderCatEditor(focusIndex, focusSel) {
    const frag = document.createDocumentFragment();
    if (!catDraft.length) frag.append(h("li", { class: "pp-catedit__empty" }, "还没有分类,在下面添加一个。"));
    catDraft.forEach((c, i) => {
      const n = c.id ? paperCountIn(c.id) : 0;
      const input = h("input", { type: "text", class: "pp-input", value: c.name, maxLength: 60, "aria-label": "分类名称" });
      input.addEventListener("input", () => { c.name = input.value; });
      const move = (d) => {
        const j = i + d;
        if (j < 0 || j >= catDraft.length) return;
        [catDraft[i], catDraft[j]] = [catDraft[j], catDraft[i]];
        renderCatEditor(j, d < 0 ? ".pp-catedit__up" : ".pp-catedit__down");
      };
      frag.append(h("li", { class: "pp-catedit__row" },
        input,
        h("span", { class: "pp-catedit__n pp-muted" }, c.id ? n + " 篇" : "新"),
        h("button", { type: "button", class: "pp-btn pp-btn--small pp-catedit__up", disabled: i === 0, "aria-label": "上移", title: "上移", on: { click: () => move(-1) } }, "↑"),
        h("button", { type: "button", class: "pp-btn pp-btn--small pp-catedit__down", disabled: i === catDraft.length - 1, "aria-label": "下移", title: "下移", on: { click: () => move(1) } }, "↓"),
        h("button", {
          type: "button", class: "pp-btn pp-btn--small pp-btn--danger", "aria-label": "删除分类", title: "删除",
          on: {
            click: () => {
              const name = c.name.trim() || "(未命名)";
              if (n > 0 && !window.confirm(`分类「${name}」里还有 ${n} 篇论文。\n删除后这些论文会移出该分类(论文本身不会删除)。确定删除吗?`)) return;
              catDraft.splice(i, 1);
              renderCatEditor(Math.min(i, catDraft.length - 1), "input");
            },
          },
        }, "删除")));
    });
    el.catList.textContent = "";
    el.catList.append(frag);
    if (focusIndex != null && focusIndex >= 0) {
      const row = el.catList.children[focusIndex];
      const f = row && row.querySelector(focusSel || "input");
      if (f && !f.disabled) f.focus(); else if (row) row.querySelector("input").focus();
    }
  }

  function addDraftCat() {
    const name = el.catNew.value.trim();
    if (!name) return;
    catDraft.push({ name });
    el.catNew.value = "";
    renderCatEditor();
    el.catNew.focus();
  }
  el.catAdd.addEventListener("click", addDraftCat);
  el.catNew.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addDraftCat(); } });
  // Enter in a name field must not submit the method=dialog form.
  el.catList.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.tagName === "INPUT") e.preventDefault(); });
  el.catCancel.addEventListener("click", () => el.catDialog.close());

  el.catSave.addEventListener("click", async () => {
    if (el.catNew.value.trim()) addDraftCat();
    const fail = (m) => { el.catError.hidden = false; el.catError.textContent = m; };
    const seen = new Set();
    const list = [];
    for (const c of catDraft) {
      const name = c.name.trim();
      if (!name) return fail("分类名称不能为空。");
      if (name.length > 60) return fail("分类名称最多 60 个字:" + name.slice(0, 20) + "…");
      const k = name.toLowerCase();
      if (seen.has(k)) return fail("分类名称重复:" + name);
      seen.add(k);
      list.push(c.id ? { id: c.id, name } : { name });
    }
    if (list.length > 200) return fail("最多 200 个分类。");
    el.catError.hidden = true;
    el.catSave.disabled = true;
    el.catSave.textContent = "保存中…";
    try {
      const r = await api("PUT", "/papers/categories", { categories: list });
      state.categories = r.categories || [];
      if (Array.isArray(r.papers)) {
        state.papers = r.papers;
        indexPapers();
      }
      if (state.filter.kind === "cat" && !catName(state.filter.id)) state.filter = { kind: "all" };
      el.catDialog.close();
      toast("分类已保存", "ok");
      renderAll();
    } catch (e) {
      el.catSave.disabled = false;
      el.catSave.textContent = "保存";
      if (e.status !== 401) fail(errText(e));
      else el.catDialog.close();
    }
  });

  /* ------------------------------------------------------------- polling */
  let polling = false;
  let pollErrorShown = false;

  async function pollTick() {
    if (!state.signedIn || polling || document.hidden) return;
    polling = true;
    try {
      const fresh = state.papers.filter((p) => isFreshPending(p) && !state.summarizing.has(p.id));
      const key = fresh.map((p) => p.id).sort().join(",");
      for (const p of fresh.slice(0, 6)) {
        try {
          const r = await api("GET", "/papers/items/" + encodeURIComponent(p.id));
          applyItemResponse(r);
          pollErrorShown = false;
          if (r.paper && r.paper.sum === "done" && state.selected !== p.id) toast("《" + r.paper.title + "》的总结已生成", "ok");
          if (r.paper && r.paper.sum === "failed") toast("《" + r.paper.title + "》的总结生成失败", "error");
          if (r.paper && r.paper.sum !== "pending") renderAll();
          else if (state.selected === p.id) renderDetail();
        } catch (e) {
          if (e.status === 401) return;
          if (e.status === 404) { removePaper(p.id); if (state.selected === p.id) closeDetail(); renderAll(); continue; }
          if (!pollErrorShown) { pollErrorShown = true; reportError(e, "获取总结进度失败"); }
        }
      }
      // A paper that just crossed the 90 s mark changes from "生成中" to "未完成".
      const nowKey = state.papers.filter((p) => isFreshPending(p)).map((p) => p.id).sort().join(",");
      if (nowKey !== state.freshPending || key !== nowKey) {
        state.freshPending = nowKey;
        renderList();
        if (state.selected) renderDetail();
      }
    } finally {
      polling = false;
    }
  }
  setInterval(pollTick, POLL_MS);

  /* ------------------------------------------------------- layout/keyboard */
  el.sideOpen.addEventListener("click", () => { root.classList.add("pp--side-open"); el.sideClose.focus(); });
  el.sideClose.addEventListener("click", () => { root.classList.remove("pp--side-open"); el.sideOpen.focus(); });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !state.signedIn) return;
    if (el.catDialog.open) return; // the dialog closes itself
    if (root.classList.contains("pp--side-open")) { root.classList.remove("pp--side-open"); el.sideOpen.focus(); return; }
    if (state.editing) { state.editing = false; renderDetail(); return; }
    if (state.selected) { e.preventDefault(); closeDetail(); }
  });

  function openFromHash() {
    const m = location.hash.match(/^#p=([A-Za-z0-9_-]+)/);
    if (!m) return;
    if (state.byId.has(m[1])) { if (state.selected !== m[1]) selectPaper(m[1]); }
    else toast("找不到这篇论文", "error");
  }

  window.addEventListener("hashchange", () => {
    if (takeTokenFromHash()) { boot(); return; }
    if (!state.signedIn) return;
    if (/^#p=/.test(location.hash)) openFromHash();
    else if (!location.hash && state.selected) closeDetail();
  });

  /* ----------------------------------------------------------------- boot */
  async function boot() {
    takeTokenFromHash();
    postToExt({ type: "ping" });
    renderExt();
    state.sort = ["added", "year", "title"].includes(store.get(SORT_KEY)) ? store.get(SORT_KEY) : "added";
    el.sort.value = state.sort;
    if (!store.get(TOKEN_KEY)) return signedOut();
    let lib;
    try {
      lib = await api("GET", "/papers/library");
    } catch (e) {
      if (e.status !== 401) {
        el.signin.hidden = false;
        el.signinError.hidden = false;
        el.signinError.textContent = e.status === 0 ? "无法连接到笔记服务。" : "加载失败:" + errText(e);
      }
      return;
    }
    state.signedIn = true;
    state.login = lib.login || "";
    state.ai = !!lib.ai;
    state.categories = Array.isArray(lib.categories) ? lib.categories : [];
    state.papers = Array.isArray(lib.papers) ? lib.papers : [];
    indexPapers();
    state.freshPending = state.papers.filter(isFreshPending).map((p) => p.id).sort().join(",");
    el.user.textContent = state.login;
    el.addAiWrap.hidden = !state.ai;
    el.addAiWrap.title = "";
    el.signin.hidden = true;
    el.app.hidden = false;
    renderSide();
    renderList();
    renderExt();
    connectExt();
    if (/^#p=/.test(location.hash)) openFromHash();
    else if (!NARROW.matches) el.addUrl.focus();
  }
  boot();
})();
