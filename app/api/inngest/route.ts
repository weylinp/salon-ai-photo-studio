import { serve } from "inngest/next";
import { inngest } from "@/lib/inngest";
import { processPhoto } from "@/lib/process-photo";
import { processHouseholdPortrait } from "@/lib/process-household-portrait";
import { publishDailyFacebookPhotosJob, publishFacebookBatch } from "@/lib/facebook/daily-album";
import { testSingleFacebookPhotoJob } from "@/lib/facebook/test-single-photo";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [processPhoto, processHouseholdPortrait, publishDailyFacebookPhotosJob, publishFacebookBatch, testSingleFacebookPhotoJob]
});
