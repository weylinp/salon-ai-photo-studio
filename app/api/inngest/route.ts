import { serve } from "inngest/next";
import { inngest } from "@/lib/inngest";
import { processPhoto } from "@/lib/process-photo";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [processPhoto]
});
