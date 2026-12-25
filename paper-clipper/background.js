// Service worker: relays messages from the embedded panel (panel.html inside the floating button's
// iframe) to the content script of the top frame of the same tab. The tab id comes from
// `sender.tab`, filled in by Chrome, so a web page cannot redirect or forge it.
"use strict";

const PANEL_URL = chrome.runtime.getURL("panel.html");

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "twp-relay" || sender.id !== chrome.runtime.id) return false;
  if (!sender.url || !sender.url.startsWith(PANEL_URL)) return false;
  if (!sender.tab || typeof sender.tab.id !== "number") {
    sendResponse({ error: "no tab" });
    return false;
  }
  const payload = msg.payload;
  if (!payload || !["twp-extract", "twp-close", "twp-resize"].includes(payload.type)) {
    sendResponse({ error: "bad payload" });
    return false;
  }
  chrome.tabs.sendMessage(sender.tab.id, payload, { frameId: 0 })
    .then((r) => sendResponse(r === undefined ? null : r))
    .catch((e) => sendResponse({ error: String((e && e.message) || e) }));
  return true; // async response
});
