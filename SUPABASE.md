# Activate the online Decky Workshop

Decky 0.5.0 includes the desktop client, Supabase migration and Edge function. A build without project configuration uses the bundled and local Workshop. The source includes no deployed project or account credentials.

## 1. Provision Supabase

1. Create a Supabase project that you control. Install the Supabase CLI and open a terminal in the Decky source directory.
2. Run the following commands. Replace `YOUR_PROJECT_REF` with the reference in your Supabase dashboard.

```powershell
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
supabase functions deploy workshop --no-verify-jwt
```

3. In Supabase **Authentication**, enable the Email provider. Use a production SMTP provider for public traffic. Set the Magic Link email template to show the six-digit code using `{{ .Token }}`. Keep Auth rate limits enabled. The app exchanges the typed email code for a session on the Supabase Auth service and holds the access token in native memory. Signing in again is required after restarting Decky or after the token expires.
4. In **Project Settings → API Keys**, copy the project HTTPS URL and the publishable key beginning with `sb_publishable_`. Set these two public build variables or GitHub Actions repository variables.

```powershell
$env:DECKY_WORKSHOP_URL = 'https://YOUR_PROJECT_REF.supabase.co'
$env:DECKY_WORKSHOP_PUBLISHABLE_KEY = 'YOUR_SUPABASE_PUBLISHABLE_KEY'
npm run tauri build -- --bundles nsis
```

The desktop build rejects a non-publishable key. Keep the service-role and server secrets in Supabase or on the optional announcement worker. The Edge gateway permits anonymous calls to this function because public listing and download are anonymous. The function checks Supabase Auth before any creator action and checks ownership inside the publishing transaction. Direct REST table access and public bucket access are denied to app roles.

5. Start a configured build. Open **Workshop → Community** and test an anonymous browse from a fresh profile. Sign in with a test email. Save a local draft with its asset-rights confirmation, open the draft in **My Workshop**, choose **Publish draft**, and submit it for review. Check that an unauthenticated session can see the listing only after approval.

## 2. Review submissions and reports

Use the Supabase SQL editor with operator permissions. Retrieve the pending version, confirm the rights declaration and inspect the package before approving. The private bucket is `decky-workshop`. Review preview images, names, descriptions, and reports using the restricted Supabase Table and Storage editors.

```sql
select id, entry_id, version, metadata, object_key from public.workshop_versions
where status = 'pending' order by created_at;

select id, entry_id, reason, created_at from public.workshop_reports
where status = 'pending' order by created_at;
```

Call one of these operations with the version UUID selected above. Feature a vetted approved creation using the optional third argument.

```sql
select public.workshop_review('VERSION_UUID', 'approved', false);
select public.workshop_review('VERSION_UUID', 'rejected', false);
select public.workshop_review('VERSION_UUID', 'removed', false);
```

The SQL API for review is granted to the service role and project administrators. Users can remove their own public listing from **My submissions**. Later versions require approval. Moderation states, version records, downloads and ratings come from the backend. Report identities are private. Mark reports resolved or dismissed in the operator console after reviewing them. A deployment should set its own retention policy for deleted accounts, rejected assets and abuse records.

The server uses database-backed per-minute limits and bounded package decoding. Configure an additional provider-level request limit and quotas before opening it publicly. Review anonymous proxy IP handling in the deployment region. Use the Supabase Dashboard to set storage quotas.

## 3. Optional Discord announcements

The local Workshop community link uses the existing Discord invite in Decky Settings. Public listing links can be copied from approved creation pages.

If you want announcements, run `node scripts/announce.mjs` from a single trusted server job and point it at the channels you manage. Set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and optionally `DECKY_WORKSHOP_WEBHOOK_URL` for approved creations. For release announcements set `DECKY_RELEASE_WEBHOOK_URL` and `DECKY_GITHUB_REPOSITORY` to an `OWNER/REPOSITORY` value. The worker keeps a small local delivery state file for releases and records successful Workshop announcements in the Supabase outbox. Keep these credentials and state out of the repo. The worker sends with Discord mentions disabled. It is optional and has no effect on the desktop app.

Run moderation and ownership checks in an isolated test project before opening a public Workshop. No Supabase project was provisioned during this build.

[Supabase Edge Functions](https://supabase.com/docs/guides/functions) · [Supabase Auth architecture](https://supabase.com/docs/guides/auth/architecture)
