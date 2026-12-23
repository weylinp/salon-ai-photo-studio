"use client";

import PublishToday from "./PublishToday";
import { useCallback, useEffect, useMemo, useState } from "react";

type Job = {
  id: string;
  created_by: string;
  original_filename: string;
  finished_path: string | null;
  status: string;
  season: string;
  style: string;
  review_reason: string | null;
  created_at: string;
  processed_at: string | null;
  employee_name: string;
  original_url: string | null;
  finished_url: string | null;
  original_thumb_url: string | null;
  finished_thumb_url: string | null;
  finished_download_url: string | null;
  image_urls_expires_at: string;
};

type TeamAccount = {
  user_id: string;
  email: string;
  display_name: string | null;
  role: string | null;
  status: string;
  created_at: string;
};

type HouseholdPortrait = {
  id: string;
  household_label: string;
  source_count: number;
  season: string;
  style: string;
  status: string;
  review_reason: string | null;
  created_at: string;
  processed_at: string | null;
  finished_path: string | null;
  finished_url: string | null;
  finished_thumb_url: string | null;
  finished_download_url: string | null;
  image_urls_expires_at: string;
};

const PAGE_SIZE = 25;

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
  const [totalJobs, setTotalJobs] = useState(0);
  const [nextOffset, setNextOffset] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [teamAccounts, setTeamAccounts] = useState<TeamAccount[]>([]);
  const [teamAccountsError, setTeamAccountsError] = useState("");
  const [isOwner, setIsOwner] = useState(false);
  const [householdPortraits, setHouseholdPortraits] = useState<HouseholdPortrait[]>([]);
  const [householdSetupError, setHouseholdSetupError] = useState("");
  const [selectedJobIds, setSelectedJobIds] = useState<string[]>([]);
  const [householdLabel, setHouseholdLabel] = useState("");
  const [portraitSeason, setPortraitSeason] = useState("winter");
  const [portraitStyle, setPortraitStyle] = useState("realistic");
  const [portraitBusy, setPortraitBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [actingId, setActingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deletingPortraitId, setDeletingPortraitId] = useState<string | null>(null);
  const [selectedComparisonJobId, setSelectedComparisonJobId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("needs_review");
  const [seasonFilter, setSeasonFilter] = useState("all");
  const [employeeFilter, setEmployeeFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 350);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!selectedComparisonJobId) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedComparisonJobId(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [selectedComparisonJobId]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const profileResponse = await fetch("/api/profile", { cache: "no-store" });
      if (!profileResponse.ok) {
        setAccessDenied(true);
        setJobs([]);
        setTotalJobs(0);
        return;
      }

      const profile = await profileResponse.json();
      if (!["owner", "employee"].includes(profile.role)) {
        setAccessDenied(true);
        setJobs([]);
        setTotalJobs(0);
        return;
      }
      setIsOwner(profile.role === "owner");

      if (profile.role === "owner") {
        const teamResponse = await fetch("/api/employee-accounts", { cache: "no-store" });
        const teamBody = await teamResponse.json();
        if (teamResponse.ok) {
          setTeamAccounts(teamBody as TeamAccount[]);
          setTeamAccountsError("");
        } else {
          setTeamAccountsError(teamBody.error || "Could not load team accounts.");
        }
      } else {
        setTeamAccounts([]);
        setTeamAccountsError("");
      }

      const params = new URLSearchParams({
        paged: "1",
        limit: String(PAGE_SIZE),
        offset: "0",
        status: statusFilter,
        season: seasonFilter,
      });
      if (employeeFilter !== "all") params.set("employeeId", employeeFilter);
      if (dateFilter) params.set("date", dateFilter);
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());

      const response = await fetch(`/api/jobs?${params.toString()}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load photos.");

      setAccessDenied(false);
      setJobs((current) => {
        const byId = new Map(current.map((job) => [job.id, job]));
        return (body.jobs as Job[]).map((fresh) => {
          const old = byId.get(fresh.id);
          const reusable =
            Boolean(old?.image_urls_expires_at) &&
            Date.parse(old!.image_urls_expires_at) > Date.now() + 60_000;
          const sameEdit =
            reusable &&
            old?.finished_path === fresh.finished_path &&
            old?.processed_at === fresh.processed_at;

          return {
            ...fresh,
            original_url: reusable ? old!.original_url : fresh.original_url,
            finished_url: sameEdit ? old!.finished_url : fresh.finished_url,
            original_thumb_url: reusable ? old!.original_thumb_url : fresh.original_thumb_url,
            finished_thumb_url: sameEdit ? old!.finished_thumb_url : fresh.finished_thumb_url,
            finished_download_url: sameEdit ? old!.finished_download_url : fresh.finished_download_url,
            image_urls_expires_at: reusable ? old!.image_urls_expires_at : fresh.image_urls_expires_at,
          };
        });
      });
      setTotalJobs(Number(body.totalCount) || 0);
      setNextOffset((body.jobs as Job[]).length);

      const householdResponse = await fetch("/api/household-portraits", { cache: "no-store" });
      const householdBody = await householdResponse.json();
      if (householdResponse.ok) {
        setHouseholdPortraits((current) => {
          const byId = new Map(current.map((portrait) => [portrait.id, portrait]));
          return (householdBody as HouseholdPortrait[]).map((fresh) => {
            const old = byId.get(fresh.id);
            const reusable =
              Boolean(old?.image_urls_expires_at) &&
              Date.parse(old!.image_urls_expires_at) > Date.now() + 60_000;
            const sameImage =
              reusable &&
              old?.finished_path === fresh.finished_path &&
              old?.processed_at === fresh.processed_at;
            return {
              ...fresh,
              finished_url: sameImage ? old!.finished_url : fresh.finished_url,
              finished_thumb_url: sameImage ? old!.finished_thumb_url : fresh.finished_thumb_url,
              finished_download_url: sameImage ? old!.finished_download_url : fresh.finished_download_url,
              image_urls_expires_at: reusable ? old!.image_urls_expires_at : fresh.image_urls_expires_at,
            };
          });
        });
        setHouseholdSetupError("");
      } else {
        setHouseholdSetupError(householdBody.error || "Could not load household portraits.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load photos.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, seasonFilter, employeeFilter, dateFilter, debouncedSearch]);

  const loadMore = useCallback(async () => {
    if (loadingMore || nextOffset >= totalJobs) return;
    setLoadingMore(true);
    setError("");

    try {
      const params = new URLSearchParams({
        paged: "1",
        limit: String(PAGE_SIZE),
        offset: String(nextOffset),
        status: statusFilter,
        season: seasonFilter,
      });
      if (employeeFilter !== "all") params.set("employeeId", employeeFilter);
      if (dateFilter) params.set("date", dateFilter);
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());

      const response = await fetch(`/api/jobs?${params.toString()}`, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not load more photos.");

      setJobs((current) => {
        const existing = new Set(current.map((job) => job.id));
        return [...current, ...(body.jobs as Job[]).filter((job: Job) => !existing.has(job.id))];
      });
      setNextOffset((current) => current + (body.jobs as Job[]).length);
      setTotalJobs(Number(body.totalCount ?? totalJobs));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load more photos.");
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, nextOffset, totalJobs, statusFilter, seasonFilter, employeeFilter, dateFilter, debouncedSearch]);

  const pollStatuses = useCallback(async () => {
    const firstPageJobs = jobs.slice(0, PAGE_SIZE);
    const jobIds = firstPageJobs.map((job) => job.id);
    const portraitIds = householdPortraits.map((portrait) => portrait.id);

    try {
      const [jobMetaResponse, portraitMetaResponse, recentResponse] = await Promise.all([
        jobIds.length
          ? fetch(`/api/jobs?metadataOnly=1&ids=${jobIds.join(",")}`, { cache: "no-store" })
          : Promise.resolve(null),
        fetch("/api/household-portraits?metadataOnly=1", { cache: "no-store" }),
        fetch("/api/jobs?metadataOnly=1", { cache: "no-store" }),
      ]);

      let jobMetadata: any[] = [];
      if (jobMetaResponse?.ok) jobMetadata = await jobMetaResponse.json();

      let portraitMetadata: any[] = [];
      if (portraitMetaResponse.ok) portraitMetadata = await portraitMetaResponse.json();

      const recentJobs = recentResponse.ok ? await recentResponse.json() : [];
      const knownJobIds = new Set(jobs.map((job) => job.id));
      const normalizedSearch = debouncedSearch.trim().toLowerCase();
      const hasNewMatchingJobs = recentJobs.some((item: any) => {
        if (knownJobIds.has(item.id)) return false;
        if (statusFilter !== "all" && item.status !== statusFilter) return false;
        if (seasonFilter !== "all" && item.season !== seasonFilter) return false;
        if (employeeFilter !== "all" && item.created_by !== employeeFilter) return false;
        if (dateFilter && item.created_at?.slice(0, 10) !== dateFilter) return false;
        if (normalizedSearch &&
          !`${item.original_filename || ""} ${item.review_reason || ""}`.toLowerCase().includes(normalizedSearch)) return false;
        return true;
      });

      const knownPortraitIds = new Set(portraitIds);
      const hasNewPortraits = portraitMetadata.some((item) => !knownPortraitIds.has(item.id));

      if (hasNewMatchingJobs || hasNewPortraits) {
        // A new upload arrived; refresh the first page and its image links once.
        await refresh();
        return;
      }

      const jobMetaById = new Map(jobMetadata.map((item) => [item.id, item]));
      const removedFromFilteredPage = statusFilter !== "all" && jobMetadata.some((meta) => {
        const old = jobs.find((job) => job.id === meta.id);
        return old?.status === statusFilter && meta.status !== statusFilter;
      });
      if (removedFromFilteredPage) {
        await refresh();
        return;
      }

      const refreshJobIds = [...new Set([
        ...jobMetadata
          .filter((item) => item.finished_path && (!jobs.find((job) => job.id === item.id)?.finished_url || !jobs.find((job) => job.id === item.id)?.finished_thumb_url))
          .map((item) => item.id),
        ...firstPageJobs
          .filter((job) => Date.parse(job.image_urls_expires_at || "1970-01-01") <= Date.now() + 60_000)
          .map((job) => job.id),
      ])];

      setJobs((current) => current.map((job) => {
        const meta = jobMetaById.get(job.id);
        return meta ? {
          ...job,
          status: meta.status,
          review_reason: meta.review_reason,
          processed_at: meta.processed_at,
          finished_path: meta.finished_path,
        } : job;
      }));

      if (refreshJobIds.length) {
        const imageResponse = await fetch(`/api/jobs?ids=${refreshJobIds.join(",")}`, { cache: "no-store" });
        if (imageResponse.ok) {
          const imageJobs = await imageResponse.json();
          const imageById = new Map(imageJobs.map((job: Job) => [job.id, job]));
          setJobs((current) => current.map((job) => {
            const fresh = imageById.get(job.id);
            return fresh ? { ...job, ...fresh } : job;
          }));
        }
      }

      const portraitMetaById = new Map(portraitMetadata.map((item) => [item.id, item]));
      const refreshPortraitIds = [...new Set([
        ...portraitMetadata
          .filter((item) => item.finished_path && (!householdPortraits.find((portrait) => portrait.id === item.id)?.finished_url || !householdPortraits.find((portrait) => portrait.id === item.id)?.finished_thumb_url))
          .map((item) => item.id),
        ...householdPortraits
          .filter((portrait) => Date.parse(portrait.image_urls_expires_at || "1970-01-01") <= Date.now() + 60_000)
          .map((portrait) => portrait.id),
      ])];

      setHouseholdPortraits((current) => current.map((portrait) => {
        const meta = portraitMetaById.get(portrait.id);
        return meta ? {
          ...portrait,
          status: meta.status,
          review_reason: meta.review_reason,
          finished_path: meta.finished_path,
        } : portrait;
      }));

      if (refreshPortraitIds.length) {
        const imageResponse = await fetch(`/api/household-portraits?ids=${refreshPortraitIds.join(",")}`, { cache: "no-store" });
        if (imageResponse.ok) {
          const imagePortraits = await imageResponse.json();
          const imageById = new Map(imagePortraits.map((portrait: HouseholdPortrait) => [portrait.id, portrait]));
          setHouseholdPortraits((current) => current.map((portrait) => {
            const fresh = imageById.get(portrait.id);
            return fresh ? { ...portrait, ...fresh } : portrait;
          }));
        }
      }
    } catch (err) {
      console.error("Dashboard status refresh failed:", err);
    }
  }, [jobs, householdPortraits, statusFilter, seasonFilter, employeeFilter, dateFilter, debouncedSearch, refresh]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const activeWork = jobs.some((job) =>
    ["uploaded", "prechecking", "processing", "quality_check"].includes(job.status)
  ) || householdPortraits.some((portrait) => ["queued", "processing"].includes(portrait.status));

  useEffect(() => {
    const interval = activeWork ? 30000 : 90000;
    const tick = () => {
      if (document.visibilityState === "visible") void pollStatuses();
    };
    const timer = window.setInterval(tick, interval);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [pollStatuses, activeWork]);

  const employees = useMemo(
    () => teamAccounts
      .filter((account) => account.role === "employee")
      .sort((a, b) => (a.display_name || a.email).localeCompare(b.display_name || b.email)),
    [teamAccounts]
  );

  const filteredJobs = useMemo(() => {
    const term = search.trim().toLowerCase();
    return jobs.filter((job) => {
      if (statusFilter !== "all" && job.status !== statusFilter) return false;
      if (seasonFilter !== "all" && job.season !== seasonFilter) return false;
      if (employeeFilter !== "all" && job.created_by !== employeeFilter) return false;
      if (dateFilter && job.created_at.slice(0, 10) !== dateFilter) return false;
      if (term && !`${job.original_filename} ${job.review_reason ?? ""}`.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [jobs, statusFilter, seasonFilter, employeeFilter, dateFilter, search]);

  function toggleSelectedJob(jobId: string) {
    setSelectedJobIds((current) => {
      if (current.includes(jobId)) return current.filter((id) => id !== jobId);
      if (current.length >= 6) {
        setError("A household portrait can include up to 6 dogs. Remove one selection to add another.");
        return current;
      }
      setError("");
      return [...current, jobId];
    });
  }

  async function createHouseholdPortrait() {
    if (selectedJobIds.length < 2 || selectedJobIds.length > 6) return;
    setPortraitBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/household-portraits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source_job_ids: selectedJobIds,
          household_label: householdLabel.trim() || "Household",
          season: portraitSeason,
          style: portraitStyle,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not start household portrait.");

      setNotice("Household portrait queued. The separate dog photos are unchanged; the new group image will appear below when processing finishes.");
      setSelectedJobIds([]);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create household portrait.");
    } finally {
      setPortraitBusy(false);
    }
  }

  async function deletePhoto(job: Job) {
    const confirmed = window.confirm(
      `Permanently delete ${job.original_filename}? This removes the original and its individual edited image. Any already-created household group portrait will remain.`
    );
    if (!confirmed) return;

    setDeletingId(job.id);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/jobs", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: job.id }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not delete photo.");

      setJobs((current) => current.filter((item) => item.id !== job.id));
      setTotalJobs((current) => Math.max(0, current - 1));
      setNextOffset((current) => Math.max(0, current - 1));
      setSelectedJobIds((current) => current.filter((id) => id !== job.id));
      setNotice("Photo and its individual stored images were deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete photo.");
    } finally {
      setDeletingId(null);
    }
  }

  async function deleteHouseholdPortrait(portrait: HouseholdPortrait) {
    const confirmed = window.confirm(
      `Permanently delete the combined portrait for "${portrait.household_label}"? The individual dog photos will not be affected.`
    );
    if (!confirmed) return;

    setDeletingPortraitId(portrait.id);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/household-portraits", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: portrait.id }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Could not delete household portrait.");

      setHouseholdPortraits((current) => current.filter((item) => item.id !== portrait.id));
      setNotice("Household portrait deleted. Individual dog photos were kept.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete household portrait.");
    } finally {
      setDeletingPortraitId(null);
    }
  }

  async function review(job: Job, action: "approve" | "reject" | "retry" | "force_edit" | "reprocess") {
    const label =
      action === "approve"
        ? "approve"
        : action === "reject"
          ? "reject"
          : action === "force_edit"
            ? "proceed with the foreground dog and remove the partially visible background dog"
            : action === "reprocess"
              ? `reprocess ${job.original_filename} from the original photo using the latest AI instructions`
              : "send this photo through AI editing again";
    const confirmation =
      action === "retry" && job.status === "prechecking"
        ? "Restart this photo? Only continue if its Inngest run is failed or ended. Do not restart a run that is still queued or running."
        : action === "reprocess"
          ? ""
          : `Are you sure you want to ${label}?`;
    if (confirmation && !window.confirm(confirmation)) return;

    setActingId(job.id);
    setError("");
    setNotice("");
    if (action === "retry" || action === "reprocess") setStatusFilter("all");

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
              : action === "reprocess"
                ? "Reprocessing started from the original photo. The latest AI instructions and quality checks will be used."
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
          <h1>Salon account required</h1>
          <p>This workspace is available only to an active salon owner or employee account.</p>
          <a className="owner-button owner-button-secondary" href="/">Return to photo uploads</a>
        </section>
      </main>
    );
  }

  const reviewCount = filteredJobs.filter((job) => job.status === "needs_review").length;
  const finishedCount = filteredJobs.filter((job) => job.status === "finished").length;
  const processingCount = filteredJobs.filter((job) =>
    ["prechecking", "processing", "quality_check"].includes(job.status)
  ).length;
  const waitingRetryCount = filteredJobs.filter((job) =>
    ["uploaded", "failed"].includes(job.status)
  ).length;
  const comparisonJob = selectedComparisonJobId
    ? jobs.find((job) => job.id === selectedComparisonJobId) ?? null
    : null;

  return (
    <main className="owner-page">
      <header className="owner-header">
        <a href="/" className="owner-brand">🐾 Salon AI Photo Studio</a>
        <a href="/" className="owner-button owner-button-secondary">Photo uploads</a>
      </header>

      <div className="owner-title-row">
        <div>
          <p className="owner-eyebrow">{isOwner ? "OWNER WORKSPACE" : "EMPLOYEE WORKSPACE"}</p>
          <h1>{isOwner ? "Photo review dashboard" : "My photo workspace"}</h1>
          <p className="owner-subtitle">{isOwner ? "Review salon photos and create household portraits from finished dog photos." : "View your uploaded photos and combine dogs from the same household into one portrait."}</p>
        </div>
        <div className="owner-title-actions">
          {isOwner && <PublishToday />}
          {isOwner && <a className="owner-button owner-button-secondary" href="/owner/facebook">Facebook connection</a>}
          <button className="owner-button" onClick={() => void refresh()} disabled={loading}>
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      <section className="owner-stats">
        <div className="owner-stat"><span>Needs review (page)</span><strong>{reviewCount}</strong></div>
        <div className="owner-stat"><span>Finished (page)</span><strong>{finishedCount}</strong></div>
        <div className="owner-stat"><span>In progress (page)</span><strong>{processingCount}</strong></div>
        <div className="owner-stat"><span>Waiting to retry (page)</span><strong>{waitingRetryCount}</strong></div>
      </section>

      {notice && <p className="owner-notice">{notice}</p>}
      {error && <p className="owner-error">{error}</p>}

      {isOwner && (
        <section className="owner-panel">
          <div className="owner-section-heading">
            <div>
              <h2>Team accounts</h2>
              <p>Email addresses for people who have requested a salon sign-in link.</p>
            </div>
            <span className="owner-account-count">{teamAccounts.length} account(s)</span>
          </div>
          {teamAccountsError ? (
            <p className="owner-error">{teamAccountsError}</p>
          ) : teamAccounts.length === 0 ? (
            <p className="owner-empty">No sign-in requests found yet. Employees need to enter their email on the salon sign-in page first.</p>
          ) : (
            <div className="owner-team-list">
              {teamAccounts.map((account) => (
                <div className="owner-team-row" key={account.email}>
                  <div className="owner-team-person">
                    <strong>{account.display_name || "Name not assigned"}</strong>
                    <span>{account.email}</span>
                  </div>
                  <div className="owner-team-meta">
                    <span>{account.role || "No role assigned"}</span>
                    <span className={`owner-account-status ${account.status === "Active" ? "is-active" : account.status === "Inactive" ? "is-inactive" : "is-pending"}`}>
                      {account.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className="owner-panel">
        <div className="owner-section-heading">
          <div>
            <h2>Create a household portrait</h2>
            <p>Choose 2–6 finished dog photos from the same household. Their individual photos remain unchanged.</p>
          </div>
        </div>

        {householdSetupError && <p className="owner-error">{householdSetupError}</p>}

        <div className="owner-household-form">
          <label>
            Household / customer name
            <input
              type="text"
              value={householdLabel}
              onChange={(e) => setHouseholdLabel(e.target.value)}
              placeholder="For example, The Smith Family"
              maxLength={80}
            />
          </label>
          <label>
            Season
            <select value={portraitSeason} onChange={(e) => setPortraitSeason(e.target.value)}>
              <option value="winter">Winter / Christmas</option>
              <option value="spring">Spring</option>
              <option value="summer">Summer</option>
              <option value="fall">Fall</option>
            </select>
          </label>
          <label>
            Photography style
            <select value={portraitStyle} onChange={(e) => setPortraitStyle(e.target.value)}>
              <option value="realistic">Professional / realistic</option>
              <option value="playful">Fun / playful</option>
            </select>
          </label>
          <div className="owner-household-submit">
            <span>{selectedJobIds.length} of 2–6 dogs selected</span>
            <button
              className="owner-button"
              onClick={() => void createHouseholdPortrait()}
              disabled={portraitBusy || selectedJobIds.length < 2 || selectedJobIds.length > 6 || Boolean(householdSetupError)}
            >
              {portraitBusy ? "Queuing…" : "Create household portrait"}
            </button>
          </div>
        </div>
        <p className="owner-footnote">To select dogs, change the gallery Status filter to “Finished” or “All statuses,” then check the photos you want together. Only finished individual portraits can be selected.</p>
      </section>

      <section className="owner-panel">
        <div className="owner-section-heading">
          <div>
            <h2>Household portraits</h2>
            <p>Combined portraits created from separate dog photos.</p>
          </div>
        </div>
        {householdPortraits.length === 0 ? (
          <p className="owner-empty">No household portraits created yet.</p>
        ) : (
          <div className="owner-household-gallery">
            {householdPortraits.map((portrait) => (
              <article className="owner-household-card" key={portrait.id}>
                <div className="owner-card-heading">
                  <div>
                    <h3>{portrait.household_label}</h3>
                    <p>{portrait.source_count} dogs · {portrait.season} · {portrait.style}</p>
                    <p>{new Date(portrait.created_at).toLocaleString()}</p>
                  </div>
                  <span className={`owner-status owner-status-${portrait.status}`}>{portrait.status.replaceAll("_", " ")}</span>
                </div>
                {portrait.finished_url ? (
                  <a href={portrait.finished_url} target="_blank" rel="noreferrer">
                    <img loading="lazy" decoding="async" className="owner-household-image" src={portrait.finished_thumb_url || portrait.finished_url || undefined} alt={`Household portrait for ${portrait.household_label}`} />
                  </a>
                ) : (
                  <div className="owner-image-missing">The combined portrait is {portrait.status.replaceAll("_", " ")}.</div>
                )}
                {portrait.review_reason && <p className="owner-review-reason">{portrait.review_reason}</p>}
                <div className="owner-card-footer">
                  {portrait.finished_download_url && (
                    <a className="owner-text-link" href={portrait.finished_download_url}>Download household portrait</a>
                  )}
                  <button
                    className="owner-button owner-button-danger"
                    onClick={() => void deleteHouseholdPortrait(portrait)}
                    disabled={deletingPortraitId === portrait.id}
                  >
                    {deletingPortraitId === portrait.id ? "Deleting…" : "Delete portrait"}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="owner-panel">
        <div className="owner-section-heading">
          <div>
            <h2>Photo gallery</h2>
            <p>Showing {filteredJobs.length} of {totalJobs} matching photo(s). Load more to view older uploads. Search by filename or review reason.</p>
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
          {isOwner && (
            <label>
              Employee
              <select value={employeeFilter} onChange={(e) => setEmployeeFilter(e.target.value)}>
                <option value="all">All employees</option>
                {employees.map((employee) => <option key={employee.user_id} value={employee.user_id}>{employee.display_name || employee.email}</option>)}
              </select>
            </label>
          )}
          <label>
            Upload date
            <input type="date" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} />
          </label>
          <label className="owner-search">
            Search
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filename or review reason" />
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
                    {job.status === "finished" && job.finished_url && (
                      <label className="owner-select-source">
                        <input
                          type="checkbox"
                          checked={selectedJobIds.includes(job.id)}
                          onChange={() => toggleSelectedJob(job.id)}
                        />
                        Include in household portrait
                      </label>
                    )}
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
                        <img loading="lazy" decoding="async" src={job.original_thumb_url || job.original_url || undefined} alt={`Original ${job.original_filename}`} />
                      </a>
                    ) : <div className="owner-image-missing">Original preview unavailable</div>}
                  </div>
                  <div className="owner-image-wrap">
                    <div className="owner-image-label">AI edit</div>
                    {job.finished_url ? (
                      <a href={job.finished_url} target="_blank" rel="noreferrer">
                        <img loading="lazy" decoding="async" src={job.finished_thumb_url || job.finished_url || undefined} alt={`AI edited ${job.original_filename}`} />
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
                  {isOwner && job.original_url && job.finished_url && (
                    <button
                      type="button"
                      className="owner-button owner-button-secondary owner-compare-trigger"
                      onClick={() => setSelectedComparisonJobId(job.id)}
                      aria-haspopup="dialog"
                    >
                      Compare full screen
                    </button>
                  )}
                  <div className="owner-downloads">
                    {job.finished_download_url && (
                      <a className="owner-text-link" href={job.finished_download_url}>Download edited image</a>
                    )}
                    {job.original_url && (
                      <a className="owner-text-link" href={job.original_url} target="_blank" rel="noreferrer">Open original</a>
                    )}
                  </div>
                  <button
                    className="owner-button owner-button-danger"
                    onClick={() => void deletePhoto(job)}
                    disabled={deletingId === job.id || ["prechecking", "processing", "quality_check"].includes(job.status)}
                    title={["prechecking", "processing", "quality_check"].includes(job.status)
                      ? "Wait for processing to finish or fail before deleting."
                      : "Permanently delete this photo and its individual edited image."}
                  >
                    {deletingId === job.id ? "Deleting…" : "Delete photo"}
                  </button>
                  {isOwner && (job.status === "needs_review" || job.status === "uploaded" || job.status === "failed" || job.status === "prechecking") && (
                    <div className="owner-actions">
                      {!job.finished_url && (
                        <button
                          className="owner-button"
                          onClick={() => void review(job, job.status === "needs_review" ? "force_edit" : "retry")}
                          disabled={actingId === job.id}
                          title={job.status === "needs_review"
                            ? "Owner override: keep the main foreground dog and remove the partially visible background dog."
                            : job.status === "prechecking"
                              ? "Restart only if the corresponding Inngest run has failed or ended."
                              : "Send this saved original photo through the AI editing pipeline."}
                        >
                          {actingId === job.id
                            ? "Sending…"
                            : job.status === "needs_review"
                              ? "Proceed anyway"
                              : job.status === "prechecking"
                                ? "Restart failed run"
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
                  {isOwner && job.finished_url && ["finished", "needs_review", "rejected", "failed"].includes(job.status) && (
                    <div className="owner-actions">
                      <button
                        className="owner-button owner-button-secondary"
                        onClick={() => void review(job, "reprocess")}
                        disabled={actingId === job.id}
                        title="Reprocess the saved original photo using the latest grooming-restraint cleanup and quality checks."
                      >
                        {actingId === job.id ? "Starting…" : "Reprocess from original"}
                      </button>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
        {nextOffset < totalJobs && (
          <div className="owner-load-more">
            <button className="owner-button owner-button-secondary" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? "Loading…" : `Load next ${PAGE_SIZE} photos`}
            </button>
            <span>{nextOffset} of {totalJobs} loaded</span>
          </div>
        )}
      </section>

      {isOwner && comparisonJob?.original_url && comparisonJob.finished_url && (
        <div
          className="owner-compare-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelectedComparisonJobId(null);
          }}
        >
          <section className="owner-compare-dialog" role="dialog" aria-modal="true" aria-label={`Full-screen comparison: ${comparisonJob.original_filename}`}>
            <button
              type="button"
              className="owner-compare-close"
              onClick={() => setSelectedComparisonJobId(null)}
              aria-label="Close comparison"
              title="Close comparison"
            >
              <span aria-hidden="true">×</span>
              <span>Close</span>
            </button>
            <div className="owner-compare-images">
              <div className="owner-compare-image-panel">
                <div className="owner-compare-image-label">ORIGINAL</div>
                <img className="owner-compare-image-backdrop" src={comparisonJob.original_url} alt="" aria-hidden="true" loading="eager" decoding="async" />
                <img className="owner-compare-image-main" src={comparisonJob.original_url} alt={`Original ${comparisonJob.original_filename}`} loading="eager" decoding="async" />
              </div>
              <div className="owner-compare-image-panel">
                <div className="owner-compare-image-label">AI EDIT</div>
                <img className="owner-compare-image-backdrop" src={comparisonJob.finished_url} alt="" aria-hidden="true" loading="eager" decoding="async" />
                <img className="owner-compare-image-main" src={comparisonJob.finished_url} alt={`AI edited ${comparisonJob.original_filename}`} loading="eager" decoding="async" />
              </div>
            </div>
          </section>
        </div>
      )}

      <p className="owner-footnote">Image links are reused during status checks and refreshed only when a new edit is ready or you manually refresh. Approving a photo moves it into Facebook-ready storage; nothing is posted to Facebook.</p>
    </main>
  );
}
