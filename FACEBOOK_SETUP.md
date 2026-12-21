## Facebook Page connection setup

The Facebook connection code is on the `facebook-page-connection` branch and is not enabled in production until reviewed and deployed.

1. In Supabase SQL Editor, run `supabase/facebook_page_connection.sql`.
2. Add the variables from `.env.facebook.example` to the Vercel project (Production/Preview as appropriate). Generate a unique 32-byte encryption key using the command in that file.
3. Confirm the Meta app's Facebook Login for Business configuration ID, app ID, app secret, callback URL, and Page permissions match those values.
4. Deploy the branch to a preview environment and test the owner-only connect flow before merging.

The Page access token is encrypted with AES-256-GCM before it is written to Supabase. The status endpoint never returns the token.
