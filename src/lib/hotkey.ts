import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useProofs } from "./useProofs";
import { useToasts, useUI } from "./store";
import { pauseLiveChecking } from "./live";
import { shortcutWarning, type ShortcutStatus } from "./shortcutStatus";

type Capture = { app_name: string; text: string };

let inflight = false;

async function onTrigger() {
  if (inflight) return;
  inflight = true;
  try {
    await pauseLiveChecking(true);
    let capture: Capture;
    try {
      capture = await invoke<Capture>("capture_selection");
    } catch (e) {
      console.error("capture_selection failed", e);
      useToasts.getState().push({
        id: "capture-failed",
        tone: "error",
        title: "Couldn’t capture text",
        description: String(e),
        durationMs: 5000,
      });
      return;
    }
    let text = capture.text?.trim();
    if (!text) {
      try {
        capture = await invoke<Capture>("select_all_and_capture");
      } catch (e) {
        console.error("select_all_and_capture failed", e);
        return;
      }
      text = capture.text?.trim();
      if (!text) {
        useToasts.getState().push({
          id: "no-text",
          tone: "info",
          title: "No text selected",
          description: "Select some text, then double-tap Right Shift.",
          durationMs: 3500,
        });
        return;
      }
      if (capture.text.length >= 2000) {
        useToasts.getState().push({
          id: "proofread-too-long",
          tone: "error",
          title: "Text too long",
          description: "Select a shorter passage (under 2000 characters) to proofread.",
          durationMs: 4000,
        });
        return;
      }
    }

    const appName = capture.app_name || "unknown";
    const proof = await useProofs.getState().submit({ appName, text: capture.text });

    if (proof.status === "success" && proof.after) {
      try {
        await invoke("replace_selection", { text: proof.after });
      } catch (e) {
        console.error("replace_selection failed", e);
        useToasts.getState().push({
          id: "replace-failed",
          tone: "error",
          title: "Couldn’t replace text",
          description:
            "Check Accessibility permission for Grammar.lol, then try again.",
          durationMs: 6000,
        });
      }
    } else if (proof.status === "failure") {
      useToasts.getState().push({
        id: "proof-failed",
        tone: "error",
        title: "Proofread failed",
        description: proof.error ?? "Unknown error",
        durationMs: 6000,
      });
    }
  } finally {
    inflight = false;
    await pauseLiveChecking(false);
  }
}

export async function registerHotkey(): Promise<() => void> {
  const offTrigger = await listen("doubletap-rshift", () => {
    console.log("[hotkey] doubletap-rshift");
    void onTrigger();
  });
  let lastWarning: string | undefined;
  const offPerm = await listen<ShortcutStatus>("doubletap-status", ({ payload }) => {
    const warning = shortcutWarning(payload);
    if (!warning) {
      lastWarning = undefined;
      useToasts.getState().dismiss("doubletap-permission-missing");
      return;
    }
    // Keep listening for startup status, but do not repeat the same warning
    // every time the native listener retries.
    if (localStorage.getItem("grammarlol:onboarded") !== "1") return;
    const key = JSON.stringify(payload);
    if (lastWarning === key) return;
    lastWarning = key;
    useToasts.getState().push({
      id: "doubletap-permission-missing",
      tone: "error",
      ...warning,
      action: payload.state === "permissions_missing" ? { label: "Manage permissions", onClick: () => useUI.getState().setRoute("settings") } : undefined,
      durationMs: 8000,
    });
  });
  console.log("[hotkey] listening for double-tap Right Shift");
  return () => {
    offTrigger();
    offPerm();
  };
}
