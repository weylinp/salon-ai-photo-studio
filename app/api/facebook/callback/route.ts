import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptFacebookToken } from "@/lib/facebook/crypto";

export const runtime = "nodejs";

function finish(request: Request, message: string, status = 400) {
  const response = NextResponse.redirect(new URL("/owner?facebook=" + encodeURIComponent(message), request.url));
  response.cookies.delete("facebook_oauth_state");
  return status === 200 ? response : response;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const responseState = url.searchParams.get("state");
  const cookieState = request.headers.get("cookie")?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith("facebook_oauth_state="))?.split("=").slice(1).join("=");
  if (!responseState || !cookieState || responseState !== decodeURIComponent(cookieState)) {
    return finish(request, "Facebook connection could not be verified. Please try again.");
  }
  if (url.searchParams.has("error")) {
    return finish(request, "Facebook authorization was cancelled or denied.");
  }

  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return finish(request, "Your salon session expired. Sign in and try again.");

  const admin = createAdminClient();
  const { data: profile } = await admin.from("employee_profiles")
    .select("role,active").eq("user_id", user.id).single();
  if (!profile?.active || profile.role !== "owner") {
    return finish(request, "Owner access required.");
  }

  const code = url.searchParams.get("code");
  const appId = process.env.FACEBOOK_APP_ID;
  const appSecret = process.env.FACEBOOK_APP_SECRET;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (!code || !appId || !appSecret || !siteUrl || !process.env.FACEBOOK_TOKEN_ENCRYPTION_KEY) {
    return finish(request, "Facebook connection is missing required server configuration.");
  }

  try {
    const redirectUri = new URL("/api/facebook/callback", siteUrl).toString();
    const tokenUrl = new URL("https://graph.facebook.com/v27.0/oauth/access_token");
    tokenUrl.searchParams.set("client_id", appId);
    tokenUrl.searchParams.set("client_secret", appSecret);
    tokenUrl.searchParams.set("redirect_uri", redirectUri);
    tokenUrl.searchParams.set("code", code);
    const tokenResponse = await fetch(tokenUrl, { cache: "no-store" });
    const tokenBody = await tokenResponse.json();
    if (!tokenResponse.ok || typeof tokenBody.access_token !== "string") {
      console.error("Facebook code exchange failed:", tokenBody.error?.message || tokenResponse.status);
      return finish(request, "Facebook could not complete the authorization. Check the Meta app settings and try again.");
    }

    const pagesUrl = new URL("https://graph.facebook.com/v27.0/me/accounts");
    pagesUrl.searchParams.set("fields", "id,name,access_token");
    pagesUrl.searchParams.set("access_token", tokenBody.access_token);
    const pagesResponse = await fetch(pagesUrl, { cache: "no-store" });
    const pagesBody = await pagesResponse.json();
    if (!pagesResponse.ok || !Array.isArray(pagesBody.data)) {
      console.error("Facebook Page lookup failed:", pagesBody.error?.message || pagesResponse.status);
      return finish(request, "Facebook authorized the app, but the Page list could not be loaded.");
    }

    const expectedPageId = process.env.FACEBOOK_PAGE_ID;
    const page = pagesBody.data.find((item: any) => item.id === expectedPageId);
    if (!page?.access_token) {
      return finish(request, "The Crooked Tail Page was not included. Check that the correct Page was selected and granted access.");
    }

    const { error } = await admin.from("facebook_page_connection").upsert({
      id: 1,
      page_id: page.id,
      page_name: page.name,
      encrypted_page_token: encryptFacebookToken(page.access_token),
      connected_by: user.id,
      connected_at: new Date().toISOString(),
    }, { onConflict: "id" });
    if (error) {
      console.error("Could not save Facebook Page connection:", error.message);
      return finish(request, "Facebook connected, but the secure Page connection could not be saved.");
    }

    const success = NextResponse.redirect(new URL("/owner?facebook=connected", request.url));
    success.cookies.delete("facebook_oauth_state");
    return success;
  } catch (error) {
    console.error("Facebook connection error:", error);
    return finish(request, "An unexpected error occurred while connecting Facebook.");
  }
}
