import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import type { Suggestion } from "../lib/liveSuggestions";

type Rect = { x: number; y: number; width: number; height: number };
type Presentation = { revision: number; suggestions: Suggestion[]; rectangles: Rect[]; origin: Rect; scale: number };

export function LiveOverlay({ highlights }: { highlights: boolean }) {
  const [data, setData] = useState<Presentation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setError(null); }, [data?.revision]);
  useEffect(() => {
    let disposed = false;
    const off = listen<Presentation | null>("live-presentation", ({ payload }) => {
      if (disposed) return;
      setData(payload);
    });
    return () => { disposed = true; void off.then((fn) => fn()); };
  }, []);

  if (highlights) {
    return <div aria-hidden="true" className="pointer-events-none relative h-screen w-screen overflow-hidden">
      {data?.rectangles.map((rect, i) => <div key={i} style={{
        position: "absolute",
        left: (rect.x - data.origin.x) / data.scale,
        top: (rect.y - data.origin.y + rect.height - 2) / data.scale,
        width: Math.max(3, rect.width / data.scale),
        borderBottom: "2px dotted #ef4444",
      }} />)}
    </div>;
  }

  const act = async (command: "live_accept" | "live_dismiss", suggestion: Suggestion) => {
    if (!data || busy) return;
    setBusy(true);
    setError(null);
    try { await invoke(command, { revision: data.revision, start: suggestion.start, end: suggestion.end }); }
    catch (e) { setError(String(e)); }
    finally { setBusy(false); }
  };

  return <div className="h-screen overflow-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-[var(--text)] shadow-lg">
    <div className="mb-3 text-[13px] font-medium">Grammar.lol · Live suggestions</div>
    {error && <p role="alert" className="mb-3 text-[12px] text-red-500">{error}</p>}
    {data?.suggestions.map((suggestion) => <div key={`${data.revision}-${suggestion.start}-${suggestion.end}`} className="mb-3 border-t border-[var(--border)] pt-3 text-[13px]">
      <div className="whitespace-pre-wrap break-words">
        {suggestion.original && <span className="decoration-red-500 underline decoration-wavy underline-offset-4">{suggestion.original}</span>}
        <span className="mx-2 text-[var(--text-soft)]">→</span>
        <span className="font-medium text-green-600">{suggestion.replacement || "Remove"}</span>
      </div>
      <div className="mt-2 flex gap-2">
        <button disabled={busy || !!error} onClick={() => void act("live_accept", suggestion)} className="rounded bg-[var(--accent)] px-3 py-1 text-white disabled:opacity-50">Accept</button>
        <button disabled={busy} onClick={() => void act("live_dismiss", suggestion)} className="rounded border border-[var(--border)] px-3 py-1 disabled:opacity-50">Dismiss</button>
      </div>
    </div>)}
  </div>;
}
