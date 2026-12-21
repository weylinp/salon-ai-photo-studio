import { createAdminClient } from "@/lib/supabase/admin";
import { decryptFacebookToken } from "@/lib/facebook/crypto";

const GRAPH_VERSION = "v27.0";
const TIME_ZONE = "America/Chicago";

function localDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return { year: values.year, month: values.month, day: values.day };
}

function localDayUtcBounds(date: Date) {
  const { year, month, day } = localDateParts(date);
  // Use the IANA timezone offset at local midnight; this handles CST/CDT.
  const probe = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), 12));
  const localString = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    timeZoneName: "longOffset",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(probe);
  const offset = localString.match(/GMT([+-])(\d{2}):(\d{2})/);
  if (!offset) throw new Error("Could not determine the Central Time offset.");
  const minutes = (Number(offset[2]) * 60 + Number(offset[3])) * (offset[1] === "+" ? 1 : -1);
  const start = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)) - minutes * 60_000);
  const end = new Date(start.getTime() + 24 * 60 * 60_000);
  return { localDate: `${year}-${month}-${day}`, start: start.toISOString(), end: end.toISOString() };
}

async function graphPost(url: string, body: FormData | URLSearchParams) {
  const response = await fetch(url, { method: "POST", body, cache: "no-store" });
  const json = await response.json();
  if (!response.ok || json.error) {
    throw new Error(json.error?.message || `Facebook Graph API returned ${response.status}.`);
  }
  return json;
}

export async function publishDailyFacebookAlbum(now = new Date()) {
  const admin = createAdminClient();
  const bounds = localDayUtcBounds(now);
  const { data: connection, error: connectionError } = await admin
    .from("facebook_page_connection")
    .select("page_id,page_name,encrypted_page_token")
    .eq("id", 1)
    .maybeSingle();
  if (connectionError || !connection) throw new Error("Facebook Page is not connected.");

  const pageToken = decryptFacebookToken(connection.encrypted_page_token);
  const { data: jobs, error: jobsError } = await admin
    .from("photo_jobs")
    .select("id,created_by,finished_path,processed_at,original_filename")
    .eq("status", "finished")
    .like("finished_path", "facebook-ready/%")
    // Include any finished photos not yet published, including late approvals from
    // previous days. They roll into the next 7 PM album instead of being stranded.
    .lte("processed_at", now.toISOString())
    .order("processed_at", { ascending: true });
  if (jobsError) throw jobsError;
  if (!jobs?.length) return { status: "no_photos", localDate: bounds.localDate, photoCount: 0 };

  const { data: existingAlbum, error: albumLookupError } = await admin
    .from("facebook_daily_albums")
    .select("*")
    .eq("local_date", bounds.localDate)
    .maybeSingle();
  if (albumLookupError) throw albumLookupError;
  if (existingAlbum?.status === "published") {
    return { status: "already_published", localDate: bounds.localDate, photoCount: existingAlbum.photo_count };
  }

  if (!existingAlbum) {
    const { error } = await admin.from("facebook_daily_albums").insert({
      local_date: bounds.localDate,
      status: "pending",
      photo_count: 0,
    });
    if (error && error.code !== "23505") throw error;
  }

  let albumId = existingAlbum?.facebook_album_id as string | null;
  if (!albumId) {
    // Claim album creation before calling Facebook. If the process dies after
    // Facebook creates it but before we save its ID, do not blindly create a duplicate.
    if (existingAlbum?.status === "publishing") {
      throw new Error("Album creation may have reached Facebook but its ID was not saved. Check the Page before retrying.");
    }
    const { error: claimError } = await admin.from("facebook_daily_albums")
      .update({ status: "publishing", last_error: null })
      .eq("local_date", bounds.localDate);
    if (claimError) throw claimError;
    const albumForm = new URLSearchParams({
      name: `The Crooked Tail — ${bounds.localDate}`,
      message: `Today's freshly groomed pups at The Crooked Tail! 🐾`,
      access_token: pageToken,
    });
    const album = await graphPost(
      `https://graph.facebook.com/${GRAPH_VERSION}/${connection.page_id}/albums`,
      albumForm
    );
    if (typeof album.id !== "string") throw new Error("Facebook created no album ID.");
    albumId = album.id;
    const { error } = await admin.from("facebook_daily_albums").update({
      facebook_album_id: albumId,
      status: "publishing",
      last_error: null,
    }).eq("local_date", bounds.localDate);
    if (error) throw error;
  }

  let publishedCount = 0;
  for (const job of jobs) {
    const { data: prior } = await admin.from("facebook_album_photos")
      .select("status")
      .eq("job_id", job.id)
      .maybeSingle();
    if (prior?.status === "published") {
      publishedCount++;
      continue;
    }
    if (prior?.status === "uploading") {
      throw new Error(`Photo ${job.id} may already have reached Facebook but its ID was not saved. Check the album before retrying.`);
    }

    // Claim before upload. An uncertain outcome is held for manual reconciliation
    // rather than automatically uploading the same image twice.
    const { error: claimPhotoError } = await admin.from("facebook_album_photos").upsert({
      job_id: job.id,
      local_date: bounds.localDate,
      status: "uploading",
      last_error: null,
    }, { onConflict: "job_id" });
    if (claimPhotoError) throw claimPhotoError;

    const { data: file, error: downloadError } = await admin.storage
      .from("salon-photos")
      .download(job.finished_path);
    if (downloadError || !file) {
      await admin.from("facebook_album_photos").update({
        status: "failed",
        last_error: downloadError?.message || "file missing",
      }).eq("job_id", job.id);
      throw new Error(`Could not download approved photo ${job.id}: ${downloadError?.message || "file missing"}`);
    }

    const form = new FormData();
    form.set("source", new Blob([await file.arrayBuffer()], { type: "image/png" }), "edited.png");
    form.set("published", "true");
    form.set("access_token", pageToken);
    const photo = await graphPost(
      `https://graph.facebook.com/${GRAPH_VERSION}/${albumId}/photos`,
      form
    );
    if (typeof photo.id !== "string") {
      await admin.from("facebook_album_photos").update({
        status: "failed",
        last_error: "Facebook returned no photo ID.",
      }).eq("job_id", job.id);
      throw new Error(`Facebook returned no photo ID for ${job.id}.`);
    }

    const { error: saveError } = await admin.from("facebook_album_photos").upsert({
      job_id: job.id,
      local_date: bounds.localDate,
      facebook_photo_id: photo.id,
      status: "published",
      last_error: null,
      published_at: new Date().toISOString(),
    }, { onConflict: "job_id" });
    if (saveError) throw saveError;
    publishedCount++;
  }

  const { error: finishError } = await admin.from("facebook_daily_albums").update({
    status: "published",
    photo_count: publishedCount,
    last_error: null,
    published_at: new Date().toISOString(),
  }).eq("local_date", bounds.localDate);
  if (finishError) throw finishError;

  return { status: "published", localDate: bounds.localDate, albumId, photoCount: publishedCount };
}
