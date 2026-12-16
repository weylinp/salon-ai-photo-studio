import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { inngest } from "@/lib/inngest";
import { createPhotoThumbnail, editedThumbnailPath, legacyEditedThumbnailPath, originalThumbnailPath } from "@/lib/image-thumbnails";

async function createOrGetThumbnailUrl(
  admin: ReturnType<typeof createAdminClient>,
  sourcePath: string,
  thumbnailPath: string
): Promise<string | null> {
  const bucket = admin.storage.from("salon-photos");
  const sourceFallback = async () => {
    const { data } = await bucket.createSignedUrl(sourcePath, 60 * 60);
    return data?.signedUrl ?? null;
  };

  // Reuse stored previews; legacy photos are converted once on demand.
  const { data: existing } = await bucket.createSignedUrl(thumbnailPath, 60 * 60);
  if (existing?.signedUrl) return existing.signedUrl;

  const { data: source, error: downloadError } = await bucket.download(sourcePath);
  if (downloadError || !source) {
    console.error("Could not load source for thumbnail:", sourcePath, downloadError?.message);
    return sourceFallback();
  }

  try {
    const thumbnail = await createPhotoThumbnail(Buffer.from(await source.arrayBuffer()));
    const { error: uploadError } = await bucket.upload(thumbnailPath, thumbnail, {
      contentType: "image/webp",
      cacheControl: "3600",
      upsert: true,
    });
    if (uploadError) {
      console.error("Could not save photo thumbnail:", thumbnailPath, uploadError.message);
      return sourceFallback();
    }

    const { data: signed } = await bucket.createSignedUrl(thumbnailPath, 60 * 60);
    return signed?.signedUrl ?? sourceFallback();
  } catch (error) {
    console.error("Photo thumbnail generation failed:", thumbnailPath, error);
    return sourceFallback();
  }
}

async function createOrGetEditedThumbnailUrl(
  admin: ReturnType<typeof createAdminClient>,
  sourcePath: string,
  userId: string,
  jobId: string,
  processedAt: string | null
): Promise<string | null> {
  const bucket = admin.storage.from("salon-photos");
  const versionedPath = editedThumbnailPath(userId, jobId, processedAt);

  // A reprocessed edit gets a new path so browser/CDN caches cannot show the old preview.
  const { data: versioned } = await bucket.createSignedUrl(versionedPath, 60 * 60);
  if (versioned?.signedUrl) return versioned.signedUrl;

  // Continue using existing thumbnails for older jobs until they are reprocessed.
  const legacyPath = legacyEditedThumbnailPath(userId, jobId);
  const { data: legacy } = await bucket.createSignedUrl(legacyPath, 60 * 60);
  if (legacy?.signedUrl) return legacy.signedUrl;

  return createOrGetThumbnailUrl(admin, sourcePath, versionedPath);
}

async function getContext() {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };

  const admin = createAdminClient();
  const { data: profile, error } = await admin
    .from("employee_profiles")
    .select("display_name,role,active")
    .eq("user_id", user.id)
    .single();

  if (error || !profile?.active) {
    return { error: NextResponse.json({ error: "Not authorized" }, { status: 403 }) };
  }

  return { user, profile, admin };
}

