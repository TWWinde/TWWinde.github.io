// Test/dev-only fetch interceptor for what papers.js talks to besides GitHub:
//   export.arxiv.org (Atom API), arxiv.org/html/<id> (full text), an OpenAI-compatible LLM host,
//   and one sample paper page on papers.example.org.
// Install AFTER installFakeGitHub(): everything not handled here goes to the fetch that was current
// at install time (the fake GitHub, which forwards unknown hosts to the real network).

export const SAMPLE_PAGE_URL = "https://papers.example.org/paper/structured-pruning";

export const SAMPLE_ARXIV = {
  "2311.18828": {
    title: "One-step Diffusion with Distribution Matching Distillation",
    authors: ["Tianwei Yin", "Michaël Gharbi", "Richard Zhang", "Eli Shechtman", "Frédo Durand", "William T. Freeman", "Taesung Park"],
    summary:
      "Diffusion models generate high-quality images but require dozens of forward passes. We introduce Distribution Matching Distillation (DMD), a procedure to transform a diffusion model into a one-step image generator with minimal impact on image quality. We enforce the one-step image generator match the diffusion model at distribution level, by minimizing an approximate KL divergence whose gradient can be expressed as the difference between 2 score functions. Our method achieves 2.62 FID on ImageNet 64x64 &amp; 11.49 FID on zero-shot COCO-30k.",
    published: "2023-11-30T18:59:20Z",
  },
  "hep-th/9901001": {
    title: "An old-style identifier paper",
    authors: ["A. Author"],
    summary: "Old abstract.",
    published: "1999-01-01T00:00:00Z",
  },
};

export const SAMPLE_PAGE_HTML = `<!doctype html><html><head>
<title>Ignored &lt;title&gt; | Example Proceedings</title>
<meta name="citation_title" content="Structured Pruning &amp; Recovery for Diffusion Transformers">
<meta name="citation_author" content="Tang, Wenwu">
<meta name="citation_author" content="Ada Lovelace">
<meta name="citation_author" content="Grace B. Hopper">
<meta name="citation_author" content="Alan Turing">
<meta name="citation_publication_date" content="2025/06/14">
<meta name="citation_conference_title" content="Example Conference on Efficient Models">
<meta name="citation_pdf_url" content="/paper/structured-pruning.pdf">
<meta name="citation_doi" content="10.1234/EXAMPLE.5678">
<meta property="og:title" content="OG title should lose">
<meta name="description" content="We remove whole attention heads and   channels, physically shrinking tensors.">
</head><body><h1>Structured Pruning</h1></body></html>`;

