<img src="img/clearurls_128x128.png" width="72" alt="">

# ClearURLs MV3

An unofficial version of [ClearURLs](https://github.com/ClearURLs/Addon) by Kevin Röbert for Manifest V3, so that it runs in current Chrome and other Chromium browsers. It removes tracking elements from URLs. The original author is not involved in this version. For Firefox, use the original.

It uses the same [rules](https://docs.clearurls.xyz) from the same server, and has the same settings and log, a popup of its own and some [additions](#additions).

## Install

1. Download the zip from [Releases](https://github.com/Sh31n/ClearURLs-MV3/releases) and unpack it into a folder that you keep.
2. Open `chrome://extensions` and turn on developer mode.
3. Choose "Load unpacked" and select the folder.

It needs Chromium 128 or later. It is not in the Chrome Web Store and does not update itself, only the ClearURLs rules do. For a new version, replace the files in the folder and press the reload button of the add-on on `chrome://extensions`; settings and statistics stay. Removing the add-on deletes them, so export them in the settings before that. A restart of the browser alone is not enough. To take over settings from the original, export them there and import the file here, then turn the original off.

## How it works

In Manifest V3 an extension cannot change a request while it is on its way. The add-on translates the ClearURLs rules into rules for the browser (`core_js/rule_compiler.js`), about 770 at the moment (the browser allows 1000 of this kind), and the browser applies them before a request is sent. This also works while the add-on itself is asleep.

Tracking redirections such as `google.com/url?q=...` lead to a small page of the add-on that reads the target and goes there. The redirecting site gets no request. If the target does not open within a few seconds, the page shows the address as a link. Frames, images and scripts cannot use such a page. There the rules read the target themselves, a few escaped characters at a time, before anything is sent.

## Additions

- **Off for one site:** the switch "Filter on this site" in the popup. The settings list the sites and can remove them, and export and import include them. The site is the page in the address bar with its subdomains: its address is left alone, and so is everything the page loads, also from other hosts and in frames. Links to other sites are still cleaned, and files of the site in pages of other sites as well. Reload a page that was already open. The names of the sites are saved on your computer, also if the switch was used in an incognito window. The scripts that stop Google and Yandex from rewriting links keep running, the cleaning tool and "Copy clean link location" still clean.
- **Signed URLs** (`sig`, `hmac` and names that end in `signature`, such as `X-Amz-Signature`) are left as they are, because every change would make them invalid. Redirections are still opened and blocked domains stay blocked.
- **Extra rules** in `core_js/extra_rules.js`: parameters of advertising networks, newsletters, statistics and affiliate programs for all sites, rules for about 90 single sites, and exceptions for Facebook downloads, Amazon returns and the login of ssa.gov. They are added to the ClearURLs rules, also after those are updated. Affiliate parameters stay if "Allow referral marketing" is on, as in the original. The rules were chosen and written for this version; the lists of other projects were only used to see which names exist, and none is copied. Names that sites also use for something else are left out, and so are hundreds of small shops that only those lists know. Another content blocker with its own list can still remove the same parameters.
- **Links that lead through another page** of Steam, TikTok, Bing, Threads, VK, OK, Telegram, Medium, Disqus, DonanımHaber, several Chinese sites, AMP pages and sponsored products of Amazon are opened directly, in addition to those in the ClearURLs rules.
- **Copying:** "Copy link address" in the menu of the browser copies the clean address, without the extra entry of the add-on. The page itself keeps its links. On about 40 large sites the share buttons copy a clean address as well, or pass it to the share window of the system; text that you select and copy yourself is never changed. The settings can switch this off. A link that a page only creates when it is clicked cannot be cleaned this way.
- **Own rules:** `name` removes a parameter on all sites, `name@example.com` only on that site and its subdomains, up to 200 rules. They are in the settings, and in export and import.
- **A cleaning tool that explains:** it shows for each address what was removed, by which rule, and what is left. A click on a parameter that is left makes an own rule of it.
- **Statistics with a date:** the popup shows since when they count. That is the day of the installation or of the last reset. Versions up to 1.28.1 did not save it, so after an update from one of them the popup says "since before" the day of the update, until the next reset. Export and import include the date; a file without one is treated like such an update.

## Differences from the original

- **Language:** English only.
- **Popup:** a new layout in the old colours, dark or light. The donation dialog and the state of the rules are not in it. The rules are still updated once a day. To support the author, see [the original](https://github.com/ClearURLs/Addon).
- **Redirections in frames, images and scripts** are followed if the target is a complete address with `http` or `https`. Targets in Base64 (Bing) or without `https://` are only read for pages. A frame with a very long target (more than 14 escaped `/`, 10 `=` or 10 `&`, for example) goes over the redirecting site, because the browser stops a frame after 20 steps. The target is decoded once, the original decodes it as often as it can.
- **Fields behind "#"** are never sent to a server. About 40 usual names, such as `utm_source`, `fbclid` and `xtor`, are removed before the page can read them, the others right after it has opened.
- **WebSocket addresses** (`wss://`) are not cleaned. Chromium ignores redirections of them, for this add-on as well as for one like the original.
- **ETag filter:** it hides the header from the scripts of a page. Chromium still sends the value of a stored file back to the site that it came from, whatever an add-on does with the header. Only switching off the cache would prevent that. The cache is separate for each site, so the value does not follow you from one site to another.
- **No watchdog:** the original tests itself every minute. Here the browser applies the rules, and the add-on looks at each start of its service worker whether the browser still has all of them.

## Permissions

| Permission | Why |
|---|---|
| Access to all sites | URLs are cleaned everywhere |
| `declarativeNetRequestWithHostAccess` | To clean, redirect and block requests |
| `webRequest` | To count and log what was cleaned, and to know when a page has opened. Nothing is changed with it |
| `scripting` | To clean the address bar, the addresses of frames and copied links |
| `contextMenus` | "Copy clean link location" |
| `storage`, `unlimitedStorage` | Settings, rules, statistics and log, on your computer only |

The browser shows no warning for these besides the access to all sites, which has to stay. After an update from 1.28.1 or older the extensions page still lists "Read your browsing history" and "Manage your downloads": the browser remembers that they were once allowed, but the add-on no longer has them. The lines disappear if you export the settings, remove the add-on, install it again and import the file. The original also asks for the browsing history and the downloads.

## Files

| Path | Content |
|---|---|
| `background.js`, `clearurls.js` | Service worker, and the engine of the original, kept close to it so that its fixes can be taken over |
| `core_js/` | The parts of the service worker |
| `core_js/pages/`, `html/`, `css/` | Popup, settings, log, cleaning tool and the two pages for redirections and blocked sites |
| `core_js/content/` | Scripts that run in web pages |
| `rules/` | The ClearURLs rules that are delivered with the add-on |
| `external_js/` | Libraries: jQuery and DataTables (log), Pickr (settings), ip-range-check |
| `build_tools/`, `tests/` | Not in the zip. `python build_tools/package_mv3.py` makes the zip next to the repository |

## Tests

See [tests/README.md](tests/README.md). The code and the tests of this version were written with the help of an AI model (Claude) and have not had an independent review.

## License

LGPL-3.0, see [LICENSE](LICENSE). Copyright 2017-2026 Kevin Röbert for the original work.
