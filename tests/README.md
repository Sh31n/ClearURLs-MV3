Run `node --test tests/*.test.cjs tests/*.regressions.cjs` for the full test suite.
The catalog tests use original modules, real provider initialization and the pinned
public fixture. Browser APIs and the catalog download are replaced at the external interface.
The redirect matrix exercises every rule in the public fixture and in the `data` rules
submodule. In a checkout without the submodule, only the submodule suite is skipped.

The Core exporter verifies the existing utilities without rewriting them; see
the Core project's `BUILDING.md`. Do not edit generated utilities by hand.

## In the browser

`tests/browser` needs Playwright with Chromium (`NODE_PATH`) and OpenSSL. All host names lead to a server on this computer. `CHROME=path` uses another browser.

- `node tests/browser/network.cjs 0/3` (also `1/3`, `2/3`): about 8000 requests and 280 pages made from the rules. The URL that reaches the server has to be the same as with ClearURLs 1.28.0, which is read from the git history. The original gets the extra rules as part of its catalog. Known limits are counted separately, see the README of the add-on.
- `node tests/browser/features.cjs`: redirections, blocking, address bar, badge, statistics, log, popup, settings, import, context menu, new rules, stop of the service worker. Groups: `pages`, `counters`, `interface`, `additions` (redirect page, signed URLs, extra rules), `sites` (off for one site).
