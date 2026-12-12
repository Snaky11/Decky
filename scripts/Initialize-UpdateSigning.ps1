[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$signingDir = Join-Path $env:USERPROFILE 'Documents\Codex\DeckySigning'
$secretPath = Join-Path $signingDir 'updater.dpapi'
$publicPath = Join-Path $signingDir 'updater.pub'
$projectPublicPath = Join-Path $project 'src-tauri\decky-updater.pub'
$cli = Join-Path $project 'node_modules\@tauri-apps\cli\tauri.js'

New-Item -ItemType Directory -Path $signingDir -Force | Out-Null
if ((Get-Item -LiteralPath $signingDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw 'Choose a real signing directory in your Windows profile.'
}

# Restrict the directory to this Windows user and Local System before storing either file.
$acl = [Security.AccessControl.DirectorySecurity]::new()
$acl.SetAccessRuleProtection($true, $false)
$userSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$systemSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-18')
foreach ($sid in @($userSid, $systemSid)) {
    $rule = [Security.AccessControl.FileSystemAccessRule]::new(
        $sid, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'
    )
    $acl.AddAccessRule($rule)
}
Set-Acl -LiteralPath $signingDir -AclObject $acl

$hasSecret = Test-Path -LiteralPath $secretPath -PathType Leaf
$hasPublic = Test-Path -LiteralPath $publicPath -PathType Leaf
if ($hasSecret -ne $hasPublic) {
    throw 'Decky signing storage has only one part of a key pair. Restore the missing file before signing.'
}
if (!$hasSecret) {
    if (Test-Path -LiteralPath $projectPublicPath) {
        throw 'The project already has a trusted public key. Restore its original private key before signing.'
    }
    if (!(Test-Path -LiteralPath $cli)) { throw 'Run npm ci in the Decky project first.' }

    # Generate in memory. The signer output contains the private value, so keep it out of the console.
    $signerOutput = @(& node.exe $cli signer generate --ci 2>$null)
    if ($LASTEXITCODE -ne 0) { throw 'Tauri could not generate an updater key.' }
    $privateKey = $null
    $publicKey = $null
    foreach ($line in $signerOutput) {
        $candidate = $line.Trim()
        if ($candidate -notmatch '^[A-Za-z0-9+/]+={0,2}$') { continue }
        try { $decoded = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($candidate)) } catch { continue }
        if ($decoded.StartsWith('untrusted comment: minisign public key')) { $publicKey = $candidate }
        elseif ($decoded -match '^untrusted comment:.*(?:secret|private) key') { $privateKey = $candidate }
    }
    if (!$privateKey -or !$publicKey) { throw 'The signing tool returned an unexpected key format.' }
    $secureKey = ConvertTo-SecureString -String $privateKey -AsPlainText -Force
    try {
        [IO.File]::WriteAllText($secretPath, (ConvertFrom-SecureString -SecureString $secureKey))
        [IO.File]::WriteAllText($publicPath, $publicKey + [Environment]::NewLine)
    } finally {
        $secureKey.Dispose()
        Remove-Variable privateKey, publicKey, signerOutput, candidate, decoded -ErrorAction SilentlyContinue
    }
}

$officialPublic = [IO.File]::ReadAllText($publicPath).Trim()
if (Test-Path -LiteralPath $projectPublicPath) {
    if ([IO.File]::ReadAllText($projectPublicPath).Trim() -ne $officialPublic) {
        throw 'The saved Windows key does not match the public key already trusted by this project.'
    }
} else {
    [IO.File]::WriteAllText($projectPublicPath, $officialPublic + [Environment]::NewLine)
}
Write-Output 'Decky signing is ready. The private key is encrypted for this Windows user and stored outside the project.'
