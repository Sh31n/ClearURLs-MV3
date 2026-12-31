<img src="img/clearurls_128x128.png" width="72" alt="">

# ClearURLs MV3

An unofficial version of [ClearURLs](https://github.com/ClearURLs/Addon) by Kevin Röbert for Manifest V3, so that it runs in current Chrome and other Chromium browsers. It removes tracking elements from URLs. The original author is not involved in this version. For Firefox, use the original.

It uses the same [rules](https://docs.clearurls.xyz) from the same server, and has the same settings, log and cleaning tool, a popup of its own and a few [additions](#additions).

## Install

1. Download the zip from [Releases](https://github.com/Sh31n/clearurls-mv3/releases) and unpack it into a folder that you keep.
2. Open `chrome://extensions` and turn on developer mode.
3. Choose "Load unpacked" and select the folder.

It needs Chromium 128 or later. It is not in the Chrome Web Store and does not update itself, only the ClearURLs rules do. For a new version, replace the files in the folder and press the reload button of the add-on on `chrome://extensions`; settings and statistics stay. Removing the add-on deletes them, so export them in the settings before that. A restart of the browser alone is not enough. To take over settings from the original, export them there and import the file here, then turn the original off.

## How it works

In Manifest V3 an extension cannot change a request while it is on its way. The add-on translates the ClearURLs rules into rules for the browser (`core_js/rule_compiler.js`), about 510 at the moment (the browser allows 1000 of this kind), and the browser applies them before a request is sent. This also works while the add-on itself is asleep.

Tracking redirections such as `google.com/url?q=...` lead to a small page of the add-on that reads the target and goes there. The redirecting site gets no request. If the target does not open within a few seconds, the page shows the address as a link.

## Additions

- **Off for one site:** the switch "Filter on this site" in the popup. The settings list the sites and can remove them, and export and import include them. The site is the page in the address bar with its subdomains: its address is left alone, and so is everything the page loads, also from other hosts and in frames. Links to other sites are still cleaned, and files of the site in pages of other sites as well. Reload a page that was already open. The names of the sites are saved on your computer, also if the switch was used in an incognito window. The scripts that stop Google and Yandex from rewriting links keep running, the cleaning tool and "Copy clean link location" still clean.
- **Signed URLs** (`sig`, `hmac` and names that end in `signature`, such as `X-Amz-Signature`) are left as they are, because every change would make them invalid. Redirections are still opened and blocked domains stay blocked.
- **Extra rules** in `core_js/extra_rules.js`: click IDs of Google, TikTok, Yandex and others, parameters of Instagram, Threads, X, TikTok, YouTube, Trendyol, Hepsiburada and Temu, and exceptions for Facebook downloads, Amazon returns and the login of ssa.gov. They are added to the ClearURLs rules, also after those are updated. Another content blocker with its own list can still remove the same parameters.

- **Statistics with a date:** the popup shows since when they count. That is the day of the installation or of the last reset. Versions up to 1.28.1 did not save it, so after an update from one of them the popup says "since before" the day of the update, until the next reset. Export and import include the date; a file without one is treated like such an update.

## Differences from the original

- **Language:** English only.
- **Popup:** a new layout in the old colours, dark or light. The donation dialog and the state of the rules are not in it. The rules are still updated once a day. To support the author, see [the original](https://github.com/ClearURLs/Addon).
- **Frames:** a frame is cleaned when it is loaded. If a script changes the address of a frame later, without a request, that is not cleaned, because it would need the permission to read the browsing history. The address bar and everything a frame requests are cleaned as before.
- **Parameters without "="**, for example `?page&feature=share`: rules for single sites are not applied to such a request, because the browser would change `page` to `page=` as well. Rules for all sites are applied. The address bar is cleaned when the page is open.
- **Rules for single sites** know the usual spelling and lower case. `?FEATURE=share` is only cleaned in the address bar.
- **Redirections** are followed for pages, not for images, scripts and frames.
- **Fields behind "#"** are removed when the page opens, not before. They are never sent to a server.
- **Detectable:** a site that knows the ID of this add-on can find out that it is installed, because two of its pages have to be reachable from the web.
- The ETag filter leaves no entries in the log.

## Permissions

| Permission | Why |
|---|---|
| Access to all sites | URLs are cleaned everywhere |
| `declarativeNetRequestWithHostAccess` | To clean, redirect and block requests |
| `webRequest` | To count and log what was cleaned, and to know when a page has opened. Nothing is changed with it |
| `scripting` | To clean the address bar and to copy a clean link |
| `contextMenus` | "Copy clean link location" |
| `storage`, `unlimitedStorage` | Settings, rules, statistics and log, on your computer only |

The browser shows no warning for these besides the access to all sites, which has to stay. After an update from 1.28.1 or older the extensions page still lists "Read your browsing history" and "Manage your downloads": the browser remembers that they were once allowed, but the add-on no longer has them. The lines disappear if you export the settings, remove the add-on, install it again and import the file. The original also asks for the browsing history and the downloads.

## Tests

See [tests/README.md](tests/README.md). The code and the tests of this version were written with the help of an AI model (Claude) and have not had an independent review.

## License

LGPL-3.0, see [LICENSE](LICENSE). Copyright 2017-2026 Kevin Röbert for the original work.
