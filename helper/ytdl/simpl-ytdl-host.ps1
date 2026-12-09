# Simpl helper: the native messaging host behind Simpl's "YouTube download" tool.
#
# Chrome starts this script (through simpl-ytdl-host.bat) when Simpl connects to
# "com.simpl.ytdl", and talks to it over stdin/stdout: each message is a 4-byte length
# followed by UTF-8 JSON. Every download gets its own copy of this script, so cancelling
# one never touches another. The real work is done by yt-dlp, ffmpeg and deno, which
# install.ps1 puts in the bin folder next to this file.
#
# Nothing here may write to stdout except Send-Message: stray output would corrupt the
# message stream. That's why Main's output is thrown away at the bottom of the file.
param([string]$Origin)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Bin = Join-Path $Root 'bin'
$YtDlp = Join-Path $Bin 'yt-dlp.exe'
$Deno = Join-Path $Bin 'deno.exe'
$Utf8 = New-Object System.Text.UTF8Encoding($false)
$StdIn = [Console]::OpenStandardInput()
$StdOut = [Console]::OpenStandardOutput()

# ------------------------------------------------------------------ messages

function Send-Message($Object) {
  $json = $Object | ConvertTo-Json -Compress -Depth 5
  $bytes = $Utf8.GetBytes($json)
  $StdOut.Write([BitConverter]::GetBytes([int32]$bytes.Length), 0, 4)
  $StdOut.Write($bytes, 0, $bytes.Length)
  $StdOut.Flush()
}

function Read-Exact([byte[]]$Buffer, [int]$Offset, [int]$Count) {
  while ($Offset -lt $Count) {
    $read = $StdIn.Read($Buffer, $Offset, $Count - $Offset)
    if ($read -le 0) { return $false }
    $Offset += $read
  }
  return $true
}

# Reads the body of a message whose 4-byte header is already in $Head.
function Read-Body([byte[]]$Head) {
  $length = [BitConverter]::ToInt32($Head, 0)
  if ($length -le 0 -or $length -gt 64MB) { return $null }
  $body = New-Object byte[] $length
  if (-not (Read-Exact $body 0 $length)) { return $null }
  return ($Utf8.GetString($body) | ConvertFrom-Json)
}

function Read-Message {
  $head = New-Object byte[] 4
  if (-not (Read-Exact $head 0 4)) { return $null }
  return Read-Body $head
}

# ------------------------------------------------------------------ helpers

