import { expect, mock, test } from "bun:test";

const storage = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
} });
let enabled = false;
let failEnable = false;
mock.module("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args?: { enabled?: boolean }) => {
    if (command === "live_set_enabled") {
      if (args?.enabled && failEnable) throw new Error("Permission denied");
      enabled = !!args?.enabled;
    }
  },
}));
mock.module("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
const { registerLiveChecking, pauseLiveChecking, useLiveSettings } = await import("../src/lib/live");
const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

test("manual correction pauses and resumes the native worker; disable and cleanup stop it", async () => {
  useLiveSettings.getState().setEnabled(true);
  const stop = registerLiveChecking();
  try {
    await flush();
    expect(enabled).toBe(true);
    await pauseLiveChecking(true);
    expect(enabled).toBe(false);
    await pauseLiveChecking(false);
    expect(enabled).toBe(true);
    useLiveSettings.getState().setEnabled(false);
    await flush();
    expect(enabled).toBe(false);
  } finally { stop(); await flush(); }
  expect(enabled).toBe(false);
});

test("StrictMode setup/cleanup/setup settles on the latest desired state", async () => {
  useLiveSettings.getState().setEnabled(true);
  const first = registerLiveChecking();
  first();
  const second = registerLiveChecking();
  await flush();
  expect(enabled).toBe(true);
  second();
  await flush();
  expect(enabled).toBe(false);
});

test("permission failure turns the preference off and leaves an actionable error", async () => {
  failEnable = true;
  useLiveSettings.getState().setEnabled(true);
  const stop = registerLiveChecking();
  try {
    await flush();
    expect(useLiveSettings.getState().enabled).toBe(false);
    expect(useLiveSettings.getState().error).toContain("Permission denied");
    expect(storage.get("grammarlol:live-checking")).toBe("0");
    expect(enabled).toBe(false);
  } finally { failEnable = false; stop(); await flush(); }
});
