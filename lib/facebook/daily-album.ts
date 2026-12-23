import { inngest } from "@/lib/inngest";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getEligibleFacebookPhotoById,
  getEligibleFacebookPhotos,
  publishSingleFacebookPhoto,
} from "@/lib/facebook/publish-daily-album";

type Batch = Awaited<ReturnType<typeof getEligibleFacebookPhotos>>;

export const publishDailyFacebookPhotosJob = inngest.createFunction(
  { id: "publish-daily-facebook-photos", retries: 2, concurrency: { limit: 1 } },
  { cron: "TZ=America/Chicago 0 18 * * *" },
  async ({ step }) => {
    const jobs = await step.run("load-approved-photos-for-today", () => getEligibleFacebookPhotos());
    if (!jobs.length) return { status: "no_photos", photoCount: 0 };
    await step.sendEvent("queue-todays-photos", {
      name: "facebook/publish-batch",
      data: { jobs },
    });
    return { status: "queued", photoCount: jobs.length };
  }
);

// Sleeping runs release their concurrency slot. Check the last successful post
// inside the serialized publish step so overlapping batches share one clock.
async function tryPhoto(expected: Batch[number]) {
  const job = await getEligibleFacebookPhotoById(expected.id);
  if (!job || job.finished_path !== expected.finished_path || job.processed_at !== expected.processed_at) {
    return { status: "skipped", waitMs: 0 };
  }
  const { data, error } = await createAdminClient().from("facebook_post_photos")
    .select("published_at").eq("status", "published")
    .order("published_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  if (error) throw error;
  if (data?.published_at) {
    const waitMs = Date.parse(data.published_at) + 600_000 - Date.now();
    if (waitMs > 0) return { status: "waiting", waitMs };
  }
  const result = await publishSingleFacebookPhoto(job);
  return { status: "status" in result ? result.status : "published", waitMs: 0 };
}

export const publishFacebookBatch = inngest.createFunction(
  { id: "publish-facebook-batch", retries: 2, concurrency: { limit: 1 } },
  { event: "facebook/publish-batch" },
  async ({ event, step }) => {
    const jobs: Batch = event.data.jobs;
    const results = [];
    for (const job of jobs) {
      for (let attempt = 0; ; attempt++) {
        const key = job.id + "-" + attempt;
        const result = await step.run("publish-" + key, () => tryPhoto(job));
        if (!result.waitMs) {
          results.push({ id: job.id, status: result.status });
          break;
        }
        await step.sleep("wait-" + key, Math.ceil(result.waitMs / 1000) * 1000);
      }
    }
    return results;
  }
);
