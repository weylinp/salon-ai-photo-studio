import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const admin = createAdminClient();
  const { data, error } = await admin.from("employee_profiles")
    .select("display_name,role,active").eq("user_id", user.id).single();
  if (error || !data || !data.active) return NextResponse.json({ error: "Employee profile not active" }, { status: 403 });
  return NextResponse.json({ display_name: data.display_name, role: data.role });
}
