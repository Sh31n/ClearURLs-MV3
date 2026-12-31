/*
* ClearURLs
* Copyright (c) 2017-2025 Kevin Röbert
*
* This program is free software: you can redistribute it and/or modify
* it under the terms of the GNU Lesser General Public License as published by
* the Free Software Foundation, either version 3 of the License, or
* (at your option) any later version.
*
* This program is distributed in the hope that it will be useful,
* but WITHOUT ANY WARRANTY; without even the implied warranty of
* MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
* GNU Lesser General Public License for more details.
*
* You should have received a copy of the GNU Lesser General Public License
* along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

/*
* Service worker of the add-on. It is stopped by the browser when it has nothing to do,
* so every event listener is registered here at once and waits for the storage itself.
*/
if (!globalThis.browser) globalThis.browser = chrome;

importScripts(
    "core_js/utils/Multimap.js",
    "core_js/utils/URLHashParams.js",
    "core_js/utils/decodeRedirectTarget.js",
    "external_js/ip-range-check.js",
    "core_js/tools.js",
    "core_js/badgedHandler.js",
    "clearurls.js",
    "core_js/pureCleaning.js",
    "core_js/context_menu.js",
    "core_js/copy_cleaner.js",
    "core_js/content_scripts.js",
    "core_js/historyListener.js",
    "core_js/extra_rules.js",
    "core_js/disabled_sites.js",
    "core_js/own_rules.js",
    "core_js/url_report.js",
    "core_js/bypass.js",
    "core_js/rule_compiler.js",
    "core_js/rule_loader.js",
    "core_js/request_observer.js",
    "core_js/storage.js",
    "core_js/message_handler.js"
);

ready.then(updateETagLog).catch(handleError);
