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
* Share buttons: cleans the addresses in a text for copy_share_page.js, which cannot ask the
* service worker itself.
*/
(() => {
    const ADDRESS = /https?:\/\/[^\s"'<>]+/gi;

    window.addEventListener("clearurls-copy", event => {
        if (!chrome.runtime?.id || typeof event.detail !== "string") return;

        const {id, text} = JSON.parse(event.detail);
        const urls = text.match(ADDRESS);
        if (!urls) return;

        event.preventDefault(); // the page waits for the answer
        const answer = text => window.dispatchEvent(new CustomEvent("clearurls-copied", {detail: JSON.stringify({id, text})}));

        chrome.runtime.sendMessage({function: "cleanCopiedURLs", params: [urls]}).then(({response}) => {
            let i = 0;
            answer(text.replace(ADDRESS, url => response[i++] ?? url));
        }).catch(() => answer(text));
    });
})();
