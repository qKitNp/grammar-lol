import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";

const KEY = "grammarlol:live-checking";
export const useLiveSettings = create<{
  enabled: boolean;
  error: string | null;
  setEnabled: (enabled: boolean) => void;
}>((set) => ({
  enabled: localStorage.getItem(KEY) === "1",
  error: null,
  setEnabled: (enabled) => {
    localStorage.setItem(KEY, enabled ? "1" : "0");
    set({ enabled, error: null });
  },
}));

let active = false;
let paused = false;
let lifecycle = Promise.resolve();

function syncNative() {
  // Serialize setup, cleanup, preference changes, and manual shortcut pauses.
  // Resolve the latest desired value when executing, not when enqueuing.
  const next = lifecycle.then(async () => {
    const enabled = active && !paused && useLiveSettings.getState().enabled;
    try {
      await invoke("live_set_enabled", { enabled });
    } catch (error) {
      if (enabled) {
        localStorage.setItem(KEY, "0");
        useLiveSettings.setState({ enabled: false, error: String(error) });
      }
      throw error;
    }
  });
  lifecycle = next.catch(() => {});
  return next;
}

export async function pauseLiveChecking(value: boolean) {
  paused = value;
  await syncNative();
}

export function registerLiveChecking(): () => void {
  active = true;
  let disposed = false;
  const offStatus = listen<string | null>("live-status", ({ payload }) => {
    if (!disposed) useLiveSettings.setState({ error: payload });
  });
  const unsubscribe = useLiveSettings.subscribe((state, previous) => {
    if (state.enabled !== previous.enabled) void syncNative().catch(() => {});
  });
  void syncNative().catch(() => {});
  return () => {
    disposed = true;
    active = false;
    unsubscribe();
    void offStatus.then((off) => off()).catch(() => {});
    void syncNative().catch(() => {});
  };
}
