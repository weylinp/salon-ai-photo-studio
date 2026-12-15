import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { inngest } from "@/lib/inngest";
import { createPhotoThumbnail, householdThumbnailPath } from "@/lib/image-thumbnails";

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
  const { data: existing } = await bucket.createSignedUrl(thumbnailPath, 60 * 60);
  if (existing?.signedUrl) return existing.signedUrl;

  const { data: source, error: downloadError } = await bucket.download(sourcePath);
  if (downloadError || !source) {
    console.error("Could not load household image for thumbnail:", downloadError?.message);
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
      console.error("Could not save household thumbnail:", uploadError.message);
      return sourceFallback();
    }
    const { data: signed } = await bucket.createSignedUrl(thumbnailPath, 60 * 60);
    return signed?.signedUrl ?? sourceFallback();
  } catch (error) {
    console.error("Household thumbnail generation failed:", error);
    return sourceFallback();
  }
}

async function getWorkspaceContext() {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Sign in required" }, { status: 401 }) };

  const admin = createAdminClient();
  const { data: profile, error } = await admin
    .from("employee_profiles")
    .select("role,active")
    .eq("user_id", user.id)
    .single();

  if (error || !profile?.active) {
    return { error: NextResponse.json({ error: "Active employee account required" }, { status: 403 }) };
  }
  if (!["owner", "employee"].includes(profile.role)) {
    return { error: NextResponse.json({ error: "Salon workspace access required" }, { status: 403 }) };
  }
  return { user, profile, admin };
}

export async function GET(request: Request) {
  const context = await getWorkspaceContext();
  if ("error" in context) return context.error;
  const { user, profile, admin } = context;

  const url = new URL(request.url);
  const metadataOnly = url.searchParams.get("metadataOnly") === "1";
  const ids = (url.searchParams.get("ids") || "").split(",").filter(Boolean);

  let query = admin
    .from("household_portraits")
    .select("id,created_by,household_label,source_job_ids,season,style,status,finished_path,review_reason,created_at,processed_at")
    .order("created_at", { ascending: false })
    .limit(30);
  if (profile.role !== "owner") query = query.eq("created_by", user.id);
  if (ids.length) query = query.in("id", ids);

  const { data: portraits, error } = await query;

  if (error) {
    return NextResponse.json({
      error: error.message.includes("household_portraits")
        ? "Household portrait database setup is not complete. Run the supplied Supabase SQL migration first."
        : error.message,
    }, { status: 500 });
  }

  if (metadataOnly) {
    return NextResponse.json((portraits ?? []).map((portrait) => ({
      id: portrait.id,
      status: portrait.status,
      review_reason: portrait.review_reason,
      finished_path: portrait.finished_path,
      processed_at: portrait.processed_at,
    })));
  }

  const enriched = await Promise.all((portraits ?? []).map(async (portrait) => {
    const [image, download, thumbnailUrl] = portrait.finished_path
      ? await Promise.all([
          admin.storage.from("salon-photos").createSignedUrl(portrait.finished_path, 60 * 60),
          admin.storage.from("salon-photos").createSignedUrl(
            portrait.finished_path, 60 * 60,
            { download: `${portrait.household_label || "household"}-portrait.png` }
          ),
          createOrGetThumbnailUrl(
            admin,
            portrait.finished_path,
            householdThumbnailPath(portrait.created_by, portrait.id)
          ),
        ])
      : [{ data: null }, { data: null }, null];

    return {
      id: portrait.id,
      household_label: portrait.household_label,
      source_count: portrait.source_job_ids?.length ?? 0,
      season: portrait.season,
      style: portrait.style,
      status: portrait.status,
      review_reason: portrait.review_reason,
      created_at: portrait.created_at,
      processed_at: portrait.processed_at,
      finished_path: portrait.finished_path,
      finished_url: image.data?.signedUrl ?? null,
      finished_thumb_url: thumbnailUrl,
      finished_download_url: download.data?.signedUrl ?? null,
      image_urls_expires_at: new Date(Date.now() + 55 * 60 * 1000).toISOString(),
    };
  }));

  return NextResponse.json(enriched);
}

