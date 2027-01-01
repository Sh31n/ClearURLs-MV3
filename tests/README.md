Run `node --test tests/*.test.cjs tests/*.regressions.cjs` for the full test suite.
The catalog tests use original modules, real provider initialization and the pinned
public fixture. Browser APIs and the catalog download are replaced at the external interface.
The redirect matrix exercises every rule in the public fixture and in the delivered catalog.
`files.test.cjs` checks that every file and every text is used, and that every file that is named exists.

The Core exporter verifies the existing utilities without rewriting them; see
the Core project's `BUILDING.md`. Do not edit generated utilities by hand.

## In the browser

`tests/browser` needs Playwright with Chromium (`NODE_PATH`) and OpenSSL. All host names lead to a server on this computer. `CHROME=path` uses another browser, `EXTENSION=folder` another copy of the add-on, for example the unpacked zip, and `SHOTS=folder` saves screenshots.

- `node tests/browser/network.cjs 0/12` (to `11/12`, not more than three at the same time): about 13000 requests and 370 pages made from the rules. The URL that reaches the server has to be the same as with ClearURLs 1.28.0, which is read from the git history. The original gets the extra rules as part of its catalog. Redirections are also tried as requests of a page. Known limits are counted separately: targets without `https://`, which are only read for pages. `LIMITS=1` lists them.
- `node tests/browser/features.cjs`: redirections, blocking, address bar, badge, statistics, log, popup, settings, import, context menu, new rules, stop of the service worker. Groups: `state` (lost rules and scripts come back, a site cannot find the add-on), `pages`, `counters`, `etag` (entries of the ETag filter in the log), `interface`, `additions` (redirect page, signed URLs, extra rules, a network rule for each of them), `sites` (off for one site), `copying` (menu of the browser, share buttons), `ownrules` (own rules, cleaning tool). In a browser with a content blocker of its own some addresses can be blocked before the add-on sees them.
