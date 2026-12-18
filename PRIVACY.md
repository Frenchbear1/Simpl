# Simpl privacy policy

_Last updated: December 4, 2026_

Simpl is a browser extension that hides parts of web pages, blocks ads and trackers, and lets you change websites with an AI service you choose. Simpl has no servers of its own. The developer does not collect, receive, sell or share any of your data.

## What stays on your computer

- **Hidden and minimized elements**, the sites they belong to, and Simpl's activity log.
- **Ad-blocking settings**: which filter lists are on, paused sites and the blocked-request count. Filter lists ship inside the extension; nothing is downloaded while you browse, and the pages you visit are never reported anywhere.
- **AI presets**, AI request history and your **AI provider keys**. Keys are stored in Chrome's local extension storage and are only sent to the provider they belong to.
- **YouTube viewer preferences** such as playback speed and caption size.
- **Tools data**: saved Flows (recorded steps; passwords are never saved), ruler calibration, the Links to PDF list, color history and tool preferences. PDFs, screenshots, transcripts and cookies.txt files are made in your browser and saved straight to your computer. The cookies.txt tool reads cookies only when you open it, and only you see or save them.

## What leaves your computer, and only when you ask

**AI Modify.** When you ask Simpl to change a page, or to name a hidden element with AI, Simpl sends your request and a description of the relevant parts of the page to the AI provider you set up: Google Gemini, Groq, OpenRouter, or Ollama running on your own computer. By default only the parts of the page that match your request are sent. Simpl never includes form fields or passwords, and masks email addresses and long numbers. That provider handles the data under its own privacy policy:

- Google Gemini API: https://ai.google.dev/gemini-api/terms
- Groq: https://groq.com/privacy-policy/
- OpenRouter: https://openrouter.ai/privacy
- Ollama runs locally and sends nothing off your computer.

When you use "Describe with AI" in Links to PDF, Simpl sends your description and the page's link texts and addresses to that same provider.

Nothing is sent to an AI provider until you have added a key and made a request.

**Chrome Sync.** If you are signed in to Chrome with sync on, Simpl stores your AI settings, and (unless you turn them off in Settings → Sync) your hidden elements and AI presets in Chrome Sync, so they appear on your other computers. Chrome Sync is operated by Google under the Google Privacy Policy. API keys are only synced if you turn on encrypted key sync, which encrypts them on your computer with a passphrase that is never stored or synced.

**Google sync (optional).** If you press "Sign in with Google" in Settings → Sync, Simpl stores a copy of your hidden elements, AI presets and settings (and your API keys only if you turned on encrypted key sync) in a hidden app folder in your own Google Drive (the `drive.appdata` scope), and reads your Google account's email address to show which account is signed in. Simpl cannot see any of your other Drive files, and this data goes straight between your browser and Google; it never passes through a Simpl server. You can sign out at any time and choose to delete that copy.

**Cookie banners, privacy report, Focus and tabs.** These work entirely on your computer. Simpl clicks "Reject" on cookie banners in the page itself. The privacy report counts what Simpl's own filters blocked on each site; to do that it asks Chrome, only after you press "Turn on" in the report, for the optional permission to read which of its rules matched (`declarativeNetRequestFeedback`). Those counts, your Focus sites and schedule, and your saved tab groups stay in Simpl's local storage and are never sent anywhere. You can clear the report at any time.

## What Simpl never does

- No analytics, telemetry, crash reporting or advertising IDs.
- No selling or sharing of data, and no use of data for anything other than the features above.
- No reading of your browsing history. Simpl looks at a page only to run the features you use on it.

## Your control

Everything Simpl stores can be viewed, exported and deleted from its Settings page. Removing the extension deletes all of its local data. Synced data can be cleared by turning sync off in Simpl's settings or by clearing Chrome Sync data in your Google account.

## Changes and contact

If this policy changes, the new version will be posted here with a new date. Questions: https://github.com/Frenchbear1/simpl/issues
