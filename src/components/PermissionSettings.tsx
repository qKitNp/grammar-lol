import { useEffect, useState } from "react";
import {
  checkAccessibility,
  openAccessibilitySettings,
} from "../lib/permissions";

export function PermissionSettings() {
  const [status, setStatus] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const isMac = navigator.userAgent.includes("Mac");
  useEffect(() => {
    if (!isMac) return;
    let disposed = false;
    let checking = false;
    const refresh = async () => {
      if (checking) return;
      checking = true;
      try {
        const next = await checkAccessibility();
        if (!disposed) setStatus(next);
      } finally { checking = false; }
    };
    void refresh();
    const timer = setInterval(refresh, 2000);
    window.addEventListener("focus", refresh);
    return () => {
      disposed = true;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [isMac]);
  if (!isMac) return null;

  async function open(action: () => Promise<boolean>) {
    setBusy(true);
    setError("");
    try {
      if (!await action()) setError("Could not open System Settings. Open Privacy & Security from the Apple menu.");
    } finally { setBusy(false); }
  }

  return <section className="mt-8" aria-label="macOS permissions">
    <h2 className="text-[12px] font-medium uppercase tracking-[0.08em] mb-4">macOS permissions</h2>
    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[13.5px]">Accessibility · <span role="status">{status === null ? "Checking…" : status ? "Allowed for this copy" : "Not allowed for this copy"}</span></div>
          <p className="text-[12px] text-[var(--text-soft)]">Required for live suggestions, the keyboard shortcut, and applying corrections.</p>
        </div>
        <button disabled={busy} onClick={() => void open(openAccessibilitySettings)} className="text-[12px] px-3 py-2 rounded-md border border-[var(--border)] cursor-pointer disabled:opacity-50">
          Open Accessibility
        </button>
      </div>
      <p className="text-[12px] text-[var(--text-soft)]">Access is checked automatically while this page is open. macOS controls the permission switches.</p>
      {status === false && <p className="text-[12px] text-[var(--text-soft)]">If a switch is already on but access is denied, remove the old Grammar.lol entry with −, add this copy with +, then enable it and reopen the app. This can happen after a local rebuild.</p>}
      {error && <p role="alert" className="text-[12px] text-red-500">{error}</p>}
    </div>
  </section>;
}
