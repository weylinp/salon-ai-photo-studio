## Facebook Page connection setup

The Facebook Page connection is already configured in production. The Page access token is encrypted in Supabase; never put tokens or encryption keys in Git or chat.

## Individual Facebook photo posts

1. Run `supabase/facebook_daily_albums.sql` in the Supabase SQL Editor. (The filename is retained for this setup branch, but it now creates the individual-post tracking table.)
2. The Inngest schedule starts at **6:00 PM America/Chicago** every day. Each eligible photo is published as its own Page photo post, with **10 minutes between posts**.
3. Only `photo_jobs` rows with status `finished` and a `facebook-ready/` storage path are eligible. Photos in `needs_review` are not included. Approved photos waiting after the day's queue is loaded are picked up on the next day's run.
4. Days with no eligible photos are skipped. Published job IDs and Facebook photo IDs are recorded in the private Supabase tracking table to prevent reposting.
5. If a publish request has an uncertain outcome, the photo is held for manual reconciliation rather than automatically risking a duplicate post.
6. Confirm Inngest syncs the scheduled function after deployment. Test with a small set of approved photos before relying on the schedule.
