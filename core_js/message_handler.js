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
 * This script is responsible for the communication between background and the pages of the add-on.
 */

const messageFunctions = {
    getData,
    storageAsJSON,
    setBadgedStatus,
    saveOnExit,
    getSiteStatus,
    resetStatistics,
    explainCleaning,

    /**
     * Switch the add-on on or off for the site of a page.
     */
    async setSiteStatus(url, enabled) {
        await messageFunctions.setData("disabledSites", changeSite(url, enabled));
        return getSiteStatus(url);
    },

    /**
     * Add a rule of the user. The answer is null if the text is not a rule.
     */
    async addOwnRule(text) {
        const rule = parseOwnRule(text);
        if (rule === null || storage.ownRules.length >= MAX_OWN_RULES) return null;

        await messageFunctions.setData("ownRules", [...storage.ownRules, ownRuleToString(rule)]);
        return storage.ownRules;
    },

    async removeOwnRule(text) {
        await messageFunctions.setData("ownRules", storage.ownRules.filter(rule => rule !== text));
        return storage.ownRules;
    },

    pureCleaning(url) {
        try {
            return pureCleaning(url);
        } catch (error) {
            return url; // not a URL
        }
    },

    async setData(key, value) {
        setData(key, value);
        // The service worker can be stopped at any time, so nothing stays only in the RAM.
        if (key in storage) saveOnDisk([key]);

        if (key === "contextMenuEnabled") await updateContextMenu();
        if (key === "globalStatus") changeIcon();
        if (key === "ClearURLsData" || key === "ownRules") start();
        if (ETAG_LOG_SETTINGS.includes(key)) updateETagLog();
        if (CONTENT_SCRIPT_SETTINGS.includes(key)) await updateContentScripts();
        if (NETWORK_SETTINGS.includes(key) || key === "ClearURLsData") await updateNetworkRules();
    },

    async initSettings() {
        initSettings();
        await loadBundledRules();
        start();
        saveOnExit();
    },

    /**
     * Apply everything again and look for new rules.
     */
    async reload() {
        changeIcon();
        setBadgedStatus();
        await updateContextMenu();
        await updateContentScripts();
        await updateNetworkRules();
        await checkForNewRules();
    }
};

let messageQueue = ready;

/**
 * The pages of the add-on can call everything above, and are answered in the order in which their
 * messages arrive. A script in a web page can only have addresses cleaned, and say that the address
 * of its own frame has changed.
 *
 * @param  request      The message itself. This is a JSON-ifiable object.
 * @param  sender       A runtime.MessageSender object representing the sender of the message.
 * @param  sendResponse A function to call, at most once, to send a response to the message.
 */
function handleMessage(request, sender, sendResponse) {
    if (sender.id !== browser.runtime.id) return;

    if (sender.origin !== new URL(browser.runtime.getURL("")).origin) {
        if (request.function === "frameAddressChanged") {
            ready.then(() => handleFrameAddress(request.params?.[0], sender)).catch(handleError);
            return;
        }
        if (request.function !== "cleanCopiedURLs") return;
        ready.then(() => sendResponse({response: cleanCopiedURLs(request.params?.[0], sender.tab?.url)}))
            .catch(() => sendResponse({}));
        return true;
    }

    if (request.function === "resolveRedirect" && sender.tab) {
        // Does not wait for the others, a page is loading.
        ready.then(() => resolveRedirect(request.params[0], sender.tab.id))
            .then(response => sendResponse({response}), error => {
                handleError(error);
                sendResponse({});
            });
        return true;
    }

    if (!Object.prototype.hasOwnProperty.call(messageFunctions, request.function)) return;

    messageQueue = messageQueue
        .then(() => messageFunctions[request.function](...(request.params || [])))
        .then(response => sendResponse({response}), error => {
            handleError(error);
            sendResponse({});
        });
    return true;
}

browser.runtime.onMessage.addListener(handleMessage);
