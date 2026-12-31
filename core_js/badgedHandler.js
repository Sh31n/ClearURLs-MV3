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

// Last change of the badge of each tab. The number itself is only kept by the browser, which removes
// it when a new page opens and not when a page changes its own address.
const badges = new Map();

// What was cleaned in the address of a page that is still loading, and the address it has by now.
const pendingBadges = new Map();

/**
 * Increases the badged by one.
 */
function increaseBadged(quiet = false, request) {
    if (!quiet) increaseCleanedCounter();

    if (quiet || request === null || request.tabId === -1) return;

    const tabId = request.tabId;
    if (request.type === "main_frame") {
        pendingBadges.set(tabId, {count: (pendingBadges.get(tabId)?.count || 0) + 1, url: request.url});
        return;
    }

    changeBadge(tabId, 1);
}

/**
 * Increase the number of a tab, one change after the other.
 */
function changeBadge(tabId, number) {
    const change = (badges.get(tabId) || Promise.resolve()).then(async () => {
        const count = Number(await browser.action.getBadgeText({tabId})) || 0;
        const text = storage.badgedStatus ? (count + number).toString() : "";
        await browser.action.setBadgeText({text, tabId});
    }).catch(() => {}) // the tab was closed
        .then(() => badges.get(tabId) === change && badges.delete(tabId));
    badges.set(tabId, change);
}

/**
 * The page of a tab makes another request for itself: a step of the cleaning or a redirection.
 */
function handlePageRequest(tabId, url) {
    const pending = pendingBadges.get(tabId);
    if (pending) pending.url = url;
}

/**
 * The address of the page in a tab, as soon as the browser shows it. The page that follows
 * a redirection only passes on, see redirect.js.
 */
function handlePageAddress(tabId, url, isComplete) {
    const pending = pendingBadges.get(tabId);
    if (!pending || (!isComplete && withoutHash(pending.url) !== withoutHash(url))) return;

    pendingBadges.delete(tabId);
    changeBadge(tabId, pending.count);
}

function withoutHash(url) {
    return url.split("#")[0];
}

browser.tabs.onRemoved.addListener(tabId => {
    badges.delete(tabId);
    pendingBadges.delete(tabId);
});
