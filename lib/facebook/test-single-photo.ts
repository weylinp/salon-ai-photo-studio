import { inngest } from "@/lib/inngest";
import { getEligibleFacebookPhotos, publishSingleFacebookPhoto } from "@/lib/facebook/publish-daily-album";

// Explicit event-triggered safety test: publishes at most one eligible photo.
// This is separate from the daily cron and does not run unless this event is sent.
export const testSingleFacebookPhotoJob = inngest.createFunction(
  {
    id: "test-single-facebook-photo",
    retries: 0,
    concurrency: { limit: 1 },
  },
  { event: "facebook/test-single-photo" },
  async ({ step }) => {
    const jobs = await step.run("load-approved-photos-for-single-photo-test", () =>
      getEligibleFacebookPhotos()
    );
    if (!jobs.length) return { status: "no_photos", photoCount: 0 };

    const result = await step.run("publish-exactly-one-facebook-photo", () =>
      publishSingleFacebookPhoto(jobs[0])
    );
    const status = "status" in result && result.status === "failed" ? "failed" : "published";
    return { status, photoCount: 1, post: result };
  }
);
