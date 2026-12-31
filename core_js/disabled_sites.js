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
* Sites where the add-on is switched off.
*
* "The site" is the page in the address bar: its address stays as it is, and so does everything
* that the page loads, also from other hosts and in frames. A link that leads to another site is
* cleaned again. Subdomains belong to the site, "www." makes no difference.
* rule_compiler.js makes the network rules, this file does the same for everything else.
*/

// Address of the page in each tab. The service worker can be stopped at any time, then the browser is asked.
const pagesOfTabs = new Map();

/**
 * Return the site of a URL or host name, or null if there is none.
 */
function getSite(text) {
    try {
        const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : "http://" + text);
        if (!/^https?:$/.test(url.protocol)) return null;

        const host = url.hostname.replace(/\.$/, "").replace(/^www\.(?=.+\.)/, "");
        return /^[a-z0-9._-]+$/.test(host) ? host : null;
    } catch (error) {
        return null;
    }
}

/**
 * Turn an imported or stored value into a sorted list of sites without wrong entries.
 */
function toSiteList(value) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.map(entry => typeof entry === "string" ? getSite(entry) : null))]
        .filter(site => site !== null).sort();
}

function isSameSite(site, entry) {
    return site === entry || site.endsWith("." + entry);
}

function isSiteDisabled(url) {
    if (!storage.disabledSites?.length || !url) return false;

    const site = getSite(url);
    return site !== null && storage.disabledSites.some(entry => isSameSite(site, entry));
}

/**
 * Whether a request or a frame belongs to a page of a site where the add-on is off.
 * Answers at once if the tab does not matter.
 *
 * @param {Object} details      event of webRequest or webNavigation
 * @return {boolean|Promise<boolean>}
 */
function isPartOfDisabledSite({type, frameId, url, initiator, tabId}) {
    if (!storage.disabledSites?.length) return false;
    if (type ? type === "main_frame" : frameId === 0) return isSiteDisabled(url);
    if (isSiteDisabled(initiator)) return true;
    if (!(tabId >= 0)) return false;
    if (pagesOfTabs.has(tabId)) return isSiteDisabled(pagesOfTabs.get(tabId));

    return browser.tabs.get(tabId).then(tab => isSiteDisabled(tab.url), () => false);
}

/**
 * For the popup: the site of a page, and whether the add-on is on there.
 */
function getSiteStatus(url) {
    const site = getSite(url);
    return site === null ? null : {site, enabled: !isSiteDisabled(url)};
}

/**
 * Switch a site on or off. Switching on also removes the entry of a parent domain.
 */
function changeSite(url, enabled) {
    const site = getSite(url);
    if (site === null) return storage.disabledSites;

    const others = storage.disabledSites.filter(entry => !isSameSite(site, entry));
    if (enabled) return others;
    return isSiteDisabled(url) ? storage.disabledSites : toSiteList([...others, site]);
}

browser.webNavigation.onCommitted.addListener(({tabId, frameId, url}) => {
    if (frameId === 0) pagesOfTabs.set(tabId, url);
});
browser.tabs.onRemoved.addListener(tabId => pagesOfTabs.delete(tabId));
