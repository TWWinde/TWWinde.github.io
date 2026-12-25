// Content script on known paper sites (top frame only). Shows a small floating button on single-paper
// pages; clicking it opens panel.html in an iframe above the button. The panel gets the paper's
// metadata from this script through extension messaging, never through window.postMessage.
(function () {
  "use strict";
  if (globalThis.__twwPapersFabLoaded) return;
  globalThis.__twwPapersFabLoaded = true; // isolated world only

  const lib = globalThis.TwwPapersLib;
  const PANEL_SRC = chrome.runtime.getURL("panel.html") + "?embed=1";

  let host = null;      // element in the page; everything else lives in its closed shadow root
  let shadow = null;
  let frame = null;     // panel iframe while open
  let dismissed = false; // "×" pressed: hidden for this page view
  let enabled = true;   // the global setting
  let lastHref = location.href;

  // ---- messages from the panel (direct tabs.sendMessage or relayed by the service worker) ----
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || sender.id !== chrome.runtime.id) return false;
    if (msg.type === "twp-extract") {
      try {
        sendResponse({ meta: globalThis.twwPapersExtract(document, location.href) });
      } catch (e) {
        sendResponse({ error: String((e && e.message) || e) });
      }
      return false;
    }
    if (msg.type === "twp-close") { closePanel(true); sendResponse(true); return false; }
    if (msg.type === "twp-resize") {
      if (frame && typeof msg.height === "number") {
        const max = Math.max(200, window.innerHeight - 90);
        frame.style.height = Math.min(max, Math.max(120, Math.ceil(msg.height))) + "px";
      }
      sendResponse(true);
      return false;
    }
    return false;
  });

  // ---- UI ----
  const CSS = `
    :host { all: initial; }
    .wrap { position: fixed; right: 18px; bottom: 18px; z-index: 2147483646;
      font: 13px/1.4 -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; }
    .fab { width: 40px; height: 40px; border-radius: 50%; border: none; cursor: pointer; padding: 0;
      background: #24527a; color: #fff; box-shadow: 0 2px 8px rgba(0,0,0,.25); opacity: .82;
      display: flex; align-items: center; justify-content: center; transition: opacity .15s, transform .15s; }
    .fab:hover, .fab:focus-visible, .wrap.open .fab { opacity: 1; transform: scale(1.05); }
    .fab:focus-visible { outline: 2px solid #f2b134; outline-offset: 2px; }
    .x { position: absolute; top: -6px; left: -6px; width: 18px; height: 18px; border-radius: 50%;
      border: none; padding: 0; cursor: pointer; background: #555; color: #fff; font-size: 12px; line-height: 18px;
      display: none; }
    .wrap:hover .x, .x:focus-visible { display: block; }
    .wrap.open .x { display: none; }
    iframe { position: absolute; right: 0; bottom: 50px; width: 360px; height: 420px; border: none;
      border-radius: 10px; background: #fff; box-shadow: 0 6px 28px rgba(0,0,0,.28); color-scheme: light; }
  `;

  function svgIcon() {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "20");
    svg.setAttribute("height", "20");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", "M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1z");
    path.setAttribute("fill", "currentColor");
    svg.appendChild(path);
    return svg;
  }

  function build() {
    host = document.createElement("div");
    // Inline !important beats any page stylesheet rule targeting the host element.
    for (const [k, v] of [["all", "initial"], ["position", "fixed"], ["right", "0"], ["bottom", "0"],
      ["width", "0"], ["height", "0"], ["z-index", "2147483646"], ["display", "block"]]) {
      host.style.setProperty(k, v, "important");
    }
    shadow = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = CSS;
    const wrap = document.createElement("div");
    wrap.className = "wrap";
    const fab = document.createElement("button");
    fab.className = "fab";
    fab.type = "button";
    fab.title = "保存到文献库";
    fab.setAttribute("aria-label", "保存到文献库");
    fab.appendChild(svgIcon());
    fab.addEventListener("click", () => (frame ? closePanel(true) : openPanel()));
    const x = document.createElement("button");
    x.className = "x";
    x.type = "button";
    x.textContent = "×";
    x.title = "在此页隐藏";
    x.setAttribute("aria-label", "在此页隐藏悬浮按钮");
    x.addEventListener("click", (e) => { e.stopPropagation(); dismissed = true; update(); });
    wrap.append(fab, x);
    shadow.append(style, wrap);
  }

  function wrapEl() { return shadow && shadow.querySelector(".wrap"); }

  function openPanel() {
    if (frame) return;
    frame = document.createElement("iframe");
    frame.src = PANEL_SRC;
    frame.title = "文献库助手";
    frame.setAttribute("allow", "");
    wrapEl().appendChild(frame);
    wrapEl().classList.add("open");
    frame.addEventListener("load", () => { try { frame.focus(); } catch (_) { /* ignore */ } });
    document.addEventListener("pointerdown", onOutside, true);
    document.addEventListener("keydown", onKey, true);
  }

  function closePanel(refocus) {
    if (!frame) return;
    frame.remove();
    frame = null;
    const w = wrapEl();
    if (w) w.classList.remove("open");
    document.removeEventListener("pointerdown", onOutside, true);
    document.removeEventListener("keydown", onKey, true);
    if (refocus && shadow) { const f = shadow.querySelector(".fab"); if (f) f.focus(); }
  }

  // Events inside the closed shadow root are retargeted to `host`; clicks inside the iframe never reach us.
  function onOutside(e) { if (e.target !== host) closePanel(false); }
  function onKey(e) { if (e.key === "Escape") closePanel(true); }

  function update() {
    const show = enabled && !dismissed && lib.isSinglePaperPage(location.href);
    if (show) {
      if (!host) build();
      if (!host.isConnected) document.documentElement.appendChild(host);
    } else if (host) {
      closePanel(false);
      host.remove();
    }
  }

  // ---- settings ----
  chrome.storage.local.get("prefs").then((r) => {
    enabled = !(r.prefs && r.prefs.fab === false);
    update();
  }).catch(() => update());
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.prefs) return;
    const p = changes.prefs.newValue;
    enabled = !(p && p.fab === false);
    update();
  });

  // Single-page apps (OpenReview, Hugging Face, alphaXiv) change the URL without reloading.
  setInterval(() => {
    if (location.href === lastHref) return;
    lastHref = location.href;
    closePanel(false);
    update();
  }, 1000);
})();