export async function GET(request: Request) {
  const context = await getContext();
  if ("error" in context) return context.error;

  const { user, profile, admin } = context;
  const url = new URL(request.url);
  const metadataOnly = url.searchParams.get("metadataOnly") === "1";
  const paged = url.searchParams.get("paged") === "1";
  const ids = (url.searchParams.get("ids") || "").split(",").filter(Boolean);

  const limit = Math.max(1, Math.min(25, Number(url.searchParams.get("limit") || 25)));
  const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));

  const columns = metadataOnly
    ? "id,created_by,status,review_reason,processed_at,finished_path,created_at,original_filename,season,style"
    : "id,created_by,original_filename,original_path,finished_path,status,season,style,review_reason,created_at,processed_at";

  let query = admin
    .from("photo_jobs")
    .select(columns, paged ? { count: "exact" } : undefined)
    .order("created_at", { ascending: false });

  if (profile.role !== "owner") query = query.eq("created_by", user.id);
  if (ids.length) query = query.in("id", ids);

  const status = url.searchParams.get("status");
  const season = url.searchParams.get("season");
  const employeeId = url.searchParams.get("employeeId");
  const uploadDate = url.searchParams.get("date");
  const search = (url.searchParams.get("search") || "").trim().slice(0, 100);

  if (!metadataOnly) {
    if (status && status !== "all") query = query.eq("status", status);
    if (season && season !== "all") query = query.eq("season", season);
    if (employeeId && employeeId !== "all" && profile.role === "owner") {
      query = query.eq("created_by", employeeId);
    }
    if (uploadDate && /^\d{4}-\d{2}-\d{2}$/.test(uploadDate)) {
      const nextDate = new Date(`${uploadDate}T00:00:00Z`);
      nextDate.setUTCDate(nextDate.getUTCDate() + 1);
      query = query.gte("created_at", `${uploadDate}T00:00:00.000Z`)
        .lt("created_at", nextDate.toISOString());
    }
    if (search) {
      const safeSearch = search.replace(/[%_,()]/g, "").trim();
      if (safeSearch) {
        query = query.or(`original_filename.ilike.%${safeSearch}%,review_reason.ilike.%${safeSearch}%`);
      }
    }
  }

  if (paged) query = query.range(offset, offset + limit - 1);
  else if (!ids.length) query = query.limit(metadataOnly ? 25 : 100);

  const { data: jobs, error, count } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  if (metadataOnly) {
    return NextResponse.json(jobs ?? []);
  }

  const idsForEmployees = [...new Set((jobs ?? []).map((job: any) => job.created_by))];
  const { data: employees } = idsForEmployees.length
    ? await admin.from("employee_profiles").select("user_id,display_name").in("user_id", idsForEmployees)
    : { data: [] as { user_id: string; display_name: string }[] };

  const employeeNames = new Map((employees ?? []).map((employee) => [employee.user_id, employee.display_name]));

  const enriched = await Promise.all((jobs ?? []).map(async (job: any) => {
    const originalPreviewPath = originalThumbnailPath(job.created_by, job.id);
    const [originalResult, finishedResult, downloadResult, originalPreviewUrl, editedPreviewUrl] = await Promise.all([
      admin.storage.from("salon-photos").createSignedUrl(job.original_path, 60 * 60),
      job.finished_path
        ? admin.storage.from("salon-photos").createSignedUrl(job.finished_path, 60 * 60)
        : Promise.resolve({ data: null, error: null }),
      job.finished_path
        ? admin.storage.from("salon-photos").createSignedUrl(job.finished_path, 60 * 60, { download: "edited.png" })
        : Promise.resolve({ data: null, error: null }),
      createOrGetThumbnailUrl(admin, job.original_path, originalPreviewPath),
      job.finished_path
        ? createOrGetEditedThumbnailUrl(admin, job.finished_path, job.created_by, job.id, job.processed_at)
        : Promise.resolve(null),
    ]);

    return {
      id: job.id,
      created_by: job.created_by,
      original_filename: job.original_filename,
      status: job.status,
      season: job.season,
      style: job.style,
      review_reason: job.review_reason,
      created_at: job.created_at,
      processed_at: job.processed_at,
      finished_path: job.finished_path,
      employee_name: employeeNames.get(job.created_by) ?? "Unknown employee",
      original_url: originalResult.data?.signedUrl ?? null,
      finished_url: finishedResult.data?.signedUrl ?? null,
      original_thumb_url: originalPreviewUrl,
      finished_thumb_url: editedPreviewUrl,
      finished_download_url: downloadResult.data?.signedUrl ?? null,
      image_urls_expires_at: new Date(Date.now() + 55 * 60 * 1000).toISOString(),
    };
  }));

  if (paged) {
    return NextResponse.json({
      jobs: enriched,
      totalCount: count ?? enriched.length,
      offset,
      limit,
    });
  }

  return NextResponse.json(enriched);
}

