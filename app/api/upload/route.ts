import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { inngest } from "@/lib/inngest";
import { createPhotoThumbnail, originalThumbnailPath } from "@/lib/image-thumbnails";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

  const admin = createAdminClient();
  const { data: profile } = await admin.from("employee_profiles")
    .select("active").eq("user_id", user.id).single();
  if (!profile?.active) return NextResponse.json({ error: "Employee account is not active" }, { status: 403 });

  const form = await request.formData();
  const file = form.get("photo");
  const season = String(form.get("season") || "winter");
  const style = String(form.get("style") || "realistic");
  if (!(file instanceof File)) return NextResponse.json({ error: "No photo provided" }, { status: 400 });
  if (!["winter","spring","summer","fall"].includes(season) || !["realistic","playful"].includes(style))
    return NextResponse.json({ error: "Invalid seasonal selection" }, { status: 400 });
  if (file.size > 20 * 1024 * 1024) return NextResponse.json({ error: "Photo exceeds the 20 MB upload limit" }, { status: 413 });
  if (!["image/jpeg","image/png","image/webp"].includes(file.type))
    return NextResponse.json({ error: "Please upload a JPG, PNG, or WebP image. HEIC should be converted by the app." }, { status: 415 });

  const id = crypto.randomUUID();
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100) || "photo.jpg";
  const path = `originals/${user.id}/${id}/${safeName}`;
  const bytes = Buffer.from(await file.arrayBuffer());
  const { error: storageError } = await admin.storage.from("salon-photos").upload(path, bytes, { contentType: file.type, upsert: false });
  if (storageError) return NextResponse.json({ error: storageError.message }, { status: 500 });

  // Gallery previews are separate, small WebP files. The original above is kept untouched.
  try {
    const thumbnail = await createPhotoThumbnail(bytes);
    const thumbnailPath = originalThumbnailPath(user.id, id);
    const { error: thumbnailError } = await admin.storage.from("salon-photos").upload(
      thumbnailPath,
      thumbnail,
      {
        contentType: "image/webp",
        cacheControl: "3600",
        upsert: false,
      }
    );
    if (thumbnailError) console.error("Original thumbnail upload failed:", thumbnailError.message);
  } catch (thumbnailError) {
    // Thumbnail failure must not block the original photo from being processed.
    console.error("Original thumbnail generation failed:", thumbnailError);
  }

  const { error: dbError } = await admin.from("photo_jobs").insert({
    id, created_by: user.id, original_filename: file.name, original_path: path,
    mime_type: file.type, file_size: file.size, season, style, status: "uploaded"
  });
  if (dbError) {
    await admin.storage.from("salon-photos").remove([
      path,
      originalThumbnailPath(user.id, id),
    ]);
    return NextResponse.json({ error: dbError.message }, { status: 500 });
  }

  try {
    await inngest.send({ name: "salon/photo.uploaded", data: { jobId: id } });
  } catch (error) {
    await admin.from("photo_jobs").update({ status: "failed", error_message: "Could not start background processing." }).eq("id", id);
    return NextResponse.json({ error: "Photo saved, but the processing queue could not be reached. Contact the owner." }, { status: 503 });
  }
  return NextResponse.json({ id, status: "uploaded" });
}
