# Chrome Web Store listing

Copy-paste text for the Simpl listing in the developer dashboard. Keep it in step with what ships.

## Category

**Privacy & Security.** Simpl's biggest draw is ad, tracker and malware blocking, and that is where people browsing for an ad blocker look. Productivity would also fit (hiding distractions, AI changes), but it is a far more crowded category for a smaller share of what Simpl does. "Workflow & Planning" doesn't describe Simpl.

## Summary (132 characters max)

> Block ads and trackers, hide anything on any page, and reshape websites with plain-English AI. Fast, private, no account needed.

(128 characters)

## Description

> Simpl cleans up the web your way. Block ads, hide the parts of pages you never want to see, and change any website by describing what you want.
>
> BLOCK ADS, TRACKERS AND SCAMS
> • Built on trusted community lists: EasyList, EasyPrivacy, uBlock Origin filters and AdGuard filters
> • Blocks ads, tracking scripts, tracking parameters in links, and known malware and scam sites
> • Rejects cookie banners for you (OneTrust, Cookiebot, Didomi, Quantcast and 25+ more, in 15 languages)
> • A privacy report shows which trackers were blocked on each site
> • Optional lists for annoyances like newsletter pop-ups and chat widgets
> • Pause blocking on any site with one switch
> • Lists ship inside Simpl, so blocking starts instantly and nothing is downloaded while you browse
>
> HIDE ANYTHING, PERMANENTLY
> • Press Alt+Shift+H, or right-click anything and choose "Hide this element"
> • Simpl remembers it, so it stays gone every time you come back
> • Minimize instead of hide: fold a section into a small bar you can open when you need it
> • Every hidden part gets a plain-English name, so you can find it and bring it back later
> • Your hidden elements sync to your other computers through Chrome
>
> CHANGE ANY WEBSITE WITH AI
> • Describe a change in plain English: "make the text bigger", "remove the sidebar", "dark mode for this site"
> • Preview it live, undo it exactly, refine it, and save it to apply automatically on every visit
> • Right-click any element and choose "Change this with AI"
> • Bring your own AI: Google Gemini, Groq, OpenRouter (free models available) or Ollama on your own computer
> • If a site changes and a saved change stops working, Simpl can repair it for you
>
> A BETTER YOUTUBE
> • Watch videos in a large preview without leaving the page
> • Set your default speed, quality and caption style
> • Removes YouTube video ads before they play, and Shorts ads from the feed
>
> FOCUS
> • Block distracting sites for 25 minutes, a few hours, or on a weekly schedule
> • Hide YouTube Shorts, recommendations and comments, always or only during focus time
>
> 30 BUILT-IN TOOLS
> • Links to PDF: click one link and every link like it is picked (or describe them to your AI), then get one merged PDF with a clickable contents page
> • YouTube transcripts: search, jump to any line, and download as text, SRT, VTT, Markdown or JSON, even for a whole playlist
> • Flows: record what you do on a site and replay it with one click, or have it run by itself
> • Screenshots (full page, area or element) you can mark up with arrows, boxes, text, blur and crop
> • Reader mode that reads articles aloud, a tab manager that saves tab groups and suspends idle tabs
> • A true-to-scale on-screen ruler, font finder, color picker, style inspector, QR codes
> • Save pages as PDF or Markdown, grab every image, export tables to CSV, export cookies.txt, video speed control, and more
>
> PRIVATE BY DESIGN
> • No account, no analytics, no tracking
> • Simpl has no servers. Your settings stay in your browser, and page content only goes to the AI provider you choose, when you ask
> • Privacy policy: https://github.com/Frenchbear1/simpl/blob/main/PRIVACY.md
>
> Simpl is free. Filter lists are © their authors and used under the GNU GPL v3.

## Privacy practices tab

**Single purpose:** Simpl gives users control over what they see on web pages: it blocks ads and trackers, hides or minimizes page elements the user picks, and applies page changes the user describes.

**Permission justifications**

| Permission | Why |
| --- | --- |
| Host permissions (all sites) | Ad blocking, element hiding, saved AI changes and the user's tools (screenshots, ruler, Flows) must work on whatever site the user visits. |
| declarativeNetRequest | Blocks ad, tracker and malware requests using the bundled filter lists. |
| scripting | Applies cosmetic filters, hidden elements and AI changes in pages already open, and reads the page structure for AI Modify when the user asks. |
| storage, unlimitedStorage | Stores hidden elements, settings, presets and the bundled filter data locally. |
| activeTab | Acts on the current tab from the toolbar popup and keyboard shortcuts. |
| contextMenus | Adds "Hide this element", "Minimize this element", "Change this with AI" and a Tools submenu to the right-click menu. |
| sidePanel | Shows the AI Modify panel. |
| alarms | Schedules the optional Google sync (every 30 minutes), Focus mode's start and end times, and suspending idle tabs when the user turns that on. |
| userScripts (optional) | Runs JavaScript that is part of a change the user asked for and reviewed, only after the user enables "Allow user scripts". |
| cookies | The cookies.txt tool exports the current site's cookies to a file on the user's computer when they ask. Cookies are shown on an extension page and never sent anywhere. |
| debugger (optional) | Asked for only when the user first uses Links to PDF or Save page as PDF, to print pages to PDF with Chrome's built-in printer. |
| declarativeNetRequestFeedback (optional) | Asked for only when the user turns on the privacy report, to count which of Simpl's own filter rules blocked something on each site. The counts stay on the user's computer. |
| identity (optional) | Opens Google sign-in only when the user presses "Sign in with Google" to sync their settings through a private app folder in their own Google Drive. |

**Remote code:** No. All extension code ships in the package. JavaScript written for a user's own requested page change runs only through the chrome.userScripts API after the user enables it.

**Data usage disclosures:** tick **Website content** (sent to the user's chosen AI provider only when they use AI Modify). Tick nothing else. Certify that data is not sold, not used for unrelated purposes and not used for creditworthiness.

**Privacy policy URL:** https://github.com/Frenchbear1/simpl/blob/main/PRIVACY.md
