
import { inngest } from "@/lib/inngest";
import { createAdminClient } from "@/lib/supabase/admin";
import { createOpenAIClient } from "@/lib/openai";
import { editPrompt } from "@/lib/prompts";
import { toFile } from "openai";
import { createPhotoThumbnail, editedThumbnailPath, legacyEditedThumbnailPath } from "@/lib/image-thumbnails";

function parseJson(text: string): any {
  const cleaned = text.replace(/```json|```/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");

  if (start < 0 || end < start) {
    throw new Error("AI response was not valid JSON.");
  }

  return JSON.parse(cleaned.slice(start, end + 1));
}

async function inspectImage(
  buffer: Buffer,
  mime: string,
  question: string
) {
  const openai = createOpenAIClient();

  const response = await openai.responses.create({
    model: process.env.OPENAI_VISION_MODEL || "gpt-5.5",
    input: [
      {
        role: "user",
        content: [
          {
            type: "input_text",
            text:
              question +
              "\nReturn only JSON with keys: dog_count (integer), usable (boolean), reason (string).",
          },
          {
            type: "input_image",
            detail: "auto",
            image_url: `data:${mime};base64,${buffer.toString("base64")}`,
          },
        ],
      },
    ],
  });

  return parseJson(response.output_text);
}

export const processPhoto = inngest.createFunction(
  {
    id: "process-one-dog-photo",
    retries: 2,
    concurrency: { limit: 3 },
  },
  { event: "salon/photo.uploaded" },
  async ({ event, step }) => {
    const jobId = event.data.jobId as string;
    const forceEdit = event.data.forceEdit === true;
    // Reprocessing always starts from the saved original salon photo.
    const reprocessFromEdit = false;
    const admin = createAdminClient();

    try {
    const job = await step.run("load-job", async () => {
      const { data, error } = await admin
        .from("photo_jobs")
        .select("*")
        .eq("id", jobId)
        .single();

      if (error || !data) {
        throw new Error("Photo job not found.");
      }

      return data;
    });

    await step.run("mark-prechecking", async () => {
      const { error } = await admin
        .from("photo_jobs")
        .update({ status: "prechecking", error_message: null, review_reason: null })
        .eq("id", jobId);

      if (error) throw error;
    });

    // Reprocessing can start from the existing AI edit instead of returning to the salon original.
    // Keep binary image data outside Inngest step results (4 MiB step-result limit).
    const processingSource = await step.run("get-processing-source-reference", async () => {
      if (reprocessFromEdit && !job.finished_path) {
        throw new Error("This photo has no saved AI edit to refine.");
      }
      return reprocessFromEdit
        ? { path: job.finished_path as string, mime: "image/png", label: "current AI edit" }
        : { path: job.original_path, mime: job.mime_type || "image/jpeg", label: "original photo" };
    });

    const { data: originalData, error: originalDownloadError } = await admin.storage
      .from("salon-photos")
      .download(processingSource.path);

    if (originalDownloadError || !originalData) {
      throw new Error(`Could not download ${processingSource.label}: ${originalDownloadError?.message || "No file returned"}`);
    }

    const originalBuffer = Buffer.from(await originalData.arrayBuffer());
    const original = {
      base64: originalBuffer.toString("base64"),
      mime: processingSource.mime,
    };

    const precheck = forceEdit
      ? {
          dog_count: 1,
          usable: true,
          reason: "Owner approved proceeding with the prominent foreground dog.",
        }
      : await step.run(
          "check-dog-count-and-quality",
          async () =>
            inspectImage(
              originalBuffer,
              original.mime,
              "Inspect this grooming photo for hard blockers only. Count the visible dogs. Set usable=true when exactly one dog is identifiable and can reasonably be edited into a portrait. Set usable=false only when the dog count is not exactly one, the dog is substantially cut off or obscured, the dog is too blurry or dark to identify, or the image is otherwise impossible to edit reliably. IMPORTANT: Do NOT reject a photo just because the grooming salon is cluttered, grooming tools or a grooming table are visible, the background is busy, the dog has its mouth open, the dog is not centered, or the lighting/composition is imperfect. Those are exactly the kinds of issues the editing step is intended to improve. Preserve the dog's existing pose and expression during editing. Be conservative about identity and visibility, not about background or composition."
            )
        );

    if (!forceEdit && (precheck.dog_count !== 1 || precheck.usable !== true)) {
      await step.run("flag-original-for-review", async () => {
        const { error } = await admin
          .from("photo_jobs")
          .update({
            status: "needs_review",
            dog_count: Number(precheck.dog_count) || null,
            review_reason: String(
              precheck.reason ||
                "Dog count or photo quality is uncertain."
            ),
          })
          .eq("id", jobId);

        if (error) throw error;
      });

      return {
        status: "needs_review",
        reason: precheck.reason,
      };
    }

    await step.run("mark-processing", async () => {
      const { error } = await admin
        .from("photo_jobs")
        .update({
          status: "processing",
          dog_count: 1,
        })
        .eq("id", jobId);

      if (error) throw error;
    });

    // Edit, compare and save while the generated image is still in memory.
    // Only the small status result is returned to Inngest; image bytes never become step output.
    const output = await step.run("edit-quality-check-and-save-photo", async () => {
      const openai = createOpenAIClient();

      const ext =
        original.mime === "image/png"
          ? "png"
          : original.mime === "image/webp"
            ? "webp"
            : "jpg";

      const imageFile = await toFile(
        originalBuffer,
        `dog-original.${ext}`,
        { type: original.mime }
      );

      const result = await openai.images.edit({
        model:
          process.env.OPENAI_IMAGE_MODEL ||
          "gpt-image-2.5-sunburst",
        image: imageFile,
        prompt: editPrompt(job.season, job.style, forceEdit, reprocessFromEdit),
        size: "1024x1536",
        quality: "high",
        output_format: "png",
      });

      const b64 = result.data?.[0]?.b64_json;
      if (!b64) {
        throw new Error("Image API returned no image.");
      }

      const editedBuffer = Buffer.from(b64, "base64");
      const editedBase64 = b64;

      const { error: qualityStatusError } = await admin
        .from("photo_jobs")
        .update({ status: "quality_check" })
        .eq("id", jobId);
      if (qualityStatusError) throw qualityStatusError;

      const qualityResponse = await openai.responses.create({
        model: process.env.OPENAI_VISION_MODEL || "gpt-5.5",
        input: [
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: reprocessFromEdit
                  ? "Compare these two images. The first is the current AI-edited portrait that was used as the starting point; the second is the newly refined portrait. Confirm that the same dog's identity remains preserved, including coat color, markings, face, ears, proportions, expression, and pose. Confirm exactly one dog remains. Inspect the entire new image for grooming equipment: the blue grooming leash/nylon loop tied to the grooming table, restraint leads, tethers, clips, snap hooks, grooming arms, and table attachments. Set no_grooming_restraints=true only when all grooming restraints and their attachment hardware are completely absent from the new image, including tiny fragments or partial sections near the dog's neck, chest, back, or above the dog. Do not count a genuine customer collar, harness, or ID tag as a grooming restraint unless it is clearly the salon tether. Be conservative: if any part remains or you are uncertain, set no_grooming_restraints=false and explain what remains. Return only JSON with keys identity_preserved (boolean), one_dog (boolean), no_grooming_restraints (boolean), reason (string)."
                  : "Compare these two images. The first is the original grooming photo and the second is the edited portrait. The intended subject is the prominent foreground dog in the original. If a second dog is only partially visible in the original background, do not treat that background dog as the intended subject. Assess whether the foreground dog's identity is preserved in the edited portrait, including coat color, markings, face, ears, proportions, and pose. Confirm that the final edited portrait contains only the intended foreground dog; any incidental background dog should be absent. Also inspect the entire edited image for grooming equipment: the blue grooming leash/nylon loop tied to the grooming table, restraint leads, tethers, clips, snap hooks, grooming arms, and table attachments. Set no_grooming_restraints=true only when all grooming restraints and their attachment hardware are completely absent from the edited image, including tiny fragments or partial sections near the dog's neck, chest, back, or above the dog. Do not count a genuine customer collar, harness, or ID tag as a grooming restraint unless it is clearly the salon tether. Be conservative: if any part of a grooming restraint remains or you are uncertain, set no_grooming_restraints=false and explain what remains. Return only JSON with keys identity_preserved (boolean), one_dog (boolean), no_grooming_restraints (boolean), reason (string).",
              },
              {
                type: "input_image",
                detail: "auto",
                image_url: `data:${original.mime};base64,${original.base64}`,
              },
              {
                type: "input_image",
                detail: "auto",
                image_url: `data:image/png;base64,${editedBase64}`,
              },
            ],
          },
        ],
      });

      const quality = parseJson(qualityResponse.output_text);
      const needsReview =
        quality.identity_preserved !== true ||
        quality.one_dog !== true ||
        quality.no_grooming_restraints !== true;
      const processedAt = new Date().toISOString();
      const versionSuffix = reprocessFromEdit
        ? processedAt.replace(/[^0-9]/g, "")
        : "";
      const outputPath = needsReview
        ? `needs-review/${job.created_by}/${jobId}/edited${versionSuffix ? `-${versionSuffix}` : ""}.png`
        : `facebook-ready/${job.created_by}/${jobId}/edited${versionSuffix ? `-${versionSuffix}` : ""}.png`;

      const { error: uploadError } = await admin.storage
        .from("salon-photos")
        .upload(outputPath, editedBuffer, {
          contentType: "image/png",
          cacheControl: "3600",
          upsert: true,
        });

      if (uploadError) {
        throw new Error(`Could not save the edited image: ${uploadError.message}`);
      }

      // Thumbnail generation is a convenience for the gallery; it must never block a finished edit.
      try {
        const thumbnail = await createPhotoThumbnail(editedBuffer);
        const thumbnailPath = editedThumbnailPath(job.created_by, jobId, processedAt);
        const { error: thumbnailError } = await admin.storage
          .from("salon-photos")
          .upload(thumbnailPath, thumbnail, {
            contentType: "image/webp",
            cacheControl: "3600",
            upsert: true,
          });
        if (thumbnailError) {
          console.error("Edited thumbnail upload failed:", thumbnailError.message);
        }
      } catch (thumbnailError) {
        console.error("Edited thumbnail generation failed:", thumbnailError);
      }

      const { error: updateError } = await admin
        .from("photo_jobs")
        .update({
          status: needsReview ? "needs_review" : "finished",
          finished_path: outputPath,
          review_reason: needsReview
            ? String(quality.reason || "Automated identity check was uncertain.")
            : null,
          processed_at: processedAt,
        })
        .eq("id", jobId);

      if (updateError) throw updateError;

      // The row now points at the new edit. Remove old preview versions so the next
      // gallery request cannot accidentally regenerate or show the previous image.
      const oldThumbnailPaths = [
        editedThumbnailPath(job.created_by, jobId, job.processed_at),
        legacyEditedThumbnailPath(job.created_by, jobId),
      ].filter((path) => path !== editedThumbnailPath(job.created_by, jobId, processedAt));
      const { error: thumbnailCleanupError } = await admin.storage
        .from("salon-photos")
        .remove([...new Set(oldThumbnailPaths)]);
      if (thumbnailCleanupError) {
        console.error("Previous edited thumbnail cleanup failed:", thumbnailCleanupError.message);
      }

      // Keep the previous full-size edit available through the entire run; remove it only
      // after the replacement has passed QA, been stored, and the database row is updated.
      if (job.finished_path && job.finished_path !== outputPath) {
        const { error: oldEditCleanupError } = await admin.storage
          .from("salon-photos")
          .remove([job.finished_path]);
        if (oldEditCleanupError) {
          console.error("Previous edited photo cleanup failed:", oldEditCleanupError.message);
        }
      }

      return {
        status: needsReview ? "needs_review" : "finished",
        reason: needsReview ? String(quality.reason || "Automated identity check was uncertain.") : null,
      };
    });

    return {
      status: output.status,
      reason: output.reason,
      jobId,
    };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const { error: statusError } = await admin
        .from("photo_jobs")
        .update({
          status: "failed",
          error_message: message.slice(0, 1000),
          review_reason: message.slice(0, 1000),
        })
        .eq("id", jobId);

      if (statusError) {
        console.error("Could not record photo processing failure:", statusError);
      }

      throw error;
    }
  }
);
