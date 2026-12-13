# Set up Decky Accounts

Deploy to a staging Supabase project first. The Windows app runs offline without these settings. Use the existing Workshop project for production so its Auth UUIDs, listings, ratings, and reports retain their owners.

1. In PowerShell, open the Decky source folder. Link the Supabase CLI to your staging project, review the pending migrations, then apply them and deploy the current Workshop Edge Function.

   ~~~powershell
   supabase login
   supabase link --project-ref YOUR_PROJECT_REF
   supabase db push --dry-run
   supabase db push
   supabase functions deploy workshop --no-verify-jwt
   ~~~

2. In **Authentication → Sign In / Providers**, enable Email and **Confirm email**. Disable anonymous sign-in for Decky's project. Configure SMTP, keep the Auth rate limits enabled, and require a password of at least eight characters. In **Authentication → Email Templates**, add `{{ .Token }}` to **Confirm signup**, **Reset password**, and **Magic Link** so users can copy their verification code into Decky. The Workshop creator form still supports the original email-code sign-in.

3. For Google or Discord sign-in, enable each provider under Supabase **Authentication → Sign In / Providers**. Copy the provider callback shown by Supabase into that provider's developer console and enter the provider credentials in Supabase only. Enable **Manual Linking** if users should be able to add or remove providers in Decky. In Supabase **Authentication → URL Configuration → Redirect URLs**, allow exactly `http://127.0.0.1:48172/decky-auth`. Decky uses a temporary loopback listener and PKCE. Desktop IPC Rich Presence is independent of Discord OAuth.

4. Set the project's HTTPS origin and **publishable** key before building. Set the same names in GitHub **Settings → Secrets and variables → Actions → Variables** for CI. Keep the service-role key, database password, Google client secret, and Discord client secret in Supabase or the respective provider.

   ~~~powershell
   $env:DECKY_WORKSHOP_URL = 'https://YOUR_PROJECT_REF.supabase.co'
   $env:DECKY_WORKSHOP_PUBLISHABLE_KEY = 'sb_publishable_...'
   $env:DECKY_AUTH_PROVIDERS = 'google,discord'
   ~~~

   Omit the third line when using email only. Supabase Realtime should be enabled. The migration adds the small recipient-only inbox revision table to the existing publication. The client uses the Windows TLS stack and falls back to refreshing data over HTTPS.

5. Build the Windows installer using the existing signing procedure in [GITHUB-RELEASES.md](GITHUB-RELEASES.md). On a test PC, register two email-verified test accounts. Verify profile visibility, friend requests after explicitly allowing them, blocking, presence, logout, and password recovery. Test configured browser providers separately. Then log in with the original Workshop account and verify that **My submissions** retains its existing listings.

## Accounts and privacy

New profiles start private. Incoming requests are disabled until the user enables exact-username requests. Online status, current games and selected activity all require opt-in. Activities and presence are shared with accepted friends. Profile sections filled from the library require an explicit copy and save. No raw local library or sessions are sent. Decky keeps account tokens in memory and persists them in Windows DPAPI for the current Windows user. Each saved session is tied to its Supabase origin.

In Settings, account export saves a local JSON file. Keep it private because it contains personal account data. Deletion requires a sign-in within five minutes and the typed confirmation. It removes account records and public Workshop listings. Workshop package objects already in private storage can remain after the database rows are removed. Use trusted storage tooling with the service role to inventory objects and compare against Workshop version object keys before applying the project's retention policy. Keep report and audit retention documented for your deployment.

## Server-side moderation

Use the Supabase SQL editor as a project administrator. Review rows in `decky_private.reports` and verify the target UUID in Auth, then call the server-only operation. Staff access is based on database authorization and never on a username. The SQL editor and service role can execute these operations. Desktop accounts cannot.

~~~sql
select id, target, reason, created_at from decky_private.reports
where not resolved order by created_at;

select public.decky_moderate('USER_UUID', 'grant_badge', 'Decky Founder');
select public.decky_moderate('USER_UUID', 'suspend', null);
~~~

Other supported operations include `remove_badge`, `restore`, `clear_profile`, `rename`, and `resolve_report`. Pass the report ID as the third argument to resolve it. Use the existing Workshop review operation for package moderation. Account moderation is logged in `decky_private.audit`.

[Supabase authentication](https://supabase.com/docs/guides/auth) · [Supabase PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow) · [Supabase Realtime](https://supabase.com/docs/guides/realtime/postgres-changes)
