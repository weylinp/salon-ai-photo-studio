# Salon AI Photo Studio

A private, mobile-friendly dog-photo upload and processing app.

## Current MVP behavior

- Employee email magic-link sign-in through Supabase Auth.
- One database job and one OpenAI image-edit request per uploaded photo.
- HEIC/HEIF conversion to JPEG in the browser.
- Private Supabase Storage for originals and outputs.
- Inngest background processing with retries and limited concurrency.
- OpenAI vision pre-check for dog count/photo usability.
- OpenAI image edit for seasonal backgrounds.
- OpenAI vision comparison after editing.
- Conservative review routing for uncertain cases.
- No automatic Facebook publishing.

## Important pilot limitation

Automated visual checks are not a guarantee that every dog's identity is perfectly preserved. Manually inspect all outputs during the initial pilot. The app should not be used for unsupervised publishing until its performance has been evaluated.

## Required services

- OpenAI API project with image model access and billing.
- Supabase project with Auth, Database, and a private Storage bucket named `salon-photos`.
- GitHub repository.
- Vercel hosting.
- Inngest account for durable background jobs.

## Environment variables

Copy `.env.example` values into Vercel Project Settings → Environment Variables.

- `NEXT_PUBLIC_SUPABASE_URL`: Supabase Project URL.
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: Supabase publishable key (browser-safe).
- `SUPABASE_URL`: same Supabase Project URL.
- `SUPABASE_SERVICE_ROLE_KEY`: Supabase secret/service-role key. Server only.
- `OPENAI_API_KEY`: OpenAI project secret key. Server only.
- `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY`: from Inngest.
- `OPENAI_VISION_MODEL`: a vision-capable Responses API model enabled for your API project.
- `OPENAI_IMAGE_MODEL`: `gpt-image-2.5-sunburst` (confirm availability in your API project).

Never add real credentials to GitHub or any `NEXT_PUBLIC_` variable except the Supabase URL and publishable key.

## Supabase setup

1. Enable Supabase Auth → Email provider.
2. Set the Site URL to your deployed Vercel URL.
3. Add redirect URL: `https://YOUR-VERCEL-DOMAIN/auth/callback`.
4. Keep Storage bucket `salon-photos` private.
5. Use the SQL script already run in the Supabase SQL Editor for the three application tables.
6. Sign in once as the owner, then add the owner profile row using the SQL below. Replace the email and display name with the owner's actual values.

```sql
insert into public.employee_profiles (user_id, display_name, role, active)
select id, 'Salon Owner', 'owner', true
from auth.users
where email = 'OWNER_EMAIL_ADDRESS'
on conflict (user_id) do update
set display_name = excluded.display_name, role = 'owner', active = true;
```

For each employee, first have them sign in once, then insert their profile:

```sql
insert into public.employee_profiles (user_id, display_name, role, active)
select id, 'EMPLOYEE NAME', 'employee', true
from auth.users
where email = 'EMPLOYEE_EMAIL_ADDRESS'
on conflict (user_id) do update
set display_name = excluded.display_name, role = 'employee', active = true;
```

The app's server checks active employee profiles before uploads. Employees see only their own recent jobs; the owner sees all jobs.

## Inngest setup

1. Create an Inngest app.
2. Connect it to the deployed Vercel app.
3. Set the Inngest environment variables in Vercel.
4. Configure the Inngest app's serve URL as `https://YOUR-VERCEL-DOMAIN/api/inngest`.
5. Sync the app and confirm the `process-one-dog-photo` function appears.

## Vercel deployment

1. Import the private GitHub repository into Vercel.
2. Framework preset: Next.js.
3. Add all environment variables.
4. Deploy.
5. Configure the Supabase Auth URL and Inngest endpoint as above.

## Pilot test

Start with one clear JPEG photo of one dog. Confirm:
- Original is saved under `originals/`.
- A single `photo_jobs` row appears.
- The Inngest function runs.
- The output is stored in `facebook-ready/` or `needs-review/`.
- The job status updates in the website.

Do not upload a large batch until this test works end-to-end.

