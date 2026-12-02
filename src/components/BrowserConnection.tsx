import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
type Status = { enabled: boolean; endpoint: string; token: string | null; extension_id: string | null };
export function BrowserConnection() {
  const [status, setStatus] = useState<Status | null>(null);
  const [extensionId, setExtensionId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showToken, setShowToken] = useState(false);
  useEffect(() => { void invoke<Status>("browser_bridge_status").then(setStatus).catch(e => setError(String(e))); }, []);
  async function connect() {
    setBusy(true); setError("");
    try { setStatus(await invoke<Status>("browser_bridge_enable", { extensionId: extensionId.trim() })); }
    catch (e) { setError(String(e)); } finally { setBusy(false); }
  }
  async function disconnect() {
    setBusy(true); setError("");
    try {
      await invoke("browser_bridge_disable");
      setStatus(await invoke<Status>("browser_bridge_status"));
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }
  return <section className="mt-8" aria-label="Browser extension">
    <h2 className="text-[12px] font-medium uppercase tracking-[0.08em] mb-4">Browser extension · prototype</h2>
    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 space-y-3 text-[13px]">
      <p>Connect Chrome to this app for automatic browser proofreading. Text from sites you enable is sent to your selected provider. The connection stays on this computer and does not need macOS Accessibility access.</p>
      {!status?.enabled ? <>
        <label className="block">Extension ID
          <input className="block w-full mt-1 p-2 border border-[var(--border)] rounded" value={extensionId} onChange={e => setExtensionId(e.target.value)} placeholder="Copy from the extension popup" spellCheck={false}/>
        </label>
        <button disabled={busy || !status} className="border border-[var(--border)] rounded px-3 py-2" onClick={() => void connect()}>Enable browser connection</button>
      </> : <>
        <p>Connected locally at {status.endpoint}</p>
        <label className="block">Pairing token — paste into the extension
          <input readOnly type={showToken ? "text" : "password"} className="block w-full mt-1 p-2 border border-[var(--border)] rounded" value={status.token ?? ""} onFocus={e => e.target.select()}/>
        </label>
        <button className="border border-[var(--border)] rounded px-3 py-2" onClick={() => setShowToken(!showToken)}>{showToken ? "Hide pairing token" : "Show pairing token"}</button>
        <button className="border border-[var(--border)] rounded px-3 py-2" onClick={() => { void writeText(status.token ?? "").catch(e => setError(String(e))); }}>Copy pairing token</button>
        <p className="text-[12px] text-[var(--text-soft)]">This prototype requires pairing again after restarting the app. Disconnecting revokes this token. An already-started provider request may finish.</p>
        <button disabled={busy} className="border border-[var(--border)] rounded px-3 py-2" onClick={() => void disconnect()}>Disconnect extension</button>
      </>}
      {error && <p role="alert" className="text-red-500">{error}</p>}
    </div>
  </section>;
}
