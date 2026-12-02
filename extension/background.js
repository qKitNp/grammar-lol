const ENDPOINT = "http://127.0.0.1:17846";
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type !== "check" && message?.type !== "status") return;
  (async () => {
    const { token, sites = [] } = await chrome.storage.local.get(["token", "sites"]);
    if (!token) throw new Error("Pair with Grammar.lol in the extension popup.");
    if (message.type === "check") {
      if (!sender.tab || !sender.url || !sites.includes(new URL(sender.url).origin)) throw new Error("Proofreading is not enabled for this site.");
      if (typeof message.text !== "string" || message.text.length > 8000 || !message.text.trim()) throw new Error("Unsupported text length.");
    } else if (sender.tab) throw new Error("Status is only available in the extension.");
    const response = await fetch(ENDPOINT + (message.type === "check" ? "/v1/check" : "/v1/status"), {
      method: message.type === "check" ? "POST" : "GET",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      ...(message.type === "check" ? { body: JSON.stringify({ text: message.text }) } : {}),
      signal: AbortSignal.timeout(90000),
      cache: "no-store",
    });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Local app request failed.");
    return body;
  })().then(value => respond({ ok: true, ...value }), error => respond({ ok: false, error: error.message || "Open Grammar.lol and reconnect." }));
  return true;
});
