"use client";

import { useEffect, useState } from "react";

type Status = { connected: boolean; page: null | { page_id: string; page_name: string; connected_at: string } };

export default function FacebookSettingsPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    setError("");
    const response = await fetch("/api/facebook/status", { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) { setError(body.error || "Could not load Facebook status."); return; }
    setStatus(body);
  }

  useEffect(() => {
    void load();
    const params = new URLSearchParams(window.location.search);
    const result = params.get("facebook");
    if (result === "connected") setError("Facebook Page connected successfully.");
    else if (result) setError(result);
  }, []);

  return (
    <main className="owner-main">
      <div className="owner-section-heading">
        <div><h1>Facebook Page connection</h1><p>Connect The Crooked Tail so approved salon photos can be published to Facebook.</p></div>
        <a className="owner-text-link" href="/owner">Back to owner dashboard</a>
      </div>
      <section className="owner-panel">
        <h2>Page status</h2>
        {status?.connected && status.page ? (
          <>
            <p><strong>{status.page.page_name}</strong> is connected.</p>
            <p className="owner-footnote">Page ID: {status.page.page_id} · Connected {new Date(status.page.connected_at).toLocaleString()}</p>
          </>
        ) : status ? <p>No Facebook Page is connected yet.</p> : <p>Checking connection…</p>}
        {error && <p role="status">{error}</p>}
        <button className="owner-button" disabled={busy} onClick={() => { setBusy(true); window.location.href = "/api/facebook/connect"; }}>
          {busy ? "Opening Facebook…" : status?.connected ? "Reconnect Facebook Page" : "Connect Facebook Page"}
        </button>
      </section>
    </main>
  );
}
