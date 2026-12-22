"use client";

import { useEffect, useState } from "react";

type Photo = { id: string; original_filename: string; processed_at: string | null; preview_url: string | null };

export default function FacebookTestPage() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function refresh() {
    setLoading(true);
    setMessage("");
    try {
      const response = await fetch("/api/facebook/test-photo", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load approved photos.");
      setPhotos(body);
      setSelected((current) => body.some((photo: Photo) => photo.id === current) ? current : "");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not load photos.");
    } finally { setLoading(false); }
  }

  useEffect(() => { void refresh(); }, []);

  async function publishSelected() {
    const photo = photos.find((item) => item.id === selected);
    if (!photo || busy) return;
    const confirmed = window.confirm(
      `Publish this exact photo to The Crooked Tail Facebook Page now?\n\n${photo.original_filename}\n\nThis will create a real public Facebook post.`
    );
    if (!confirmed) return;

    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/facebook/test-photo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: photo.id }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not queue the test post.");
      setMessage("The selected photo was queued for the one-photo Facebook test. Check Inngest for the result, then verify the post on Facebook.");
      setSelected("");
      await refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not queue the test post.");
    } finally { setBusy(false); }
  }

  return (
    <main>
      <header><strong>🐾 Facebook single-photo test</strong></header>
      <p><a href="/owner">← Back to owner dashboard</a></p>
      <section className="card">
        <h1>Choose the exact photo</h1>
        <p>Only finished photos approved for Facebook are shown. Selecting a photo does not publish it; the Publish button asks for confirmation first.</p>
        <div className="row"><button className="secondary" onClick={refresh} disabled={loading || busy}>Refresh photos</button></div>
        {loading ? <p>Loading approved photos…</p> : photos.length === 0 ? <p>No eligible photos are available. Approve a finished photo for Facebook, then refresh.</p> : (
          <div className="facebook-test-grid">
            {photos.map((photo) => (
              <label key={photo.id} className={`facebook-test-photo ${selected === photo.id ? "selected" : ""}`}>
                {photo.preview_url ? <img src={photo.preview_url} alt={photo.original_filename} /> : <div className="small">Preview unavailable</div>}
                <span><input type="radio" name="facebook-photo" checked={selected === photo.id} onChange={() => setSelected(photo.id)} /> {photo.original_filename}</span>
                <small>{photo.processed_at ? new Date(photo.processed_at).toLocaleString() : "Date unavailable"}</small>
              </label>
            ))}
          </div>
        )}
        <div style={{ marginTop: 18 }}>
          <button disabled={!selected || busy || loading} onClick={publishSelected}>{busy ? "Queueing…" : "Publish selected photo to Facebook"}</button>
        </div>
        {message && <p className="notice">{message}</p>}
      </section>
    </main>
  );
}
