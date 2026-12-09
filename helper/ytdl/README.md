# Simpl helper for YouTube download

Simpl's **YouTube download** tool hands the actual download to this small Windows helper, because Chrome extensions can't reliably save YouTube streams on their own. The helper is a Chrome native messaging host (`com.simpl.ytdl`) that runs [yt-dlp](https://github.com/yt-dlp/yt-dlp), ffmpeg and deno.

- `install.ps1` installs it into `%LOCALAPPDATA%\Simpl\ytdl` (no admin), downloads yt-dlp, ffmpeg and deno, and registers it with Chrome, Edge, Brave and Chromium for one Simpl extension ID. Simpl's setup page (Tools → YouTube download → Set up the helper) shows the exact command. `-Uninstall` removes it.
- `simpl-ytdl-host.bat` / `simpl-ytdl-host.ps1` are what Chrome starts. One process per download; it reports progress, supports cancel, playlists, trimming, MP3/MP4 and quality choices, and updates yt-dlp when it is over a week old.

The tool is left out of the Chrome Web Store build (`tools/build-store-zip.mjs`), since the store doesn't allow YouTube downloaders. Load the repo folder unpacked to use it.
