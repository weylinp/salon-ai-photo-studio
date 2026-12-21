## Facebook Page connection setup

The Facebook connection code is on the `facebook-page-connection` branch and is not enabled in production until reviewed and deployed.

1. In Supabase SQL Editor, run `supabase/facebook_page_connection.sql`.
2. Add `FACEBOOK_PAGE_ID`, `FACEBOOK_SYSTEM_USER_ACCESS_TOKEN`, and `FACEBOOK_TOKEN_ENCRYPTION_KEY` to Vercel. The system-user token and encryption key must be stored as Secret values and must never be committed to Git or shared in chat.
3. In Meta Business Settings, assign the system user access to the Salon AI Photo Studio app and The Crooked Tail Facebook Page. Generate a system-user token with `pages_manage_posts`, `pages_read_engagement`, and `pages_show_list`.
4. Deploy a preview and test the owner-only connection flow before merging. The app calls the Graph API using the system-user token, retrieves the Page access token, and encrypts that Page token with AES-256-GCM before saving it to Supabase.

The status endpoint never returns either token. The previous Facebook Login/OAuth callback is no longer part of this connection flow.
