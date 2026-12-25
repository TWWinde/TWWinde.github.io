// Content script on the library page (/papers/). Implements the page <-> extension handshake:
// hello / ping / connect / connected|rejected / disconnect, all via window.postMessage on location.origin.
(function () {
  "use strict";
  if (globalThis.__twwPapersConnectLoaded) return;
  globalThis.__twwPapersConnectLoaded = true; // isolated world only; the page cannot see it

  const lib = globalThis.TwwPapersLib;
  const VERSION = chrome.runtime.getManifest().version;

  function post(msg) {
    window.postMessage(Object.assign({ source: "twwinde-papers-ext" }, msg), location.origin);
  }

  function hello() { post({ type: "hello", version: VERSION }); }

  window.addEventListener("message", async (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    const msg = event.data;
    if (!msg || typeof msg !== "object" || msg.source !== "twwinde-papers-page") return;

    if (msg.type === "ping") {
      hello();
    } else if (msg.type === "connect") {
      const res = lib.validateConnect(msg, location.origin, Math.floor(Date.now() / 1000));
      if (!res.ok) { post({ type: "rejected", reason: res.reason }); return; }
      try {
        await chrome.storage.local.set({ conn: res.value });
        post({ type: "connected" });
      } catch (e) {
        post({ type: "rejected", reason: "storage failed" });
      }
    } else if (msg.type === "disconnect") {
      try { await chrome.storage.local.remove("conn"); } catch (_) { /* extension reloaded */ }
    }
  });

  hello();
})();
