/* Chinesisch für den Alltag – invite gate.
   Checks the personal invite (or the owner's notebook session) against the notes Worker,
   fetches the learning content, sets window.HANYU_DATA and only then injects app.js.
   Owners additionally get an invite admin panel. Vanilla ES5, no dependencies.
   Pure helpers are exported for node tests. */
(function (global) {
  "use strict";

  /* =====================================================================
     Pure helpers (no DOM)
     ===================================================================== */

  var CODE_RE = /^[A-Za-z0-9_-]{11}\.[A-Za-z0-9_-]{22}$/;
  var CODE_FIND = /(^|[^A-Za-z0-9_.-])([A-Za-z0-9_-]{11}\.[A-Za-z0-9_-]{22})(?![A-Za-z0-9_.-])/;
  var TOKEN_RE = /nb_token=([A-Za-z0-9_.-]+)/;
  var EDGE_JUNK = /^[\s"'`„“”‚‘’«»‹›<>()\[\]]+|[\s"'`„“”‚‘’«»‹›<>()\[\].,;:!?]+$/g;

  function safeDecode(s) {
    try { return decodeURIComponent(String(s).replace(/\+/g, " ")); } catch (e) { return String(s); }
  }

  /* A pasted invite link or a bare code -> the code, or null. */
  function extractCode(text) {
    if (typeof text !== "string") return null;
    var s = text.replace(EDGE_JUNK, "");
    if (!s) return null;
    var m = /(?:^|[?&#\s])invite=([^&#\s]*)/.exec(s);
    if (m) {
      var v = safeDecode(m[1]).replace(EDGE_JUNK, "");
      return CODE_RE.test(v) ? v : null;
    }
    if (CODE_RE.test(s)) return s;
    if (s.indexOf("nb_token=") >= 0) return null;
    m = CODE_FIND.exec(s);
    return m ? m[2] : null;
  }

  function isCode(s) { return typeof s === "string" && CODE_RE.test(s); }

  /* Split a URL (absolute or path-relative) and remove the credential parts:
     ?invite=…, #invite=… and #nb_token=…. Other query params and a #/route hash stay. */
  function cleanUrl(href) {
    href = String(href == null ? "" : href);
    var hi = href.indexOf("#");
    var hash = hi >= 0 ? href.slice(hi + 1) : null;
    var rest = hi >= 0 ? href.slice(0, hi) : href;
    var qi = rest.indexOf("?");
    var base = qi >= 0 ? rest.slice(0, qi) : rest;
    var query = qi >= 0 ? rest.slice(qi + 1) : null;
    var invite = null, token = null;

    var keptQuery = [];
    if (query !== null) {
      query.split("&").forEach(function (kv) {
        if (!kv) return;
        var i = kv.indexOf("="), k = safeDecode(i >= 0 ? kv.slice(0, i) : kv);
        if (k === "invite") { if (invite === null) invite = i >= 0 ? safeDecode(kv.slice(i + 1)) : ""; return; }
        keptQuery.push(kv);
      });
    }

    var keptHash = hash;
    if (hash !== null && hash.charAt(0) !== "/") {
      var tm = TOKEN_RE.exec(hash);
      if (tm) token = tm[1];
      var parts = [];
      hash.split("&").forEach(function (kv) {
        if (!kv) return;
        var i = kv.indexOf("="), k = safeDecode(i >= 0 ? kv.slice(0, i) : kv);
        if (k === "invite") { if (invite === null) invite = i >= 0 ? safeDecode(kv.slice(i + 1)) : ""; return; }
        if (k === "nb_token") return;
        parts.push(kv);
      });
      keptHash = parts.length ? parts.join("&") : null;
    }

    var url = base + (keptQuery.length ? "?" + keptQuery.join("&") : "") + (keptHash !== null && keptHash !== "" ? "#" + keptHash : "");
    return { url: url, invite: invite, token: token, changed: url !== href };
  }

  function apiBase(s) { return String(s == null ? "" : s).replace(/^\s+|\s+$/g, "").replace(/\/+$/, ""); }

  function contentPath(have) {
    return "/hanyu/content" + (have ? "?have=" + encodeURIComponent(have) : "");
  }

  function invitePath(id) {
    return "/hanyu/invites" + (id == null ? "" : "/" + encodeURIComponent(id));
  }

  function inviteLink(pageUrl, code) {
    return String(pageUrl) + "?invite=" + code;
  }

  function loginUrl(api, pageUrl) {
    return apiBase(api) + "/auth/login?return=" + encodeURIComponent(pageUrl);
  }

  /* Invite name as the Worker accepts it: trimmed, no control characters, 1–60 chars. */
  function cleanName(s) {
    var v = String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f-\u009f]/g, "").replace(/^\s+|\s+$/g, "");
    return v.length >= 1 && v.length <= 60 ? v : null;
  }

  /* What a /hanyu/content answer means for one credential. */
  function classify(status) {
    if (status >= 200 && status < 300) return "ok";
    if (status === 401) return "unauthorized";
    if (status === 403) return "revoked";
    return "unreachable"; /* 0 = network error, 5xx, anything unexpected */
  }

  function validCache(c) {
    return !!c && typeof c === "object" && typeof c.version === "string" && !!c.version &&
      !!c.content && typeof c.content === "object" && Array.isArray(c.content.scenarios);
  }

  function formatDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    try { return d.toLocaleDateString("de-DE"); } catch (e) { return d.toISOString().slice(0, 10); }
  }

  var pure = {
    extractCode: extractCode, isCode: isCode, cleanUrl: cleanUrl, apiBase: apiBase,
    contentPath: contentPath, invitePath: invitePath, inviteLink: inviteLink, loginUrl: loginUrl,
    cleanName: cleanName, classify: classify, validCache: validCache, formatDate: formatDate
  };
  if (typeof module !== "undefined" && module.exports) module.exports = pure;
  if (typeof document === "undefined") return;

  /* =====================================================================
     Page (DOM)
     ===================================================================== */

  var ROOT = document.getElementById("hanyu");
  if (!ROOT || ROOT.getAttribute("data-gate-started")) return;
  ROOT.setAttribute("data-gate-started", "1");
  var ACCOUNT = document.getElementById("hanyu-account");

  var API = apiBase(ROOT.getAttribute("data-api"));
  var APP_SRC = ROOT.getAttribute("data-app") || "";
  var K_INVITE = "hanyu.invite", K_CONTENT = "hanyu.content", K_TOKEN = "nb_token";
  var TIMEOUT_MS = 20000;
  var loc = global.location;
  var PAGE_URL = loc.origin + loc.pathname;

  /* ---------- storage (localStorage can throw: private mode, quota, blocked) ---------- */
  function lsGet(k) { try { return global.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { global.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { global.localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  function readCache() {
    var raw = lsGet(K_CONTENT);
    if (!raw) return null;
    try { var c = JSON.parse(raw); return validCache(c) ? c : null; } catch (e) { return null; }
  }
  function writeCache(version, content, viewer) {
    var ok = lsSet(K_CONTENT, JSON.stringify({ version: version, content: content, viewer: viewer || null }));
    if (!ok) lsDel(K_CONTENT); /* do not leave a stale copy behind */
  }
  function forgetInvite() { lsDel(K_INVITE); lsDel(K_CONTENT); }

  /* ---------- network ---------- */
  /* Resolves to { status, data }; status 0 = no connection / timeout. Never rejects. */
  function request(method, path, cred, body) {
    return new Promise(function (resolve) {
      if (!API || typeof global.fetch !== "function") { resolve({ status: 0, data: null }); return; }
      var done = false, timer = null, ctrl = null;
      function finish(r) { if (done) return; done = true; if (timer) clearTimeout(timer); resolve(r); }
      var headers = { Authorization: "Bearer " + cred };
      var opts = { method: method, headers: headers, cache: "no-store" };
      if (body !== undefined) { headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
      try { if (typeof global.AbortController === "function") { ctrl = new global.AbortController(); opts.signal = ctrl.signal; } } catch (e) { ctrl = null; }
      timer = setTimeout(function () { if (ctrl) { try { ctrl.abort(); } catch (e) { /* ignore */ } } finish({ status: 0, data: null }); }, TIMEOUT_MS);
      var p;
      try { p = global.fetch(API + path, opts); } catch (e) { finish({ status: 0, data: null }); return; }
      p.then(function (res) {
        return res.json().then(function (d) { return d; }, function () { return null; }).then(function (d) {
          finish({ status: res.status, data: d });
        });
      }, function () { finish({ status: 0, data: null }); });
    });
  }

  /* ---------- DOM helpers ---------- */
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k === "id") { el.id = v; el.setAttribute("id", v); }
        else if (k.slice(0, 2) === "on" && typeof v === "function") el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v === true ? "" : String(v));
      });
    }
    (kids == null ? [] : [].concat(kids)).forEach(function (c) {
      if (c == null || c === false) return;
      el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return el;
  }
  function clear(el) { while (el && el.firstChild) el.removeChild(el.firstChild); return el; }
  function focusEl(el) { if (!el) return; try { el.focus({ preventScroll: false }); } catch (e) { try { el.focus(); } catch (e2) { /* ignore */ } } }
  function setStatus(el, text, kind) {
    el.textContent = text || "";
    el.className = "hy-gate__status" + (kind ? " is-" + kind : "");
  }
  var uid = 0;
  function nextId(p) { uid += 1; return "hy-g-" + p + "-" + uid; }

  /* Replace `box` contents with a question and Ja/Abbrechen buttons. */
  function inlineConfirm(box, question, yesText, onYes, onNo) {
    clear(box);
    var yes = h("button", { type: "button", class: "hy-btn hy-btn--danger hy-btn--small", text: yesText });
    var no = h("button", { type: "button", class: "hy-btn hy-btn--small", text: "Abbrechen" });
    yes.addEventListener("click", onYes);
    no.addEventListener("click", onNo);
    box.appendChild(h("span", { class: "hy-confirm__q", text: question }));
    box.appendChild(yes);
    box.appendChild(no);
    focusEl(no);
  }

  /* Copy to the clipboard; on failure select the read-only field so the user can copy by hand. */
  function copyText(text, field, statusEl) {
    function fallback() {
      if (field) {
        field.value = text;
        focusEl(field);
        try { field.select(); } catch (e) { /* ignore */ }
      }
      setStatus(statusEl, "Link ist markiert – bitte mit Strg+C (Mac: ⌘C) kopieren.", "info");
    }
    if (field) field.value = text;
    var cb = global.navigator && global.navigator.clipboard;
    if (cb && typeof cb.writeText === "function") {
      var p;
      try { p = cb.writeText(text); } catch (e) { fallback(); return; }
      if (p && typeof p.then === "function") p.then(function () { setStatus(statusEl, "Link kopiert.", "ok"); }, fallback);
      else setStatus(statusEl, "Link kopiert.", "ok");
    } else fallback();
  }

  function replaceUrl(url) {
    try { global.history.replaceState(global.history.state, "", url); } catch (e) { /* ignore */ }
  }

  /* ---------- start-up step 1 + 2: read and remove credentials from the address bar ---------- */
  function takeUrlCredentials() {
    var r = cleanUrl(loc.pathname + loc.search + loc.hash);
    if (r.invite !== null) {
      var code = extractCode(r.invite);
      if (code) lsSet(K_INVITE, code);
    }
    if (r.token) lsSet(K_TOKEN, r.token);
    if (r.changed) replaceUrl(r.url);
    return r;
  }

  /* ---------- screens inside #hanyu ---------- */
  function setRootMode(mode) {
    ROOT.classList.remove("hy--gate");
    ROOT.classList.remove("hy--loading");
    if (mode) ROOT.classList.add("hy--" + mode);
  }

  function showLoading() {
    setRootMode("loading");
    clear(ROOT);
    ROOT.setAttribute("aria-busy", "true");
    ROOT.appendChild(h("div", { class: "hy-gate" }, [
      h("p", { class: "hy-gate__loading", role: "status", text: "Lerninhalte werden geladen …" })
    ]));
  }

  function gateHeader(titleId) {
    return [
      h("p", { class: "hy-eyebrow", text: "Zugang nur mit Einladung" }),
      h("h1", { class: "hy-gate__title", id: titleId, text: "Chinesisch lernen" })
    ];
  }

  function ownerLoginLink(text) {
    return h("a", { class: "hy-gate__owner", href: loginUrl(API, PAGE_URL), text: text || "Anmeldung für den Betreiber" });
  }

  var MESSAGES = {
    checking: "Einladung wird geprüft …",
    empty: "Bitte fügen Sie Ihren Einladungslink oder Code ein.",
    malformed: "Das sieht nicht wie ein Einladungslink aus. Bitte kopieren Sie den vollständigen Link aus Ihrer Nachricht.",
    unauthorized: "Diese Einladung ist ungültig. Bitte prüfen Sie den Link oder bitten Sie um einen neuen.",
    revoked: "Diese Einladung wurde widerrufen. Bitte bitten Sie um einen neuen Link.",
    unreachable: "Keine Verbindung zum Server. Bitte prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.",
    ownerExpired: "Die Anmeldung als Betreiber ist abgelaufen. Bitte melden Sie sich neu an."
  };

  /* reason: null | "unauthorized" | "revoked" | "ownerExpired" */
  function showGate(reason) {
    setRootMode("gate");
    clear(ROOT);
    ROOT.removeAttribute("aria-busy");
    var inputId = nextId("code"), statusId = nextId("status"), helpId = nextId("help");
    var input = h("input", {
      type: "text", id: inputId, class: "hy-input hy-gate__input", autocomplete: "off", autocapitalize: "off",
      autocorrect: "off", spellcheck: "false", inputmode: "url", "aria-describedby": helpId + " " + statusId,
      placeholder: "https://…/chinesisch/?invite=…"
    });
    var btn = h("button", { type: "submit", class: "hy-btn hy-btn--primary hy-gate__submit", text: "Freischalten" });
    var status = h("p", { id: statusId, class: "hy-gate__status", role: "status", "aria-live": "polite", tabindex: "-1" });
    var form = h("form", { class: "hy-gate__form", novalidate: true }, [
      h("label", { class: "hy-label", for: inputId, text: "Einladungslink oder Code" }),
      h("div", { class: "hy-gate__row" }, [input, btn]),
      status
    ]);
    var busy = false;
    form.addEventListener("submit", function (e) {
      if (e && e.preventDefault) e.preventDefault();
      if (busy) return;
      var raw = input.value || "";
      if (!raw.replace(/\s+/g, "")) { fail("empty"); return; }
      var code = extractCode(raw);
      if (!code) { fail("malformed"); return; }
      busy = true;
      btn.disabled = true;
      input.removeAttribute("aria-invalid");
      setStatus(status, MESSAGES.checking, "info");
      var cache = readCache();
      fetchContent(code, cache).then(function (r) {
        busy = false;
        btn.disabled = false;
        if (r.kind === "ok") {
          lsSet(K_INVITE, code);
          startApp(r.content, r.viewer, false);
          return;
        }
        if (r.kind === "unauthorized" || r.kind === "revoked") forgetInvite();
        fail(r.kind);
      });
    });
    function fail(kind) {
      setStatus(status, MESSAGES[kind], kind === "unreachable" ? "warn" : "bad");
      if (kind !== "unreachable") input.setAttribute("aria-invalid", "true");
      focusEl(input);
      try { input.select(); } catch (e) { /* ignore */ }
    }

    var hd = gateHeader(inputId + "-h");
    ROOT.appendChild(h("section", { class: "hy-gate", "aria-labelledby": inputId + "-h" }, [
      h("div", { class: "hy-card hy-gate__card" }, [
        hd[0], hd[1],
        h("p", { class: "hy-gate__intro", text: "Praktisches Chinesisch für den Alltag – mit Pinyin, Audio und Übungen. Diese Lernseite ist nur mit einem persönlichen Einladungslink zugänglich." }),
        h("p", { id: helpId, class: "hy-gate__help", text: "Öffnen Sie einfach Ihren Link oder fügen Sie ihn hier ein." }),
        form,
        h("p", { class: "hy-gate__foot" }, ownerLoginLink())
      ])
    ]));
    if (reason && MESSAGES[reason]) {
      setStatus(status, MESSAGES[reason], "bad");
      focusEl(status);
    }
    return { input: input, button: btn, status: status, form: form };
  }

  function showRetry() {
    setRootMode("gate");
    clear(ROOT);
    ROOT.removeAttribute("aria-busy");
    var btn = h("button", { type: "button", class: "hy-btn hy-btn--primary hy-gate__retry", text: "Erneut versuchen" });
    var status = h("p", { class: "hy-gate__status is-warn", role: "alert", text: "Die Lerninhalte konnten nicht geladen werden. Bitte prüfen Sie Ihre Internetverbindung." });
    btn.addEventListener("click", function () { run(true); });
    var titleId = nextId("title");
    var hd = gateHeader(titleId);
    ROOT.appendChild(h("section", { class: "hy-gate", "aria-labelledby": titleId }, [
      h("div", { class: "hy-card hy-gate__card" }, [hd[0], hd[1], status, h("div", { class: "hy-gate__actions" }, btn)])
    ]));
    return btn;
  }

  /* ---------- content ---------- */
  /* -> { kind: ok|unauthorized|revoked|unreachable, content, viewer, version } */
  function fetchContent(cred, cache) {
    var have = cache ? cache.version : "";
    return request("GET", contentPath(have), cred).then(function (r) {
      var kind = classify(r.status);
      if (kind !== "ok") return { kind: kind, status: r.status };
      var d = r.data || {};
      var viewer = d.viewer && typeof d.viewer === "object" ? d.viewer : { role: "guest", name: "" };
      if (d.unchanged === true && cache && d.version === cache.version) {
        return { kind: "ok", content: cache.content, viewer: viewer, version: cache.version };
      }
      if (d.content && typeof d.content === "object" && Array.isArray(d.content.scenarios)) {
        if (typeof d.version === "string" && d.version) writeCache(d.version, d.content, viewer);
        return { kind: "ok", content: d.content, viewer: viewer, version: d.version };
      }
      /* "unchanged" for a version we do not hold (or a malformed body): ask once more without ?have */
      if (have) return fetchContent(cred, null);
      return { kind: "unreachable", status: r.status };
    });
  }

  var started = false;
  function startApp(content, viewer, offline) {
    if (started) return;
    started = true;
    global.HANYU_DATA = {
      scenarios: Array.isArray(content.scenarios) ? content.scenarios : [],
      patterns: Array.isArray(content.patterns) ? content.patterns : [],
      pronunciation: content.pronunciation || null
    };
    /* the hash belongs to app.js routing from now on */
    var r = cleanUrl(loc.pathname + loc.search + loc.hash);
    if (r.changed) replaceUrl(r.url);
    setRootMode(null);
    clear(ROOT);
    ROOT.removeAttribute("aria-busy");
    renderAccount(viewer || { role: "guest", name: "" });
    var s = document.createElement("script");
    s.src = APP_SRC;
    s.async = false;
    s.addEventListener("load", function () {
      if (offline) showOfflineNote();
    });
    s.addEventListener("error", function () {
      clear(ROOT);
      ROOT.appendChild(h("p", { class: "hy-msg hy-msg--warn", role: "alert", text: "Die Lernseite konnte nicht geladen werden. Bitte laden Sie die Seite neu." }));
    });
    (document.body || document.documentElement).appendChild(s);
  }

  function showOfflineNote() {
    var n = h("div", { class: "hy-notice hy-gate__offline", role: "status" }, [
      h("span", { text: "Keine Verbindung zum Server – Sie sehen die zuletzt gespeicherte Version." })
    ]);
    var x = h("button", { type: "button", class: "hy-btn hy-btn--ghost hy-notice__close", "aria-label": "Hinweis schließen", text: "×" });
    x.addEventListener("click", function () { if (n.parentNode) n.parentNode.removeChild(n); });
    n.appendChild(x);
    if (ROOT.firstChild) ROOT.insertBefore(n, ROOT.firstChild); else ROOT.appendChild(n);
  }

  /* ---------- start-up step 3 ---------- */
  function run(fromRetry) {
    var token = lsGet(K_TOKEN), invite = lsGet(K_INVITE);
    if (invite && !isCode(invite)) { lsDel(K_INVITE); invite = null; }
    var cands = [];
    if (token) cands.push({ role: "owner", cred: token });
    if (invite) cands.push({ role: "guest", cred: invite });
    if (!cands.length) { showGate(null); return Promise.resolve("gate"); }
    showLoading();
    var cache = readCache();

    function attempt(i) {
      var c = cands[i];
      return fetchContent(c.cred, cache).then(function (r) {
        if (r.kind === "ok") { startApp(r.content, r.viewer, false); return "app"; }
        if (r.kind === "unreachable") {
          if (cache) {
            var v = cache.viewer && typeof cache.viewer === "object" ? cache.viewer : { role: c.role, name: "" };
            startApp(cache.content, { role: c.role, name: v.role === c.role ? v.name : "", offline: true }, true);
            return "offline";
          }
          var b = showRetry();
          if (fromRetry) focusEl(b);
          return "retry";
        }
        if (c.role === "owner") {
          if (i + 1 < cands.length) return attempt(i + 1);
          showGate("ownerExpired");
          return "gate";
        }
        forgetInvite();
        cache = null;
        showGate(r.kind);
        return "gate";
      });
    }
    return attempt(0);
  }

  /* =====================================================================
     Account strip + invite admin (in #hanyu-account)
     ===================================================================== */

  function renderAccount(viewer) {
    if (!ACCOUNT) return;
    clear(ACCOUNT);
    ROOT.classList.add("hy--with-account");
    var isOwner = viewer.role === "owner";
    var who = h("p", { class: "hy-account__who" });
    if (isOwner) who.appendChild(document.createTextNode("Angemeldet als Betreiber" + (viewer.name ? " (" + viewer.name + ")" : "")));
    else who.appendChild(document.createTextNode(viewer.name ? "Angemeldet als " + viewer.name : "Angemeldet mit Einladung"));
    var actions = h("div", { class: "hy-account__actions" });
    var bar = h("div", { class: "hy-account__bar" }, [who, actions]);
    ACCOUNT.appendChild(bar);

    if (!isOwner) {
      var idle = function () {
        clear(actions);
        var out = h("button", { type: "button", class: "hy-btn hy-btn--small", text: "Abmelden" });
        out.addEventListener("click", function () {
          inlineConfirm(actions, "Abmelden? Ihr Lernfortschritt bleibt auf diesem Gerät gespeichert.", "Ja, abmelden", function () {
            forgetInvite();
            try { loc.reload(); } catch (e) { /* ignore */ }
          }, function () { idle(); focusEl(actions.querySelector("button")); });
        });
        actions.appendChild(out);
      };
      idle();
      return;
    }

    var panelId = nextId("admin");
    var toggle = h("button", { type: "button", class: "hy-btn hy-btn--small", "aria-expanded": "false", "aria-controls": panelId, text: "Einladungen verwalten" });
    actions.appendChild(toggle);
    var panel = h("section", { class: "hy-admin", id: panelId, hidden: true, "aria-labelledby": panelId + "-h" });
    panel.hidden = true;
    ACCOUNT.appendChild(panel);
    var built = null;
    toggle.addEventListener("click", function () {
      var open = panel.hidden;
      panel.hidden = !open;
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) {
        if (!built) built = buildAdmin(panel, panelId);
        built.load();
        focusEl(built.heading);
      }
    });
  }

  function buildAdmin(panel, panelId) {
    var heading = h("h2", { class: "hy-admin__title", id: panelId + "-h", tabindex: "-1", text: "Einladungen" });
    var status = h("p", { class: "hy-gate__status", role: "status", "aria-live": "polite" });
    var session = h("div", { class: "hy-admin__session", hidden: true });
    session.hidden = true;

    /* new invite */
    var nameId = nextId("name");
    var name = h("input", { type: "text", id: nameId, class: "hy-input", maxlength: "60", autocomplete: "off", spellcheck: "false" });
    var create = h("button", { type: "submit", class: "hy-btn hy-btn--primary", text: "Einladung erstellen" });
    var form = h("form", { class: "hy-admin__form", novalidate: true }, [
      h("label", { class: "hy-label", for: nameId, text: "Name der eingeladenen Person" }),
      h("div", { class: "hy-gate__row" }, [name, create])
    ]);

    /* link output (after creating or "Link kopieren" in the list) */
    var linkId = nextId("link");
    var linkField = h("input", { type: "text", id: linkId, class: "hy-input hy-admin__link", readonly: true, spellcheck: "false" });
    var linkCaption = h("p", { class: "hy-admin__caption" });
    var copyBtn = h("button", { type: "button", class: "hy-btn", text: "Link kopieren" });
    var linkBox = h("div", { class: "hy-admin__linkbox", hidden: true }, [
      linkCaption,
      h("label", { class: "hy-label", for: linkId, text: "Einladungslink" }),
      h("div", { class: "hy-gate__row" }, [linkField, copyBtn])
    ]);
    linkBox.hidden = true;
    copyBtn.addEventListener("click", function () { copyText(linkField.value, linkField, status); });

    var listHead = h("div", { class: "hy-admin__listhead" }, [
      h("h3", { class: "hy-admin__sub", text: "Alle Einladungen" })
    ]);
    var refresh = h("button", { type: "button", class: "hy-btn hy-btn--ghost hy-btn--small", text: "Aktualisieren" });
    listHead.appendChild(refresh);
    var list = h("ul", { class: "hy-admin__list" });

    panel.appendChild(heading);
    panel.appendChild(session);
    panel.appendChild(h("h3", { class: "hy-admin__sub", text: "Neue Einladung" }));
    panel.appendChild(form);
    panel.appendChild(linkBox);
    panel.appendChild(status);
    panel.appendChild(listHead);
    panel.appendChild(list);

    function token() { return lsGet(K_TOKEN) || ""; }

    function expired() {
      clear(session);
      session.appendChild(h("p", { class: "hy-gate__status is-bad", role: "alert", text: "Sitzung abgelaufen, bitte neu anmelden." }));
      session.appendChild(ownerLoginLink("Als Betreiber neu anmelden"));
      session.hidden = false;
      setStatus(status, "", null);
    }
    /* common handling; returns true when the caller should continue with r.data */
    function check(r, what) {
      if (r.status === 401) { expired(); return false; }
      session.hidden = true;
      if (r.status === 0) { setStatus(status, "Keine Verbindung zum Server. Bitte später erneut versuchen.", "warn"); return false; }
      if (r.status < 200 || r.status >= 300) {
        var msg = r.data && typeof r.data.error === "string" ? " (" + r.data.error + ")" : "";
        setStatus(status, what + " hat nicht geklappt – Fehler " + r.status + msg + ".", "bad");
        return false;
      }
      return true;
    }

    function showLink(inv, caption) {
      linkCaption.textContent = caption;
      linkField.value = inviteLink(PAGE_URL, inv.code);
      linkBox.hidden = false;
    }

    var loading = false;
    function load() {
      if (loading) return Promise.resolve();
      loading = true;
      if (!list.firstChild) list.appendChild(h("li", { class: "hy-admin__empty", text: "Einladungen werden geladen …" }));
      return request("GET", invitePath(), token()).then(function (r) {
        loading = false;
        if (!check(r, "Laden")) return;
        renderList(r.data && Array.isArray(r.data.invites) ? r.data.invites : []);
      });
    }
    refresh.addEventListener("click", function () { load(); });

    function renderList(invites) {
      clear(list);
      if (!invites.length) { list.appendChild(h("li", { class: "hy-admin__empty", text: "Noch keine Einladungen." })); return; }
      invites.forEach(function (inv) { list.appendChild(row(inv)); });
    }

    function row(inv) {
      var active = !inv.revoked;
      var date = formatDate(inv.created);
      var acts = h("div", { class: "hy-admin__acts" });
      var li = h("li", { class: "hy-admin__item" + (active ? "" : " is-revoked") }, [
        h("div", { class: "hy-admin__info" }, [
          h("span", { class: "hy-admin__name", text: String(inv.name || "") }),
          h("span", { class: "hy-admin__meta" }, [
            date ? "erstellt am " + date + " · " : "",
            h("span", { class: "hy-admin__state" + (active ? " is-active" : ""), text: active ? "aktiv" : "widerrufen" })
          ])
        ]),
        acts
      ]);
      function idle() {
        clear(acts);
        if (active && isCode(inv.code)) {
          var cp = h("button", { type: "button", class: "hy-btn hy-btn--small", text: "Link kopieren", "aria-label": "Link für " + inv.name + " kopieren" });
          cp.addEventListener("click", function () {
            showLink(inv, "Link für „" + inv.name + "“:");
            copyText(inviteLink(PAGE_URL, inv.code), linkField, status);
          });
          acts.appendChild(cp);
        }
        var label = active ? "Widerrufen" : "Löschen";
        var del = h("button", { type: "button", class: "hy-btn hy-btn--small hy-btn--danger", text: label, "aria-label": label + ": " + inv.name });
        del.addEventListener("click", function () {
          var q = active
            ? "Einladung für „" + inv.name + "“ widerrufen? Der Link funktioniert dann nicht mehr."
            : "Einladung für „" + inv.name + "“ endgültig löschen?";
          inlineConfirm(acts, q, active ? "Ja, widerrufen" : "Ja, löschen", function () {
            Array.prototype.forEach.call(acts.querySelectorAll("button"), function (b) { b.disabled = true; });
            request("DELETE", invitePath(inv.id), token()).then(function (r) {
              if (r.status === 404) { setStatus(status, "Diese Einladung gibt es nicht mehr.", "info"); load(); return; }
              if (!check(r, active ? "Widerrufen" : "Löschen")) { idle(); return; }
              setStatus(status, r.data && r.data.state === "deleted" ? "Einladung für „" + inv.name + "“ gelöscht." : "Einladung für „" + inv.name + "“ widerrufen.", "ok");
              load();
            });
          }, function () { idle(); focusEl(acts.querySelector("button")); });
        });
        acts.appendChild(del);
      }
      idle();
      return li;
    }

    var creating = false;
    form.addEventListener("submit", function (e) {
      if (e && e.preventDefault) e.preventDefault();
      if (creating) return;
      var n = cleanName(name.value);
      if (!n) {
        name.setAttribute("aria-invalid", "true");
        setStatus(status, "Bitte einen Namen mit 1 bis 60 Zeichen eingeben.", "bad");
        focusEl(name);
        return;
      }
      name.removeAttribute("aria-invalid");
      creating = true;
      create.disabled = true;
      setStatus(status, "Einladung wird erstellt …", "info");
      request("POST", invitePath(), token(), { name: n }).then(function (r) {
        creating = false;
        create.disabled = false;
        if (r.status === 409) { setStatus(status, "Es gibt bereits 200 Einladungen. Bitte zuerst alte löschen.", "bad"); return; }
        if (r.status === 400) { setStatus(status, "Bitte einen Namen mit 1 bis 60 Zeichen eingeben.", "bad"); focusEl(name); return; }
        if (!check(r, "Erstellen")) return;
        var inv = r.data && r.data.invite;
        if (!inv || !isCode(inv.code)) { setStatus(status, "Erstellen hat nicht geklappt – unerwartete Antwort.", "bad"); return; }
        name.value = "";
        showLink(inv, "Einladung für „" + inv.name + "“ erstellt. Schicken Sie diesen Link an die Person:");
        setStatus(status, "Einladung für „" + inv.name + "“ erstellt.", "ok");
        focusEl(linkField);
        try { linkField.select(); } catch (e2) { /* ignore */ }
        load();
      });
    });

    return { heading: heading, load: load };
  }

  /* ---------- go ---------- */
  takeUrlCredentials();
  var ready = run(false);
  global.HANYU_GATE = { ready: ready };
})(typeof window !== "undefined" ? window : this);
