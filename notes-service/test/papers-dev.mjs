// Local preview of the literature library ("文献库") without Jekyll or Cloudflare:
//   - Worker on http://localhost:8788 backed by an in-memory fake GitHub seeded with sample papers
//   - page on http://localhost:4001/papers/ (from _pages/papers.html, read at request time)
// LLM calls go to a fake LLM (canned Chinese summary after ~2 s); arXiv lookups use the real network.
//   PAPERS_DEV_LLM=fail  every summary fails        PAPERS_DEV_LLM=off  no AI configured
// Independent of dev-server.mjs (ports 8787/4000); does not depend on the working directory.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { installFakeGitHub, testEnv } from "./fake-github.mjs";
import { installFakePapersNet } from "./fake-papers-net.mjs";
import worker from "../worker.js";

const API_PORT = 8788;
const SITE_PORT = 4001;
const API = `http://localhost:${API_PORT}`;
const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, "../..");
const llmMode = process.env.PAPERS_DEV_LLM || "ok";

const gh = installFakeGitHub();
// After the fake GitHub: unknown hosts (and arXiv, here) still reach the real network.
installFakePapersNet({ arxiv: false, llmDelayMs: 2000, llmFail: llmMode === "fail" });

const env = {
  ...testEnv,
  ALLOWED_ORIGINS: `http://localhost:${SITE_PORT},http://127.0.0.1:${SITE_PORT}`,
  ...(llmMode === "off" ? {} : { PAPERS_LLM_API_KEY: "fake-key", PAPERS_LLM_BASE_URL: "https://llm.fake.test" }),
};

/* ---------------------------------------------------------------- seed data */

const CATS = [
  { id: "c_d15711", name: "扩散模型蒸馏" },
  { id: "c_9a0e2b", name: "结构化剪枝" },
  { id: "c_5f3c88", name: "端侧推理" },
];
const [DISTILL, PRUNE, DEVICE] = CATS.map((c) => c.id);
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

