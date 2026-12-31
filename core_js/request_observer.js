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

    const finalUrl = observedRequests.get(request.requestId);
    if (finalUrl !== undefined) {
        if (finalUrl === request.url || finalUrl === getFinalUrl(request)) return;
    } else if (observedRequests.size >= MAX_OBSERVED_REQUESTS) {
        observedRequests.delete(observedRequests.keys().next().value);
    }

    observedRequests.set(request.requestId, getFinalUrl(request, true));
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
    ready.then(() => observeRequest(request)).catch(handleError);
}, {urls: ["<all_urls>"]});

/**
 * The browser gives up after 20 redirects. An address with more scattered tracking
 * fields than that is cleaned here at once.
 */
browser.webRequest.onErrorOccurred.addListener(async request => {
    if (request.error !== "net::ERR_TOO_MANY_REDIRECTS" || request.tabId === -1) return;

    await ready;
    if (!storage.globalStatus) return;
    const url = cleanFields(request.url, true);
    if (url !== request.url) browser.tabs.update(request.tabId, {url}).catch(handleError);
}, {urls: ["<all_urls>"], types: ["main_frame"]});

/**
 * Called by html/redirect.html.
 *
 * @param {String} url      the URL that matched the network rule of a redirection
 * @param {int} tabId       the tab of the page
 * @return {String}         where to go on
 */
async function resolveRedirect(url, tabId) {
    for (const provider of storage.globalStatus ? providers : []) {
        if (!provider.matchURL(url)) continue;
        const redirect = provider.getRedirection(url);
        if (redirect !== null && redirect !== url) return redirect;
    }

    // No usable target: open the URL itself, this time without the network rules.
    const target = storage.globalStatus ? cleanFields(url, true) : url;
    const id = await getBypassId();
    await browser.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [id],
        addRules: [{
            id, priority: DNR_PRIORITY.bypass, action: {type: "allow"},
            condition: {tabIds: [tabId], resourceTypes: ["main_frame"]}
        }]
    });
    return target;
}

async function getBypassId() {
    const rules = await browser.declarativeNetRequest.getSessionRules();
    return Math.max(0, ...rules.map(rule => rule.id)) + 1;
}

async function endBypass({tabId, frameId = 0, url = ""}) {
    if (frameId !== 0 || url.startsWith(browser.runtime.getURL(""))) return;

    const rules = await browser.declarativeNetRequest.getSessionRules();
    const ids = rules.filter(rule => rule.condition.tabIds?.includes(tabId)).map(rule => rule.id);
    if (ids.length) await browser.declarativeNetRequest.updateSessionRules({removeRuleIds: ids});
}

browser.webNavigation.onCommitted.addListener(endBypass);
browser.webNavigation.onErrorOccurred.addListener(endBypass);
browser.tabs.onRemoved.addListener(tabId => endBypass({tabId}));
