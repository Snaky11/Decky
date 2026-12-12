# Release Decky from Snaky11/Decky

Decky has the official public updater key in `src-tauri/decky-updater.pub`. The app requires HTTPS and checks Tauri's signature against the version and installer contents. It asks before installing and restarting.

| Channel | Public manifest URL |
| --- | --- |
| Stable | `https://github.com/Snaky11/Decky/releases/latest/download/latest.json` |
| Beta | `https://github.com/Snaky11/Decky/releases/download/updates-beta/latest-beta.json` |

Stable accepts greater stable versions. Beta also accepts greater prerelease versions. The beta URL will start working when the beta feed is published.

## First release, one step at a time

1. Open PowerShell in the Decky source folder. Push the existing local commit with `git push -u origin main`. Sign in to GitHub in the browser if Git asks. Git for Windows includes Git Credential Manager. [GitHub sign-in for Git](https://docs.github.com/en/get-started/git-basics/caching-your-github-credentials-in-git?platform=windows)
2. Open [Decky Releases](https://github.com/Snaky11/Decky/releases). Select **Draft a new release**. Set the tag to **v0.5.0** and the target to **main**. Use **Decky 0.5.0 — The Workshop Update** as the title.
3. Paste the text of `notes.md` from the prepared release folder. Attach the four files below as separate release assets with their original names.

   - `Decky_0.5.0_x64-setup.exe`
   - `Decky_0.5.0_x64-setup.exe.sig`
   - `latest.json`
   - `SHA256SUMS.txt`

   You can also attach `Decky_0.5.0_x64.exe` as a standalone download. The updater uses the setup executable. Keep the standalone file name separate.
4. Choose **Save draft**. Leave the release unpublished while you review it.
5. After approving the release, open the draft and choose **Publish release** with **Set as the latest release** enabled. Check that the stable manifest link now downloads. Users with an earlier build that lacks the official public key must run this installer manually once. The update uses the existing per-user NSIS installation and Decky profile. [GitHub release controls](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)

## GitHub settings

**Required Actions secrets and repository variables for this setup: none.** The release URL and public key are in the source. The signing key stays on the Windows PC. The workflow tests and builds only, including when a version tag is pushed. It has read-only repository permissions and no publishing step.

Optional Workshop variables `DECKY_WORKSHOP_URL` and `DECKY_WORKSHOP_PUBLISHABLE_KEY` apply only if you deploy Supabase. These are unrelated to updater signing.

## Prepare a later signed build

1. Update `package.json`, the project version in `package-lock.json`, `src-tauri/Cargo.toml`, its Cargo lockfile, the Tauri config and the in-app version. Add the version to `CHANGELOG.md`.
2. On the same Windows account, run `npm ci`. Then run the command below in PowerShell. Choose a new output directory for each release. The signer uses the saved key encrypted with Windows DPAPI. The signing process receives it in memory.

```powershell
.\scripts\Prepare-UpdateRelease.ps1 -OutputDirectory .\release-out
```

Set `NSIS_PATH` to the directory containing the native x64 NSIS compiler if it is not already available to Tauri. Preserve the encrypted key and the Windows account that can unlock it. Creating a new key changes the updater trust chain and requires another manually distributed installer. [Windows DPAPI in PowerShell](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/convertfrom-securestring)

3. Draft the next versioned release and attach the setup, matching signature, and matching manifest together. Use a stable version tag for stable releases. For a beta such as `v0.6.0-beta.1`, publish the versioned release as a prerelease after approval. Publish or update the separate `updates-beta` prerelease with its `latest-beta.json` asset. The flat beta feed uses a mutable release because its manifest is replaced on later beta approvals. Stable stays separate.
4. On a test PC running an earlier **configured** version, use **Updates → Check for Updates**. Download and install only after the UI confirms signature verification. Use an isolated test profile for the first upgrade. The updater signature is separate from Microsoft Authenticode signing. [Tauri updater documentation](https://v2.tauri.app/plugin/updater/)
