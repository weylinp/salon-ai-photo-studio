## Facebook Page connection setup

The Facebook connection code is on the `facebook-page-connection` branch and is not enabled in production until reviewed and deployed.

1. In Supabase SQL Editor, run `supabase/facebook_page_connection.sql`.
2. Add `FACEBOOK_PAGE_ID`, `FACEBOOK_SYSTEM_USER_ACCESS_TOKEN`, and `FACEBOOK_TOKEN_ENCRYPTION_KEY` to Vercel. The system-user token and encryption key must be stored as Secret values and must never be committed to Git or shared in chat.
3. In Meta Business Settings, assign the system user access to the Salon AI Photo Studio app and The Crooked Tail Facebook Page. Generate a system-user token with `pages_manage_posts`, `pages_read_engagement`, and `pages_show_list`.
4. Deploy a preview and test the owner-only connection flow before merging. The app calls the Graph API using the system-user token, retrieves the Page access token, and encrypts that Page token with AES-256-GCM before saving it to Supabase.

The status endpoint never returns either token. The previous Facebook Login/OAuth callback is no longer part of this connection flow.


## Daily Facebook albums

1. Run `supabase/facebook_daily_albums.sql` in the Supabase SQL Editor. This creates private server-only tracking tables for one album per Central Time calendar day and prevents already-published photos from being uploaded again.
2. The Inngest schedule runs at **7:00 PM America/Chicago** every day. Inngest's timezone-aware cron keeps the schedule at 7 PM through CST/CDT changes.
3. Only `photo_jobs` rows with status `finished` and a `facebook-ready/` storage path are eligible. Photos in `needs_review` are not included. Any approved photo not previously published is picked up at the next run, including late approvals from earlier days.
4. The scheduled function creates one Page album, uploads the eligible edited PNGs, and records album/photo IDs in Supabase. Days with no eligible photos are skipped.
5. Confirm the Inngest app syncs the new scheduled function after deployment. Test with a small set of approved photos before relying on the schedule.
