# Set up Discord Rich Presence

1. Open your existing application in the [Discord Developer Portal](https://discord.com/developers/applications). In **General Information**, set the application name to **Decky**. Copy its public **Application ID**.
2. Under **Rich Presence → Art Assets**, upload the official three-card PNG in `src-tauri/icons/icon.png`. Copy the asset key shown after the upload. Optionally upload a game fallback image and copy its asset key too.
3. Set the public values below in PowerShell before building, or in GitHub Actions repository variables. Use your actual portal values. The app accepts an existing per-user Application ID in Settings → Privacy and preserves it during upgrades.

   ~~~powershell
   $env:DECKY_DISCORD_APP_ID = 'YOUR_DISCORD_APPLICATION_ID'
   $env:DECKY_DISCORD_LOGO_ASSET = 'YOUR_UPLOADED_LOGO_ASSET_KEY'
   $env:DECKY_DISCORD_GAME_ASSET = 'YOUR_OPTIONAL_GAME_FALLBACK_ASSET_KEY'
   ~~~

4. Build and open Decky. Start the Discord desktop client, check that Discord permits activity sharing and verify the card from another account. Verify it also reconnects when Discord starts after Decky and clears when Decky fully exits. Decky's own Privacy panel can disable Rich Presence or separately enable game details.

New profiles enable Rich Presence by default. Existing choices are preserved. Without a configured Application ID, the desktop integration waits for configuration. The download button points to Snaky11/Decky Releases, and Join Discord points to the official invite configured for Decky 0.5.1. Game details require separate opt-in, and private or hidden games clear Decky's activity. The Discord client still controls activity visibility and which integration it displays when multiple programs publish presence.

[Discord Rich Presence asset guidance](https://discord.com/developers/docs/rich-presence/overview#adding-custom-art-assets)
