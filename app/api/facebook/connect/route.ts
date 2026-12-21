import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptFacebookToken } from "@/lib/facebook/crypto";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const redirect = (message: string) =>
    NextResponse.redirect(new URL("/owner/facebook?facebook=" + encodeURIComponent(message), request.url));

  const auth = await createClient();
  const { data: { user } } = await auth.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));

  const admin = createAdminClient();
  const { data: profile } = await admin.from("employee_profiles")
    .select("role,active").eq("user_id", user.id).single();
  if (!profile?.active || profile.role !== "owner") {
    return NextResponse.json({ error: "Owner access required." }, { status: 403 });
  }

  const systemToken = process.env.FACEBOOK_SYSTEM_USER_ACCESS_TOKEN;
  const expectedPageId = process.env.FACEBOOK_PAGE_ID;
  if (!systemToken || !expectedPageId || !process.env.FACEBOOK_TOKEN_ENCRYPTION_KEY) {
    return redirect("Facebook system-user token configuration is incomplete.");
  }

  try {
    const pagesUrl = new URL("https://graph.facebook.com/v27.0/me/accounts");
    pagesUrl.searchParams.set("fields", "id,name,access_token");
    pagesUrl.searchParams.set("access_token", systemToken);
    const pagesResponse = await fetch(pagesUrl, { cache: "no-store" });
    const pagesBody = await pagesResponse.json();

    if (!pagesResponse.ok || !Array.isArray(pagesBody.data)) {
      console.error("Facebook system-user Page lookup failed:", pagesBody.error?.message || pagesResponse.status);
      return redirect("Facebook could not retrieve Pages for this system user. Check its Page assignment and token permissions.");
    }

    const page = pagesBody.data.find((item: any) => item.id === expectedPageId);
    if (!page || typeof page.access_token !== "string") {
      return redirect("The Crooked Tail was not returned. Confirm the system user has access to that Page.");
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
      return redirect("Facebook was found, but the encrypted Page connection could not be saved.");
    }

    return redirect("The Crooked Tail Facebook Page connected successfully.");
  } catch (error) {
    console.error("Facebook system-user connection error:", error);
    return redirect("An unexpected error occurred while connecting Facebook.");
  }
}
