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
* This script follows the requests for the statistics, the badge and the log.
* It cannot change them, that is done by the rules of rule_compiler.js.
*/

// Clean URL of the last requests. The browser reports each step of the cleaning as a new request.
const observedRequests = new Map();
const MAX_OBSERVED_REQUESTS = 500;

/**
 * Take the same steps as the network rules and count them.
 */
function observeRequest(request) {
    if (!/^(?:https?|wss?):/.test(request.url)) return;
    if (!storage.types.includes(request.type) && !storage.pingRequestTypes.includes(request.type)) return;
    if (!storage.statisticsStatus && !storage.badgedStatus && !storage.loggingStatus) return;

    const isDisabled = isPartOfDisabledSite(request);
    if (isDisabled === true) return;
    if (isDisabled !== false) return isDisabled.then(result => result || countRequest(request));
    countRequest(request);
}

function countRequest(request) {
    if (request.url.includes(DECODE_MARK) || request.url.includes(DECODE_MARK_PERCENT)) return; // on the way to the target of a redirection

    const finalUrl = observedRequests.get(request.requestId);
    if (finalUrl !== undefined) {
        if (finalUrl === request.url || finalUrl === getFinalUrl(request)) return;
    } else if (observedRequests.size >= MAX_OBSERVED_REQUESTS) {
        observedRequests.delete(observedRequests.keys().next().value);
    }

    const target = request.type === "main_frame" ? null : countEmbeddedRedirection(request);
    if (target !== null) return countRequest({...request, url: target});

    observedRequests.set(request.requestId, getFinalUrl(request, true));
}

/**
 * A redirection in a frame, an image or a script. The browser does not report the target as a request
 * of its own.
 *
 * @return {String|null}    the target, or null if this is not a redirection
 */
function countEmbeddedRedirection(request) {
    if (!storage.globalStatus) return null;

    for (const provider of providers) {
        if (!provider.matchMethod(request) || !provider.matchURL(request.url)) continue;
        const target = provider.getRedirection(request.url);
        if (!/^https?:\/\//.test(target ?? "") || target === request.url) continue;

        increaseTotalCounter(countFields(request.url));
        removeFieldsFormURL(provider, request.url, false, request);
        return new URL(target).href;
    }
    return null;
}

function getFinalUrl(request, count = false) {
    if (!count) {
        return pureCleaning(request.url, true, {followRedirects: request.type === "main_frame"});
    }

    let url = request.url;
    for (let steps = 0; steps < 20; steps++) {
        const {redirectUrl} = clearUrl({...request, url});
        if (!redirectUrl || redirectUrl === url) break;

        // The target of a redirection is a new request.
        if (new URL(redirectUrl).origin !== new URL(url).origin) return url;
        url = redirectUrl;
    }
    return url;
}

browser.webRequest.onBeforeRequest.addListener(request => {
    ready.then(() => {
        if (request.type === "main_frame") handlePageRequest(request.tabId, request.url);
        return observeRequest(request);
    }).catch(handleError);
}, {urls: ["<all_urls>"]});

/**
 * The ETag filter for the log. The rule of the browser removes the header, but this event still
 * shows it. Reading the headers of every response takes time, so this listens only if both the
 * filter and the log are on.
 */
const ETAG_LOG_SETTINGS = ["globalStatus", "eTagFiltering", "loggingStatus"];

async function logETag(response) {
    if (!response.responseHeaders?.some(({name}) => name.toLowerCase() === "etag")) return;
    // Nothing is removed there, see rule_compiler.js.
    if (storage.localHostsSkipping && checkLocalURL(new URL(response.url))) return;
    if (await isPartOfDisabledSite(response)) return;

    pushToLog(response.url, response.url, translate("eTag_filtering_log"));
}

function updateETagLog() {
    const event = browser.webRequest.onHeadersReceived;
    const isNeeded = ETAG_LOG_SETTINGS.every(key => storage[key]);

    if (isNeeded && !event.hasListener(logETag)) event.addListener(logETag, {urls: ["<all_urls>"]}, ["responseHeaders"]);
    if (!isNeeded && event.hasListener(logETag)) event.removeListener(logETag);
}

/**
 * Called by html/redirect.html.
 *
 * @param {String} url      the URL that matched the network rule of a redirection
 * @param {int} tabId       the tab of the page
 * @return {String}         where to go on
 */
async function resolveRedirect(url, tabId) {
    const isActive = storage.globalStatus && !isSiteDisabled(url);

    for (const provider of isActive ? providers : []) {
        if (!provider.matchURL(url)) continue;
        const redirect = provider.getRedirection(url);
        if (redirect !== null && redirect !== url) return redirect;
    }

    // No usable target: open the URL itself, this time without the network rules.
    const target = isActive ? cleanFields(url, true) : url;
    await browser.declarativeNetRequest.updateSessionRules(getBypass(target, tabId));
    return target;
}

/**
 * Remove the rule of a bypass when its page has opened, or was not a page at all.
 *
 * @param {int} tabId
 * @param {String} [url]    only if the bypass is for this URL
 */
async function endBypass(tabId, url) {
    const rules = await browser.declarativeNetRequest.getSessionRules();
    const ids = rules.filter(rule => rule.condition.tabIds?.includes(tabId) &&
        (url === undefined || rule.condition.urlFilter === getBypassFilter(url))).map(rule => rule.id);
    if (ids.length) await browser.declarativeNetRequest.updateSessionRules({removeRuleIds: ids});
}

for (const event of ["onCompleted", "onErrorOccurred"]) {
    browser.webRequest[event].addListener(({tabId, url}) => {
        if (tabId !== -1) endBypass(tabId, url).catch(handleError);
    }, {urls: ["<all_urls>"], types: ["main_frame"]});
}
browser.tabs.onRemoved.addListener(tabId => endBypass(tabId).catch(handleError));
