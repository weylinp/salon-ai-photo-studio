import { createAdminClient } from "@/lib/supabase/admin";
import { decryptFacebookToken } from "@/lib/facebook/crypto";

const GRAPH_VERSION = "v27.0";

type FacebookReadyPhoto = {
  id: string;
  finished_path: string;
  processed_at: string;
};

async function graphPost(url: string, body: FormData) {
  const response = await fetch(url, { method: "POST", body, cache: "no-store" });
  const json = await response.json();
  if (!response.ok || json.error) {
    throw new Error(json.error?.message || `Facebook Graph API returned ${response.status}.`);
  }
  return json;
}

export async function getEligibleFacebookPhotos() {
  const admin = createAdminClient();
  const { data: jobs, error } = await admin
    .from("photo_jobs")
    .select("id,finished_path,processed_at")
    .eq("status", "finished")
    .like("finished_path", "facebook-ready/%")
    .lte("processed_at", new Date().toISOString())
    .order("processed_at", { ascending: true });
  if (error) throw error;

  const { data: tracked, error: trackingError } = await admin
    .from("facebook_post_photos")
    .select("job_id,status");
  if (trackingError) throw trackingError;

  const statuses = new Map((tracked || []).map((row) => [row.job_id, row.status]));
  for (const job of jobs || []) {
    if (statuses.get(job.id) === "uploading") {
      throw new Error(`Photo ${job.id} may already have reached Facebook. Check the Page before retrying.`);
    }
  }
  return (jobs || []).filter((job) => statuses.get(job.id) !== "published") as FacebookReadyPhoto[];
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
    local_date: new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" }),
    status: "uploading",
    last_error: null,
  };
  const { error: claimError } = prior
    ? await admin.from("facebook_post_photos").update(claim).eq("job_id", job.id)
    : await admin.from("facebook_post_photos").insert(claim);
  if (claimError) throw claimError;

  const { data: file, error: downloadError } = await admin.storage
    .from("salon-photos")
    .download(job.finished_path);
  if (downloadError || !file) {
    await admin.from("facebook_post_photos").update({
      status: "failed",
      last_error: downloadError?.message || "file missing",
    }).eq("job_id", job.id);
    throw new Error(`Could not download approved photo ${job.id}: ${downloadError?.message || "file missing"}`);
  }

  const form = new FormData();
  form.set("source", new Blob([await file.arrayBuffer()], { type: "image/png" }), "edited.png");
  form.set("published", "true");
  form.set("message", "Another freshly groomed pup at The Crooked Tail! 🐾");
  form.set("access_token", decryptFacebookToken(connection.encrypted_page_token));

  const photo = await graphPost(
    `https://graph.facebook.com/${GRAPH_VERSION}/${connection.page_id}/photos`,
    form
  );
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
