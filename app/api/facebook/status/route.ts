import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const admin = createAdminClient();
  const { data: profile } = await admin.from("employee_profiles")
    .select("role,active").eq("user_id", user.id).single();
  if (!profile?.active || profile.role !== "owner") {
    return NextResponse.json({ error: "Owner access required." }, { status: 403 });
  }
  const { data, error } = await admin.from("facebook_page_connection")
    .select("page_id,page_name,connected_at").eq("id", 1).maybeSingle();
  if (error) return NextResponse.json({ error: "Facebook connection status unavailable." }, { status: 500 });
  return NextResponse.json({ connected: Boolean(data), page: data ?? null });
}
