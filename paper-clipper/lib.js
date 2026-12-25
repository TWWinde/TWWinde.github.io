// Pure helpers shared by the content scripts and the panel. No DOM, no chrome.* here, so the
// same file runs under `node --test` (module.exports) and in the browser (globalThis.TwwPapersLib).
(function (root) {
  "use strict";

  const API_ORIGINS = Object.freeze([
    "https://twwinde-notebook.twwinde-notebook.workers.dev",
    "http://localhost:8788",
  ]);
  const SITE_ORIGINS = Object.freeze(["https://twwinde.github.io", "http://localhost:4001"]);
  const DEFAULT_SITE = "https://twwinde.github.io/papers/";

  const B64URL = /^[A-Za-z0-9_-]+$/;

  // Token must look like "<base64url>.<base64url>" (payload.signature).
  function looksLikeToken(token) {
    if (typeof token !== "string" || token.length < 3 || token.length > 4096) return false;
    const parts = token.split(".");
    return parts.length === 2 && B64URL.test(parts[0]) && B64URL.test(parts[1]);
  }

  // Validate a "connect" message from the library page. Origin/source checks on the
  // MessageEvent itself are done by the caller (they need the live event).
  // Returns { ok: true, value: { api, site, token, exp } } or { ok: false, reason }.
  function validateConnect(msg, pageOrigin, nowSec) {
    if (!msg || typeof msg !== "object") return { ok: false, reason: "bad message" };
    if (msg.source !== "twwinde-papers-page" || msg.type !== "connect") return { ok: false, reason: "bad message" };
    if (typeof msg.api !== "string" || !API_ORIGINS.includes(msg.api)) return { ok: false, reason: "api not allowed" };
    if (!looksLikeToken(msg.token)) return { ok: false, reason: "bad token" };
    const exp = msg.exp;
    if (typeof exp !== "number" || !Number.isFinite(exp) || !Number.isInteger(exp) || exp <= nowSec) {
      return { ok: false, reason: "bad exp" };
    }
    // The site is where the page itself lives; never trust a foreign origin here.
    let site = pageOrigin + "/papers/";
    if (typeof msg.site === "string") {
      try {
        const u = new URL(msg.site);
        if (u.origin === pageOrigin && u.pathname.startsWith("/papers/")) site = u.origin + u.pathname;
      } catch (_) { /* keep default */ }
    }
    return { ok: true, value: { api: msg.api, site, token: msg.token, exp } };
  }

  // Stored connection is usable only if complete and not expired.
  function connectionUsable(conn, nowSec) {
    return !!(conn && typeof conn === "object" && API_ORIGINS.includes(conn.api) &&
      looksLikeToken(conn.token) && typeof conn.exp === "number" && conn.exp > nowSec);
  }

  function parseUrl(url) {
    try { return new URL(url); } catch (_) { return null; }
  }

  // Can the server store this URL at all? (contract: http/https, <= 2000 chars)
  // Returns { ok: true } or { ok: false, reason } with a Chinese explanation.
  function savableUrl(url) {
    const u = parseUrl(url);
    if (!u) return { ok: false, reason: "无法识别当前页面的地址。" };
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      return { ok: false, reason: "这是浏览器内部页面,不是论文页面,无法保存。" };
    }
    if (url.length > 2000) return { ok: false, reason: "页面地址过长,无法保存。" };
    if (u.hostname === "newtab" || (u.hostname === "www.google.com" && u.pathname === "/_/chrome/newtab")) {
      return { ok: false, reason: "这是新标签页,不是论文页面。" };
    }
    return { ok: true };
  }

  // Decide by URL shape whether a page on a known paper site is a single paper
  // (the floating button shows only there). Unknown hosts → false.
  function isSinglePaperPage(url) {
    const u = parseUrl(url);
    if (!u || u.protocol !== "https:") return false;
    const h = u.hostname, p = u.pathname;
    switch (h) {
      case "arxiv.org":
      case "www.arxiv.org":
      case "export.arxiv.org":
        return /^\/(abs|html)\/([a-z.-]+\/\d{7}|\d{4}\.\d{4,5})(v\d+)?\/?$/i.test(p) ||
          /^\/html\/\d{4}\.\d{4,5}(v\d+)?\//.test(p);
      case "alphaxiv.org":
      case "www.alphaxiv.org":
        return /^\/(abs|overview)\/([a-z.-]+\/\d{7}|\d{4}\.\d{4,5})(v\d+)?\/?$/i.test(p);
      case "openreview.net":
        return p === "/forum" && /^[A-Za-z0-9_-]+$/.test(u.searchParams.get("id") || "");
      case "aclanthology.org":
        return /^\/(\d{4}\.[a-z0-9]+-[a-z0-9]+\.\d+|[A-Z]\d{2}-\d{4})\/?$/i.test(p);
      case "proceedings.mlr.press":
        return /^\/v\d+\/[a-z0-9_-]+\.html$/i.test(p) && !/\/index\.html$/i.test(p);
      case "openaccess.thecvf.com":
        return /\/html\/[^/]+_paper\.html$/i.test(p);
      case "proceedings.neurips.cc":
      case "papers.nips.cc":
        return /\/hash\/[0-9a-f]{32}-Abstract(-[A-Za-z_]+)?\.html$/i.test(p);
      case "huggingface.co":
        return /^\/papers\/\d{4}\.\d{4,5}\/?$/.test(p);
      case "www.semanticscholar.org":
        return /^\/paper\/([^/]+\/)?[0-9a-f]{40}\/?$/i.test(p);
      case "dl.acm.org":
        return /^\/doi\/((abs|full|fullHtml|epdf)\/)?10\.\d{4,9}\/.+/i.test(p);
      case "ieeexplore.ieee.org":
        return /^\/(abstract\/)?document\/\d+\/?$/.test(p);
      case "link.springer.com":
        return /^\/(article|chapter|paper|protocol|rwe)\/10\.\d{4,9}\/.+/i.test(p);
      case "www.nature.com":
        return /^\/articles\/[A-Za-z0-9._-]+\/?$/.test(p);
      case "www.sciencedirect.com":
        return /^\/science\/article\/(abs\/)?pii\/[A-Z0-9]+\/?$/i.test(p);
      case "www.biorxiv.org":
        return /^\/content\/10\.1101\/[0-9.]+v?\d*(\.full|\.abstract|\.article-info)?\/?$/i.test(p) ||
          /^\/content\/10\.1101\/\d{4}\.\d{2}\.\d{2}\.\d+v\d+/.test(p);
      default:
        return false;
    }
  }

  // Collapse whitespace; strip control characters.
  function cleanText(s) {
    if (s == null) return "";
    return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .replace(/\s+/g, " ").trim();
  }

  // Shorten for display with an ellipsis.
  function truncate(s, n) {
    s = cleanText(s);
    return s.length > n ? s.slice(0, Math.max(0, n - 1)) + "…" : s;
  }

  // One-line author display: up to `max` names, then "等 N 人".
  function authorLine(authors, max) {
    max = max || 3;
    if (!Array.isArray(authors) || !authors.length) return "";
    const names = authors.map(cleanText).filter(Boolean);
    if (names.length <= max) return names.join(", ");
    return names.slice(0, max).join(", ") + " 等 " + names.length + " 人";
  }

  // Validate a category name before POSTing (server rules: 1–60 chars after trim).
  function normCategoryName(name) {
    const n = cleanText(name);
    if (!n) return { ok: false, reason: "分类名不能为空。" };
    if (n.length > 60) return { ok: false, reason: "分类名最多 60 个字符。" };
    return { ok: true, value: n };
  }

  // Map an API failure to a readable Chinese message.
  // `status` is an HTTP status, 0 for a network failure.
  function errorMessage(status, error) {
    if (status === 0) return "无法连接文献库服务,请检查网络后重试。";
    if (status === 401) return "连接已失效,请打开文献库页面重新登录以连接插件。";
    if (status === 403) return "文献库服务拒绝了这个请求(来源不被允许)。";
    if (status === 404) return "文献库中找不到这条记录,可能已被删除。";
    if (status === 409) return "保存冲突:文献库正在被同时修改,请稍后重试。";
    if (status === 413) return "内容过大,无法保存。";
    if (status === 422) return "没有可用于总结的内容。";
    if (status === 429) return "请求太频繁,请稍等片刻再试。";
    if (status === 503) return "AI 总结暂不可用。";
    if (status === 400) return "请求无效" + (error ? "(" + cleanText(error).slice(0, 80) + ")" : "") + "。";
    if (status >= 500) return "文献库服务暂时出错(" + status + "),请稍后重试。";
    return "请求失败(" + status + ")。";
  }

  const STATUS_LABELS = Object.freeze({ unread: "未读", reading: "在读", done: "已读" });

  // A pending summary whose paper was last updated more than `ms` ago is treated as stalled.
  function summaryStalled(paper, nowMs, ms) {
    if (!paper || paper.sum !== "pending") return false;
    const t = Date.parse(paper.updated || "");
    return Number.isFinite(t) && nowMs - t > (ms || 90000);
  }

  const lib = {
    API_ORIGINS, SITE_ORIGINS, DEFAULT_SITE, STATUS_LABELS,
    looksLikeToken, validateConnect, connectionUsable, savableUrl, isSinglePaperPage,
    cleanText, truncate, authorLine, normCategoryName, errorMessage, summaryStalled,
  };
  if (typeof module === "object" && module.exports) module.exports = lib;
  else root.TwwPapersLib = lib;
})(typeof globalThis !== "undefined" ? globalThis : this);
