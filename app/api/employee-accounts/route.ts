import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export async function GET() {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { data: ownerProfile, error: profileError } = await admin
    .from("employee_profiles")
    .select("role,active")
    .eq("user_id", user.id)
    .single();

  if (profileError || !ownerProfile?.active || ownerProfile.role !== "owner") {
    return NextResponse.json({ error: "Owner access required" }, { status: 403 });
  }

  const { data: authResult, error: usersError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 200,
  });

  if (usersError) {
    return NextResponse.json({ error: usersError.message }, { status: 500 });
  }

  const { data: profiles, error: employeeError } = await admin
    .from("employee_profiles")
    .select("user_id,display_name,role,active");

  if (employeeError) {
    return NextResponse.json({ error: employeeError.message }, { status: 500 });
  }

  const profileByUserId = new Map(
    (profiles ?? []).map((profile) => [profile.user_id, profile])
  );

  const accounts = (authResult.users ?? [])
    .filter((authUser) => Boolean(authUser.email))
    .map((authUser) => {
      const profile = profileByUserId.get(authUser.id);
      return {
        user_id: authUser.id,
        email: authUser.email,
        display_name: profile?.display_name ?? null,
        role: profile?.role ?? null,
        status: !profile
          ? "Awaiting activation"
          : profile.active
            ? "Active"
            : "Inactive",
        created_at: authUser.created_at,
      };
    })
    .sort((a, b) => {
      const aPending = a.status === "Awaiting activation" ? 0 : 1;
      const bPending = b.status === "Awaiting activation" ? 0 : 1;
      return aPending - bPending || a.email!.localeCompare(b.email!);
    });

  return NextResponse.json(accounts);
}
