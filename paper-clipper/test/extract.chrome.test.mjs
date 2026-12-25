// Runs extract.js against trimmed copies of real paper pages in headless Chrome (throw-away profile).
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { haveChrome, serve, withProfile, dumpDom } from "./chrome-util.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const CASES = {
  "arxiv-abs.html": "https://arxiv.org/abs/2311.18828v4#comments",
  "openreview.html": "https://openreview.net/forum?id=AbCdEf1234",
  "acl.html": "https://aclanthology.org/2023.acl-long.1/",
  "cvf.html": "https://openaccess.thecvf.com/content/CVPR2022/html/Rombach_High-Resolution_Image_Synthesis_With_Latent_Diffusion_Models_CVPR_2022_paper.html",
  "pmlr.html": "https://proceedings.mlr.press/v202/kim23i.html",
  "neurips.html": "https://proceedings.neurips.cc/paper_files/paper/2020/hash/4c5bcfec8584af0d967f1ab10179ca4b-Abstract.html",
  "hf-paper.html": "https://huggingface.co/papers/2311.18828",
};

test("extract.js on real-page fixtures", { skip: !haveChrome && "Chrome not found" }, async () => {
  const { server, origin } = await serve(ROOT);
  let out;
  try {
    const url = `${origin}/test/extract-harness.html#` + encodeURIComponent(JSON.stringify(Object.entries(CASES)));
    const dom = await withProfile((p) => dumpDom(url, p));
    const m = /<pre id="out">([\s\S]*?)<\/pre>/.exec(dom);
    assert.ok(m, "harness output missing");
    out = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
  } finally {
    server.close();
  }
  if (process.env.SHOW) console.log(JSON.stringify(out, null, 2));
  for (const [k, v] of Object.entries(out)) assert.ok(!v.error, k + ": " + v.error);

  const a = out["arxiv-abs.html"];
  assert.equal(a.url, "https://arxiv.org/abs/2311.18828");
  assert.equal(a.title, "One-step Diffusion with Distribution Matching Distillation");
  assert.deepEqual(a.authors.slice(0, 2), ["Tianwei Yin", "Michaël Gharbi"]);
  assert.equal(a.authors.length, 7);
  assert.match(a.abstract, /^Diffusion models generate high-quality images/);
  assert.equal(a.year, 2023);
  assert.equal(a.venue, "arXiv");
  assert.equal(a.pdf, "https://arxiv.org/pdf/2311.18828");
  assert.equal(a.arxivId, "2311.18828");

  const o = out["openreview.html"];
  assert.equal(o.url, "https://openreview.net/forum?id=AbCdEf1234");
  assert.equal(o.title, "Illustrative Fixture: Fast Sampling with Learned Step Schedules");
  assert.deepEqual(o.authors, ["Alice Example", "Bob Sample"]);
  assert.equal(o.abstract, "We learn step schedules for diffusion samplers. The learned schedules cut the number of network evaluations in half without loss in FID.");
  assert.equal(o.year, 2024);
  assert.equal(o.venue, "The Twelfth International Conference on Learning Representations");
  assert.equal(o.pdf, "https://openreview.net/pdf?id=AbCdEf1234");

  const l = out["acl.html"];
  assert.equal(l.url, "https://aclanthology.org/2023.acl-long.1/");
  assert.match(l.title, /^One Cannot Stand for Everyone!/);
  assert.equal(l.authors.length, 8);
  assert.match(l.abstract, /^User simulators are agents designed/);
  assert.equal(l.year, 2023);
  assert.equal(l.doi, "10.18653/v1/2023.acl-long.1");
  assert.match(l.venue, /Association for Computational Linguistics/);
  assert.equal(l.pdf, "https://aclanthology.org/2023.acl-long.1.pdf");

  const c = out["cvf.html"];
  assert.equal(c.title, "High-Resolution Image Synthesis With Latent Diffusion Models");
  assert.deepEqual(c.authors, ["Robin Rombach", "Andreas Blattmann", "Dominik Lorenz", "Patrick Esser", "Björn Ommer"]);
  assert.match(c.abstract, /^By decomposing the image formation process/);
  assert.equal(c.year, 2022);
  assert.match(c.venue, /Computer Vision and Pattern Recognition/);
  assert.match(c.pdf, /^https:\/\/openaccess\.thecvf\.com\/content\/CVPR2022\/papers\/.+\.pdf$/);

  const p = out["pmlr.html"];
  assert.equal(p.url, "https://proceedings.mlr.press/v202/kim23i.html");
  assert.match(p.title, /^Refining Generative Process with Discriminator Guidance/);
  assert.equal(p.authors.length, 5);
  assert.ok(p.abstract.length > 200 && !/[<>]/.test(p.abstract), p.abstract.slice(0, 80));
  assert.equal(p.year, 2023);
  assert.equal(p.venue, "International Conference on Machine Learning");

  const n = out["neurips.html"];
  assert.equal(n.title, "Denoising Diffusion Probabilistic Models");
  assert.deepEqual(n.authors, ["Jonathan Ho", "Ajay Jain", "Pieter Abbeel"]);
  assert.match(n.abstract, /^We present high quality image synthesis results/);
  assert.equal(n.year, 2020);
  assert.equal(n.venue, "Advances in Neural Information Processing Systems");

  const hf = out["hf-paper.html"];
  assert.equal(hf.url, "https://huggingface.co/papers/2311.18828");
  assert.equal(hf.title, "One-step Diffusion with Distribution Matching Distillation");
  assert.equal(hf.arxivId, "2311.18828");
  assert.match(hf.abstract, /^Diffusion models generate high-quality images/);
  assert.doesNotMatch(hf.abstract, /Generated by|Join the discussion/);
  assert.equal(hf.year, 2023);
});
