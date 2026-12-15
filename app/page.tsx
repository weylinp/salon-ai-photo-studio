
"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/browser";

type Job = {
  id: string;
  original_filename: string;
  status: string;
  season: string;
  style: string;
  review_reason?: string | null;
  created_at: string;
};

export default function Home() {
  const supabaseRef = useRef<ReturnType<typeof createClient> | null>(null);

  const [email, setEmail] = useState("");
  const [user, setUser] = useState<string | null>(null);
  const [profile, setProfile] = useState<{
    display_name: string;
    role: string;
  } | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [season, setSeason] = useState("winter");
  const [style, setStyle] = useState("realistic");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);

  function getSupabase() {
    if (!supabaseRef.current) {
      throw new Error("Supabase client has not initialized yet.");
    }
    return supabaseRef.current;
  }

  async function refresh() {
    const supabase = getSupabase();

    const {
      data: { user },
    } = await supabase.auth.getUser();

    setUser(user?.email ?? null);

    if (!user) {
      setProfile(null);
      setJobs([]);
      return;
    }

    const p = await fetch("/api/profile");

    if (p.ok) {
      setProfile(await p.json());
    }

    const r = await fetch("/api/jobs?metadataOnly=1", { cache: "no-store" });

    if (r.ok) {
      setJobs(await r.json());
    }
  }

  useEffect(() => {
    // Create the browser client only after the page mounts.
    // This prevents "window is not defined" during server rendering.
    const supabase = createClient();
    supabaseRef.current = supabase;

    let active = true;

    void refresh();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(() => {
      if (active) {
        void refresh();
      }
    });

    const timer = window.setInterval(() => {
      if (active && document.visibilityState === "visible") {
        void refresh();
      }
    }, 30000);

    return () => {
      active = false;
      subscription.unsubscribe();
      window.clearInterval(timer);
      supabaseRef.current = null;
    };
  }, []);

  async function signIn(e: React.FormEvent) {
    e.preventDefault();
    setMessage("Sending sign-in link...");

    try {
      const supabase = getSupabase();

      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });

      setMessage(
        error
          ? error.message
          : "Check your email for your secure sign-in link."
      );
    } catch (err) {
      setMessage(
        err instanceof Error ? err.message : "Could not sign in."
      );
    }
  }

  async function signOut() {
    await getSupabase().auth.signOut();
    setUser(null);
    setProfile(null);
    setJobs([]);
  }

