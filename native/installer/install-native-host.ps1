param(
  [string]$ExtensionId = "cdclimmhipaapbfckmhoonghnpoampja",
  [switch]$CheckOnly
)

$ErrorActionPreference = "Stop"
$HostName = "com.browserautomation.companion"
$InstallerDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Resolve-Path (Join-Path $InstallerDir "..\..")
$LauncherPath = Join-Path $InstallerDir "launch-companion.cmd"

$LocalAppDir = Join-Path $env:LOCALAPPDATA "Browser-Automation\NativeHost"
$ManifestPath = Join-Path $LocalAppDir "$HostName.json"

$RegPaths = @(
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName",
  "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\$HostName",
  "HKCU:\Software\Chromium\NativeMessagingHosts\$HostName"
)

if ($CheckOnly) {
  foreach ($rp in $RegPaths) {
    $exists = Test-Path $rp
    Write-Output "$rp -> $exists"
  }
  exit 0
}

if (-not ($ExtensionId -match '^[a-p]{32}$')) {
  throw "Invalid Chromium extension ID '$ExtensionId'. Expected 32 lowercase characters a-p (copy from chrome://extensions)."
}

New-Item -ItemType Directory -Force -Path $LocalAppDir | Out-Null

$ManifestObj = [ordered]@{
  name = $HostName
  description = "Browser-Automation 3.0 Native Desktop Computer-Use Companion"
  path = $LauncherPath
  type = "stdio"
  allowed_origins = @(
    "chrome-extension://$ExtensionId/"
  )
}

$ManifestJson = $ManifestObj | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($ManifestPath, $ManifestJson, (New-Object System.Text.UTF8Encoding($false)))

foreach ($rp in $RegPaths) {
  New-Item -Path $rp -Force | Out-Null
  Set-ItemProperty -Path $rp -Name "(default)" -Value $ManifestPath
}

Write-Output "Installed Browser-Automation Native Companion manifest -> $ManifestPath"
Write-Output "Allowed extension origin -> chrome-extension://$ExtensionId/"
Write-Output "Repository root -> $RepoRoot"
