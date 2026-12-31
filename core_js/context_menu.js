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
* This script is responsible for context menu cleaning functions
* and based on: https://github.com/mdn/webextensions-examples/tree/master/context-menu-copy-link-with-types
*/

/**
 * Create or remove the entry. The browser keeps it while the service worker is stopped.
 */
async function updateContextMenu() {
    await browser.contextMenus.removeAll();

    if (storage.contextMenuEnabled) {
        browser.contextMenus.create({
            id: "copy-link-to-clipboard",
            title: translate("clipboard_copy_link"),
            contexts: ["link"]
        }, () => void browser.runtime.lastError);
    }
}

/**
 * Runs in the page.
 */
function copyToClipboard(text) {
    function oncopy(event) {
        document.removeEventListener("copy", oncopy, true);

        event.stopImmediatePropagation();

        event.preventDefault();
        event.clipboardData.setData("text/plain", text);
    }
    document.addEventListener("copy", oncopy, true);

    return document.execCommand("copy");
}

browser.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId !== "copy-link-to-clipboard") return;

    await ready;
    let url = info.linkUrl;
    try {
        url = pureCleaning(url);
    } catch (error) {
        handleError(error); // copy the link as it is
    }

    browser.scripting.executeScript({
        target: {tabId: tab.id, frameIds: [info.frameId || 0]},
        func: copyToClipboard,
        args: [url]
    }).catch(error => console.error("Failed to copy text: " + error));
});
