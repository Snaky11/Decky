[CmdletBinding()]
param([string]$OutputDirectory)

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
if (!$OutputDirectory) { $OutputDirectory = Join-Path $project 'release-out' }
$stage = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $stage) { throw 'Choose a new empty release folder so existing artifacts stay intact.' }
$signingDir = Join-Path $env:USERPROFILE 'Documents\Codex\DeckySigning'
$secretPath = Join-Path $signingDir 'updater.dpapi'
$publicPath = Join-Path $signingDir 'updater.pub'
$trustedPath = Join-Path $project 'src-tauri\decky-updater.pub'
if (!(Test-Path -LiteralPath $secretPath -PathType Leaf)) { throw 'Initialize or restore the existing Decky signing key first.' }
$expectedKey = [IO.File]::ReadAllText($trustedPath).Trim()
if ([IO.File]::ReadAllText($publicPath).Trim() -ne $expectedKey) {
    throw 'The stored signing key does not match the public key trusted by Decky.'
}

# Official releases must be built with the checked-in trust data.
foreach ($name in @('DECKY_UPDATE_ENDPOINT','DECKY_UPDATE_BETA_ENDPOINT','DECKY_UPDATE_PUBLIC_KEY','TAURI_SIGNING_PRIVATE_KEY','TAURI_SIGNING_PRIVATE_KEY_PASSWORD')) {
    if (![string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name))) {
        throw "Clear the $name environment override before preparing an official release."
    }
}
$node = (Get-Command node.exe -ErrorAction Stop).Source
$cli = Join-Path $project 'node_modules\@tauri-apps\cli\tauri.js'
$config = Get-Content -Raw -LiteralPath (Join-Path $project 'src-tauri\tauri.conf.json') | ConvertFrom-Json
$version = $config.version
$manifestEnvironment = @{}
foreach ($name in @('DECKY_RELEASE_BUNDLE','DECKY_RELEASE_OUTPUT','GITHUB_REPOSITORY','GITHUB_REF_NAME')) {
    $manifestEnvironment[$name] = [Environment]::GetEnvironmentVariable($name)
}
Push-Location $project
try {
    & $node $cli build --bundles nsis --ci
    if ($LASTEXITCODE -ne 0) { throw 'The Windows build failed before signing.' }
    New-Item -ItemType Directory -Path $stage | Out-Null
    $fileName = "Decky_${version}_x64-setup.exe"
    $target = Join-Path $project 'src-tauri\target\release'
    $installer = Join-Path $stage $fileName
    Copy-Item -LiteralPath (Join-Path $target "bundle\nsis\$fileName") -Destination $installer
    Copy-Item -LiteralPath (Join-Path $target 'decky.exe') -Destination (Join-Path $stage "Decky_${version}_x64.exe")

    $secret = ConvertTo-SecureString ([IO.File]::ReadAllText($secretPath).Trim())
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
    $options = [Diagnostics.ProcessStartInfo]::new($node)
    $options.UseShellExecute = $false
    $options.RedirectStandardOutput = $true
    $options.RedirectStandardError = $true
    $options.CreateNoWindow = $true
    foreach ($part in @($cli, 'signer', 'sign', '--app-version', $version, $installer)) { $options.ArgumentList.Add($part) }
    try {
        $options.Environment['TAURI_SIGNING_PRIVATE_KEY'] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
        $process = [Diagnostics.Process]::Start($options)
    } finally {
        [void]$options.Environment.Remove('TAURI_SIGNING_PRIVATE_KEY')
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
        $secret.Dispose()
    }
    try {
        $stdout = $process.StandardOutput.ReadToEndAsync()
        $stderr = $process.StandardError.ReadToEndAsync()
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw 'Tauri could not sign the installer with the saved Windows key.' }
        [void]$stdout.GetAwaiter().GetResult()
        [void]$stderr.GetAwaiter().GetResult()
    } finally { $process.Dispose() }

    $env:DECKY_RELEASE_BUNDLE = $stage
    $env:DECKY_RELEASE_OUTPUT = $stage
    $env:GITHUB_REPOSITORY = 'Snaky11/Decky'
    $env:GITHUB_REF_NAME = "v$version"
    & $node 'scripts/release-manifest.mjs'
    if ($LASTEXITCODE -ne 0) { throw 'The signed installer was created, but release metadata generation failed.' }
    Get-ChildItem -LiteralPath $stage -File | Where-Object Extension -ne '.md' | ForEach-Object {
        "$((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant())  $($_.Name)"
    } | Set-Content -LiteralPath (Join-Path $stage 'SHA256SUMS.txt') -Encoding utf8NoBOM
    Write-Output "Signed release files are ready in $stage. Nothing was uploaded."
} finally {
    foreach ($name in $manifestEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($name, $manifestEnvironment[$name])
    }
    Pop-Location
}
