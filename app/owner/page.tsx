"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

type Job = {
  id: string;
  original_filename: string;
  status: string;
  season: string;
  style: string;
  review_reason: string | null;
  created_at: string;
  processed_at: string | null;
  employee_name: string;
  original_url: string | null;
  finished_url: string | null;
  finished_download_url: string | null;
};

const STATUS_OPTIONS = [
  "uploaded",
  "prechecking",
  "processing",
  "quality_check",
  "finished",
  "needs_review",
  "rejected",
  "failed",
];

export default function OwnerDashboard() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [actingId, setActingId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("needs_review");
  const [seasonFilter, setSeasonFilter] = useState("all");
  const [employeeFilter, setEmployeeFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  const [search, setSearch] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const profileResponse = await fetch("/api/profile", { cache: "no-store" });
      if (!profileResponse.ok) {
        setAccessDenied(true);
        setJobs([]);
        return;
      }

      const profile = await profileResponse.json();
      if (profile.role !== "owner") {
        setAccessDenied(true);
        setJobs([]);
        return;
      }

      const response = await fetch("/api/jobs", { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load photos.");

      setAccessDenied(false);
      setJobs(body as Job[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load photos.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 30000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const employees = useMemo(
    () => [...new Set(jobs.map((job) => job.employee_name))].sort(),
    [jobs]
  );

  const filteredJobs = useMemo(() => {
    const term = search.trim().toLowerCase();
    return jobs.filter((job) => {
      if (statusFilter !== "all" && job.status !== statusFilter) return false;
      if (seasonFilter !== "all" && job.season !== seasonFilter) return false;
      if (employeeFilter !== "all" && job.employee_name !== employeeFilter) return false;
      if (dateFilter && job.created_at.slice(0, 10) !== dateFilter) return false;
      if (term && !`${job.original_filename} ${job.employee_name} ${job.review_reason ?? ""}`.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [jobs, statusFilter, seasonFilter, employeeFilter, dateFilter, search]);

  async function review(job: Job, action: "approve" | "reject" | "retry" | "force_edit") {
    const label =
      action === "approve"
        ? "approve"
        : action === "reject"
          ? "reject"
          : action === "force_edit"
            ? "proceed with the foreground dog and remove the partially visible background dog"
            : "send this photo through AI editing again";
    if (!window.confirm(`Are you sure you want to ${label}?`)) return;

    setActingId(job.id);
    setError("");
    setNotice("");
    if (action === "retry") setStatusFilter("all");

    try {
      const response = await fetch("/api/jobs", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: job.id, action }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || `Could not ${label} photo.`);

      setNotice(
        action === "approve"
          ? "Photo approved and moved into Facebook-ready storage. Nothing was published."
          : action === "reject"
            ? "Photo rejected. The review image remains stored."
            : action === "force_edit"
              ? "Owner override accepted. The editor will focus on the foreground dog and remove the partial background dog."
              : "Photo sent back through AI editing. Its status will update as processing runs."
      );
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not ${label} photo.`);
    } finally {
      setActingId(null);
    }
  }

  if (accessDenied) {
    return (
      <main className="owner-page">
        <header className="owner-header">
          <a href="/" className="owner-brand">🐾 Salon AI Photo Studio</a>
        </header>
        <section className="owner-panel">
          <h1>Owner access required</h1>
          <p>This dashboard is available only to an active owner account.</p>
          <a className="owner-button owner-button-secondary" href="/">Return to photo uploads</a>
        </section>
      </main>
    );
  }

  const reviewCount = jobs.filter((job) => job.status === "needs_review").length;
  const finishedCount = jobs.filter((job) => job.status === "finished").length;
  const processingCount = jobs.filter((job) =>
    ["prechecking", "processing", "quality_check"].includes(job.status)
  ).length;
  const waitingRetryCount = jobs.filter((job) =>
    ["uploaded", "failed"].includes(job.status)
  ).length;

  return (
    <main className="owner-page">
      <header className="owner-header">
        <a href="/" className="owner-brand">🐾 Salon AI Photo Studio</a>
        <a href="/" className="owner-button owner-button-secondary">Photo uploads</a>
      </header>

      <div className="owner-title-row">
        <div>
          <p className="owner-eyebrow">OWNER WORKSPACE</p>
          <h1>Photo review dashboard</h1>
          <p className="owner-subtitle">Compare originals with AI edits, review flagged photos, and download approved images.</p>
        </div>
        <button className="owner-button" onClick={() => void refresh()} disabled={loading}>
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <section className="owner-stats">
        <div className="owner-stat"><span>Needs review</span><strong>{reviewCount}</strong></div>
        <div className="owner-stat"><span>Finished</span><strong>{finishedCount}</strong></div>
        <div className="owner-stat"><span>In progress</span><strong>{processingCount}</strong></div>
        <div className="owner-stat"><span>Waiting to retry</span><strong>{waitingRetryCount}</strong></div>
      </section>

      {notice && <p className="owner-notice">{notice}</p>}
      {error && <p className="owner-error">{error}</p>}

      <section className="owner-panel">
        <div className="owner-section-heading">
          <div>
            <h2>Photo gallery</h2>
            <p>{filteredJobs.length} photo(s) match the selected filters.</p>
          </div>
          <a className="owner-text-link" href="/">Upload more photos</a>
        </div>

        <div className="owner-filters">
          <label>
            Status
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="needs_review">Needs review</option>
              <option value="all">All statuses</option>
              {STATUS_OPTIONS.filter((status) => status !== "needs_review").map((status) => (
                <option key={status} value={status}>{status.replaceAll("_", " ")}</option>
              ))}
            </select>
          </label>
          <label>
            Season
            <select value={seasonFilter} onChange={(e) => setSeasonFilter(e.target.value)}>
              <option value="all">All seasons</option>
              <option value="winter">Winter</option>
              <option value="spring">Spring</option>
              <option value="summer">Summer</option>
              <option value="fall">Fall</option>
            </select>
          </label>
          <label>
            Employee
            <select value={employeeFilter} onChange={(e) => setEmployeeFilter(e.target.value)}>
              <option value="all">All employees</option>
              {employees.map((employee) => <option key={employee} value={employee}>{employee}</option>)}
            </select>
          </label>
          <label>
            Upload date
            <input type="date" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} />
          </label>
          <label className="owner-search">
            Search
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filename, employee, review reason" />
          </label>
        </div>

        {loading && jobs.length === 0 ? (
          <p className="owner-empty">Loading photos…</p>
        ) : filteredJobs.length === 0 ? (
          <p className="owner-empty">No photos match these filters.</p>
        ) : (
          <div className="owner-gallery">
            {filteredJobs.map((job) => (
              <article className="owner-photo-card" key={job.id}>
                <div className="owner-card-heading">
                  <div>
                    <h3>{job.original_filename}</h3>
                    <p>{job.season} · {job.style} · {job.employee_name}</p>
                    <p>{new Date(job.created_at).toLocaleString()}</p>
                  </div>
                  <span className={`owner-status owner-status-${job.status}`}>{job.status.replaceAll("_", " ")}</span>
                </div>

                <div className="owner-comparison">
                  <div className="owner-image-wrap">
                    <div className="owner-image-label">Original</div>
                    {job.original_url ? (
                      <a href={job.original_url} target="_blank" rel="noreferrer">
                        <img src={job.original_url} alt={`Original ${job.original_filename}`} />
                      </a>
                    ) : <div className="owner-image-missing">Original preview unavailable</div>}
                  </div>
                  <div className="owner-image-wrap">
                    <div className="owner-image-label">AI edit</div>
                    {job.finished_url ? (
                      <a href={job.finished_url} target="_blank" rel="noreferrer">
                        <img src={job.finished_url} alt={`AI edited ${job.original_filename}`} />
                      </a>
                    ) : <div className="owner-image-missing">No edited image was saved for this job.</div>}
                  </div>
                </div>

                {job.review_reason && (
                  <div className="owner-review-reason">
                    <strong>Why it was flagged</strong>
                    <p>{job.review_reason}</p>
                    {!job.finished_url && (
                      <p className="owner-review-hint">
                        This photo was stopped before AI editing. Background clutter and composition can often be improved, so you can send the original through editing again.
                      </p>
                    )}
                  </div>
                )}

                <div className="owner-card-footer">
                  <div className="owner-downloads">
                    {job.finished_download_url && (
                      <a className="owner-text-link" href={job.finished_download_url}>Download edited image</a>
                    )}
                    {job.original_url && (
                      <a className="owner-text-link" href={job.original_url} target="_blank" rel="noreferrer">Open original</a>
                    )}
                  </div>
                  {(job.status === "needs_review" || job.status === "uploaded" || job.status === "failed") && (
                    <div className="owner-actions">
                      {!job.finished_url && (
                        <button
                          className="owner-button"
                          onClick={() => void review(job, job.status === "needs_review" ? "force_edit" : "retry")}
                          disabled={actingId === job.id}
                          title={job.status === "needs_review"
                            ? "Owner override: keep the main foreground dog and remove the partially visible background dog."
                            : "Send this saved original photo through the AI editing pipeline."}
                        >
                          {actingId === job.id
                            ? "Sending…"
                            : job.status === "needs_review"
                              ? "Proceed anyway"
                              : "Retry processing"}
                        </button>
                      )}
                      {job.status === "needs_review" && (
                        <>
                          <button
                            className="owner-button owner-button-secondary"
                            onClick={() => void review(job, "reject")}
                            disabled={actingId === job.id}
                          >
                            Reject
                          </button>
                          <button
                            className="owner-button"
                            onClick={() => void review(job, "approve")}
                            disabled={actingId === job.id || !job.finished_url}
                            title={!job.finished_url ? "There is no edited image to approve." : "Approve and move to Facebook-ready storage"}
                          >
                            {actingId === job.id ? "Saving…" : "Approve"}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <p className="owner-footnote">Signed image links expire after 10 minutes and refresh automatically. Approving a photo moves it into Facebook-ready storage; nothing is posted to Facebook.</p>
    </main>
  );
}