const SEED = [
  {
    arxiv: "2311.18828",
    title: "One-step Diffusion with Distribution Matching Distillation",
    authors: ["Tianwei Yin", "Michaël Gharbi", "Richard Zhang", "Eli Shechtman", "Frédo Durand", "William T. Freeman", "Taesung Park"],
    year: 2023,
    venue: "CVPR 2024",
    abstract:
      "Distills a multi-step diffusion model into a one-step image generator by matching the two models at the distribution level: an approximate KL divergence whose gradient is the difference of two score functions, plus a regression loss on precomputed noise-image pairs. Reports 2.62 FID on ImageNet 64x64 and 11.49 FID on zero-shot COCO-30k, at 20 FPS.",
    cats: [DISTILL],
    status: "done",
    star: true,
    added: ago(60 * 24 * 20),
    note: "和我们的 DMD 复现对比:fake score 的学习率很关键。",
    summary: {
      mode: "full",
      tldr: "用 distribution matching 把多步扩散模型蒸馏成 one-step 生成器,质量接近 teacher。",
      problem: "扩散模型采样需要几十次前向计算,推理慢;已有的少步蒸馏方法在一步生成时质量下降明显。",
      method: "让一步生成器的输出分布与 teacher 分布匹配:最小化近似 KL 散度,其梯度写成 real score 与 fake score 之差,fake score 由一个在线训练的扩散模型估计;再加上基于预先采样的噪声-图像对的 regression loss 稳定训练。",
      results: "ImageNet 64x64 上 FID 2.62,zero-shot COCO-30k 上 FID 11.49,生成速度 20 FPS。",
      limitations: "需要预先用 teacher 生成大量噪声-图像对,regression loss 的数据成本较高。",
      keywords: ["distribution matching", "one-step generation", "score distillation", "DMD"],
      suggest: [DISTILL],
    },
  },
  {
    arxiv: "2405.14867",
    title: "Improved Distribution Matching Distillation for Fast Image Synthesis",
    authors: ["Tianwei Yin", "Michaël Gharbi", "Taesung Park", "Richard Zhang", "Eli Shechtman", "Frédo Durand", "William T. Freeman"],
    year: 2024,
    venue: "NeurIPS 2024",
    abstract:
      "Removes the regression loss of DMD, stabilises training with a two time-scale update rule, adds a GAN loss on real data and supports multi-step sampling with backward simulation.",
    cats: [DISTILL],
    status: "reading",
    added: ago(60 * 24 * 3),
    updated: ago(10), // stuck in "pending" for 10 minutes: the page should offer the manual button
    sum: "pending",
  },
  {
    arxiv: "2202.00512",
    title: "Progressive Distillation for Fast Sampling of Diffusion Models",
    authors: ["Tim Salimans", "Jonathan Ho"],
    year: 2022,
    venue: "ICLR 2022",
    abstract:
      "Repeatedly distills a deterministic sampler into a student that needs half as many steps, starting from thousands of steps and ending at as few as 4, and introduces new parameterisations that stay stable with few steps.",
    cats: [DISTILL],
    status: "done",
    added: ago(60 * 24 * 40),
    summary: {
      mode: "abstract",
      tldr: "每轮把采样步数减半的 progressive distillation,最终只需 4 步。",
      problem: "扩散模型采样步数多、速度慢,需要在少步时仍保持生成质量。",
      method: "以确定性 sampler 为 teacher,训练 student 用一步完成 teacher 的两步,反复迭代使步数逐轮减半;并提出在少步情况下更稳定的模型参数化方式。",
      results: "采样步数可从数千步降到 4 步。",
      limitations: "",
      keywords: ["progressive distillation", "few-step sampling", "v-prediction"],
      suggest: [DISTILL],
    },
  },
  {
    arxiv: "2303.01469",
    title: "Consistency Models",
    authors: ["Yang Song", "Prafulla Dhariwal", "Mark Chen", "Ilya Sutskever"],
    year: 2023,
    venue: "ICML 2023",
    abstract:
      "Models that map any point on a probability-flow ODE trajectory directly to its origin, enabling one-step generation, trained either by distillation from a diffusion model or on their own.",
    cats: [DISTILL],
    status: "unread",
    added: ago(60 * 24 * 7),
  },
  {
    arxiv: "2311.17042",
    title: "Adversarial Diffusion Distillation",
    authors: ["Axel Sauer", "Dominik Lorenz", "Andreas Blattmann", "Robin Rombach"],
    year: 2023,
    venue: "arXiv",
    abstract:
      "Combines an adversarial loss with score distillation from a frozen teacher to sample large text-to-image models in one to four steps.",
    cats: [DISTILL],
    status: "unread",
    added: ago(60 * 24 * 2),
    sum: "failed",
    summaryError: "ai request timed out",
  },
  {
    arxiv: "2305.10924",
    title: "Structural Pruning for Diffusion Models",
    authors: ["Gongfan Fang", "Xinyin Ma", "Xinchao Wang"],
    year: 2023,
    venue: "NeurIPS 2023",
    abstract:
      "Diff-Pruning removes whole structures from pre-trained diffusion models, choosing what to prune with a Taylor expansion over the pruned timesteps, and recovers quality with a short fine-tuning.",
    cats: [PRUNE],
    status: "reading",
    added: ago(60 * 24 * 12),
    note: "剪枝的重要性只在部分 timestep 上累计,值得试试在 DiT 上。",
    summary: {
      mode: "abstract",
      tldr: "Diff-Pruning:用 Taylor 展开估计重要性,对预训练扩散模型做结构化剪枝。",
      problem: "预训练扩散模型参数量大、推理成本高,而从头训练小模型代价很大。",
      method: "在剪枝时用 Taylor expansion 估计各结构的重要性,只在信息量大的 timestep 上累计,移除整块结构,再用少量微调恢复生成质量。",
      results: "",
      limitations: "",
      keywords: ["structural pruning", "Taylor expansion", "diffusion models", "Diff-Pruning"],
      suggest: [PRUNE],
    },
  },
  {
    arxiv: "2306.00980",
    title: "SnapFusion: Text-to-Image Diffusion Model on Mobile Devices within Two Seconds",
    authors: ["Yanyu Li", "Huan Wang", "Qing Jin", "Ju Hu", "Pavlo Chemerys", "Yun Fu", "Yanzhi Wang", "Sergey Tulyakov", "Jian Ren"],
    year: 2023,
    venue: "NeurIPS 2023",
    abstract:
      "An efficient UNet found by architecture evolution, a slimmed image decoder and step distillation let a text-to-image diffusion model generate a 512x512 image on a phone in under two seconds.",
    cats: [DEVICE, DISTILL],
    status: "done",
    added: ago(60 * 24 * 30),
    summary: {
      mode: "full",
      tldr: "通过高效 UNet、精简 decoder 与步数蒸馏,在手机上 2 秒内生成 512x512 图像。",
      problem: "文生图扩散模型在移动设备上推理很慢,且需要把数据发到云端。",
      method: "分析 UNet 各模块的冗余并通过 architecture evolution 得到高效 UNet;对 image decoder 做压缩;再用 step distillation 减少去噪步数。",
      results: "在手机上生成一张 512x512 图像不到 2 秒。",
      limitations: "",
      keywords: ["on-device inference", "efficient UNet", "step distillation", "text-to-image"],
      suggest: [DEVICE, DISTILL],
    },
  },
  {
    arxiv: "2311.16567",
    title: "MobileDiffusion: Instant Text-to-Image Generation on Mobile Devices",
    authors: ["Yang Zhao", "Yanwu Xu", "Zhisheng Xiao", "Haolin Jia", "Tingbo Hou"],
    year: 2023,
    venue: "arXiv",
    abstract:
      "A text-to-image diffusion model designed for phones, combining an architecture optimised for on-device latency with distillation and adversarial fine-tuning for one-step sampling.",
    cats: [DEVICE],
    status: "unread",
    added: ago(60 * 5),
  },
  {
    arxiv: "2310.04378",
    title: "Latent Consistency Models: Synthesizing High-Resolution Images with Few-Step Inference",
    authors: ["Simian Luo", "Yiqin Tan", "Longbo Huang", "Jian Li", "Hang Zhao"],
    year: 2023,
    venue: "arXiv",
    abstract:
      "Applies consistency distillation in the latent space of a pre-trained latent diffusion model, giving high-resolution images in a few steps.",
    cats: [], // uncategorised
    status: "unread",
    added: ago(30),
  },
];

