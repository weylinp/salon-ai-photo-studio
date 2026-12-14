import { inngest } from "@/lib/inngest";
import { createAdminClient } from "@/lib/supabase/admin";
import { createOpenAIClient } from "@/lib/openai";
import { householdPortraitPrompt } from "@/lib/prompts";
import { toFile } from "openai";

function parseJson(text: string): any {
  const cleaned = text.replace(/```json|```/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("AI response was not valid JSON.");
  return JSON.parse(cleaned.slice(start, end + 1));
}

export const processHouseholdPortrait = inngest.createFunction(
  {
    id: "process-household-portrait",
    retries: 2,
    concurrency: { limit: 2 },
  },
  { event: "salon/household-portrait.requested" },
  async ({ event, step }) => {
    const portraitId = event.data.portraitId as string;
    const admin = createAdminClient();

    const portrait = await step.run("load-household-portrait", async () => {
      const { data, error } = await admin
        .from("household_portraits")
        .select("*")
        .eq("id", portraitId)
        .single();
      if (error || !data) throw new Error("Household portrait request not found.");
      return data;
    });

    await step.run("mark-household-portrait-processing", async () => {
      const { error } = await admin
        .from("household_portraits")
        .update({ status: "processing", review_reason: null })
        .eq("id", portraitId);
      if (error) throw error;
    });

    try {
      return await step.run("generate-check-and-save-household-portrait", async () => {
        const sourceIds = portrait.source_job_ids as string[];
        if (!Array.isArray(sourceIds) || sourceIds.length < 2 || sourceIds.length > 6) {
          throw new Error("A household portrait must contain between 2 and 6 dogs.");
        }

        const { data: sourceJobs, error: sourceError } = await admin
          .from("photo_jobs")
          .select("id,status,finished_path")
          .in("id", sourceIds);
        if (sourceError || !sourceJobs || sourceJobs.length !== sourceIds.length) {
          throw new Error("One or more selected dog photos could not be found.");
        }

        const jobsById = new Map(sourceJobs.map((job) => [job.id, job]));
        const orderedJobs = sourceIds.map((id) => jobsById.get(id));
        if (orderedJobs.some((job) => !job || job.status !== "finished" || !job.finished_path)) {
          throw new Error("Every selected dog must have a finished individual portrait first.");
        }

        const references = await Promise.all(
          orderedJobs.map(async (job, index) => {
            const { data, error } = await admin.storage.from("salon-photos").download(job!.finished_path);
            if (error || !data) throw new Error(`Could not load dog photo ${index + 1}.`);
            const buffer = Buffer.from(await data.arrayBuffer());
            return {
              buffer,
              base64: buffer.toString("base64"),
              file: await toFile(buffer, `household-dog-${index + 1}.png`, { type: "image/png" }),
            };
          })
        );

        const openai = createOpenAIClient();
        const generated = await openai.images.edit({
          model: process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.5-sunburst",
          image: references.map((reference) => reference.file),
          prompt: householdPortraitPrompt(portrait.season, portrait.style, references.length),
          size: "1024x1024",
          quality: "high",
          output_format: "png",
        });

        const outputBase64 = generated.data?.[0]?.b64_json;
        if (!outputBase64) throw new Error("Image API returned no household portrait.");
        const outputBuffer = Buffer.from(outputBase64, "base64");

        const qaContent: any[] = [
          {
            type: "input_text",
            text:
              `Compare the ${references.length} individual dog reference portraits with the final combined portrait. Each reference image contains one distinct dog. Confirm that the final image includes exactly ${references.length} dogs, with every individual dog represented once. Check each dog's identifying coat color, markings, face, ears, body proportions, and recognizable features against its own reference. The dogs must remain distinct individuals: do not merge their features, omit one, duplicate one, or add an extra dog. Also confirm the composition looks like one natural group photograph. Return only JSON with keys: dog_count (integer), all_dogs_present (boolean), identities_preserved (boolean), no_duplicates (boolean), reason (string).`,
          },
          ...references.map((reference) => ({
            type: "input_image",
            detail: "high",
            image_url: `data:image/png;base64,${reference.base64}`,
          })),
          {
            type: "input_image",
            detail: "high",
            image_url: `data:image/png;base64,${outputBase64}`,
          },
        ];

        const qaResponse = await openai.responses.create({
          model: process.env.OPENAI_VISION_MODEL || "gpt-5.5",
          input: [{ role: "user", content: qaContent }],
        });
        const qa = parseJson(qaResponse.output_text);
        const passed =
          Number(qa.dog_count) === references.length &&
          qa.all_dogs_present === true &&
          qa.identities_preserved === true &&
          qa.no_duplicates === true;

        const outputPath = `household-portraits/${portrait.created_by}/${portraitId}/edited.png`;
        const { error: storageError } = await admin.storage
          .from("salon-photos")
          .upload(outputPath, outputBuffer, { contentType: "image/png", upsert: true });
        if (storageError) throw storageError;

        const { error: updateError } = await admin
          .from("household_portraits")
          .update({
            status: passed ? "finished" : "needs_review",
            finished_path: outputPath,
            review_reason: passed ? null : String(qa.reason || "The automated group identity check was uncertain."),
            processed_at: new Date().toISOString(),
          })
          .eq("id", portraitId);
        if (updateError) throw updateError;

        return {
          status: passed ? "finished" : "needs_review",
          reason: passed ? null : String(qa.reason || "Please review the dog identities."),
        };
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Household portrait processing failed.";
      await admin.from("household_portraits")
        .update({ status: "failed", review_reason: message })
        .eq("id", portraitId);
      throw error;
    }
  }
);
