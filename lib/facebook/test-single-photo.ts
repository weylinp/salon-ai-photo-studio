import { inngest } from "@/lib/inngest";
import { getEligibleFacebookPhotos, publishSingleFacebookPhoto } from "@/lib/facebook/publish-daily-album";

// Explicit event-triggered safety test: publishes only the specifically selected job.
export const testSingleFacebookPhotoJob = inngest.createFunction(
  {
    id: "test-single-facebook-photo",
    retries: 0,
    concurrency: { limit: 1 },
  },
  { event: "facebook/test-single-photo" },
  async ({ event, step }) => {
    const jobId = event.data?.jobId;
    if (typeof jobId !== "string" || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(jobId)) {
      return { status: "invalid_photo", photoCount: 0 };
    }

    const jobs = await step.run("verify-selected-approved-photo", () => getEligibleFacebookPhotos());
    const selected = jobs.find((job) => job.id === jobId);
    if (!selected) return { status: "photo_not_eligible", photoCount: 0 };

    const result = await step.run("publish-exactly-selected-facebook-photo", () =>
      publishSingleFacebookPhoto(selected)
    );
    const status = "status" in result && result.status === "failed" ? "failed" : "published";
    return { status, photoCount: 1, post: result };
  }
);
