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
* Scripts for web pages, besides those for Google and Yandex in the manifest:
*
*   content/copy_*.js           clean addresses when they are copied, see copy_cleaner.js
*   content/frame_address.js    reports when a script changes the address of a frame
*   content/fragment.js         removes tracking behind "#" before the page can read it
*
* They are registered here and not in the manifest. So nothing of them runs on a page where the
* add-on or the option for them is off.
*/

// Settings that change which scripts are registered.
const CONTENT_SCRIPT_SETTINGS = ["globalStatus", "cleanCopying", "historyListenerEnabled", "types", "disabledSites"];

let contentScriptsQueue = Promise.resolve();

function toMatchPattern(site) {
    return /^[\d.]+$/.test(site) ? `*://${site}/*` : `*://*.${site}/*`;
}

function getContentScripts() {
    if (!storage.globalStatus) return [];

    const common = {matches: ["http://*/*", "https://*/*"]};
    if (storage.disabledSites.length) common.excludeMatches = storage.disabledSites.map(toMatchPattern);
    const scripts = [];

    if (storage.cleanCopying) {
        const share = {...common, allFrames: true, matches: SHARE_BUTTON_SITES.map(toMatchPattern), runAt: "document_start"};
        scripts.push(
            {...common, id: "copy-link", allFrames: true, js: ["core_js/content/copy_link.js"]},
            {...share, id: "copy-share", js: ["core_js/content/copy_share.js"]},
            {...share, id: "copy-share-page", js: ["core_js/content/copy_share_page.js"], world: "MAIN"}
        );
    }
    if (storage.historyListenerEnabled) {
        scripts.push({...common, id: "frame-address", allFrames: true, runAt: "document_start", js: ["core_js/content/frame_address.js"]});
    }
    // A frame does not know if it is in a page of a site where the add-on is off, so only for pages.
    if (storage.types.includes("main_frame")) {
        scripts.push({...common, id: "fragment", runAt: "document_start", js: ["core_js/content/fragment.js"]});
    }
    return scripts;
}

/**
 * Register the scripts again if the browser has others than it should have.
 */
async function checkContentScripts() {
    await contentScriptsQueue;
    const getIds = scripts => scripts.map(({id}) => id).sort().join();
    if (getIds(await browser.scripting.getRegisteredContentScripts()) !== getIds(getContentScripts())) await updateContentScripts();
}

function updateContentScripts() {
    contentScriptsQueue = contentScriptsQueue.then(async () => {
        const old = await browser.scripting.getRegisteredContentScripts();
        if (old.length) await browser.scripting.unregisterContentScripts({ids: old.map(({id}) => id)});

        const scripts = getContentScripts();
        if (scripts.length) await browser.scripting.registerContentScripts(scripts);
    }).catch(handleError);

    return contentScriptsQueue;
}