async function normalize(file: File): Promise<File> {
  const fileType = file.type.toLowerCase();
  const hasHeicExtension = /\.(heic|heif)$/i.test(file.name);
  const hasHeicMime = fileType.includes("heic") || fileType.includes("heif");

  // JPEG, PNG and WebP are already upload-ready. Do not run the HEIC parser on them.
  if (!hasHeicExtension && !hasHeicMime &&
      ["image/jpeg", "image/png", "image/webp"].includes(fileType)) {
    return file;
  }

  const { isHeic, convertHeic } = await import("@su-engineering/heic");

  let detected: { isHeic: boolean };
  try {
    // Inspect the file contents for ambiguous or HEIC-labelled images.
    detected = await isHeic(file);
  } catch (error) {
    console.error("Photo format detection failed:", error);
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not inspect ${file.name}: ${reason}`);
  }

  if (!detected.isHeic) {
    return file;
  }

  try {
    const converted = await convertHeic(file, {
      type: "image/jpeg",
      quality: 0.92,
      maxDimension: 4096,
      wasmLoader: async () => {
        const { wasmDecoder } = await import("@su-engineering/heic/wasm");
        return wasmDecoder;
      },
    });

    const jpegName = file.name.replace(/\.(heic|heif)$/i, ".jpg");

    return new File([converted.blob], jpegName, {
      type: "image/jpeg",
      lastModified: file.lastModified,
    });
  } catch (error) {
    console.error("HEIC conversion failed:", error);
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not convert ${file.name}: ${reason}`);
  }
}

  async function upload() {
    if (!files.length) return;

    setBusy(true);
    setMessage("");

    let success = 0;

    for (const original of files) {
      try {
        const file = await normalize(original);
        const form = new FormData();

        form.append("photo", file);
        form.append("season", season);
        form.append("style", style);

        setMessage(`Uploading ${success + 1} of ${files.length}: ${file.name}`);

        const response = await fetch("/api/upload", {
          method: "POST",
          body: form,
        });

        // Read text first so Safari shows a useful message if a server/proxy returns HTML.
        const responseText = await response.text();
        let body: { error?: string; id?: string; status?: string } = {};
        try {
          body = responseText ? JSON.parse(responseText) : {};
        } catch (parseError) {
          console.error("Upload endpoint returned a non-JSON response:", {
            status: response.status,
            statusText: response.statusText,
            contentType: response.headers.get("content-type"),
            bodyStart: responseText.slice(0, 500),
            parseError,
          });
          throw new Error(
            `Upload server returned an unexpected response (HTTP ${response.status} ${response.statusText || ""}). Please tell the owner this status and try again.`
          );
        }

        if (!response.ok) {
          throw new Error(body.error || `Upload failed (HTTP ${response.status}).`);
        }

        success++;

        setMessage(
          `Uploaded ${success} of ${files.length} photos. Each photo has its own job.`
        );
      } catch (err) {
  console.error("Photo upload failed:", err);

  const errorDetails =
    err instanceof Error
      ? `${err.name}: ${err.message}`
      : typeof err === "string"
        ? err
        : JSON.stringify(err) || String(err);

  setMessage(
    `Uploaded ${success} of ${files.length}. One photo failed: ${errorDetails}`
  );
}
    }

    setFiles([]);
    setBusy(false);
    await refresh();
  }

  if (!user) {
    return (
      <main>
        <header>
          <strong>🐾 Salon AI Photo Studio</strong>
        </header>

        <section className="card">
          <h1>Welcome</h1>
          <p>
            Sign in with your salon email to upload dog grooming photos.
          </p>

          <form onSubmit={signIn}>
            <label htmlFor="email">Salon email</label>
            <input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />

            <div style={{ marginTop: 16 }}>
              <button type="submit">
                Email me a sign-in link
              </button>
            </div>
          </form>

          {message && <p className="notice">{message}</p>}
        </section>
      </main>
    );
  }

  if (!profile) {
    return (
      <main>
        <section className="card">
          <h1>Account setup needed</h1>
          <p>
            You're signed in as {user}, but an owner must activate
            your employee profile before you can upload photos.
          </p>

          <button className="secondary" onClick={signOut}>
            Sign out
          </button>
        </section>
      </main>
    );
  }

  return (
    <main>
      <header>
        <strong>🐾 Salon AI Photo Studio</strong>
        <button className="secondary" onClick={signOut}>
          Sign out
        </button>
      </header>

      <p>
        <a className="owner-dashboard-link" href="/owner">
          {profile.role === "owner" ? "Open owner review dashboard →" : "Open my photo workspace →"}
        </a>
      </p>

      <h1>Upload dog photos</h1>

      <p>
        Signed in as {profile.display_name}. Each photo is uploaded and
        processed independently. You can optionally combine selected
        finished photos into a household portrait.
      </p>

      <section className="card">
        <h2>New photo batch</h2>

        <label htmlFor="photos">
          Choose photos from your iPhone
        </label>

        <input
          id="photos"
          type="file"
          accept="image/*,.heic,.heif"
          multiple
          onChange={(e) =>
            setFiles(Array.from(e.target.files ?? []))
          }
        />

        <p className="small">
          {files.length} photo(s) selected. HEIC images are
          converted to JPEG before upload.
        </p>

        <label htmlFor="season">Season</label>

        <select
          id="season"
          value={season}
          onChange={(e) => setSeason(e.target.value)}
        >
          <option value="winter">Winter / Christmas</option>
          <option value="spring">Spring</option>
          <option value="summer">Summer</option>
          <option value="fall">Fall</option>
        </select>

        <label htmlFor="style">Photography style</label>

        <select
          id="style"
          value={style}
          onChange={(e) => setStyle(e.target.value)}
        >
          <option value="realistic">
            Professional / realistic
          </option>
          <option value="playful">Fun / playful</option>
        </select>

        <div style={{ marginTop: 18 }}>
          <button
            disabled={busy || !files.length}
            onClick={upload}
          >
            {busy
              ? "Uploading..."
              : `Upload ${files.length || ""} photo(s)`}
          </button>
        </div>

        {message && <p className="notice">{message}</p>}
      </section>

      <section className="card">
        <div className="row">
          <h2>Recent photos</h2>
          <button className="secondary" onClick={refresh}>
            Refresh
          </button>
        </div>

        {jobs.length === 0 && (
          <p className="small">No photos uploaded yet.</p>
        )}

        {jobs.map((job) => (
          <div className="job" key={job.id}>
            <div>
              <strong>{job.original_filename}</strong>

              <div className="small">
                {job.season} · {job.style} ·{" "}
                {new Date(job.created_at).toLocaleString()}
              </div>

              {job.review_reason && (
                <div className="small">
                  {job.review_reason}
                </div>
              )}
            </div>

            <span className={`status ${job.status}`}>
              {job.status.replace("_", " ")}
            </span>
          </div>
        ))}
      </section>

      <p className="small">
        Photos are private. Nothing is published to Facebook
        automatically. Please review all results during the pilot.
      </p>
    </main>
  );
}