export async function PATCH(request: Request) {
  const context = await getContext();
  if ("error" in context) return context.error;

  const { profile, admin } = context;
  if (profile.role !== "owner") {
    return NextResponse.json({ error: "Owner access required" }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const payload = body as { id?: unknown; action?: unknown };
  if (typeof payload.id !== "string" || !payload.id || !["approve", "reject", "retry", "force_edit", "reprocess"].includes(String(payload.action))) {
    return NextResponse.json({ error: "A job ID and valid photo action are required." }, { status: 400 });
  }

  const { data: job, error: lookupError } = await admin
    .from("photo_jobs")
    .select("id,status,finished_path,created_by,review_reason")
    .eq("id", payload.id)
    .single();

  if (lookupError || !job) {
    return NextResponse.json({ error: "Photo job not found." }, { status: 404 });
  }

  const action = payload.action as "approve" | "reject" | "retry" | "force_edit" | "reprocess";

  // Reprocess a photo that already has an edit, using the latest prompt and quality checks.
  // Keep the previous edit in Storage until the replacement has passed QA and been saved.
  if (action === "reprocess") {
    const reprocessableStatuses = ["finished", "needs_review", "rejected", "failed"];
    if (!reprocessableStatuses.includes(job.status) || !job.finished_path) {
      return NextResponse.json({
        error: "Reprocessing is available only for a completed or previously edited photo.",
      }, { status: 409 });
    }

    const previousStatus = job.status;
    const { data: claimed, error: claimError } = await admin
      .from("photo_jobs")
      .update({ status: "processing", review_reason: null, error_message: null, dog_count: null })
      .eq("id", job.id)
      .eq("status", previousStatus)
      .not("finished_path", "is", null)
      .select("id")
      .maybeSingle();

    if (claimError) {
      return NextResponse.json({ error: claimError.message }, { status: 500 });
    }
    if (!claimed) {
      return NextResponse.json({
        error: "This photo has already been picked up or changed. Refresh the dashboard.",
      }, { status: 409 });
    }

    try {
      await inngest.send({
        name: "salon/photo.uploaded",
        data: { jobId: job.id, reprocessFromEdit: true },
      });
    } catch {
      await admin
        .from("photo_jobs")
        .update({
          status: previousStatus,
          review_reason: job.review_reason,
        })
        .eq("id", job.id)
        .eq("status", "processing");

      return NextResponse.json({ error: "Could not queue this AI-edit refinement. Please try again." }, { status: 503 });
    }

    return NextResponse.json({ id: job.id, status: "processing", reprocessing: true, source: "current_ai_edit" });
  }

  // Retry stuck uploads and photos stopped by the pre-edit check.
  // Atomically claim the row with a different status so a second click cannot enqueue it again.
  if (action === "retry") {
    const retryable =
      (job.status === "uploaded" || job.status === "failed" || job.status === "prechecking") && !job.finished_path;
    const precheckReview =
      job.status === "needs_review" && !job.finished_path;

    if (!retryable && !precheckReview) {
      return NextResponse.json({
        error: "Only stuck uploads, failed jobs, failed prechecking runs, or photos flagged before editing can be retried.",
      }, { status: 409 });
    }

    const previousStatus = job.status;
    // Use a different status as an atomic claim so a second click cannot enqueue a duplicate run.
    const { data: claimed, error: claimError } = await admin
      .from("photo_jobs")
      .update({ status: "processing", review_reason: null, dog_count: null })
      .eq("id", job.id)
      .eq("status", previousStatus)
      .select("id")
      .maybeSingle();

    if (claimError) {
      return NextResponse.json({ error: claimError.message }, { status: 500 });
    }
    if (!claimed) {
      return NextResponse.json({
        error: "This photo has already been picked up or changed. Refresh the dashboard.",
      }, { status: 409 });
    }

    try {
      await inngest.send({ name: "salon/photo.uploaded", data: { jobId: job.id } });
    } catch {
      await admin
        .from("photo_jobs")
        .update({
          status: previousStatus,
          review_reason: job.review_reason,
        })
        .eq("id", job.id)
        .eq("status", "processing");

      return NextResponse.json({ error: "Could not restart AI processing. Please try again." }, { status: 503 });
    }

    return NextResponse.json({ id: job.id, status: "processing" });
  }

  if (action === "force_edit") {
    if (job.status !== "needs_review" || job.finished_path) {
      return NextResponse.json({
        error: "Proceed anyway is available only for a photo flagged before editing with no edited image.",
      }, { status: 409 });
    }

    const { data: claimed, error: claimError } = await admin
      .from("photo_jobs")
      .update({ status: "prechecking", review_reason: null, dog_count: null })
      .eq("id", job.id)
      .eq("status", "needs_review")
      .select("id")
      .maybeSingle();

    if (claimError) {
      return NextResponse.json({ error: claimError.message }, { status: 500 });
    }
    if (!claimed) {
      return NextResponse.json({
        error: "This photo has already been picked up or changed. Refresh the dashboard.",
      }, { status: 409 });
    }

    try {
      await inngest.send({
        name: "salon/photo.uploaded",
        data: { jobId: job.id, forceEdit: true },
      });
    } catch {
      await admin
        .from("photo_jobs")
        .update({
          status: "needs_review",
          review_reason: job.review_reason,
        })
        .eq("id", job.id)
        .eq("status", "prechecking");

      return NextResponse.json({ error: "Could not start the owner-approved edit. Please try again." }, { status: 503 });
    }

    return NextResponse.json({ id: job.id, status: "prechecking" });
  }

  if (job.status !== "needs_review") {
    return NextResponse.json({ error: "Only photos awaiting review can be approved or rejected." }, { status: 409 });
  }

  if (action === "reject") {
    const { error: updateError } = await admin
      .from("photo_jobs")
      .update({ status: "rejected" })
      .eq("id", job.id);

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }

    return NextResponse.json({ id: job.id, status: "rejected" });
  }

  if (!job.finished_path) {
    return NextResponse.json({ error: "This photo has no edited image to approve. It can only be rejected." }, { status: 409 });
  }

  // Approved edits are copied into the Facebook-ready folder. Nothing is published.
  const destinationPath = `facebook-ready/${job.created_by}/${job.id}/edited.png`;
  if (job.finished_path !== destinationPath) {
    const { error: copyError } = await admin.storage
      .from("salon-photos")
      .copy(job.finished_path, destinationPath);

    if (copyError) {
      return NextResponse.json({ error: `Could not move approved image to Facebook-ready storage: ${copyError.message}` }, { status: 500 });
    }
  }

  const { error: updateError } = await admin
    .from("photo_jobs")
    .update({
      status: "finished",
      finished_path: destinationPath,
      review_reason: null,
      processed_at: new Date().toISOString(),
    })
    .eq("id", job.id);

  if (updateError) {
    if (job.finished_path !== destinationPath) {
      await admin.storage.from("salon-photos").remove([destinationPath]);
    }
    return NextResponse.json({ error: updateError.message }, { status: 500 });
  }

  if (job.finished_path !== destinationPath) {
    await admin.storage.from("salon-photos").remove([job.finished_path]);
  }

  return NextResponse.json({ id: job.id, status: "finished" });
}


export async function DELETE(request: Request) {
  const context = await getContext();
  if ("error" in context) return context.error;

  const { user, profile, admin } = context;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const payload = body as { id?: unknown };
  if (typeof payload.id !== "string" || !payload.id) {
    return NextResponse.json({ error: "A photo job ID is required." }, { status: 400 });
  }

  const { data: job, error: lookupError } = await admin
    .from("photo_jobs")
    .select("id,created_by,status,original_path,finished_path,processed_at")
    .eq("id", payload.id)
    .single();

  if (lookupError || !job) {
    return NextResponse.json({ error: "Photo not found." }, { status: 404 });
  }

  if (profile.role !== "owner" && job.created_by !== user.id) {
    return NextResponse.json({ error: "You can only delete photos you uploaded." }, { status: 403 });
  }

  if (["prechecking", "processing", "quality_check"].includes(job.status)) {
    return NextResponse.json({
      error: "This photo is still processing. Wait until processing finishes or fails before deleting it.",
    }, { status: 409 });
  }

  // Do not remove an individual source photo while its household group is still being generated.
  const { data: relatedPortraits, error: portraitLookupError } = await admin
    .from("household_portraits")
    .select("id,status")
    .contains("source_job_ids", [job.id]);

  if (portraitLookupError) {
    return NextResponse.json({ error: portraitLookupError.message }, { status: 500 });
  }

  const activePortrait = (relatedPortraits ?? []).find((portrait) =>
    ["queued", "processing"].includes(portrait.status)
  );
  if (activePortrait) {
    return NextResponse.json({
      error: "This dog photo is part of a household portrait that is still being generated. Wait for that portrait to finish before deleting this photo.",
    }, { status: 409 });
  }

  const storagePaths = [
    job.original_path,
    job.finished_path,
    originalThumbnailPath(job.created_by, job.id),
    editedThumbnailPath(job.created_by, job.id, job.processed_at),
    legacyEditedThumbnailPath(job.created_by, job.id),
    `processing/${job.created_by}/${job.id}/edited.png`,
    `needs-review/${job.created_by}/${job.id}/edited.png`,
    `facebook-ready/${job.created_by}/${job.id}/edited.png`,
  ].filter((path): path is string => Boolean(path));

  const uniquePaths = [...new Set(storagePaths)];
  if (uniquePaths.length) {
    const { error: storageError } = await admin.storage
      .from("salon-photos")
      .remove(uniquePaths);

    if (storageError) {
      return NextResponse.json({
        error: `Could not delete the stored photo files: ${storageError.message}`,
      }, { status: 500 });
    }
  }

  const { error: deleteError } = await admin
    .from("photo_jobs")
    .delete()
    .eq("id", job.id);

  if (deleteError) {
    return NextResponse.json({
      error: `The image files were removed, but the photo record could not be deleted: ${deleteError.message}`,
    }, { status: 500 });
  }

  return NextResponse.json({ id: job.id, deleted: true });
}
