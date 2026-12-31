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
* This script is responsible for the address of pages that are already open.
*
* - Listen on history changes. This technique is often used to inject tracking code into
*   the location bar, because all feature events will use the updated URL.
* - Clean what the network rules cannot reach: the part behind "#", which is never sent,
*   and unusual spellings of a parameter.
*/

/**
 * Runs in the page.
 */
function replaceAddress(urlBefore, urlAfter) {
    // Another navigation may have happened while this script was queued.
    if (location.href === urlBefore) {
        history.replaceState(history.state, "", urlAfter);
    }
}

/**
* Function that is triggered on history changes and new pages. Injects script into page
* to clean links that were pushed to the history stack with the
* history.replaceState method.
* @param  {Object} details The details of the webNavigation event
*/
function historyCleaner(details) {
    if (!storage.globalStatus || !/^https?:/.test(details.url)) return;

    const urlBefore = details.url;
    const urlAfter = cleanFields(urlBefore, true);
    if (urlBefore === urlAfter || new URL(urlBefore).origin !== new URL(urlAfter).origin) return;

    // Once more for the log and the statistics.
    cleanFields(urlBefore);

    const target = {tabId: details.tabId};
    if (details.documentId) target.documentIds = [details.documentId];
    else target.frameIds = [details.frameId];

    browser.scripting.executeScript({
        target, injectImmediately: true, func: replaceAddress, args: [urlBefore, urlAfter]
    }).catch(onError);
}

browser.webNavigation.onHistoryStateUpdated.addListener(async details => {
    await ready;
    if (storage.historyListenerEnabled && !(await isPartOfDisabledSite(details))) historyCleaner(details);
});

browser.webNavigation.onCommitted.addListener(async details => {
    await ready;
    if (details.frameId === 0) handlePageCommitted(details.tabId, details.url);
    if (storage.types.includes(details.frameId === 0 ? "main_frame" : "sub_frame") &&
        !(await isPartOfDisabledSite(details))) historyCleaner(details);
});

function onError(error) {
    console.log(`[ClearURLs] Error: ${error}`);
}
