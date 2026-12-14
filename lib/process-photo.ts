
import { inngest } from "@/lib/inngest";
import { createAdminClient } from "@/lib/supabase/admin";
import { createOpenAIClient } from "@/lib/openai";
import { editPrompt } from "@/lib/prompts";
import { toFile } from "openai";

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
        .update({ status: "prechecking" })
        .eq("id", jobId);

      if (error) throw error;
    });

    const original = await step.run("download-original", async () => {
      const { data, error } = await admin.storage
        .from("salon-photos")
        .download(job.original_path);

      if (error || !data) {
        throw new Error("Could not download original photo.");
      }

      return {
        base64: Buffer.from(await data.arrayBuffer()).toString("base64"),
        mime: job.mime_type || "image/jpeg",
      };
    });

    const originalBuffer = Buffer.from(original.base64, "base64");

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

    const editedBase64 = await step.run(
      "edit-single-photo",
      async () => {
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
          prompt: editPrompt(job.season, job.style, forceEdit),
          size: "1024x1536",
          quality: "high",
          output_format: "png",
        });

        const b64 = result.data?.[0]?.b64_json;

        if (!b64) {
          throw new Error("Image API returned no image.");
        }

        return b64;
      }
    );

    const editedBuffer = Buffer.from(editedBase64, "base64");

    await step.run("mark-quality-check", async () => {
      const { error } = await admin
        .from("photo_jobs")
        .update({ status: "quality_check" })
        .eq("id", jobId);

      if (error) throw error;
    });

    const quality = await step.run(
      "compare-original-and-edited",
      async () => {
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
                    "Compare these two images. The first is the original grooming photo and the second is the edited portrait. The intended subject is the prominent foreground dog in the original. If a second dog is only partially visible in the original background, do not treat that background dog as the intended subject. Assess whether the foreground dog's identity is preserved in the edited portrait, including coat color, markings, face, ears, proportions, and pose. Confirm that the final edited portrait contains only the intended foreground dog; any incidental background dog should be absent. Be conservative about preserving the foreground dog's identity. Return only JSON with keys identity_preserved (boolean), one_dog (boolean), reason (string).",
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

        return parseJson(response.output_text);
      }
    );

    if (
      quality.identity_preserved !== true ||
      quality.one_dog !== true
    ) {
      await step.run("save-review-output", async () => {
        const reviewPath =
          `needs-review/${job.created_by}/${jobId}/edited.png`;

        const { error: uploadError } = await admin.storage
          .from("salon-photos")
          .upload(reviewPath, editedBuffer, {
            contentType: "image/png",
            upsert: false,
          });

        if (uploadError) throw uploadError;

        const { error: updateError } = await admin
          .from("photo_jobs")
          .update({
            status: "needs_review",
            finished_path: reviewPath,
            review_reason: String(
              quality.reason ||
                "Automated identity check was uncertain."
            ),
          })
          .eq("id", jobId);

        if (updateError) throw updateError;
      });

      return {
        status: "needs_review",
        reason: quality.reason,
      };
    }

    await step.run("save-finished-photo", async () => {
      const finishedPath =
        `facebook-ready/${job.created_by}/${jobId}/edited.png`;

      const { error } = await admin.storage
        .from("salon-photos")
        .upload(finishedPath, editedBuffer, {
          contentType: "image/png",
          upsert: false,
        });

      if (error) throw error;

      const { error: updateError } = await admin
        .from("photo_jobs")
        .update({
          status: "finished",
          finished_path: finishedPath,
          processed_at: new Date().toISOString(),
        })
        .eq("id", jobId);

      if (updateError) throw updateError;
    });

    return {
      status: "finished",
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