function Get-DownloadsFolder {
  try {
    $path = (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path
    if ($path -and (Test-Path -LiteralPath $path)) { return $path }
  } catch { }
  return (Join-Path $env:USERPROFILE 'Downloads')
}

function Get-YtDlpVersion {
  try { return ((& $YtDlp --version 2>$null) | Select-Object -First 1).Trim() } catch { return '' }
}

# Quotes one argument the way Windows programs (and yt-dlp) split a command line.
function Format-Arg([string]$Value) {
  if ($Value -ne '' -and $Value -notmatch '[\s"]') { return $Value }
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"')
  $slashes = 0
  foreach ($ch in $Value.ToCharArray()) {
    if ($ch -eq '\') { $slashes++; continue }
    if ($ch -eq '"') { [void]$sb.Append('\' * ($slashes * 2 + 1)); [void]$sb.Append('"') }
    else { if ($slashes) { [void]$sb.Append('\' * $slashes) }; [void]$sb.Append($ch) }
    $slashes = 0
  }
  if ($slashes) { [void]$sb.Append('\' * ($slashes * 2)) }
  [void]$sb.Append('"')
  return $sb.ToString()
}

function Format-Clock([double]$Seconds) {
  $s = [int][Math]::Round($Seconds)
  $h = [Math]::Floor($s / 3600); $m = [Math]::Floor(($s % 3600) / 60); $sec = $s % 60
  if ($h -gt 0) { return ('{0}h{1:00}m{2:00}s' -f $h, $m, $sec) }
  return ('{0}m{1:00}s' -f $m, $sec)
}

function Format-Bytes([double]$PerSecond) {
  if ($PerSecond -ge 1MB) { return ('{0:0.0} MB/s' -f ($PerSecond / 1MB)) }
  if ($PerSecond -ge 1KB) { return ('{0:0} KB/s' -f ($PerSecond / 1KB)) }
  return ('{0:0} B/s' -f $PerSecond)
}

function Format-Eta([double]$Seconds) {
  $s = [int]$Seconds
  if ($s -ge 3600) { return ('{0}:{1:00}:{2:00}' -f [Math]::Floor($s / 3600), [Math]::Floor(($s % 3600) / 60), ($s % 60)) }
  return ('{0}:{1:00}' -f [Math]::Floor($s / 60), ($s % 60))
}

function ConvertTo-Number([string]$Text) {
  $value = 0.0
  if ([double]::TryParse($Text, [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$value)) { return $value }
  return $null
}

function Stop-Tree([System.Diagnostics.Process]$Process) {
  if (-not $Process -or $Process.HasExited) { return }
  try { & taskkill.exe /PID $Process.Id /T /F 2>&1 | Out-Null } catch { }
}

# Turns yt-dlp's last error into something a person can act on.
function Get-FriendlyError([string]$Raw) {
  $text = ($Raw -replace '^ERROR:\s*', '' -replace '^\[[^\]]+\]\s*[\w-]+:\s*', '').Trim()
  if ($text -match 'confirm your age|age-restricted|inappropriate for some users') {
    return 'This video is age-restricted. Turn on "Use my YouTube sign-in" and try again.'
  }
  if ($text -match 'not a bot|Sign in to confirm') {
    return 'YouTube asked to confirm you are not a bot. Turn on "Use my YouTube sign-in", or update yt-dlp from the helper setup page.'
  }
  if ($text -match 'Private video|members-only|Join this channel') {
    return 'This video is private or members-only. Turn on "Use my YouTube sign-in" if your account can watch it.'
  }
  if ($text -match 'Requested format is not available') {
    return 'That quality is not available for this video. Pick another one.'
  }
  if ($text -match 'HTTP Error 403|Forbidden') {
    return 'YouTube refused the download (403). Update yt-dlp from the helper setup page and try again.'
  }
  if ($text -match 'No space left|disk is full') { return 'The disk is full.' }
  if ($text) { return $text }
  return 'The download failed.'
}

function Update-YtDlp {
  $out = & $YtDlp -U 2>&1 | Out-String
  return $out.Trim()
}

# ------------------------------------------------------------------ download

$PostSteps = @{
  'Merger' = 'Joining video and audio'
  'ExtractAudio' = 'Converting to MP3'
  'EmbedThumbnail' = 'Adding cover art'
  'ThumbnailsConvertor' = 'Preparing cover art'
  'FFmpegThumbnailsConvertor' = 'Preparing cover art'
  'Metadata' = 'Adding title and artist'
  'FFmpegMetadata' = 'Adding title and artist'
  'MoveFiles' = 'Finishing'
  'MoveFilesAfterDownload' = 'Finishing'
}

function Invoke-Download($Request) {
  if (-not (Test-Path -LiteralPath $YtDlp)) { throw 'yt-dlp is missing. Run the Simpl helper setup again.' }

  $url = [string]$Request.url
  if ($url -notmatch '^https://((www|m|music)\.)?youtube\.com/|^https://youtu\.be/') { throw 'That is not a YouTube link.' }
  $videoId = ''
  if ($url -match '[?&]v=([\w-]{6,})') { $videoId = $Matches[1] }

  # YouTube changes often, so keep yt-dlp fresh: update it first if it is over a week old.
  if (((Get-Date) - (Get-Item -LiteralPath $YtDlp).LastWriteTime).TotalDays -gt 7) {
    Send-Message @{ type = 'progress'; stage = 'Updating yt-dlp' }
    try { $null = Update-YtDlp } catch { }
  }

  $folder = [string]$Request.folder
  if (-not $folder) { $folder = Get-DownloadsFolder }
  if (-not (Test-Path -LiteralPath $folder)) { $null = New-Item -ItemType Directory -Force -Path $folder }

  $isMp3 = $Request.format -eq 'mp3'
  $isList = [bool]$Request.playlist
  $hasStart = (-not $isList) -and ($null -ne $Request.start)
  $hasEnd = (-not $isList) -and ($null -ne $Request.end)
  $trim = $hasStart -or $hasEnd
  $startSec = if ($hasStart) { [double]$Request.start } else { 0 }
  $suffix = ''
  $section = ''
  if ($trim) {
    $endText = if ($hasEnd) { ([double]$Request.end).ToString([Globalization.CultureInfo]::InvariantCulture) } else { 'inf' }
    $section = '*{0}-{1}' -f $startSec.ToString([Globalization.CultureInfo]::InvariantCulture), $endText
    $suffix = if ($hasEnd) { ' ({0}-{1})' -f (Format-Clock $startSec), (Format-Clock ([double]$Request.end)) } else { ' (from {0})' -f (Format-Clock $startSec) }
  }

  $printFile = Join-Path $env:TEMP ('simpl-ytdl-' + [guid]::NewGuid().ToString('N') + '.txt')
  $cookieFile = $null

  $argv = New-Object System.Collections.Generic.List[string]
  foreach ($a in @(
      '--newline', '--no-colors', '--windows-filenames', '--no-mtime',
      '--ffmpeg-location', $Bin,
      '--progress-template', 'download:SIMPLP %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s',
      '--progress-template', 'postprocess:SIMPLPP %(progress.postprocessor)s %(progress.status)s',
      '--print-to-file', 'after_move:filepath', $printFile,
      '-P', $folder)) { $argv.Add($a) }
  if ($isList) {
    # A whole playlist or album: its own folder, files numbered in playlist order.
    # --ignore-errors skips deleted or private videos instead of stopping the whole list.
    foreach ($a in @('--yes-playlist', '--ignore-errors', '-o', '%(playlist_title).100B/%(playlist_index)03d - %(title).120B.%(ext)s')) { $argv.Add($a) }
  } else {
    foreach ($a in @('--no-playlist', '-o', ('%(title).120B [%(id)s]' + $suffix + '.%(ext)s'))) { $argv.Add($a) }
  }
  if (Test-Path -LiteralPath $Deno) { $argv.Add('--js-runtimes'); $argv.Add('deno:' + $Deno) }

  if ($isMp3) {
    $quality = switch ([string]$Request.bitrate) { '320' { '320K' } '256' { '256K' } '128' { '128K' } 'best' { '0' } default { '192K' } }
    foreach ($a in @('-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', $quality)) { $argv.Add($a) }
  } else {
    $height = [int]$Request.height
    $sort = if ($height -gt 0) { "res:$height" } else { 'res' }
    if ($Request.compatible) { $sort += ',vcodec:h264,acodec:aac' }
    foreach ($a in @('-f', 'bv*+ba/b', '-S', $sort, '--merge-output-format', 'mp4', '--remux-video', 'mp4')) { $argv.Add($a) }
  }
  if ($Request.thumbnail) {
    foreach ($a in @('--embed-thumbnail', '--convert-thumbnails', 'jpg', '--embed-metadata')) { $argv.Add($a) }
  }
  if ($trim) {
    $argv.Add('--download-sections'); $argv.Add($section)
    if ($Request.exact) { $argv.Add('--force-keyframes-at-cuts') }
  }
  if ($Request.cookies) {
    $cookieFile = Join-Path $env:TEMP ('simpl-ytdl-cookies-' + [guid]::NewGuid().ToString('N') + '.txt')
    [IO.File]::WriteAllText($cookieFile, [string]$Request.cookies, $Utf8)
    $argv.Add('--cookies'); $argv.Add($cookieFile)
  }
  $argv.Add('--'); $argv.Add($url)

  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $YtDlp
  $psi.Arguments = (($argv | ForEach-Object { Format-Arg $_ }) -join ' ')
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = $Utf8
  $psi.StandardErrorEncoding = $Utf8
  $psi.WorkingDirectory = $folder
  $psi.EnvironmentVariables['PYTHONIOENCODING'] = 'utf-8'
  $psi.EnvironmentVariables['PATH'] = $Bin + ';' + $env:PATH

  $process = $null
  $cancelled = $false
  $errors = New-Object System.Collections.Generic.List[string]
  try {
    $process = [System.Diagnostics.Process]::Start($psi)
    $outTask = $process.StandardOutput.ReadLineAsync()
    $errTask = $process.StandardError.ReadLineAsync()
    $inHead = New-Object byte[] 4
    $inTask = $StdIn.ReadAsync($inHead, 0, 4)

    # Parts: an MP4 downloads the video stream, then the audio stream.
    $part = 0
    $parts = if ($isMp3) { 1 } else { 2 }
    $lastSent = [DateTime]::MinValue
    $item = 1
    $items = 1
    $stage = if ($isList) { 'Reading the playlist' } elseif ($trim) { 'Downloading clip' } elseif ($isMp3) { 'Downloading audio' } else { 'Downloading video' }
    Send-Message @{ type = 'progress'; stage = $stage }

    while ($outTask -or $errTask) {
      $busy = $false

      if ($outTask -and $outTask.IsCompleted) {
        $busy = $true
        $line = $outTask.Result
        if ($null -eq $line) { $outTask = $null } else {
          $outTask = $process.StandardOutput.ReadLineAsync()
          if ($line -match '^\[download\] Downloading item (\d+) of (\d+)') {
            $item = [int]$Matches[1]; $items = [int]$Matches[2]; $part = 0
            $stage = "Video $item of $items"
            Send-Message @{ type = 'progress'; stage = $stage; percent = [Math]::Round(($item - 1) / $items * 100, 1) }
          } elseif ($line -match '^\[download\] Destination:') {
            $part++
            if (-not $isList -and -not $trim -and -not $isMp3 -and $part -ge 2) { $stage = 'Downloading audio' }
          } elseif ($line.StartsWith('SIMPLP ')) {
            $f = $line.Substring(7).Split(' ')
            $done = ConvertTo-Number $f[0]
            $total = ConvertTo-Number $f[1]
            if (-not $total) { $total = ConvertTo-Number $f[2] }
            $speed = ConvertTo-Number $f[3]
            $eta = ConvertTo-Number $f[4]
            $now = Get-Date
            if (($now - $lastSent).TotalMilliseconds -ge 250) {
              $lastSent = $now
              $msg = @{ type = 'progress'; stage = $stage }
              if ($done -and $total) {
                $fraction = [Math]::Min(1, $done / $total)
                $index = [Math]::Max(0, [Math]::Min($parts, $part) - 1)
                # Video is most of an MP4's size, so give it most of the bar.
                $weights = if ($parts -eq 2 -and -not $trim) { @(0.85, 0.13) } else { @(0.98) }
                $before = 0; for ($i = 0; $i -lt $index; $i++) { $before += $weights[$i] }
                $one = $before + $fraction * $weights[[Math]::Min($index, $weights.Count - 1)]
                if ($isList) { $one = (($item - 1) + $one) / [Math]::Max(1, $items) }
                $msg.percent = [Math]::Round($one * 100, 1)
              }
              if ($speed) { $msg.speed = Format-Bytes $speed }
              if ($null -ne $eta -and $eta -gt 0) { $msg.eta = Format-Eta $eta }
              Send-Message $msg
            }
          } elseif ($line.StartsWith('SIMPLPP ')) {
            $f = $line.Substring(8).Split(' ')
            $label = $PostSteps[$f[0]]
            if (-not $label) { $label = 'Processing' }
            if ($f[0] -eq 'ExtractAudio' -and -not $isMp3) { $label = 'Processing' }
            if ($isList) {
              Send-Message @{ type = 'progress'; stage = "Video $item of $items · $label" }
            } else {
              Send-Message @{ type = 'progress'; stage = $label; percent = 99 }
            }
          }
        }
      }

      if ($errTask -and $errTask.IsCompleted) {
        $busy = $true
        $line = $errTask.Result
        if ($null -eq $line) { $errTask = $null } else {
          $errTask = $process.StandardError.ReadLineAsync()
          if ($line -match '^ERROR:') { $errors.Add($line) }
        }
      }

      # A message from Simpl while downloading: "cancel", or the port closing (tab closed, Simpl reloaded).
      if ($inTask -and $inTask.IsCompleted) {
        $busy = $true
        $got = 0
        try { $got = $inTask.Result } catch { $got = 0 }
        $stop = $true
        if ($got -gt 0) {
          if ($got -lt 4 -and -not (Read-Exact $inHead $got 4)) { $got = 0 }
          if ($got -gt 0) {
            $incoming = Read-Body $inHead
            $stop = (-not $incoming) -or ($incoming.cmd -eq 'cancel')
          }
        }
        if ($stop) {
          $cancelled = $true
          $inTask = $null
          Stop-Tree $process
        } else {
          $inTask = $StdIn.ReadAsync($inHead, 0, 4)
        }
      }

      if (-not $busy) { Start-Sleep -Milliseconds 80 }
    }
    $process.WaitForExit()

    if ($cancelled) {
      # Leave no half-downloaded files behind.
      if ($videoId) {
        Start-Sleep -Milliseconds 400
        Get-ChildItem -LiteralPath $folder -File -Filter ('*' + $videoId + '*') -ErrorAction SilentlyContinue |
          Where-Object { $_.Name -match '\.(part|ytdl|temp)(\b|$)|\.part-Frag|\.f\d+\.' } |
          Remove-Item -Force -ErrorAction SilentlyContinue
      }
      return
    }

    $saved = @()
    if (Test-Path -LiteralPath $printFile) {
      $saved = @([IO.File]::ReadAllLines($printFile, $Utf8) | Where-Object { $_.Trim() -and (Test-Path -LiteralPath $_.Trim()) } | ForEach-Object { $_.Trim() })
    }
    if ($isList) {
      if ($saved.Count -gt 0) {
        $note = "$($saved.Count) of $items files"
        if ($errors.Count) { $note += " ($($errors.Count) unavailable, skipped)" }
        Send-Message @{ type = 'done'; file = (Split-Path -Parent $saved[0]); isFolder = $true; note = $note }
      } else {
        $raw = if ($errors.Count) { $errors[$errors.Count - 1] } else { 'Nothing in this playlist could be downloaded.' }
        Send-Message @{ type = 'error'; error = (Get-FriendlyError $raw) }
      }
      return
    }
    $file = if ($saved.Count) { $saved[$saved.Count - 1] } else { '' }
    if ($process.ExitCode -eq 0 -and $file -and (Test-Path -LiteralPath $file)) {
      Send-Message @{ type = 'done'; file = $file }
    } else {
      $raw = if ($errors.Count) { $errors[$errors.Count - 1] } else { "yt-dlp stopped with code $($process.ExitCode)." }
      Send-Message @{ type = 'error'; error = (Get-FriendlyError $raw) }
    }
  } finally {
    if ($process) { Stop-Tree $process }
    Remove-Item -LiteralPath $printFile -Force -ErrorAction SilentlyContinue
    if ($cookieFile) { Remove-Item -LiteralPath $cookieFile -Force -ErrorAction SilentlyContinue }
  }
}

# ------------------------------------------------------------------ other requests

function Select-Folder([string]$Start) {
  Add-Type -AssemblyName System.Windows.Forms
  $owner = New-Object System.Windows.Forms.Form
  $owner.TopMost = $true
  $owner.ShowInTaskbar = $false
  $owner.WindowState = 'Minimized'
  $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
  $dialog.Description = 'Where should Simpl save YouTube downloads?'
  $dialog.ShowNewFolderButton = $true
  if ($Start -and (Test-Path -LiteralPath $Start)) { $dialog.SelectedPath = $Start }
  try {
    $answer = $dialog.ShowDialog($owner)
    if ($answer -eq [System.Windows.Forms.DialogResult]::OK) { return $dialog.SelectedPath }
    return ''
  } finally {
    $dialog.Dispose()
    $owner.Dispose()
  }
}

function Show-File([string]$Path, [bool]$Open) {
  if ($Path -and (Test-Path -LiteralPath $Path -PathType Container)) {
    Start-Process -FilePath 'explorer.exe' -ArgumentList ('"' + $Path + '"')
    return
  }
  if (-not $Path -or -not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw 'That file has been moved or deleted.' }
  if ($Open) {
    # Only media files: never run whatever path a page might slip in.
    if ([IO.Path]::GetExtension($Path) -notmatch '^\.(mp3|mp4|m4a|webm|mkv|opus)$') { throw 'Only downloaded media can be opened.' }
    Start-Process -FilePath $Path
  } else {
    Start-Process -FilePath 'explorer.exe' -ArgumentList ('/select,"' + $Path + '"')
  }
}

# ------------------------------------------------------------------ main

function Main {
  $request = Read-Message
  if (-not $request) { return }
  try {
    switch ([string]$request.cmd) {
      'ping' {
        Send-Message @{ type = 'result'; ytdlp = (Get-YtDlpVersion); ffmpeg = (Test-Path -LiteralPath (Join-Path $Bin 'ffmpeg.exe')); deno = (Test-Path -LiteralPath $Deno); downloads = (Get-DownloadsFolder); helper = '1.0' }
      }
      'download' { Invoke-Download $request }
      'pickFolder' { Send-Message @{ type = 'result'; folder = (Select-Folder ([string]$request.folder)) } }
      'reveal' { Show-File ([string]$request.path) ([bool]$request.open); Send-Message @{ type = 'result' } }
      'update' {
        $text = Update-YtDlp
        Send-Message @{ type = 'result'; output = $text; ytdlp = (Get-YtDlpVersion) }
      }
      default { Send-Message @{ type = 'error'; error = "Unknown request: $($request.cmd)" } }
    }
  } catch {
    Send-Message @{ type = 'error'; error = $_.Exception.Message }
  }
}

$null = Main
