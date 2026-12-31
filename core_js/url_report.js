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
* For the cleaning tool: what was removed from a URL, by which rule, and what is left.
*/

/**
 * All parameters of a URL, also those behind "#".
 *
 * @return {{name: String, value: String}[]}
 */
function listParameters(url) {
    const {searchParams, hash} = new URL(url);
    const fragment = hash.includes("=") ? [...new URLSearchParams(hash.slice(1).replaceAll("+", "%2B"))] : [];

    return [...searchParams, ...fragment].map(([name, value]) => ({name, value}));
}

/**
 * What a provider has removed, with the rule for each part.
 */
function listRemovedParts(provider, before, after) {
    const removed = [];
    const left = listParameters(after).map(({name}) => name);

    for (const rule of provider.getRawRules()) {
        for (const [text] of before.matchAll(cachedRegExp(rule, "gi"))) removed.push({text, rule});
    }
    for (const {name, value} of listParameters(before)) {
        if (left.includes(name)) continue;
        const rule = provider.getRules().find(rule => cachedRegExp("^" + rule + "$", "i").test(name));
        if (rule !== undefined) removed.push({text: value === "" ? name : `${name}=${value}`, name, rule});
    }

    const key = provider.getName();
    return removed.map(({text, name, rule}) => ({
        type: "removed", text, rule,
        source: isOwnProvider(provider) || (key === "globalRules" && name !== undefined && isOwnGlobalName(name)) ? "own"
            : key === "globalRules" ? "global" : key
    }));
}

/**
 * Clean a URL like pureCleaning(), without log and statistics, and explain each step.
 *
 * @return {Object|null}    null if it is not the address of a web page
 */
function explainCleaning(text) {
    const url = String(text).trim();
    if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return null;

    const steps = [];
    let current = url;
    let before;
    let rounds = 0;
    do {
        before = current;
        for (const provider of providers) {
            if (!provider.matchURL(current)) continue;

            const result = removeFieldsFormURL(provider, current, true);
            if (result.redirect) {
                steps.push({type: "opened", text: getSite(current) ?? current, source: provider.getName()});
                current = result.url;
                break;
            }
            if (result.cancel) {
                if (rounds === 0) steps.push({type: "blocked", text: getSite(current) ?? current, source: provider.getName()});
            } else if (result.url !== current) {
                steps.push(...listRemovedParts(provider, current, result.url));
                current = result.url;
            }
        }
    } while (current !== before && ++rounds < 100);

    const names = new Map(listParameters(current).map(entry => [entry.name, entry]));
    return {
        url, cleaned: current, steps,
        site: getSite(current),
        isSigned: isSignedURL(current),
        remaining: [...names.values()].map(entry => ({...entry, canBeRule: parseOwnRule(entry.name) !== null}))
    };
}
