import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const admin = createAdminClient();
  const { data: profile } = await admin.from("employee_profiles").select("role,active").eq("user_id", user.id).single();
  if (!profile?.active) return NextResponse.json({ error: "Not authorized" }, { status: 403 });
  let query = admin.from("photo_jobs").select("id,original_filename,status,season,style,review_reason,created_at").order("created_at", { ascending: false }).limit(50);
  if (profile.role !== "owner") query = query.eq("created_by", user.id);
  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data ?? []);
}
