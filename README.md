<img src="img/clearurls_128x128.png" width="72" alt="">

# ClearURLs MV3

An unofficial version of [ClearURLs](https://github.com/ClearURLs/Addon) by Kevin Röbert for Manifest V3, so that it runs in current Chrome and other Chromium browsers. It removes tracking elements from URLs. The original author is not involved in this version. For Firefox, use the original.

It uses the same [rules](https://docs.clearurls.xyz) from the same server, and has the same popup, settings, log and cleaning tool.

## Install

1. Download the zip from [Releases](https://github.com/Sh31n/clearurls-mv3/releases) and unpack it into a folder that you keep.
2. Open `chrome://extensions` and turn on developer mode.
3. Choose "Load unpacked" and select the folder.

It needs Chromium 128 or later. It is not in the Chrome Web Store and does not update itself, only the ClearURLs rules do. To take over settings from the original, export them there and import the file here, then turn the original off.

## How it works

In Manifest V3 an extension cannot change a request while it is on its way. The add-on translates the ClearURLs rules into rules for the browser (`core_js/rule_compiler.js`), about 430 at the moment, and the browser applies them before a request is sent. This also works while the add-on itself is asleep.

Tracking redirections such as `google.com/url?q=...` lead to a small page of the add-on that reads the target and goes there. The redirecting site gets no request.

## Differences from the original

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
| `webRequest` | To count and log what was cleaned. Nothing is changed with it |
| `webNavigation`, `scripting` | To clean the address bar and to copy a clean link |
| `contextMenus` | "Copy clean link location" |
| `storage`, `unlimitedStorage` | Settings, rules, statistics and log, on your computer only |
| `downloads` | To export settings and log |

## Tests

See [tests/README.md](tests/README.md). The code and the tests of this version were written with the help of an AI model (Claude) and have not had an independent review.

## License

LGPL-3.0, see [LICENSE](LICENSE). Copyright 2017-2026 Kevin Röbert for the original work.
