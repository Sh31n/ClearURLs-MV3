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

// The page of each tab as it was seen last, and pages that were just loaded from the network.
// The service worker can be stopped at any time, then an address counts as new.
const lastAddresses = new Map();
const loadedAddresses = new Map();

// A frame can still show its old page when its request is complete.
const FRAME_RETRIES = [100, 400, 1500];

/**
 * Runs in the page.
 */
function replaceAddress(urlBefore, urlAfter) {
    // Another navigation may have happened while this script was queued.
    if (location.href !== urlBefore) return false;

    history.replaceState(history.state, "", urlAfter);
    return true;
}

/**
* Function that is triggered on history changes and new pages. Injects script into page
* to clean links that were pushed to the history stack with the
* history.replaceState method.
* @param  {Object} details  url, tabId and frameId of the page
*/
function historyCleaner(details) {
    if (!storage.globalStatus || !/^https?:/.test(details.url)) return;

    const urlBefore = details.url;
    const urlAfter = cleanFields(urlBefore, true);
    if (urlBefore === urlAfter || new URL(urlBefore).origin !== new URL(urlAfter).origin) return;

    // Once more for the log and the statistics.
    cleanFields(urlBefore);

    const retries = details.frameId === 0 ? [] : [...FRAME_RETRIES];
    const inject = () => browser.scripting.executeScript({
        target: {tabId: details.tabId, frameIds: [details.frameId]},
        injectImmediately: true, func: replaceAddress, args: [urlBefore, urlAfter]
    }).then(results => {
        if (!results?.[0]?.result && retries.length) setTimeout(inject, retries.shift());
    }).catch(error => {
        if (details.frameId === 0 && /error page/i.test(error)) return openCleanAddress(details.tabId, urlBefore, urlAfter).catch(onError);
        onError(error);
    });
    inject();
}

/**
 * The browser gives up after 20 redirects and shows an error page. An address with more scattered
 * tracking fields than that is opened again here, all of them removed at once.
 */
async function openCleanAddress(tabId, urlBefore, urlAfter) {
    const tab = await browser.tabs.get(tabId);
    if (tab.url === urlBefore && !tab.pendingUrl) await browser.tabs.update(tabId, {url: urlAfter});
}

/**
 * What has happened to the address of a page: "loaded" is a new page, "changed" was done by a
 * script of the page. Returns null if there is nothing to do, also for a jump inside of the page.
 */
function getAddressChange(tabId, url) {
    const last = lastAddresses.get(tabId);
    const isLoaded = loadedAddresses.get(tabId) === url;

    lastAddresses.set(tabId, url);
    if (isLoaded) {
        loadedAddresses.delete(tabId);
        return "loaded";
    }
    if (last !== undefined && withoutHash(last) === withoutHash(url)) return null;
    return "changed";
}

/**
 * The browser reports the address of a page when it opens and on each change by a script.
 * It is empty for pages that the add-on has no access to, such as those of the browser.
 */
browser.tabs.onUpdated.addListener(async (tabId, {status}, {url}) => {
    if (!status) return;
    if (!url || !/^https?:/.test(url)) {
        lastAddresses.delete(tabId);
        return;
    }

    const change = status === "loading" ? getAddressChange(tabId, url) : null;
    await ready;
    handlePageAddress(tabId, url, status === "complete");
    if (change === null) return;

    endBypass(tabId).catch(onError);
    const isEnabled = change === "loaded" ? storage.types.includes("main_frame") : storage.historyListenerEnabled;
    if (isEnabled && !isSiteDisabled(url)) historyCleaner({url, tabId, frameId: 0});
});

browser.webRequest.onResponseStarted.addListener(({tabId, url}) => {
    if (tabId !== -1) loadedAddresses.set(tabId, url);
}, {urls: ["<all_urls>"], types: ["main_frame"]});

browser.webRequest.onCompleted.addListener(async details => {
    if (details.tabId === -1) return;

    await ready;
    if (storage.types.includes("sub_frame") && !(await isPartOfDisabledSite(details))) historyCleaner(details);
}, {urls: ["<all_urls>"], types: ["sub_frame"]});

/**
 * A script has changed the address of a frame without a request. Called by content/frame_address.js.
 *
 * @param {String} url          the new address
 * @param {Object} sender       runtime.MessageSender. Its URL is still that of the last request
 */
async function handleFrameAddress(url, {url: loadedURL, tab, frameId}) {
    if (!tab || !frameId || !storage.historyListenerEnabled) return;
    if (typeof url !== "string" || !URL.canParse(url) || new URL(url).origin !== new URL(loadedURL).origin) return;
    if (await isPartOfDisabledSite({type: "sub_frame", url, tabId: tab.id})) return;

    historyCleaner({url, tabId: tab.id, frameId});
}

browser.tabs.onRemoved.addListener(tabId => {
    lastAddresses.delete(tabId);
    loadedAddresses.delete(tabId);
});

function onError(error) {
    console.log(`[ClearURLs] Error: ${error}`);
}
