"use server";

import { createHash } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getEligibleFacebookPhotos } from "@/lib/facebook/publish-daily-album";
import { inngest } from "@/lib/inngest";

async function loadBatch() {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) throw new Error("Sign in required");
  const admin = createAdminClient();
  const { data: profile, error } = await admin.from("employee_profiles")
    .select("role,active").eq("user_id", user.id).single();
  if (error || !profile?.active || profile.role !== "owner") throw new Error("Owner required");

  const jobs = await getEligibleFacebookPhotos();
  const revision = createHash("sha256").update(JSON.stringify(jobs)).digest("hex");
  return { admin, jobs, revision };
}

export async function previewToday() {
  const { admin, jobs, revision } = await loadBatch();
  if (!jobs.length) return { revision, urls: [] as string[] };
  const { data, error } = await admin.storage.from("salon-photos")
    .createSignedUrls(jobs.map(job => job.finished_path), 600);
  if (error || data?.length !== jobs.length) throw new Error("Preview unavailable");
  const urls = data.map(item => {
    if (!item.signedUrl || item.error) throw new Error("Preview unavailable");
    return item.signedUrl;
  });
  return { revision, urls };
}

export async function confirmToday(revision: string) {
  const batch = await loadBatch();
  if (!batch.jobs.length || revision !== batch.revision) return false;
  await inngest.send({
    id: "owner-facebook-" + revision + "-" + Math.floor(Date.now() / 60000),
    name: "facebook/publish-batch",
    data: { jobs: batch.jobs },
  });
  return true;
}
