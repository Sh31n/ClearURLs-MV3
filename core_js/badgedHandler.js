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
* This script is responsible for setting the badged.
*/

// Counter of each tab. The service worker can be stopped at any time, the browser keeps the text of the badge.
const badges = new Map();

// What was cleaned in the address of a page that is still loading.
const pendingBadges = new Map();

/**
 * Increases the badged by one.
 */
function increaseBadged(quiet = false, request) {
    if (!quiet) increaseCleanedCounter();

    if (quiet || request === null || request.tabId === -1) return;

    const tabId = request.tabId;
    if (request.type === "main_frame") {
        pendingBadges.set(tabId, (pendingBadges.get(tabId) || 0) + 1);
        return;
    }

    changeBadge(tabId, count => count + 1);
}

/**
 * Change the counter of a tab, one change after the other.
 */
function changeBadge(tabId, change) {
    const previous = badges.get(tabId) || browser.action.getBadgeText({tabId}).then(text => Number(text) || 0);

    badges.set(tabId, previous.then(async count => {
        const next = change(count);
        const text = storage.badgedStatus && next > 0 ? next.toString() : "";
        await browser.action.setBadgeText({text, tabId});
        return next;
    }).catch(() => 0)); // the tab was closed
}

/**
 * A new page was opened in a tab: the browser has removed the old badge.
 */
function handlePageCommitted(tabId, url) {
    // The page that follows a redirection only passes on, see redirect.js.
    if (url.startsWith(browser.runtime.getURL("html/redirect.html"))) return;

    const count = pendingBadges.get(tabId) || 0;
    pendingBadges.delete(tabId);
    badges.delete(tabId);
    if (count) changeBadge(tabId, () => count);
}

browser.tabs.onRemoved.addListener(tabId => {
    badges.delete(tabId);
    pendingBadges.delete(tabId);
});
