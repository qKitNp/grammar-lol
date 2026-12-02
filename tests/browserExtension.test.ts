import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
const code = readFileSync(new URL("../extension/background.js", import.meta.url), "utf8");

function worker() {
  let listener: (message: unknown, sender: unknown, respond: (result: any) => void) => unknown;
  const requests: any[] = [];
  const settings = { token: "pairing-secret", sites: ["https://docs.google.com"] };
  runInNewContext(code, {
    chrome: {
      runtime: { id: "extension-id", onMessage: { addListener(fn: typeof listener) { listener = fn; } } },
      storage: { local: { setAccessLevel() {}, async get() { return settings; } } },
    },
    URL, AbortSignal,
    fetch: async (url: string, options: unknown) => {
      requests.push({ url, options });
      return { ok: true, json: async () => ({ suggestions: [] }) };
    },
  });
  return {
    requests,
    settings,
    send(message: unknown, sender: unknown) {
      return new Promise<any>(resolve => listener(message, sender, resolve));
    },
  };
}
test("unapproved sites cannot send text to the local provider", async () => {
  const w = worker();
  const result = await w.send({ type: "check", text: "Sample text" }, { id: "extension-id", tab: { id: 1 }, url: "https://evil.example/" });
  expect(result.ok).toBe(false);
  expect(w.requests).toHaveLength(0);
});
test("approved site uses only the fixed loopback endpoint", async () => {
  const w = worker();
  const result = await w.send({ type: "check", text: "Sample text", url: "https://evil.example" }, { id: "extension-id", tab: { id: 1 }, url: "https://docs.google.com/document/d/test" });
  expect(result.ok).toBe(true);
  expect(w.requests[0].url).toBe("http://127.0.0.1:17846/v1/check");
  expect(JSON.parse(w.requests[0].options.body)).toEqual({ text: "Sample text" });
  expect(result.token).toBeUndefined();
});
test("disabling a site rejects already-injected scripts", async () => {
  const w = worker();
  w.settings.sites = [];
  const result = await w.send({ type: "check", text: "Sample text" }, { id: "extension-id", tab: { id: 1 }, url: "https://docs.google.com/document/d/test" });
  expect(result.ok).toBe(false);
  expect(w.requests).toHaveLength(0);
});
test("oversized requests never reach the provider", async () => {
  const w = worker();
  const result = await w.send({ type: "check", text: "x".repeat(8001) }, { id: "extension-id", tab: { id: 1 }, url: "https://docs.google.com/" });
  expect(result.ok).toBe(false);
  expect(w.requests).toHaveLength(0);
});
