import { createService } from "./lib/service.js";

const service = createService({
  indexUrl: chrome.runtime.getURL("data/h1b-index.json.gz"),
  aliasesUrl: chrome.runtime.getURL("data/aliases.json"),
  parentsUrl: chrome.runtime.getURL("data/parents.json.gz"),
  getPicks: async () => (await chrome.storage.local.get("picks")).picks || {},
  setPicks: (picks) => chrome.storage.local.set({ picks }),
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  service.handle(msg).then(
    (result) => sendResponse({ ok: true, result }),
    (err) => sendResponse({ ok: false, error: String(err?.message || err) }),
  );
  return true; // respond asynchronously
});
