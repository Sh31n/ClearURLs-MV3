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
* Clean addresses when they are copied, without the menu entry of the add-on:
*
*   content/copy_link.js        the entry "Copy link address" of the browser
*   content/copy_share.js       share buttons, passes the question on to this file
*   content/copy_share_page.js  share buttons, runs in the page
*
* The scripts are registered here and not in the manifest. So nothing of them runs on a page
* where the add-on or this option is off.
*/

// Sites with a button that copies an address with tracking.
const SHARE_BUTTON_SITES = ["youtube.com", "youtu.be", "instagram.com", "threads.com", "threads.net", "facebook.com",
    "x.com", "twitter.com", "linkedin.com", "tiktok.com", "tumblr.com", "reddit.com", "pinterest.com", "quora.com",
    "medium.com", "substack.com", "spotify.com", "soundcloud.com", "deezer.com", "music.apple.com", "twitch.tv",
    "bilibili.com", "gofundme.com", "imdb.com", "nytimes.com", "theguardian.com", "bbc.com", "bbc.co.uk",
    "trendyol.com", "hepsiburada.com", "n11.com", "temu.com", "aliexpress.com", "ebay.com", "etsy.com",
    "amazon.com", "amazon.com.tr", "amazon.de", "amazon.co.uk", "amazon.fr", "amazon.it", "amazon.es", "amazon.nl"];

// Settings that change which scripts are registered.
const COPY_SETTINGS = ["globalStatus", "cleanCopying", "disabledSites"];

const MAX_COPIED_URLS = 20;

let copyScriptsQueue = Promise.resolve();

function toMatchPattern(site) {
    return /^[\d.]+$/.test(site) ? `*://${site}/*` : `*://*.${site}/*`;
}

function updateCopyScripts() {
    copyScriptsQueue = copyScriptsQueue.then(async () => {
        const old = await browser.scripting.getRegisteredContentScripts();
        if (old.length) await browser.scripting.unregisterContentScripts({ids: old.map(({id}) => id)});
        if (!storage.globalStatus || !storage.cleanCopying) return;

        const common = {allFrames: true};
        if (storage.disabledSites.length) common.excludeMatches = storage.disabledSites.map(toMatchPattern);
        const share = {...common, matches: SHARE_BUTTON_SITES.map(toMatchPattern), runAt: "document_start"};

        await browser.scripting.registerContentScripts([
            {...common, id: "copy-link", js: ["core_js/content/copy_link.js"], matches: ["http://*/*", "https://*/*"]},
            {...share, id: "copy-share", js: ["core_js/content/copy_share.js"]},
            {...share, id: "copy-share-page", js: ["core_js/content/copy_share_page.js"], world: "MAIN"}
        ]);
    }).catch(handleError);

    return copyScriptsQueue;
}

/**
 * Clean addresses for a page. A page that was already open asks also if the add-on is off by now.
 *
 * @param {String[]} urls
 * @param {String} pageURL      address of the tab
 * @return {String[]}           as many addresses, unchanged where there is nothing to clean
 */
function cleanCopiedURLs(urls, pageURL) {
    if (!Array.isArray(urls)) return [];
    const isOff = !storage.globalStatus || !storage.cleanCopying || isSiteDisabled(pageURL);

    return urls.slice(0, MAX_COPIED_URLS).map(url => {
        if (isOff || typeof url !== "string" || !/^https?:\/\//i.test(url)) return url;
        try {
            return pureCleaning(url, true);
        } catch (error) {
            return url;
        }
    });
}
