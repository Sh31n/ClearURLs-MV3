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
* This script is responsible for the ClearURLs rules: a copy comes with the add-on,
* newer ones are downloaded from the rule server.
*/
const RULE_CHECK_INTERVAL = 24 * 60 * 60 * 1000;
const RULE_CHECK_RETRY = 60 * 60 * 1000;

/**
 * Load the copy of the rules that comes with the add-on.
 */
async function loadBundledRules() {
    const text = (await (await fetch(browser.runtime.getURL("rules/data.minify.json"))).text()).trim();

    storage.ClearURLsData = JSON.parse(text);
    storage.dataHash = await sha256(text);
}

async function download(url) {
    const response = await fetch(url, {cache: "no-cache"});
    const text = (await response.text()).trim();

    if (response.status !== 200 || !text) {
        throw new Error("The status code was not okay or the answer was empty: " + url);
    }
    return text;
}

/**
 * Get the hash of the rule file from the server. If it is not the hash of
 * our rules, download the rules. The old rules stay if anything goes wrong.
 */
async function checkForNewRules() {
    try {
        const hash = await download(storage.hashURL);

        if (hash === storage.dataHash.trim()) {
            storeHashStatus(1);
        } else {
            const text = await download(storage.ruleURL);
            const textHash = await sha256(text);

            if (textHash === hash) {
                const data = JSON.parse(text);
                if (!data || typeof data.providers !== "object" || data.providers === null) {
                    throw new Error("The downloaded file has no rules.");
                }
                storage.ClearURLsData = data;
                storage.dataHash = hash;
                storeHashStatus(2);
                start();
            } else {
                storeHashStatus(3);
                console.error("The hash does not match. Expected `" + hash + "` got `" + textHash + "`");
            }
        }
        storage.lastRuleCheck = Date.now();
    } catch (error) {
        console.error("[ClearURLs]: Could not download the rules from the given URL due to the following error: ", error);
        storeHashStatus(4);
        // Not at each start of the service worker, which can be every minute.
        storage.lastRuleCheck = Date.now() - RULE_CHECK_INTERVAL + RULE_CHECK_RETRY;
    }

    saveOnDisk(["ClearURLsData", "dataHash", "hashStatus", "lastRuleCheck"]);
    await updateNetworkRules();
}

function checkForNewRulesIfDue() {
    const age = Date.now() - storage.lastRuleCheck;
    if (age > RULE_CHECK_INTERVAL || age < 0) return checkForNewRules();
}

/**
 * The browser applies the network rules and starts the scripts for web pages by itself, so the add-on
 * would not notice if they were lost. This looks at each start of the service worker whether the browser
 * still has them, and makes them again if not. The original tested itself once a minute instead.
 */
async function checkBrowserState() {
    await checkContentScripts();
    await updateNetworkRules();
}
