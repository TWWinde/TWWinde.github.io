// Paper metadata extractor. Defines exactly one name, `twwPapersExtract(doc, href)`, on the global
// object of the world it runs in (a content script's isolated world, never the page's own world).
// Safe to load many times: it is a declared content script on known paper sites and is also injected
// with chrome.scripting.executeScript from the popup. It only reads the document; it never changes it.
(function (root) {
  "use strict";
  if (typeof root.twwPapersExtract === "function") return;

  const LIMITS = { title: 500, abstract: 12000, authors: 100, author: 120, url: 2000 };

  function clean(s) {
    if (s == null) return "";
    return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
      .replace(/\s+/g, " ").trim();
  }
  function clip(s, n) { s = clean(s); return s.length > n ? s.slice(0, n) : s; }

  // Strip a leading "Abstract:" / "Abstract." label.
  function stripAbstractLabel(s) {
    return clean(s).replace(/^abstract\s*[:.\-\u2014\u2013]\s*/i, "");
  }

  // "Yin, Tianwei" → "Tianwei Yin"; leaves "Tianwei Yin" and multi-comma strings alone.
  function normAuthor(s) {
    s = clean(s);
    const parts = s.split(",");
    if (parts.length === 2 && parts[0].trim() && parts[1].trim() && !/\b(jr|sr|ii|iii|iv)\.?$/i.test(parts[1].trim())) {
      return clean(parts[1] + " " + parts[0]);
    }
    return s;
  }

  function uniqAuthors(list) {
    const seen = new Set(), out = [];
    for (const a of list) {
      const n = clip(normAuthor(a), LIMITS.author);
      if (!n || seen.has(n.toLowerCase())) continue;
      seen.add(n.toLowerCase());
      out.push(n);
      if (out.length >= LIMITS.authors) break;
    }
    return out;
  }

  function yearOf(s) {
    const m = /\b(1[89]\d\d|20\d\d|21\d\d)\b/.exec(String(s || ""));
    return m ? Number(m[1]) : null;
  }

  function normDoi(s) {
    s = clean(s).replace(/^(doi:\s*|https?:\/\/(dx\.)?doi\.org\/)/i, "");
    return /^10\.\d{4,9}\/\S+$/.test(s) ? s : "";
  }

  const ARXIV_ID = /([a-z-]+(?:\.[A-Z]{2})?\/\d{7}|\d{4}\.\d{4,5})(v\d+)?/i;
  function normArxivId(s) {
    s = clean(s).replace(/^arxiv:\s*/i, "");
    const m = new RegExp("^" + ARXIV_ID.source + "$", "i").exec(s);
    return m ? m[1] : "";
  }

  // Visible-ish text of an element, without scripts, styles, buttons, and rendered-math duplicates.
  // TeX sources (MathJax 2 <script type="math/tex">) are kept as $…$.
  const SKIP_TAGS = new Set(["STYLE", "NOSCRIPT", "BUTTON", "SVG", "MJX-CONTAINER", "MJX-ASSISTIVE-MML", "TEMPLATE", "SELECT", "MATH"]);
  function textOf(el) {
    if (!el) return "";
    let out = "";
    (function walk(node) {
      for (let c = node.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) { out += c.nodeValue; continue; }
        if (c.nodeType !== 1) continue;
        const tag = c.tagName.toUpperCase();
        if (tag === "SCRIPT") {
          if (/^math\/tex/i.test(c.getAttribute("type") || "")) out += " $" + c.textContent + "$ ";
          continue;
        }
        if (SKIP_TAGS.has(tag)) continue;
        const cls = typeof c.className === "string" ? c.className : "";
        if (/\b(MathJax|MathJax_Preview|MathJax_Display|MJX_Assistive_MathML|katex-html)\b/.test(cls)) {
          // KaTeX keeps a MathML copy with the TeX annotation; MathJax 2 keeps the script.
          continue;
        }
        if (tag === "BR" || tag === "P" || tag === "DIV" || tag === "LI") out += " ";
        walk(c);
        if (tag === "P" || tag === "DIV" || tag === "LI") out += " ";
      }
    })(el);
    return clean(out);
  }

  // All <meta> values keyed by lower-cased name/property.
  function readMeta(doc) {
    const map = new Map();
    for (const m of doc.querySelectorAll("meta[content]")) {
      const k = (m.getAttribute("name") || m.getAttribute("property") || "").trim().toLowerCase();
      if (!k) continue;
      const v = m.getAttribute("content");
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(v);
    }
    return {
      first(...keys) {
        for (const k of keys) {
          for (const v of map.get(k) || []) if (clean(v)) return clean(v);
        }
        return "";
      },
      all(...keys) {
        for (const k of keys) {
          const vs = (map.get(k) || []).map(clean).filter(Boolean);
          if (vs.length) return vs;
        }
        return [];
      },
    };
  }

  // JSON-LD ScholarlyArticle, if any.
  function readJsonLd(doc) {
    const want = /^(ScholarlyArticle|MedicalScholarlyArticle)$/;
    const found = [];
    function visit(node, depth) {
      if (!node || typeof node !== "object" || depth > 6 || found.length) return;
      if (Array.isArray(node)) { node.forEach((n) => visit(n, depth + 1)); return; }
      const t = node["@type"];
      const types = Array.isArray(t) ? t : [t];
      if (types.some((x) => typeof x === "string" && want.test(x))) { found.push(node); return; }
      if (node["@graph"]) visit(node["@graph"], depth + 1);
      if (node.mainEntity) visit(node.mainEntity, depth + 1);
    }
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try { visit(JSON.parse(s.textContent), 0); } catch (_) { /* ignore bad JSON */ }
      if (found.length) break;
    }
    const a = found[0];
    if (!a) return null;
    const str = (v) => (typeof v === "string" ? clean(v) : (v && typeof v === "object" && typeof v.name === "string") ? clean(v.name) : "");
    const authors = [].concat(a.author || a.creator || []).map(str).filter(Boolean);
    let doi = "";
    for (const v of [].concat(a.identifier || [], a.sameAs || [], a["@id"] || [])) {
      const s = typeof v === "string" ? v : (v && (v.value || v["@id"])) || "";
      doi = normDoi(s) || normDoi(String(s).replace(/^.*?(10\.\d{4,9}\/)/, "$1"));
      if (doi) break;
    }
    const part = a.isPartOf || a.publication || null;
    return {
      title: str(a.headline) || str(a.name),
      authors,
      abstract: str(a.abstract) || str(a.description),
      date: str(a.datePublished) || str(a.dateCreated),
      venue: Array.isArray(part) ? str(part[0]) : str(part),
      doi,
    };
  }

  // Text after a heading whose text is exactly "Abstract" (h2–h6, strong, b, dt).
  function abstractAfterHeading(doc, scope) {
    const heads = (scope || doc).querySelectorAll("h1,h2,h3,h4,h5,h6,strong,b,dt,span.title");
    for (const h of heads) {
      if (!/^\s*abstract\s*:?\s*$/i.test(h.textContent || "")) continue;
      let n = h.nextElementSibling;
      let guard = 0;
      while (n && guard++ < 4) {
        const t = textOf(n);
        if (t.length > 40) return t;
        n = n.nextElementSibling;
      }
      // Heading wrapped in its own container: try the parent's next sibling.
      const p = h.parentElement && h.parentElement.nextElementSibling;
      if (p && textOf(p).length > 40) return textOf(p);
    }
    return "";
  }

  function qText(doc, sel) {
    const el = doc.querySelector(sel);
    return el ? textOf(el) : "";
  }

  // Site-specific fallbacks. Each returns a partial record; only empty fields get filled from it,
  // except `override` fields which replace generic values known to be poor on that site.
  function siteSpecific(doc, u) {
    const h = u.hostname.replace(/^www\./, "");
    const p = u.pathname;
    const r = { override: {} };

    if (h === "arxiv.org" || h === "export.arxiv.org") {
      const m = /^\/(?:abs|pdf|html)\/(.+)$/.exec(p);
      const idm = m && new RegExp("^" + ARXIV_ID.source, "i").exec(m[1]);
      if (idm) r.arxivId = idm[1];
      const bq = doc.querySelector("blockquote.abstract");
      if (bq) {
        const c = bq.cloneNode(true);
        const d = c.querySelector(".descriptor");
        if (d) d.remove();
        r.abstract = stripAbstractLabel(textOf(c));
      }
      const t = doc.querySelector("h1.title");
      if (t) {
        const c = t.cloneNode(true);
        const d = c.querySelector(".descriptor");
        if (d) d.remove();
        r.title = textOf(c);
      }
      if (!r.abstract) {
        const ab = doc.querySelector(".ltx_abstract");
        if (ab) {
          const c = ab.cloneNode(true);
          const hh = c.querySelector(".ltx_title_abstract, h6");
          if (hh) hh.remove();
          r.abstract = stripAbstractLabel(textOf(c));
        }
      }
      if (!r.title) r.title = qText(doc, ".ltx_title_document");
      const dl = qText(doc, ".dateline");
      const dm = /Submitted on \d{1,2} \w+ (\d{4})/.exec(dl);
      if (dm) r.year = Number(dm[1]);
      r.venue = "arXiv";
      if (r.arxivId) r.pdf = "https://arxiv.org/pdf/" + r.arxivId;
    } else if (h === "alphaxiv.org") {
      const m = /^\/(abs|overview)\/(.+?)\/?$/.exec(p);
      if (m) r.arxivId = normArxivId(m[2]);
      r.venue = "arXiv";
    } else if (h === "huggingface.co") {
      const m = /^\/papers\/(\d{4}\.\d{4,5})/.exec(p);
      if (m) r.arxivId = m[1];
      const h1 = doc.querySelector("h1");
      if (h1) r.override.title = textOf(h1);
      for (const h2 of doc.querySelectorAll("h2")) {
        if (!/^\s*abstract\s*$/i.test(h2.textContent || "")) continue;
        const box = h2.parentElement;
        // The AI-generated one-liner sits in a highlighted block; the real abstract is the last <p>.
        const ps = box ? [...box.querySelectorAll("p")].filter((x) => !x.closest("[class*='border-blue']")) : [];
        const last = ps[ps.length - 1];
        if (last) r.override.abstract = textOf(last);
        break;
      }
      const pub = /Published on (\w+ \d{1,2}, \d{4}|\d{1,2} \w+ \d{4})/.exec(doc.body ? doc.body.textContent : "");
      if (pub) r.year = yearOf(pub[1]);
      r.venue = "arXiv";
    } else if (h === "openreview.net") {
      const id = u.searchParams.get("id");
      r.title = qText(doc, ".forum-title h2, h2.citation_title, .note_content_title");
      r.authors = [...doc.querySelectorAll(".forum-authors a, .signatures a")].map((a) => textOf(a)).filter(Boolean);
      for (const f of doc.querySelectorAll(".note-content-field, .note_content_field")) {
        if (!/^\s*abstract\s*:?\s*$/i.test(f.textContent || "")) continue;
        const v = f.nextElementSibling || (f.parentElement && f.parentElement.querySelector(".note-content-value, .note_content_value"));
        if (v) { r.abstract = textOf(v); break; }
      }
      if (id && /^[A-Za-z0-9_-]+$/.test(id)) r.pdf = "https://openreview.net/pdf?id=" + id;
    } else if (h === "aclanthology.org") {
      const ab = doc.querySelector(".acl-abstract");
      if (ab) {
        const c = ab.cloneNode(true);
        const t = c.querySelector(".card-title");
        if (t) t.remove();
        r.abstract = stripAbstractLabel(textOf(c));
      }
      r.title = qText(doc, "h2#title");
    } else if (h === "openaccess.thecvf.com") {
      r.title = qText(doc, "#papertitle");
      r.abstract = qText(doc, "#abstract");
      const au = qText(doc, "#authors b i, #authors i");
      if (au) r.authors = au.split(",").map(clean).filter(Boolean);
    } else if (h === "proceedings.mlr.press") {
      r.abstract = qText(doc, "#abstract");
      r.title = qText(doc, "h1");
    } else if (h === "proceedings.neurips.cc" || h === "papers.nips.cc") {
      r.abstract = qText(doc, ".paper-abstract") || abstractAfterHeading(doc);
      r.venue = "NeurIPS";
    } else if (h === "semanticscholar.org") {
      r.title = qText(doc, '[data-test-id="paper-detail-title"]');
      const ab = qText(doc, '[data-test-id="abstract-text"]');
      if (ab) r.abstract = stripAbstractLabel(ab.replace(/\s*(Expand|Collapse)\s*$/i, ""));
    } else if (h === "biorxiv.org") {
      r.venue = "bioRxiv";
      r.abstract = qText(doc, "#abstract-1 p, .abstract p");
    } else if (h === "nature.com") {
      r.abstract = qText(doc, "#Abs1-content, [id^='Abs'] .c-article-section__content");
    } else if (h === "sciencedirect.com") {
      r.title = qText(doc, "h1 .title-text, .title-text");
      r.abstract = stripAbstractLabel(qText(doc, ".abstract.author, #abstracts .abstract"));
    } else if (h === "link.springer.com") {
      r.abstract = stripAbstractLabel(qText(doc, "#Abs1-content, section[data-title='Abstract'] .c-article-section__content"));
    } else if (h === "dl.acm.org") {
      r.abstract = stripAbstractLabel(qText(doc, "section#abstract div[role='paragraph'], .abstractSection, #abstract"));
    } else if (h === "ieeexplore.ieee.org") {
      r.abstract = stripAbstractLabel(qText(doc, ".abstract-text div, .abstract-text"));
    }
    return r;
  }

  function sameSite(a, b) {
    const strip = (h) => h.replace(/^www\./, "");
    return strip(a) === strip(b);
  }

  function canonicalUrl(doc, u) {
    const noFrag = new URL(u.href);
    noFrag.hash = "";
    const link = doc.querySelector('link[rel~="canonical"][href]');
    if (link) {
      try {
        const c = new URL(link.getAttribute("href"), noFrag.href);
        if ((c.protocol === "https:" || c.protocol === "http:") && sameSite(c.hostname, u.hostname)) {
          c.hash = "";
          if (c.href.length <= LIMITS.url) return c.href;
        }
      } catch (_) { /* ignore */ }
    }
    return noFrag.href;
  }

  function absUrl(s, base) {
    if (!s) return "";
    try {
      const x = new URL(s, base);
      return (x.protocol === "https:" || x.protocol === "http:") && x.href.length <= LIMITS.url ? x.href : "";
    } catch (_) { return ""; }
  }

  // Titles that are clearly page chrome rather than a paper title.
  function stripTitleNoise(t) {
    return clean(t).replace(/^Paper page\s*-\s*/i, "").replace(/\s*\|\s*OpenReview\s*$/i, "")
      .replace(/^\[[\w./-]+\]\s+/, "");
  }

  function twwPapersExtract(doc, href) {
    doc = doc || root.document;
    href = href || (doc.location && doc.location.href) || "";
    const u = new URL(href);
    const meta = readMeta(doc);
    const ld = readJsonLd(doc);
    const site = siteSpecific(doc, u);
    const pick = (...vals) => { for (const v of vals) if (v) return v; return ""; };

    const genericAbstract = pick(
      meta.first("citation_abstract", "dc.description.abstract", "dcterms.abstract"),
      ld && ld.abstract);
    const descAbstract = pick(meta.first("dc.description", "dcterms.description", "og:description", "description"));

    let title = pick(
      site.override.title,
      meta.first("citation_title", "dc.title", "dcterms.title"),
      ld && ld.title,
      site.title,
      stripTitleNoise(meta.first("og:title", "twitter:title")),
      stripTitleNoise(doc.title));

    let authors = meta.all("citation_author");
    if (!authors.length) authors = meta.all("dc.creator", "dcterms.creator", "dc.contributor");
    if (!authors.length && ld) authors = ld.authors;
    if (!authors.length && site.authors) authors = site.authors;

    let abstract = pick(site.override.abstract, genericAbstract, site.abstract);
    // Generic page descriptions are used only when they look like an abstract (long enough).
    if (!abstract && descAbstract.length >= 200 && !/<[a-z]/i.test(descAbstract)) abstract = descAbstract;
    if (!abstract) abstract = abstractAfterHeading(doc);
    abstract = stripAbstractLabel(abstract);

    const dateStr = pick(
      meta.first("citation_publication_date", "citation_date", "citation_online_date", "citation_cover_date",
        "dc.date", "dcterms.issued", "dc.date.issued", "article:published_time", "prism.publicationdate"),
      ld && ld.date);
    const year = yearOf(dateStr) || site.year || null;

    const venue = pick(
      meta.first("citation_conference_title", "citation_journal_title", "citation_inbook_title", "prism.publicationname"),
      ld && ld.venue,
      site.venue,
      meta.first("citation_publisher", "dc.publisher") === "PMLR" ? "PMLR" : "");

    const pdf = absUrl(pick(meta.first("citation_pdf_url"), site.pdf), u.href);
    const doi = normDoi(pick(meta.first("citation_doi", "dc.identifier", "prism.doi", "bepress_citation_doi"), ld && ld.doi)) ||
      normDoi(meta.all("dc.identifier").find((x) => /10\.\d{4,9}\//.test(x)) || "");
    const arxivId = normArxivId(meta.first("citation_arxiv_id")) || site.arxivId || "";

    return {
      url: canonicalUrl(doc, u),
      title: clip(stripTitleNoise(title), LIMITS.title),
      authors: uniqAuthors(authors),
      abstract: clip(abstract, LIMITS.abstract),
      year,
      venue: clip(venue, 200),
      pdf,
      doi,
      arxivId,
    };
  }

  // Exposed for unit tests only; the namespace stays a single function.
  twwPapersExtract.util = { clean, stripAbstractLabel, normAuthor, yearOf, normDoi, normArxivId, stripTitleNoise };
  Object.defineProperty(root, "twwPapersExtract", { value: twwPapersExtract, configurable: true, writable: false });
})(globalThis);
