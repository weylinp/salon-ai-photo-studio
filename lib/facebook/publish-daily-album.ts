import { crc32 } from "node:zlib";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptFacebookToken } from "@/lib/facebook/crypto";

const GRAPH_VERSION = "v27.0";

type FacebookReadyPhoto = {
  id: string;
  finished_path: string;
  processed_at: string;
};

// Add IPTC's generative-edit disclosure to the upload copy only. Inserting
// PNG iTXt before IDAT keeps the compressed pixels and other chunks intact.
function facebookUpload(bytes: ArrayBuffer) {
  const png = Buffer.from(bytes);
  const original = () => new Blob([bytes], { type: "image/png" });
  if (png.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return original();

  let insertAt = 0;
  for (let offset = 8; offset + 12 <= png.length;) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("ascii", offset + 4, offset + 8);
    const next = offset + length + 12;
    if (next > png.length) return original();
    // Preserve signed C2PA manifests and avoid conflicting XMP packets.
    if (type === "caBX" || (type === "iTXt" &&
        png.toString("ascii", offset + 8, offset + 26) === "XML:com.adobe.xmp\0")) return original();
    if (!insertAt && type === "IDAT") insertAt = offset;
    offset = next;
  }
  if (!insertAt) return original();

  const xmp = `<x:xmpmeta xmlns:x="adobe:ns:meta/">
    <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
      <rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"
        Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia"/>
    </rdf:RDF>
  </x:xmpmeta>`;
  const data = Buffer.from("iTXtXML:com.adobe.xmp\0\0\0\0\0" + xmp);
  const chunk = Buffer.alloc(data.length + 8);
  chunk.writeUInt32BE(data.length - 4, 0);
  data.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(data), data.length + 4);
  if (png.length + chunk.length >= 10_000_000) return original();
  return new Blob([png.subarray(0, insertAt), chunk, png.subarray(insertAt)], { type: "image/png" });
}

class FacebookGraphApiError extends Error {}

async function graphPost(url: string, body: FormData) {
  // A received HTTP/API error is a definite rejection and can be retried later.
  // A fetch/network exception is ambiguous: Facebook may have accepted the post.
  const response = await fetch(url, { method: "POST", body, cache: "no-store" });
  let json: any;
  try {
    json = await response.json();
  } catch {
    if (!response.ok) {
      throw new FacebookGraphApiError(`Facebook Graph API returned ${response.status}.`);
    }
    throw new Error("Facebook returned an unreadable response; publication outcome is uncertain.");
  }
  if (!response.ok || json.error) {
    throw new FacebookGraphApiError(json.error?.message || `Facebook Graph API returned ${response.status}.`);
  }
  return json;
}

function chicagoLocalDate() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function chicagoMidnightUtc(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  const target = Date.UTC(year, month - 1, day);
  let guess = target;

  // Resolve Chicago midnight to UTC without assuming a fixed offset.
  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Chicago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(guess));
    const values = Object.fromEntries(parts.map((part) => [part.type, Number(part.value)]));
    const represented = Date.UTC(values.year, values.month - 1, values.day, values.hour, values.minute, values.second);
    guess += target - represented;
  }
  return new Date(guess);
}

export async function getEligibleFacebookPhotos() {
  const admin = createAdminClient();
  const today = chicagoLocalDate();
  const [year, month, day] = today.split("-").map(Number);
  const nextDate = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
  const startOfToday = chicagoMidnightUtc(today);
  const startOfTomorrow = chicagoMidnightUtc(nextDate);

  const { data: jobs, error } = await admin
    .from("photo_jobs")
    .select("id,finished_path,processed_at")
    .eq("status", "finished")
    .like("finished_path", "facebook-ready/%")
    .gte("processed_at", startOfToday.toISOString())
    .lt("processed_at", startOfTomorrow.toISOString())
    .order("processed_at", { ascending: true })
    .order("id");
  if (error) throw error;

  if (!jobs?.length) return [];
  const { data: tracked, error: trackingError } = await admin
    .from("facebook_post_photos")
    .select("job_id,status")
    .in("job_id", jobs.map(job => job.id));
  if (trackingError) throw trackingError;

  const statuses = new Map((tracked || []).map((row) => [row.job_id, row.status]));
  // Never retry an ambiguous upload automatically: Facebook may already have
  // accepted it. Hold that photo for manual reconciliation, but let other
  // approved photos continue through the daily queue.
  return (jobs || []).filter((job) => {
    const status = statuses.get(job.id);
    return status !== "published" && status !== "uploading";
  }) as FacebookReadyPhoto[];
}

