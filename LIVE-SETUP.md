# Decky 0.6.0 live service setup

## 1. Apply the database migrations

Open PowerShell in the Decky source directory, the folder containing package.json and supabase. Sign in to Supabase from your own PowerShell window.

~~~powershell
npx supabase@3.6.0 login
npx supabase@3.6.0 db push --remote=biakjwgesmhnkdlfdbyk --dry-run
~~~

A fresh database should list the Workshop and Connected migrations. An existing Decky Workshop project may list just the Connected migration. If the preview lists unfamiliar migrations or the database reports an existing object, check the project and migration history before continuing. The preview makes no database changes. [Supabase migration workflow](https://supabase.com/docs/guides/local-development/overview)

When the preview is correct, run the same command without the preview flag and confirm the listed migrations in PowerShell.

~~~powershell
npx supabase@3.6.0 db push --remote=biakjwgesmhnkdlfdbyk
~~~

## 2. Deploy Workshop and check security

~~~powershell
npx supabase@3.6.0 functions deploy workshop --remote=biakjwgesmhnkdlfdbyk --no-verify-jwt --use-api
npx supabase@3.6.0 db query --remote=biakjwgesmhnkdlfdbyk --file supabase/tests/live-security-audit.sql
~~~

The Workshop gateway allows anonymous browsing. The function validates the signed-in user and ownership for creator actions, ratings, and reports. The audit checks that private tables enforce RLS, clients cannot run moderation operations, the recipient-owned Realtime policy is present, and the storage bucket stays private. Every audit row should say passes is true. [Supabase Edge Function authentication](https://supabase.com/docs/guides/functions/auth)

## 3. Set up email delivery and verification codes

1. Open [Authentication in the Decky project](https://supabase.com/dashboard/project/biakjwgesmhnkdlfdbyk/auth/providers). In the Email provider, keep **Confirm email** enabled.
2. Configure custom SMTP under **Authentication → SMTP Settings** with a verified sender from your email provider. Enter the SMTP credentials directly in Supabase. New free-tier projects need custom SMTP to unlock the template editor, and the default mail service can only send to project team members. [Supabase template policy](https://supabase.com/changelog/46599-changes-to-email-template-customisation-on-free-tier) · [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
3. In **Authentication → Email Templates**, add the following line to **Confirm signup**, **Reset password**, and **Magic Link**. Supabase fills it in with a new code when it sends the email.

   ~~~html
   <p>Your Decky code is <strong>{{ .Token }}</strong>.</p>
   ~~~

4. Test signup, recovery, and Workshop sign-in from a test account you control. [Supabase email templates](https://supabase.com/docs/guides/auth/auth-email-templates)

## 4. Configure optional Discord and Google sign-in

These settings are independent of Discord Rich Presence.

1. In **Supabase → Authentication → URL Configuration → Redirect URLs**, add exactly http://127.0.0.1:48172/decky-auth.
2. For Discord, open your Decky application in the Discord Developer Portal. Under **OAuth2 → Redirects**, add https://biakjwgesmhnkdlfdbyk.supabase.co/auth/v1/callback. In Supabase **Authentication → Sign In / Providers → Discord**, enter the client ID and client secret in the provider fields and enable Discord.
3. For Google, create a **Web application** OAuth client in Google Auth Platform. Under **Authorized redirect URIs**, add https://biakjwgesmhnkdlfdbyk.supabase.co/auth/v1/callback. In Supabase **Authentication → Sign In / Providers → Google**, enter the client ID and client secret in the provider fields and enable Google.
4. If you want users to link another provider after signing in, enable **Manual Linking** under Supabase authentication settings. After a provider is verified, add its lowercase name to the build variable below and rebuild Decky. Keep provider secrets in Supabase.

[Discord OAuth setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-discord) · [Google OAuth setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) · [Managing linked identities](https://supabase.com/docs/guides/auth/auth-identity-linking)

## 5. Save the public build variables in GitHub

Open [Decky Actions variables](https://github.com/Snaky11/Decky/settings/variables/actions). Under **Repository variables**, use **New repository variable** for each missing entry. The release-check workflow already reads these names. The same values can also be set as environment variables before a local signed build.

| Name | Value |
| --- | --- |
| DECKY_WORKSHOP_URL | https://biakjwgesmhnkdlfdbyk.supabase.co |
| DECKY_WORKSHOP_PUBLISHABLE_KEY | The Desktop-safe publishable key beginning with sb_publishable_ supplied for this project |
| DECKY_DISCORD_APP_ID | 1581266441884274840 |
| DECKY_DISCORD_LOGO_ASSET | https://raw.githubusercontent.com/Snaky11/Decky/fbf648c7da378612052d9e27f0a0b8fb11362be3/src-tauri/icons/icon.png |
| DECKY_AUTH_PROVIDERS | Leave empty before setup. Set to google, discord, or google,discord after enabling the corresponding providers. |

The logo link is pinned to the original Windows artwork from the 0.5.1 source commit. To use a Discord-hosted asset instead, upload the same PNG under **Rich Presence → Art Assets**, then replace the logo variable with the exact asset key shown in the portal. The Official Discord invite and existing updater trust configuration are already in Decky.

Keep the service-role key, database password, OAuth client secrets, and updater private key out of repository variables and desktop builds. Follow [the release guide](GITHUB-RELEASES.md) after testing and approval. [GitHub Actions variables](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/use-variables)
