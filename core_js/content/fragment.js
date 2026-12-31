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

/*jshint esversion: 11 */
/*
* Removes the usual tracking fields behind "#" before the first script of the page can read them.
*
* There is no time to ask the service worker, so the names are listed here: those of large
* advertising systems, newsletters and media statistics. All of them are also global rules, see
* tests/fragments.test.cjs. historyListener.js removes the others a moment later, and writes the log.
*/
(function () {
    const NAMES = new RegExp("^(?:utm_[a-z_]+|fbclid|gclid|gbraid|wbraid|dclid|gclsrc|msclkid|ttclid|twclid|yclid|" +
        "igshid|igsh|mibextid|epik|xtor|echobox|mc_(?:cid|eid|tc)|_hsenc|_hsmi|mkt_tok|vero_(?:id|conv)|wickedid|oly_(?:anon|enc)_id|" +
        "at_(?:campaign|medium|custom[0-9]+)|ns_(?:campaign|mchannel|source|linkname|fee))$", "i");

    const {hash, hostname, search} = location;
    if (!hash.includes("=")) return;
    // The service worker decides about local hosts. A URL with a signature stays as it is.
    if (hostname === "localhost" || /^[\d.]+$/.test(hostname) || /[?&](?:sig|hmac|[^&=]*signature)=[^&]/i.test(search)) return;

    const fields = hash.slice(1).split("&");
    const remaining = fields.filter(field => !field.includes("=") || !NAMES.test(field.split("=", 1)[0]));
    if (remaining.length === fields.length) return;

    const fragment = remaining.join("&");
    history.replaceState(history.state, "", location.href.split("#", 1)[0] + (fragment && "#" + fragment));
})();
