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
* Rules of the user: "name" removes a parameter on all sites, "name@site" only on one site and its
* subdomains. They are plain names and never expressions, so an entry cannot break other rules.
* They become providers like those of the catalog, and so work everywhere: network rules, address
* bar, cleaning tool and copying.
*/
const OWN_RULE_NAME = /^[\w.~$:;[\]-]{1,80}$/;
const OWN_PROVIDER = "own rules: ";

// Each site needs a network rule of its own, and the browser allows 1000 of them.
const MAX_OWN_RULES = 200;

/**
 * @param {String} text         name or name@site, the site can also be a URL
 * @return {{name: String, site: String|null}|null}    null if it is not a rule
 */
function parseOwnRule(text) {
    const parts = typeof text === "string" && /^\s*([^@\s]*)\s*(@?)\s*([^@\s]*)\s*$/.exec(text);
    if (!parts) return null;

    const [, name, at, host] = parts;
    if (!OWN_RULE_NAME.test(name)) return null;
    if (!at) return host ? null : {name, site: null};

    const site = getSite(host);
    return site !== null && (site.includes(".") || site === "localhost") ? {name, site} : null;
}

function ownRuleToString({name, site}) {
    return site === null ? name : name + "@" + site;
}

/**
 * Turn an imported or stored value into a sorted list of rules without wrong entries.
 */
function toOwnRuleList(value) {
    if (!Array.isArray(value)) return [];

    const rules = new Map();
    for (const entry of value) {
        const rule = parseOwnRule(entry);
        if (rule === null) continue;
        const text = ownRuleToString(rule);
        // Upper and lower case make no difference.
        if (!rules.has(text.toLowerCase())) rules.set(text.toLowerCase(), text);
    }
    return [...rules.values()].slice(0, MAX_OWN_RULES).sort();
}

/**
 * Return the providers together with the rules of the user. The given ones are not changed.
 */
function withOwnRules(allProviders) {
    const merged = {...allProviders};
    const escapeRegExp = text => text.replace(/[.$[\]]/g, "\\$&");

    for (const {name, site} of (storage.ownRules || []).map(parseOwnRule)) {
        const key = site === null ? "globalRules" : OWN_PROVIDER + site;
        const known = merged[key] || {
            urlPattern: site === null ? ".*" : `^https?:\\/\\/(?:[a-z0-9_-]+\\.)*?${escapeRegExp(site)}(?::[0-9]+)?[\\/?#]`
        };
        merged[key] = {...known, rules: [...(known.rules || []), escapeRegExp(name)]};
    }
    return merged;
}

function isOwnProvider(provider) {
    return provider.getName().startsWith(OWN_PROVIDER);
}

function getOwnSite(provider) {
    return provider.getName().slice(OWN_PROVIDER.length);
}

/**
 * Whether the user has added this name for all sites. It is among the global rules then.
 */
function isOwnGlobalName(name) {
    return storage.ownRules.some(rule => rule.toLowerCase() === name.toLowerCase());
}
