"use client";

import { useRef, useState } from "react";
import { confirmToday, previewToday } from "./publish-today";

export default function PublishToday() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [batch, setBatch] = useState<Awaited<ReturnType<typeof previewToday>>>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function review() {
    setBusy(true);
    setBatch(undefined);
    setMessage("Checking today’s photos…");
    dialog.current?.showModal();
    try {
      const preview = await previewToday();
      if (preview.urls.length) {
        setBatch(preview);
        setMessage("These photos finished today (Central time). Each will be a public Facebook post, spaced at least 10 minutes apart. Photos already posted or uploading will be skipped.");
      } else {
        setMessage("No photos are ready to publish today. Check that processing and approval are complete.");
      }
    } catch {
      setMessage("Couldn’t load today’s photos. Refresh the dashboard and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!batch || busy) return;
    setBusy(true);
    setMessage("Sending photos to the queue…");
    try {
      const queued = await confirmToday(batch.revision);
      setMessage(queued
        ? "Batch sent to the Facebook queue. Posting runs in the background. You can close this window."
        : "The photo list changed. Nothing was queued. Open the preview again to review the current list.");
    } catch {
      setMessage("Couldn’t confirm the request. Check Facebook and Inngest before trying again.");
    } finally {
      setBatch(undefined);
      setBusy(false);
    }
  }

  const count = batch?.urls.length ?? 0;
  return (
    <>
      <button type="button" className="owner-button" disabled={busy} onClick={review}>
        Publish Today’s Photos
      </button>
      <dialog ref={dialog} aria-labelledby="publish-title"
        style={{ width: "min(540px, 92vw)", border: 0, borderRadius: 16, padding: 24, color: "#203733" }}>
        <h2 id="publish-title" style={{ marginTop: 0 }}>Publish to Facebook</h2>
        <p role="status" style={{ lineHeight: 1.5 }}>{message}</p>
        {batch && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(96px,1fr))", gap: 8, maxHeight: "42vh", overflowY: "auto" }}>
            {batch.urls.map((url, index) => (
              <img key={index} src={url} alt={"Photo " + (index + 1)}
                style={{ width: "100%", aspectRatio: "1", objectFit: "contain", borderRadius: 8 }} />
            ))}
          </div>
        )}
        <div style={{ marginTop: 20, display: "flex", flexWrap: "wrap", gap: 10 }}>
          <button type="button" className="owner-button owner-button-secondary" onClick={() => dialog.current?.close()}>
            {batch && !busy ? "Cancel" : "Close"}
          </button>
          {batch && <button type="button" className="owner-button" disabled={busy} onClick={publish}>
            Publish {count} {count === 1 ? "photo" : "photos"} publicly
          </button>}
        </div>
      </dialog>
    </>
  );
}