const shortAuthors = (list) => {
  const ini = (n) => {
    const p = n.split(/\s+/);
    const last = p.pop();
    return [...p.map((x) => (/^\p{Lu}/u.test(x) ? x.split("-").map((y) => [...y][0] + ".").join("-") : x)), last].join(" ");
  };
  const names = list.map(ini);
  return names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} et al.`;
};
const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
let shaN = 0;
const fakeSha = () => (0xabc000 + ++shaN).toString(16).padStart(40, "f");

const papers = [];
for (const s of SEED) {
  const key = `arxiv:${s.arxiv}`;
  const id = createHash("sha256").update(key).digest("hex").slice(0, 12);
  const summary = s.summary ? { model: "deepseek-flash", at: ago(60 * 24), ...s.summary } : null;
  const sum = s.sum || (summary ? "done" : "none");
  const item = {
    id,
    key,
    url: `https://arxiv.org/abs/${s.arxiv}`,
    pdf: `https://arxiv.org/pdf/${s.arxiv}`,
    title: s.title,
    authors: s.authors,
    year: s.year,
    venue: s.venue,
    arxivId: s.arxiv,
    doi: "",
    abstract: s.abstract,
    added: s.added,
    note: s.note || "",
    summary,
    summaryError: s.summaryError || "",
  };
  gh.files.set(`.papers/items/${id}.json`, { content: b64(JSON.stringify(item, null, 2) + "\n"), sha: fakeSha() });
  papers.push({
    id,
    key,
    url: item.url,
    title: s.title,
    authors: shortAuthors(s.authors),
    year: s.year,
    venue: s.venue,
    cats: s.cats,
    status: s.status,
    star: Boolean(s.star),
    added: s.added,
    updated: s.updated || (summary ? summary.at : s.added),
    sum,
    tldr: summary ? summary.tldr : "",
  });
}
gh.files.set(".papers/index.json", {
  content: b64(`{"v":1,"categories":${JSON.stringify(CATS)},"papers":[\n${papers.map((p) => JSON.stringify(p)).join(",\n")}\n]}\n`),
  sha: fakeSha(),
});