function atomFeed(id, meta) {
  if (!meta) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"><title>arXiv Query</title>
<entry><id>http://arxiv.org/api/errors#incorrect_id_format_for_${id}</id><title>Error</title>
<summary>incorrect id format for ${id}</summary></entry></feed>`;
  }
  const authors = meta.authors.map((a) => `<author><name>${a}</name></author>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
<title type="html">ArXiv Query: id_list=${id}</title>
<entry>
  <id>http://arxiv.org/abs/${id}v2</id>
  <updated>2024-10-04T00:00:00Z</updated>
  <published>${meta.published}</published>
  <title>${meta.title.replace(/ /g, "\n  ").replace(/^\n  /, "")}</title>
  <summary>  ${meta.summary}
  </summary>
  ${authors}
  <link href="http://arxiv.org/abs/${id}v2" rel="alternate" type="text/html"/>
  <link title="pdf" href="http://arxiv.org/pdf/${id}v2" rel="related" type="application/pdf"/>
</entry>
</feed>`;
}

export function sampleArxivHtml(id) {
  const para = (n) =>
    `<p class="ltx_p">Paragraph ${n} of the method: we match the output distribution of a one-step generator to the teacher with a distribution matching loss <math alttext="\\nabla_\\theta D_{KL}" display="inline"><semantics><mrow><mi>junk</mi></mrow></semantics></math> and a regression loss.</p>`;
  return `<!DOCTYPE html><html><head><title>${id}</title><style>.x{color:red}</style><script>var tracker = 1;</script></head>
<body><nav class="ltx_page_navbar">Navigation junk</nav>
<article class="ltx_document">
<h1 class="ltx_title">Full text of ${id}</h1>
<section class="ltx_section"><h2>1 Introduction</h2>
${Array.from({ length: 30 }, (_, i) => para(i + 1)).join("\n")}
<figure class="ltx_figure"><img src="x1.png" alt="fig"><figcaption>Figure 1: Overview of the pipeline.</figcaption></figure>
<figure class="ltx_table"><table><tr><td>Method</td><td>FID</td></tr><tr><td>Ours</td><td>2.62</td></tr></table></figure>
</section>
<section class="ltx_bibliography"><h2>References</h2><ul><li>BIBLIOGRAPHY-ENTRY should be cut</li></ul></section>
</article></body></html>`;
}

/* A canned but input-dependent Chinese summary built from the prompt. */
export function cannedSummary(requestBody) {
  const user = (requestBody.messages || []).find((m) => m.role === "user")?.content || "";
  const title = (user.match(/^Title: (.*)$/m) || [])[1] || "这篇论文";
  const source = /^Source: full text/m.test(user) ? "全文" : "摘要";
  const cats = [...user.matchAll(/^(c_[0-9a-f]{6}): (.+)$/gm)].map((m) => ({ id: m[1], name: m[2] }));
  const t = title.toLowerCase();
  const rules = [
    [/distill|one-step|consistency|few-step/, /蒸馏/],
    [/prun|sparsit|compress/, /剪枝|压缩/],
    [/mobile|device|phone|edge/, /端侧|移动/],
  ];
  const suggest = cats.filter((c) => rules.some(([tr, cr]) => tr.test(t) && cr.test(c.name))).map((c) => c.id).slice(0, 2);
  return {
    tldr: `(假 LLM)基于${source}:${title.slice(0, 40)} 的一句话概括。`,
    problem: `这是假 LLM 根据${source}生成的示例文字:论文《${title}》关注的研究问题。`,
    method: "示例方法描述:作者提出了一种新的 training objective,并与 teacher model 对齐。",
    results: "示例结果:文本中提到的数字才会出现在这里。",
    limitations: "",
    keywords: ["fake LLM", source === "全文" ? "full text" : "abstract", title.split(/\s+/)[0] || "paper"],
    suggest,
  };
}

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (!ms) return resolve();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(signal.reason || new DOMException("aborted", "AbortError"));
    });
  });

/**
 * options:
 *   arxiv: true          intercept export.arxiv.org and arxiv.org/html (false: real network)
 *   llmHosts: [...]       hosts answered by the fake LLM (default ["llm.fake.test"])
 *   llmDelayMs: 0         delay before each LLM answer (honours the abort signal)
 *   llmFail: false        every LLM call answers 500
 * state (returned):
 *   calls                 "METHOD host/path" of every intercepted request
 *   arxiv / arxivHtml     Map id -> metadata / Map id -> html (missing -> error entry / 404)
 *   pages                 Map url -> html
 *   llm.requests          parsed request bodies
 *   llm.queue             one-shot overrides, used first: (body) => Response | object
 *                         objects: { status, body } | { content, finish_reason }
 *   uninstall()
 */
export function installFakePapersNet(options = {}) {
  const prev = globalThis.fetch;
  const llmHosts = new Set(options.llmHosts || ["llm.fake.test"]);
  const state = {
    calls: [],
    arxiv: new Map(Object.entries(SAMPLE_ARXIV)),
    arxivHtml: new Map([["2311.18828", sampleArxivHtml("2311.18828")]]),
    pages: new Map([[SAMPLE_PAGE_URL, SAMPLE_PAGE_HTML]]),
    llm: { requests: [], queue: [], delayMs: options.llmDelayMs || 0, fail: Boolean(options.llmFail) },
    uninstall() {
      globalThis.fetch = prev;
    },
  };
  const interceptArxiv = options.arxiv !== false;

  const jsonReply = (status, body) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const chat = (content, finish_reason = "stop") =>
    jsonReply(200, {
      id: "fake",
      object: "chat.completion",
      model: "fake",
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason }],
    });

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const method = (init.method || (typeof input === "object" && input.method) || "GET").toUpperCase();
    const signal = init.signal;
    const mine =
      llmHosts.has(url.host) ||
      url.host === "papers.example.org" ||
      (interceptArxiv && (url.host === "export.arxiv.org" || (url.host === "arxiv.org" && url.pathname.startsWith("/html/"))));
    if (!mine) return prev(input, init);
    state.calls.push(`${method} ${url.host}${url.pathname}`);
    if (signal?.aborted) throw signal.reason || new DOMException("aborted", "AbortError");

    if (url.host === "export.arxiv.org" && url.pathname === "/api/query") {
      const id = url.searchParams.get("id_list") || "";
      return new Response(atomFeed(id, state.arxiv.get(id)), { status: 200, headers: { "Content-Type": "application/atom+xml" } });
    }
    if (url.host === "arxiv.org") {
      const id = url.pathname.slice("/html/".length).replace(/v\d+$/, "");
      const html = state.arxivHtml.get(id);
      if (!html) return new Response("No HTML for this paper", { status: 404, headers: { "Content-Type": "text/html" } });
      return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    if (url.host === "papers.example.org") {
      if (url.pathname === "/redirect") {
        return new Response(null, { status: 302, headers: { Location: url.searchParams.get("to") || "/" } });
      }
      const html = state.pages.get(url.origin + url.pathname);
      if (!html) return new Response("not found", { status: 404, headers: { "Content-Type": "text/html" } });
      return new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
    }
    // LLM
    if (method !== "POST" || !url.pathname.endsWith("/chat/completions")) return jsonReply(404, { error: "fake llm: unknown route" });
    const body = JSON.parse(init.body);
    state.llm.requests.push(body);
    await sleep(state.llm.delayMs, signal);
    const override = state.llm.queue.shift();
    if (override) {
      const r = typeof override === "function" ? await override(body, signal) : override;
      if (r instanceof Response) return r;
      if (r.status) return jsonReply(r.status, r.body || { error: { message: "fake error" } });
      return chat(r.content, r.finish_reason);
    }
    if (state.llm.fail) return jsonReply(500, { error: { message: "fake LLM configured to fail" } });
    return chat(JSON.stringify(cannedSummary(body)));
  };
  return state;
}
