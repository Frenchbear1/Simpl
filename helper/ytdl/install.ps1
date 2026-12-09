# Installs (or removes) the Simpl helper that Simpl's "YouTube download" tool uses.
#
# Install, from the command on Simpl's helper setup page:
#   & ([scriptblock]::Create((irm 'https://raw.githubusercontent.com/Frenchbear1/Simpl/main/helper/ytdl/install.ps1'))) -ExtensionId <your Simpl ID>
# Remove:
#   & ([scriptblock]::Create((irm 'https://raw.githubusercontent.com/Frenchbear1/Simpl/main/helper/ytdl/install.ps1'))) -Uninstall
#
# What it does, all inside your user account (no admin needed):
#   - puts the helper in %LOCALAPPDATA%\Simpl\ytdl
#   - downloads yt-dlp, ffmpeg (yt-dlp's own build) and deno (which yt-dlp needs for YouTube) into its bin folder
#   - registers the helper with Chrome, Edge, Brave and Chromium for your copy of Simpl only
# Running it again updates everything and keeps any other Simpl IDs you allowed before.
param(
  [string]$ExtensionId,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # Invoke-WebRequest is many times faster without the progress bar
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$HostName = 'com.simpl.ytdl'
$Root = Join-Path $env:LOCALAPPDATA 'Simpl\ytdl'
$Bin = Join-Path $Root 'bin'
$ManifestPath = Join-Path $Root "$HostName.json"
$RawBase = 'https://raw.githubusercontent.com/Frenchbear1/Simpl/main/helper/ytdl'
$RegistryRoots = @(
  'HKCU:\Software\Google\Chrome\NativeMessagingHosts',
  'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts',
  'HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts',
  'HKCU:\Software\Chromium\NativeMessagingHosts'
)

function Write-Step([string]$Text) { Write-Host "  - $Text" -ForegroundColor Cyan }

if ($Uninstall) {
  Write-Host 'Removing the Simpl helper...'
  foreach ($key in $RegistryRoots) { Remove-Item -Path "$key\$HostName" -Force -ErrorAction SilentlyContinue }
  Remove-Item -LiteralPath $Root -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host 'Done. Your downloaded videos were not touched.' -ForegroundColor Green
  return
}

if ($ExtensionId -notmatch '^[a-p]{32}$') {
  throw 'Pass your Simpl extension ID with -ExtensionId (32 letters, shown on the helper setup page and in chrome://extensions).'
}

Write-Host ''
Write-Host 'Installing the Simpl helper for YouTube downloads' -ForegroundColor White
$null = New-Item -ItemType Directory -Force -Path $Bin

# 1. The helper scripts: from this folder when run from a copy of the repo, otherwise from GitHub.
Write-Step 'Helper scripts'
foreach ($name in @('simpl-ytdl-host.ps1', 'simpl-ytdl-host.bat')) {
  $target = Join-Path $Root $name
  $local = if ($PSScriptRoot) { Join-Path $PSScriptRoot $name } else { '' }
  if ($local -and (Test-Path -LiteralPath $local)) { Copy-Item -LiteralPath $local -Destination $target -Force }
  else { Invoke-WebRequest -UseBasicParsing -Uri "$RawBase/$name" -OutFile $target }
  Unblock-File -LiteralPath $target -ErrorAction SilentlyContinue
}

# 2. yt-dlp (it updates itself later; the helper refreshes it when it is over a week old).
Write-Step 'yt-dlp'
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile (Join-Path $Bin 'yt-dlp.exe')

$temp = Join-Path $env:TEMP ('simpl-ytdl-setup-' + [guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Force -Path $temp
try {
  # 3. ffmpeg + ffprobe, for joining video and audio, MP3 conversion, trimming and cover art.
  if (-not (Test-Path -LiteralPath (Join-Path $Bin 'ffmpeg.exe'))) {
    Write-Step 'ffmpeg (about 140 MB, this is the slow part)'
    $zip = Join-Path $temp 'ffmpeg.zip'
    Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip' -OutFile $zip
    Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $temp 'ffmpeg') -Force
    foreach ($exe in @('ffmpeg.exe', 'ffprobe.exe')) {
      $found = Get-ChildItem -Path (Join-Path $temp 'ffmpeg') -Recurse -Filter $exe | Select-Object -First 1
      if (-not $found) { throw "$exe was not in the ffmpeg download." }
      Copy-Item -LiteralPath $found.FullName -Destination (Join-Path $Bin $exe) -Force
    }
  } else {
    Write-Step 'ffmpeg (already installed)'
  }

  # 4. deno: yt-dlp needs a JavaScript runtime to get past YouTube's player checks.
  Write-Step 'deno'
  $zip = Join-Path $temp 'deno.zip'
  Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip' -OutFile $zip
  Expand-Archive -LiteralPath $zip -DestinationPath (Join-Path $temp 'deno') -Force
  Copy-Item -LiteralPath (Join-Path $temp 'deno\deno.exe') -Destination (Join-Path $Bin 'deno.exe') -Force
} finally {
  Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}

# 5. Tell the browsers where the helper is, and which copy of Simpl may use it.
Write-Step 'Registering with Chrome, Edge and Brave'
$origins = New-Object System.Collections.Generic.List[string]
if (Test-Path -LiteralPath $ManifestPath) {
  try { foreach ($o in (Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json).allowed_origins) { if (-not $origins.Contains($o)) { $origins.Add($o) } } } catch { }
}
$mine = "chrome-extension://$ExtensionId/"
if (-not $origins.Contains($mine)) { $origins.Add($mine) }
$manifest = [ordered]@{
  name = $HostName
  description = 'Simpl helper: YouTube downloads with yt-dlp'
  path = (Join-Path $Root 'simpl-ytdl-host.bat')
  type = 'stdio'
  allowed_origins = $origins.ToArray()
}
[IO.File]::WriteAllText($ManifestPath, ($manifest | ConvertTo-Json -Depth 4), (New-Object System.Text.UTF8Encoding($false)))
foreach ($key in $RegistryRoots) {
  $null = New-Item -Path "$key\$HostName" -Force
  Set-Item -Path "$key\$HostName" -Value $ManifestPath
}

$version = (& (Join-Path $Bin 'yt-dlp.exe') --version) | Select-Object -First 1
Write-Host ''
Write-Host "Done. yt-dlp $version is ready." -ForegroundColor Green
Write-Host 'Go back to the Simpl setup page and press "Check connection".'
