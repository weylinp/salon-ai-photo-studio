import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));

  const admin = createAdminClient();
  const { data: profile } = await admin.from("employee_profiles")
    .select("role,active").eq("user_id", user.id).single();
  if (!profile?.active || profile.role !== "owner") {
    return NextResponse.json({ error: "Owner access required." }, { status: 403 });
  }

  const appId = process.env.FACEBOOK_APP_ID;
  const configId = process.env.FACEBOOK_LOGIN_CONFIG_ID;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (!appId || !configId || !siteUrl) {
    return NextResponse.json({ error: "Facebook connection is not configured on the server." }, { status: 503 });
  }

  const state = randomBytes(32).toString("hex");
  const redirectUri = new URL("/api/facebook/callback", siteUrl).toString();
  const url = new URL("https://www.facebook.com/v27.0/dialog/oauth");
  url.searchParams.set("client_id", appId);
  url.searchParams.set("config_id", configId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("state", state);
  const response = NextResponse.redirect(url);
  response.cookies.set("facebook_oauth_state", state, {
    httpOnly: true, secure: process.env.NODE_ENV === "production",
    sameSite: "lax", path: "/api/facebook/callback", maxAge: 600,
  });
  return response;
}
