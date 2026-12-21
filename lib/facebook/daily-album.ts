import { inngest } from "@/lib/inngest";
import { publishDailyFacebookAlbum } from "@/lib/facebook/publish-daily-album";

export const publishDailyFacebookAlbumJob = inngest.createFunction(
  {
    id: "publish-daily-facebook-album",
    retries: 2,
    concurrency: { limit: 1 },
  },
  { cron: "TZ=America/Chicago 0 19 * * *" },
  async ({ step }) => {
    return step.run("publish-approved-photos-to-facebook-album", async () =>
      publishDailyFacebookAlbum()
    );
  }
);
