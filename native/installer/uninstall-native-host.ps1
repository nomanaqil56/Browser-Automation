$ErrorActionPreference = "SilentlyContinue"
$HostName = "com.browserautomation.companion"
$LocalAppDir = Join-Path $env:LOCALAPPDATA "Browser-Automation\NativeHost"

$RegPaths = @(
  "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName",
  "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName",
  "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\$HostName",
  "HKCU:\Software\Chromium\NativeMessagingHosts\$HostName"
)

foreach ($rp in $RegPaths) {
  if (Test-Path $rp) {
    Remove-Item -Path $rp -Recurse -Force
  }
}

$ManifestPath = Join-Path $LocalAppDir "$HostName.json"
if (Test-Path $ManifestPath) {
  Remove-Item -Path $ManifestPath -Force
}

Write-Output "Removed Browser-Automation Native Companion registrations."