export async function getEligibleFacebookPhotoById(jobId: string) {
  const admin = createAdminClient();
  const { data: job, error } = await admin
    .from("photo_jobs")
    .select("id,finished_path,processed_at")
    .eq("id", jobId)
    .eq("status", "finished")
    .like("finished_path", "facebook-ready/%")
    .lte("processed_at", new Date().toISOString())
    .maybeSingle();
  if (error) throw error;
  if (!job) return null;

  // A selected-photo test must inspect only the selected job. An unrelated
  // uploading record must never block this photo or risk publishing another.
  const { data: tracked, error: trackingError } = await admin
    .from("facebook_post_photos")
    .select("status")
    .eq("job_id", jobId)
    .maybeSingle();
  if (trackingError) throw trackingError;
  if (tracked?.status === "published" || tracked?.status === "uploading") return null;

  return job as FacebookReadyPhoto;
}

export async function publishSingleFacebookPhoto(job: FacebookReadyPhoto) {
  const admin = createAdminClient();
  const { data: connection, error: connectionError } = await admin
    .from("facebook_page_connection")
    .select("page_id,encrypted_page_token")
    .eq("id", 1)
    .maybeSingle();
  if (connectionError || !connection) throw new Error("Facebook Page is not connected.");

  // Claim the photo before contacting Facebook. Uncertain outcomes are held for
  // manual reconciliation rather than risking an accidental duplicate post.
  const { data: prior, error: priorError } = await admin
    .from("facebook_post_photos")
    .select("status")
    .eq("job_id", job.id)
    .maybeSingle();
  if (priorError) throw priorError;
  if (prior?.status === "published" || prior?.status === "uploading") {
    throw new Error(`Photo ${job.id} is already published or may have reached Facebook; check the Page before retrying.`);
  }

  const claim = {
    job_id: job.id,
    local_date: chicagoLocalDate(),
    status: "uploading",
    last_error: null,
  };
  const result = prior
    ? await admin.from("facebook_post_photos").update(claim)
        .eq("job_id", job.id).eq("status", "failed").select("job_id").single()
    : await admin.from("facebook_post_photos").insert(claim);
  if (result.error) throw result.error;

  const { data: file, error: downloadError } = await admin.storage
    .from("salon-photos")
    .download(job.finished_path);
  if (downloadError || !file) {
    const message = `Could not download approved photo ${job.id}: ${downloadError?.message || "file missing"}`;
    const { error: markFailedError } = await admin.from("facebook_post_photos").update({
      status: "failed",
      last_error: message.slice(0, 1000),
    }).eq("job_id", job.id);
    if (markFailedError) throw markFailedError;
    // No Facebook request was made, so this failure is safe to skip and retry later.
    return { jobId: job.id, status: "failed", error: message };
  }

  const form = new FormData();
  form.set("source", facebookUpload(await file.arrayBuffer()), "edited.png");
  form.set("published", "true");
  form.set("caption", "Another freshly groomed pup at The Crooked Tail! 🐾\n\nPhoto edited with AI.");
  form.set("access_token", decryptFacebookToken(connection.encrypted_page_token));

  let photo: any;
  try {
    photo = await graphPost(
      `https://graph.facebook.com/${GRAPH_VERSION}/${connection.page_id}/photos`,
      form
    );
  } catch (error) {
    if (error instanceof FacebookGraphApiError) {
      const { error: markFailedError } = await admin.from("facebook_post_photos").update({
        status: "failed",
        last_error: error.message.slice(0, 1000),
      }).eq("job_id", job.id);
      if (markFailedError) throw markFailedError;
      // Definite rejection: report it without stopping the remaining queue.
      return { jobId: job.id, status: "failed", error: error.message };
    }
    // Network errors and unreadable successful responses remain "uploading":
    // Facebook may have accepted the post, so an automatic retry could duplicate it.
    throw error;
  }
  if (typeof photo.id !== "string") {
    throw new Error(`Facebook returned no photo ID for ${job.id}; check the Page before retrying.`);
  }

  const { error: saveError } = await admin.from("facebook_post_photos").update({
    facebook_photo_id: photo.id,
    status: "published",
    last_error: null,
    published_at: new Date().toISOString(),
  }).eq("job_id", job.id);
  if (saveError) throw saveError;
  return { jobId: job.id, facebookPhotoId: photo.id };
}
