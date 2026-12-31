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
* The browser opens html/redirect.html instead of a tracking redirection, with the
* original URL behind "?u=". The target in it is escaped, so it is read here.
*
* The service worker answers within milliseconds. If it does not, it is asked again,
* and after that the page shows a link, so that nobody is left with an empty page.
*/
(function () {
    const RETRY_AFTER = [0, 1500, 3000];
    const SHOW_LINK_AFTER = 3500;

    const url = getWebURL(window.location.href.split("?u=").slice(1).join("?u="));
    if (url === null) return;
    let target = null;

    function getWebURL(text) {
        try {
            return /^https?:$/.test(new URL(text).protocol) ? text : null;
        } catch (error) {
            return null;
        }
    }

    async function ask() {
        if (target !== null) return;

        try {
            const answer = await chrome.runtime.sendMessage({function: "resolveRedirect", params: [url]});
            const response = getWebURL(answer?.response);
            if (response === null || target !== null) return;

            target = response;
            window.location.replace(target);
            updateLink();
        } catch (error) {
            console.warn("[ClearURLs]: The target could not be read.", error);
        }
    }

    /**
     * Without an answer the link opens the original URL, this time without the network rules.
     */
    async function openOriginal(event) {
        if (target !== null || window.top !== window) return;
        event.preventDefault();

        try {
            const tab = await chrome.tabs.getCurrent();
            await chrome.declarativeNetRequest.updateSessionRules(getBypass(url, tab.id));
        } catch (error) {
            console.warn("[ClearURLs]:", error);
        }
        window.location.assign(url);
    }

    function updateLink() {
        const link = document.getElementById("link");
        link.textContent = link.href = target ?? url;
        document.getElementById("message").textContent = chrome.i18n.getMessage(
            target === null ? "redirect_html_original" : "redirect_html_target");
    }

    document.getElementById("link").addEventListener("click", openOriginal);
    for (const delay of RETRY_AFTER) setTimeout(ask, delay);
    setTimeout(() => {
        updateLink();
        document.body.hidden = false;
    }, SHOW_LINK_AFTER);
})();