export async function POST(request: Request) {
  const context = await getWorkspaceContext();
  if ("error" in context) return context.error;
  const { user, profile, admin } = context;

  let body: any;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "Invalid request body." }, { status: 400 }); }

  const ids = body?.source_job_ids;
  const season = String(body?.season || "winter");
  const style = String(body?.style || "realistic");
  const householdLabel = String(body?.household_label || "Household").trim().slice(0, 80);

  if (!Array.isArray(ids) || ids.length < 2 || ids.length > 6 ||
      ids.some((id: unknown) => typeof id !== "string") ||
      new Set(ids).size !== ids.length) {
    return NextResponse.json({ error: "Select between 2 and 6 different finished dog photos." }, { status: 400 });
  }
  if (!["winter", "spring", "summer", "fall"].includes(season) ||
      !["realistic", "playful"].includes(style)) {
    return NextResponse.json({ error: "Invalid seasonal style selection." }, { status: 400 });
  }

  const { data: jobs, error: jobsError } = await admin
    .from("photo_jobs")
    .select("id,created_by,status,finished_path")
    .in("id", ids);

  if (jobsError) return NextResponse.json({ error: jobsError.message }, { status: 500 });
  if (!jobs || jobs.length !== ids.length ||
      jobs.some((job) => job.status !== "finished" || !job.finished_path ||
        (profile.role !== "owner" && job.created_by !== user.id))) {
    return NextResponse.json({
      error: "Every selected dog must have a finished individual portrait first. Refresh and try again.",
    }, { status: 409 });
  }

  const { data: portrait, error: insertError } = await admin
    .from("household_portraits")
    .insert({
      created_by: user.id,
      household_label: householdLabel || "Household",
      source_job_ids: ids,
      season,
      style,
      status: "queued",
    })
    .select("id")
    .single();

  if (insertError || !portrait) {
    return NextResponse.json({
      error: insertError?.message?.includes("household_portraits")
        ? "Household portrait database setup is not complete. Run the supplied Supabase SQL migration first."
        : insertError?.message || "Could not create household portrait request.",
    }, { status: 500 });
  }

  try {
    await inngest.send({
      name: "salon/household-portrait.requested",
      data: { portraitId: portrait.id },
    });
  } catch {
    await admin.from("household_portraits")
      .update({ status: "failed", review_reason: "Could not start the background processing queue." })
      .eq("id", portrait.id);
    return NextResponse.json({ error: "The portrait was saved, but the processing queue could not be reached." }, { status: 503 });
  }

  return NextResponse.json({ id: portrait.id, status: "queued" }, { status: 202 });
}


export async function DELETE(request: Request) {
  const context = await getWorkspaceContext();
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
    return NextResponse.json({ error: "A household portrait ID is required." }, { status: 400 });
  }

  const { data: portrait, error: lookupError } = await admin
    .from("household_portraits")
    .select("id,created_by,status,finished_path")
    .eq("id", payload.id)
    .single();

  if (lookupError || !portrait) {
    return NextResponse.json({ error: "Household portrait not found." }, { status: 404 });
  }

  if (profile.role !== "owner" && portrait.created_by !== user.id) {
    return NextResponse.json({ error: "You can only delete household portraits you created." }, { status: 403 });
  }

  if (["queued", "processing"].includes(portrait.status)) {
    return NextResponse.json({
      error: "This household portrait is still processing. Wait until it finishes or fails before deleting it.",
    }, { status: 409 });
  }

  if (portrait.finished_path) {
    const { error: storageError } = await admin.storage
      .from("salon-photos")
      .remove([
        portrait.finished_path,
        householdThumbnailPath(portrait.created_by, portrait.id),
      ]);

    if (storageError) {
      return NextResponse.json({ error: `Could not delete the household image: ${storageError.message}` }, { status: 500 });
    }
  }

  const { error: deleteError } = await admin
    .from("household_portraits")
    .delete()
    .eq("id", portrait.id);

  if (deleteError) {
    return NextResponse.json({ error: deleteError.message }, { status: 500 });
  }

  return NextResponse.json({ id: portrait.id, deleted: true });
}
