import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { inngest } from "@/lib/inngest";

export const runtime = "nodejs";

async function ownerContext() {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return { response: NextResponse.json({ error: "Not signed in." }, { status: 401 }) };
  const admin = createAdminClient();
  const { data: profile, error } = await admin.from("employee_profiles")
    .select("role,active").eq("user_id", user.id).single();
  if (error || !profile?.active || profile.role !== "owner") {
    return { response: NextResponse.json({ error: "Owner access required." }, { status: 403 }) };
  }
  return { admin };
}

export async function GET() {
  const context = await ownerContext();
  if ("response" in context) return context.response;
  const { admin } = context;

  const { data: jobs, error } = await admin.from("photo_jobs")
    .select("id,original_filename,finished_path,processed_at,created_at")
    .eq("status", "finished")
    .like("finished_path", "facebook-ready/%")
    .order("processed_at", { ascending: true });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const { data: tracked, error: trackingError } = await admin.from("facebook_post_photos")
    .select("job_id,status");
  if (trackingError) return NextResponse.json({ error: trackingError.message }, { status: 500 });

  const statusById = new Map((tracked ?? []).map((row) => [row.job_id, row.status]));
  const eligible = (jobs ?? []).filter((job) => !statusById.has(job.id));
  const photos = await Promise.all(eligible.map(async (job) => {
    const { data } = await admin.storage.from("salon-photos")
      .createSignedUrl(job.finished_path, 60 * 10);
    return {
      id: job.id,
      original_filename: job.original_filename,
      processed_at: job.processed_at,
      preview_url: data?.signedUrl ?? null,
    };
  }));
  return NextResponse.json(photos);
}

export async function POST(request: Request) {
  const context = await ownerContext();
  if ("response" in context) return context.response;
  const { admin } = context;

  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "Invalid request body." }, { status: 400 }); }
  const jobId = (body as { jobId?: unknown })?.jobId;
  if (typeof jobId !== "string" || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(jobId)) {
    return NextResponse.json({ error: "Select a valid photo." }, { status: 400 });
  }

  const { data: job, error } = await admin.from("photo_jobs")
    .select("id").eq("id", jobId).eq("status", "finished")
    .like("finished_path", "facebook-ready/%").maybeSingle();
  if (error || !job) return NextResponse.json({ error: "That photo is no longer approved for Facebook. Refresh the list." }, { status: 409 });

  const { data: tracked, error: trackingError } = await admin.from("facebook_post_photos")
    .select("status").eq("job_id", jobId).maybeSingle();
  if (trackingError) return NextResponse.json({ error: trackingError.message }, { status: 500 });
  if (tracked) return NextResponse.json({ error: "That photo is already published or has a publication attempt. Check Facebook before retrying." }, { status: 409 });

  try {
    await inngest.send({ name: "facebook/test-single-photo", data: { jobId } });
  } catch {
    return NextResponse.json({ error: "Could not queue the Facebook test. No post was requested." }, { status: 503 });
  }
  return NextResponse.json({ queued: true });
}
