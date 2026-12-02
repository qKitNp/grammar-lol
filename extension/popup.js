const status = document.querySelector("#status");
document.querySelector("#extension-id").value = chrome.runtime.id;
const stored = await chrome.storage.local.get(["token"]);
document.querySelector("#token").value = stored.token || "";
async function action(work) { try { await work(); } catch (error) { status.textContent = error.message; } }
document.querySelector("#connect").onclick = () => action(async () => {
  const token = document.querySelector("#token").value.trim();
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Copy the pairing token from Grammar.lol Settings.");
  await chrome.storage.local.set({ token });
  const result = await chrome.runtime.sendMessage({ type: "status" });
  status.textContent = result.ok ? "Connected to the local Grammar.lol app (127.0.0.1)." : result.error;
});
async function currentSite() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = new URL(tab.url);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Open a website first.");
  return { tab, origin: url.origin, match: `${url.origin}/*` };
}
document.querySelector("#enable").onclick = () => action(async () => {
  const { tab, origin, match } = await currentSite();
  if (!await chrome.permissions.request({ origins: [match] })) throw new Error("Site access was not granted.");
  const { sites = [] } = await chrome.storage.local.get("sites");
  await chrome.storage.local.set({ sites: [...new Set([...sites, origin])] });
  const id = "site-" + [...origin].map(c => c.charCodeAt(0).toString(16)).join("-");
  await chrome.scripting.unregisterContentScripts({ ids: [id] }).catch(() => {});
  await chrome.scripting.registerContentScripts([{ id, matches: [match], js: ["content.js"], runAt: "document_idle" }]);
  if (origin === "https://docs.google.com") {
    const ids = ["docs-identity", "docs-annotations"];
    await chrome.scripting.unregisterContentScripts({ ids }).catch(() => {});
    await chrome.scripting.registerContentScripts([
      { id: ids[0], matches: ["https://docs.google.com/document/*"], js: ["docs-bootstrap.js"], runAt: "document_start", world: "ISOLATED" },
      { id: ids[1], matches: ["https://docs.google.com/document/*"], js: ["docs-main.js"], runAt: "document_start", world: "MAIN" },
    ]);
    await chrome.tabs.reload(tab.id);
  } else {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  }
  status.textContent = "Enabled. Pause typing to see suggestions.";
});
document.querySelector("#disable").onclick = () => action(async () => {
  const { origin, match } = await currentSite();
  const { sites = [] } = await chrome.storage.local.get("sites");
  await chrome.storage.local.set({ sites: sites.filter(site => site !== origin) });
  const id = "site-" + [...origin].map(c => c.charCodeAt(0).toString(16)).join("-");
  await chrome.scripting.unregisterContentScripts({ ids: [id] }).catch(() => {});
  for (const tab of await chrome.tabs.query({ url: [match] })) {
    await chrome.tabs.sendMessage(tab.id, { type: "stop" }).catch(() => {});
  }
  if (origin === "https://docs.google.com") {
    await chrome.scripting.unregisterContentScripts({ ids: ["docs-identity", "docs-annotations"] }).catch(() => {});
  }
  await chrome.permissions.remove({ origins: [match] });
  status.textContent = "Disabled on this site.";
});
