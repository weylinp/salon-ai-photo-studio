import { inngest } from "@/lib/inngest";
import { getEligibleFacebookPhotos, publishSingleFacebookPhoto } from "@/lib/facebook/publish-daily-album";

export const publishDailyFacebookPhotosJob = inngest.createFunction(
  {
    id: "publish-daily-facebook-photos",
    retries: 2,
    concurrency: { limit: 1 },
  },
  { cron: "TZ=America/Chicago 0 18 * * *" },
  async ({ step }) => {
    const jobs = await step.run("load-approved-photos-for-today", () => getEligibleFacebookPhotos());
    if (!jobs.length) return { status: "no_photos", photoCount: 0 };

    const published = [];
    for (let index = 0; index < jobs.length; index++) {
      if (index > 0) {
        await step.sleep(`wait-10-minutes-before-photo-${index + 1}`, "10m");
      }
      const result = await step.run(`publish-facebook-photo-${index + 1}`, () =>
        publishSingleFacebookPhoto(jobs[index])
      );
      published.push(result);
    }
    return { status: "published", photoCount: published.length, posts: published };
  }
);
