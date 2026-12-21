import { serve } from "inngest/next";
import { inngest } from "@/lib/inngest";
import { processPhoto } from "@/lib/process-photo";
import { processHouseholdPortrait } from "@/lib/process-household-portrait";
import { publishDailyFacebookAlbumJob } from "@/lib/facebook/daily-album";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [processPhoto, processHouseholdPortrait, publishDailyFacebookAlbumJob]
});
