// Test double for the panel: a fake `chrome` API and a fake backend (stubbed fetch).
// Loaded before lib.js/panel.js by the test server (see panel.chrome.test.mjs); never shipped in the
// extension's runtime path. Scenario comes from ?state=…; calls are recorded into #calls as JSON.
(function () {
  "use strict";
  const params = new URLSearchParams(location.search);
  const STATE = params.get("state") || "new";
  const NOW = Math.floor(Date.now() / 1000);
  const API = "https://twwinde-notebook.twwinde-notebook.workers.dev";
  const calls = [];
  const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();

  const META = {
    url: "https://arxiv.org/abs/2311.18828",
    title: "One-step Diffusion with Distribution Matching Distillation",
    authors: ["Tianwei Yin", "Michaël Gharbi", "Richard Zhang", "Eli Shechtman", "Fredo Durand", "William T. Freeman", "Taesung Park"],
    abstract: "Diffusion models generate high-quality images but require dozens of forward passes.",
    year: 2023, venue: "arXiv", pdf: "https://arxiv.org/pdf/2311.18828", doi: "", arxivId: "2311.18828",
  };
  const CATS = [
    { id: "c_1a2b3c", name: "扩散模型蒸馏" }, { id: "c_2b3c4d", name: "模型压缩" },
    { id: "c_3c4d5e", name: "视频生成" }, { id: "c_4d5e6f", name: "<img src=x onerror=alert(1)>" },
  ];
  const paper = (over) => Object.assign({
    id: "9f2c41d07ab3", key: "arxiv:2311.18828", url: META.url, title: META.title,
    authors: "T. Yin, M. Gharbi, R. Zhang et al.", year: 2023, venue: "arXiv", cats: [], status: "unread",
    star: false, added: iso(1000), updated: iso(1000), sum: "none", tldr: "",
  }, over);

  const storage = {
    conn: STATE === "notconnected" ? undefined
      : STATE === "expired" ? { api: API, site: "https://twwinde.github.io/papers/", token: "aGVsbG8.d29ybGQ", exp: NOW - 10 }
      : { api: API, site: "https://twwinde.github.io/papers/", token: "aGVsbG8.d29ybGQ", exp: NOW + 86400 },
    prefs: { summarize: true, fab: true },
  };

  const tab = STATE === "unsavable" ? { id: 7, url: "chrome://newtab/", title: "新标签页" }
    : STATE === "pdf" ? { id: 7, url: "https://arxiv.org/pdf/2311.18828", title: "2311.18828v4.pdf" }
    : { id: 7, url: "https://arxiv.org/abs/2311.18828", title: "[2311.18828] One-step Diffusion" };

  globalThis.chrome = {
    runtime: {
      getURL: (p) => location.origin + "/" + p,
      getManifest: () => ({ version: "0.1.0" }),
      sendMessage: async (m) => {
        calls.push({ runtime: m });
        return m.type === "twp-relay" && m.payload.type === "twp-extract" ? { meta: structuredClone(META) } : true;
      },
    },
    storage: {
      local: {
        get: async (keys) => { const r = {}; for (const k of [].concat(keys)) if (storage[k] !== undefined) r[k] = structuredClone(storage[k]); return r; },
        set: async (obj) => { calls.push({ storageSet: obj }); Object.assign(storage, structuredClone(obj)); },
        remove: async (k) => { calls.push({ storageRemove: k }); delete storage[k]; },
      },
      onChanged: { addListener() {} },
    },
    tabs: {
      query: async () => [tab],
      getCurrent: async () => undefined,
      create: async (o) => { calls.push({ tabsCreate: o }); },
      sendMessage: async (id, m) => { calls.push({ tabsSendMessage: m }); return m.type === "twp-extract" ? { meta: META } : true; },
    },
    scripting: {
      executeScript: async (o) => {
        calls.push({ executeScript: o.files || "func" });
        if (STATE === "pdf") throw new Error("Cannot access contents of the page");
        return o.files ? [{ result: undefined }] : [{ result: structuredClone(META) }];
      },
    },
  };
  window.close = () => calls.push({ windowClose: true });

  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  let polls = 0;
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method || "GET";
    const rec = { method, path: u.pathname + u.search, auth: init.headers && init.headers.Authorization };
    if (init.body) rec.body = JSON.parse(init.body);
    calls.push({ fetch: rec });
    const route = method + " " + u.pathname;
    if (STATE === "offline") throw new TypeError("Failed to fetch");
    if (STATE === "error500" && route === "GET /papers/lookup") return json(502, { error: "github failed" });
    if (STATE === "unauthorized") return json(401, { error: "unauthorized" });
    if (route === "GET /papers/lookup") {
      if (STATE === "already") return json(200, { paper: paper({ cats: ["c_1a2b3c", "c_3c4d5e"], status: "reading", sum: "done", tldr: "提出分布匹配蒸馏(DMD),把多步扩散模型蒸馏成一步生成器,ImageNet 64 上 FID 2.62。" }), categories: CATS, ai: true });
      return json(200, { paper: null, categories: CATS, ai: STATE !== "noai" });
    }
    if (route === "POST /papers/items") {
      if (STATE === "saving") return new Promise(() => {}); // never answers: shows the in-flight state
      if (STATE === "conflict") return json(409, { error: "could not save" });
      if (STATE === "ratelimit") return json(429, { error: "too many requests" });
      const b = rec.body;
      return json(201, { created: true, paper: paper({ cats: b.cats, status: b.status, sum: b.summarize ? "pending" : "none", updated: iso(0) }) });
    }
    if (route.startsWith("GET /papers/items/")) {
      polls++;
      const done = STATE === "tldr" && polls >= 2;
      const failed = STATE === "sumfailed" && polls >= 1;
      const p = paper({ cats: ["c_2b3c4d"], sum: done ? "done" : failed ? "failed" : "pending", updated: iso(0),
        tldr: done ? "把多步扩散模型蒸馏成一步图像生成器,质量接近原模型且快几个数量级。" : "" });
      return json(200, { paper: p, item: { id: p.id, summary: null } });
    }
    if (route.startsWith("PUT /papers/items/")) return json(200, { paper: paper(rec.body), item: {} });
    if (route === "POST /papers/categories") {
      const c = { id: "c_new001", name: rec.body.name };
      return json(201, { category: c, categories: CATS.concat([c]) });
    }
    return json(404, { error: "not found" });
  };

  // Scripted user actions for some scenarios.
  const later = (ms, fn) => setTimeout(fn, ms);
  const $ = (s) => document.querySelector(s);
  window.addEventListener("load", () => {
    if (["saving", "pending", "tldr", "sumfailed", "conflict", "ratelimit"].includes(STATE)) {
      later(300, () => {
        const chip = [...document.querySelectorAll(".chip")][1];
        if (chip) chip.click();
        const btn = $("button.primary");
        btn.click();
        btn.click(); // double click must not create a duplicate request
      });
    }
    if (STATE === "newcat") {
      later(300, () => {
        const inp = $(".newcat input");
        inp.value = "  扩散  加速 ";
        inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
    }
  });

  // Expose recorded calls for the test (hidden from the screenshot).
  setInterval(() => {
    let el = document.getElementById("calls");
    if (!el) {
      el = document.createElement("script");
      el.type = "application/json";
      el.id = "calls";
      document.body.appendChild(el);
    }
    el.textContent = JSON.stringify(calls);
  }, 100);
})();