/* ------------------------------------------------------------------ servers */

function exitOnListenError(port) {
  return (err) => {
    console.error(err.code === "EADDRINUSE" ? `Port ${port} is already in use.` : String(err));
    process.exit(1);
  };
}

// Background work (summaries) just runs on; nothing cuts it off after 30 s like Cloudflare does.
const ctx = { waitUntil: (p) => p.catch((err) => console.error("background job failed", err)) };

http
  .createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? Buffer.concat(chunks) : undefined;
      const request = new Request(API + req.url, {
        method: req.method,
        headers: req.headers,
        body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
      });
      const r = await worker.fetch(request, env, ctx);
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.writeHead(500);
      res.end("dev worker error");
    }
  })
  .on("error", exitOnListenError(API_PORT))
  .listen(API_PORT);

// Same template substitutions as renderPage() in dev-server.mjs, with the API on port 8788.
function renderPage(file, title) {
  const full = path.join(site, "_pages", file);
  if (!fs.existsSync(full)) return null;
  const src = fs.readFileSync(full, "utf8").replace(/^---[\s\S]*?---\r?\n/, "");
  const content = src
    .replace(/\{%-?\s*include base_path\s*-?%\}/g, "")
    .replace(/\{\{\s*base_path\s*\}\}/g, "")
    .replace(/\{\{\s*site\.time[^}]*\}\}/g, String(Date.now()))
    .replace(/\{\{\s*site\.notes_api\s*\}\}/g, API);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} (dev)</title>
<link rel="stylesheet" href="https://twwinde.github.io/assets/css/main.css">
<script>try{if(localStorage.getItem("theme")==="dark")document.documentElement.setAttribute("data-theme","dark")}catch(e){}</script>
</head><body><div class="masthead"><div style="padding:22px 1.25rem;font-weight:700">Wenwu Tang（唐文武） — dev preview</div></div>
${content}</body></html>`;
}

const types = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
const assets = new Set(["/assets/js/papers.js", "/assets/css/papers.css"]);
http
  .createServer((req, res) => {
    try {
      const url = new URL(req.url, `http://localhost:${SITE_PORT}`);
      if (url.pathname === "/papers/" || url.pathname === "/papers") {
        const html = renderPage("papers.html", "文献库");
        if (html === null) return res.writeHead(404).end("page not found");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(html);
      }
      if (assets.has(url.pathname)) {
        const file = path.join(site, url.pathname);
        if (!fs.existsSync(file)) return res.writeHead(404).end("not found");
        res.writeHead(200, { "Content-Type": types[path.extname(url.pathname)], "Cache-Control": "no-store" });
        return res.end(fs.readFileSync(file));
      }
      res.writeHead(404).end("not found");
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.writeHead(500);
      res.end("dev server error");
    }
  })
  .on("error", exitOnListenError(SITE_PORT))
  .listen(SITE_PORT);

/* ------------------------------------------------------------------- tokens */

// Mint a notebook session the same way the OAuth callback would, then a papers-scoped token.
const start = await worker.fetch(new Request(`${API}/auth/login?return=${encodeURIComponent(`http://localhost:${SITE_PORT}/papers/`)}`), env);
const state = new URL(start.headers.get("Location")).searchParams.get("state");
const cb = await worker.fetch(new Request(`${API}/auth/callback?code=good&state=${state}`), env);
const sessionToken = cb.headers.get("Location").split("#nb_token=")[1];
const tokRes = await worker.fetch(new Request(`${API}/papers/token`, { method: "POST", headers: { Authorization: `Bearer ${sessionToken}` } }), env);
const papersToken = (await tokRes.json()).token;

console.log(`Papers API: ${API}  (fake GitHub, ${papers.length} sample papers; LLM: ${llmMode === "off" ? "not configured" : llmMode === "fail" ? "fake, always fails" : "fake, ~2 s"}; arXiv: real network)`);
console.log(`Open:       http://localhost:${SITE_PORT}/papers/#nb_token=${sessionToken}`);
console.log(`curl:       curl -s -H "Authorization: Bearer ${papersToken}" ${API}/papers/library`);
