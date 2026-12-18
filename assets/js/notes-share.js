/* Read-only page for a shared note: /notes/share/?s=<share id>.
   No sign-in. The share id is the only thing sent to the notes-service Worker, which
   answers with that one note (and, through /public/image, the images it uses). */
(function () {
  "use strict";

  const root = document.getElementById("nb-share-page");
  if (!root) return;

  const NR = window.NotebookRender;
  const API = (root.dataset.api || "").replace(/\/+$/, "");
  const body = document.getElementById("nb-shared-body");
  const msg = document.getElementById("nb-shared-msg");
  const id = new URLSearchParams(location.search).get("s") || "";

  function fail(text) {
    body.hidden = true;
    msg.hidden = false;
    msg.textContent = text;
    msg.classList.add("is-error");
  }

  /* Relative image -> the Worker's public image URL (it resolves the path against the
     note's folder itself); relative links to other notes go nowhere, so drop them. */
  let hookActive = false;
  function installHook() {
    window.DOMPurify.addHook("afterSanitizeAttributes", (node) => {
      if (!hookActive) return;
      if (node.nodeName === "IMG") {
        const src = (node.getAttribute("src") || "").trim();
        node.removeAttribute("srcset");
        node.setAttribute("referrerpolicy", "no-referrer");
        node.setAttribute("loading", "lazy");
        const external = /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//");
        if (src && !external) {
          node.setAttribute("src", API + "/public/image?s=" + encodeURIComponent(id) + "&src=" + encodeURIComponent(src));
        }
      } else if (node.nodeName === "A" && node.hasAttribute("href")) {
        const href = node.getAttribute("href").trim();
        if (/^(https?:|mailto:)/i.test(href)) {
          node.setAttribute("target", "_blank");
          node.setAttribute("rel", "noopener noreferrer");
        } else if (!href.startsWith("#")) {
          node.removeAttribute("href");
        }
      }
    });
  }

  function show(note) {
    NR.installMath();
    const html = window.marked.parse(note.content);
    installHook();
    hookActive = true;
    try {
      body.innerHTML = window.DOMPurify.sanitize(html);
    } finally {
      hookActive = false;
    }
    NR.renderMath(body);
    for (const img of body.querySelectorAll("img")) {
      img.addEventListener("error", () => img.classList.add("nb-img--missing"), { once: true });
    }
    const heading = body.querySelector("h1");
    document.title = ((heading && heading.textContent.trim()) || note.name || "Shared note") + " · Shared note";
    msg.hidden = true;
    body.hidden = false;
  }

  async function load() {
    if (!/^[A-Za-z0-9_-]{22}$/.test(id)) return fail("This link is not valid. Check that you copied all of it.");
    if (!window.marked || !window.DOMPurify || !NR) return fail("The page could not load everything it needs. Reload to try again.");
    let res;
    try {
      res = await fetch(API + "/public/note?s=" + encodeURIComponent(id), { referrerPolicy: "no-referrer" });
    } catch {
      return fail("Could not reach the notes service. Check your connection and reload.");
    }
    if (res.status === 404) return fail("This note is no longer shared.");
    if (!res.ok) return fail("The note could not be loaded (error " + res.status + "). Reload to try again.");
    let note;
    try {
      note = await res.json();
    } catch {
      return fail("The note could not be loaded. Reload to try again.");
    }
    show(note);
  }
  load();
})();
