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
* This script translates the ClearURLs rules into rules of the declarativeNetRequest API.
*
* The browser applies them itself, before a request leaves the computer. Of all regular
* expression rules that match a request, only the one with the highest priority is used,
* also when it changes nothing. Therefore the layers are, from top to bottom:
*
*   disabledSite  sites where the add-on is switched off, see disabled_sites.js
*   ping          block pings
*   bypass        one page load without the rules, see bypass.js
*   local         leave local hosts alone
*   etag          remove the ETag header
*   redirect      open html/redirect.html, which decodes the target of a redirection
*   signedBlock   domain blocking for the next layer
*   signed        leave URLs with a signature alone
*   own           rules of the user for a single site, see own_rules.js
*   globalSkip    exceptions of the global rules
*   global        global rules. They only match if there is something to remove, and
*                 the browser asks again after each removal
*   block         domain blocking, after the global rules
*   raw           rules for other parts of the URL, of sites without exceptions
*   valueless     URLs with a parameter without "=". Removing parameters by name would
*                 change "?a&b=1" to "?a=&b=1", so the zones below are not used there
*   zone          rules of single sites, the most specific URL pattern first
*/
const DNR_PRIORITY = {
    disabledSite: 9700,
    ping: 9500,
    bypass: 9000,
    local: 8500,
    etag: 8400,
    redirect: 8000,
    signedBlockSkip: 6820,
    signedBlock: 6810,
    signed: 6800,
    own: 6700,
    globalSkipOwn: 6600,
    globalSkip: 6500,
    global: 6200,
    blockSkip: 5970,
    block: 5960,
    raw: 5950,
    valueless: 5900,
    zone: 5000
};

// Parameter names of a rule are listed one by one up to this number, else a regular expression is used.
const MAX_LISTED_NAMES = 150;
const MAX_SAMPLES = 24;

const DNR_RESOURCE_TYPES = ["main_frame", "sub_frame", "stylesheet", "script", "image", "font", "object",
    "xmlhttprequest", "ping", "csp_report", "media", "websocket", "webtransport", "webbundle", "other"];

/**
 * Parse the subset of regular expressions that the rules use.
 * Node types: seq, alt, repeat, chars (null = any character), anchor.
 */
function parseRegExp(source) {
    let pos = 0;

    function parseAlternatives() {
        const options = [parseSequence()];
        while (source[pos] === "|") {
            pos++;
            options.push(parseSequence());
        }
        return options.length === 1 ? options[0] : {type: "alt", options};
    }

    function parseSequence() {
        const items = [];
        while (pos < source.length && source[pos] !== "|" && source[pos] !== ")") {
            items.push(parseRepeat(parseAtom()));
        }
        return {type: "seq", items};
    }

    function parseRepeat(node) {
        const quantifier = /^(?:([*+?])|\{(\d+)(,?)(\d*)\})\??/.exec(source.slice(pos));
        if (!quantifier) return node;

        pos += quantifier[0].length;
        let min, max;
        if (quantifier[1]) {
            min = quantifier[1] === "+" ? 1 : 0;
            max = quantifier[1] === "?" ? 1 : Infinity;
        } else {
            min = Number(quantifier[2]);
            max = !quantifier[3] ? min : quantifier[4] ? Number(quantifier[4]) : Infinity;
        }
        return {type: "repeat", node, min, max};
    }

    function parseAtom() {
        const char = source[pos++];
        switch (char) {
            case "(": {
                if (source.startsWith("?:", pos)) pos += 2;
                else if (source[pos] === "?") throw new Error("Unsupported group: " + source);
                const node = parseAlternatives();
                if (source[pos++] !== ")") throw new Error("Missing bracket: " + source);
                return node;
            }
            case "[": return parseClass();
            case ".": return {type: "chars", chars: null};
            case "^":
            case "$": return {type: "anchor"};
            case "\\": return {type: "chars", chars: parseEscape()};
            default: return {type: "chars", chars: [char]};
        }
    }

    function parseEscape() {
        const char = source[pos++];
        if (char === "d") return [..."0123456789"];
        if (/[a-z0-9]/i.test(char)) return null;
        return [char];
    }

    function parseClass() {
        const negated = source[pos] === "^";
        if (negated) pos++;
        let chars = [];
        let first = true;

        while (first || source[pos] !== "]") {
            if (pos >= source.length) throw new Error("Missing bracket: " + source);
            first = false;
            let from = source[pos++];
            if (from === "\\") {
                const escaped = parseEscape();
                if (escaped === null || escaped.length > 1) {
                    chars = chars && escaped && chars.concat(escaped);
                    continue;
                }
                from = escaped[0];
            }
            let to = from;
            if (source[pos] === "-" && source[pos + 1] !== "]") {
                pos++;
                to = source[pos++];
                if (to === "\\") to = source[pos++];
            }
            for (let code = from.charCodeAt(0); chars && code <= to.charCodeAt(0); code++) {
                chars.push(String.fromCharCode(code));
            }
        }
        pos++;

        if (negated) return {type: "chars", chars: null, except: chars};
        return {type: "chars", chars};
    }

    const tree = parseAlternatives();
    if (pos < source.length) throw new Error("Unexpected bracket: " + source);
    return tree;
}

/**
 * Return all strings that match, or null if there are too many.
 */
function listMatches(node) {
    const limit = list => list === null || list.length > MAX_LISTED_NAMES ? null : [...new Set(list)];
    const product = (a, b) => a === null || b === null || a.length * b.length > MAX_LISTED_NAMES * 4 ? null
        : limit(a.flatMap(x => b.map(y => x + y)));

    switch (node.type) {
        case "anchor": return [""];
        case "chars": return limit(node.chars);
        case "alt": {
            const lists = node.options.map(listMatches);
            return lists.includes(null) ? null : limit(lists.flat());
        }
        case "seq": return node.items.reduce((list, item) => product(list, listMatches(item)), [""]);
        case "repeat": {
            if (node.max === Infinity) return null;
            const single = listMatches(node.node);
            let current = [""];
            let all = [];
            for (let i = 0; i <= node.max; i++) {
                if (i >= node.min) all = current && all && limit(all.concat(current));
                if (i < node.max) current = product(current, single);
                if (all === null || current === null) return null;
            }
            return all;
        }
    }
}

/**
 * Return a few strings that match. Each alternative is used at least once, as far as possible.
 */
function sampleMatches(node) {
    switch (node.type) {
        case "anchor": return [""];
        case "chars":
            if (node.chars) return [node.chars[0]];
            return [[..."zZ0_-.~"].find(char => !(node.except || []).includes(char)) || "z"];
        case "alt": return node.options.flatMap(sampleMatches).slice(0, MAX_SAMPLES);
        case "seq": {
            const lists = node.items.map(sampleMatches);
            const length = Math.max(1, ...lists.map(list => list.length));
            return Array.from({length}, (_, i) => lists.map(list => list[i % list.length]).join(""));
        }
        case "repeat": {
            const single = sampleMatches(node.node);
            const more = single.map(sample => sample.repeat(Math.max(1, node.min)));
            return node.min === 0 ? [""].concat(more).slice(0, MAX_SAMPLES) : more;
        }
    }
}

function getSamples(pattern) {
    const expression = new RegExp(pattern, "i");
    return [...new Set(sampleMatches(parseRegExp(pattern)))].filter(sample => expression.test(sample));
}

/**
 * Turn all groups into groups without capture, so that they do not shift our own.
 */
function withoutCaptures(pattern) {
    let result = "";
    let inClass = false;

    for (let i = 0; i < pattern.length; i++) {
        const char = pattern[i];
        result += char;
        if (char === "\\") {
            result += pattern[++i] ?? "";
        } else if (inClass) {
            if (char === "]") inClass = false;
        } else if (char === "[") {
            inClass = true;
        } else if (char === "(" && pattern[i + 1] !== "?") {
            result += "?:";
        }
    }

    return result;
}

/**
 * Rules are made for unescaped names. Turn them into expressions for the raw URL.
 */
function asRawName(rule) {
    const raw = {
        // A name ends at "=", "&" and "#". Keep "." and negated classes from going beyond.
        ".": "[^&=#]",
        "[^": "[^&=#",
        "\\[": "(?:\\[|%5B)",
        "\\]": "(?:\\]|%5D)",
        "\\$": "(?:\\$|%24)"
    };

    return withoutCaptures(rule)
        // Meant for an escaped question mark in front of the name, but names are compared unescaped.
        .replace(/^\(\?:%3F\)\?/, "")
        .replace(/\\.|\[\^|\[(?:\\.|[^\]\\])*\]|\./g, match => raw[match] ?? match);
}

/**
 * Split names into as few rules as the memory limit for regular expressions allows.
 *
 * @param {String} base         pattern for the URL up to the query
 * @param {String[]} names      parameter names as regular expressions
 * @param isSupported           asks the browser if it can use an expression
 * @return {Promise<Object[]>}  regexFilter and regexSubstitution of each rule
 */
async function packNames(base, names, isSupported) {
    if (!names.length) return [];

    const field = "(?:" + names.join("|") + ")(?:=[^&#]*)?";

    const later = `(\\?[^#]*?)(?:&${field})+((?:[&#].*)?)`;
    const first = `(\\?)(?:${field}&)+(.*)`;
    const only = `\\?${field}((?:#.*)?)`;

    const single = {
        regexFilter: `^(${base})(?:${later}|${first}|${only})$`,
        regexSubstitution: "\\1\\2\\3\\4\\5\\6"
    };
    if (await isSupported(single.regexFilter)) return [single];

    const triple = [
        {regexFilter: `^(${base})${later}$`, regexSubstitution: "\\1\\2\\3"},
        {regexFilter: `^(${base})${first}$`, regexSubstitution: "\\1\\2\\3"},
        {regexFilter: `^(${base})${only}$`, regexSubstitution: "\\1\\2"}
    ];
    if ((await Promise.all(triple.map(rule => isSupported(rule.regexFilter)))).every(Boolean)) return triple;

    if (names.length === 1) {
        console.warn("[ClearURLs]: No network rule possible for", names[0]);
        return [];
    }

    const half = Math.ceil(names.length / 2);
    return (await packNames(base, names.slice(0, half), isSupported))
        .concat(await packNames(base, names.slice(half), isSupported));
}

/**
 * Extend a URL pattern up to the query. Returns null if the pattern reaches into the query.
 */
function getQueryBase(pattern) {
    const base = withoutCaptures(pattern).replace(/^\^/, "");

    if (base.endsWith("\\?")) {
        const path = base.slice(0, -2);
        return path.includes("\\?") || !pattern.startsWith("^") ? null : path;
    }
    // "[^?" and "(?" are no question marks in the URL.
    if (base.includes("\\?") || !pattern.startsWith("^")) return null;
    return base + "[^?#]*";
}

/**
 * Limit a URL pattern to signed URLs. A pattern that reaches into the query stays as it is.
 */
function asSigned(pattern) {
    const base = getQueryBase(pattern);
    return base === null ? withoutCaptures(pattern) : "^" + base + SIGNED_QUERY;
}

/**
 * Compile the loaded providers.
 *
 * @param {Object} options          the settings of the add-on
 * @param isRegexSupported          asks the browser if it can use an expression
 * @param {Function} getURL         runtime.getURL
 * @return {Promise<Object[]>}      rules for declarativeNetRequest
 */
async function compileNetworkRules(options, isRegexSupported, getURL) {
    const rules = [];
    if (!options.globalStatus) return rules;

    const supported = new Map();
    const isSupported = async regex => {
        if (!supported.has(regex)) supported.set(regex, await isRegexSupported(regex));
        return supported.get(regex);
    };

    const types = DNR_RESOURCE_TYPES.filter(type => options.types.includes(type));
    const cleanedTypes = types.filter(type => type !== "websocket" && !(type === "ping" && options.pingBlocking));
    const subTypes = types.filter(type => type !== "main_frame");

    async function add(priority, regexFilter, action, resourceTypes = cleanedTypes, methods = []) {
        if (!resourceTypes.length || !(await isSupported(regexFilter))) return false;

        const condition = {regexFilter, isUrlFilterCaseSensitive: false, resourceTypes};
        if (methods.length) condition.requestMethods = methods.map(method => method.toLowerCase());
        rules.push({id: rules.length + 1, priority, condition, action});
        return true;
    }

    const allow = {type: "allow"};
    const substitute = regexSubstitution => ({type: "redirect", redirect: {regexSubstitution}});
    const removeParams = names => ({type: "redirect", redirect: {transform: {queryTransform: {removeParams: names}}}});
    const addPacked = async (priority, packed, methods) => {
        for (const rule of packed) {
            await add(priority, rule.regexFilter, substitute(rule.regexSubstitution), cleanedTypes, methods);
        }
    };

    if (options.disabledSites?.length) {
        const priority = DNR_PRIORITY.disabledSite;
        rules.push({
            // The page itself and everything in it, also in frames of other sites.
            id: rules.length + 1, priority, action: {type: "allowAllRequests"},
            condition: {requestDomains: options.disabledSites, resourceTypes: ["main_frame"]}
        }, {
            // Service workers of the site, and pages that were already open.
            id: rules.length + 2, priority, action: {type: "allow"},
            condition: {
                initiatorDomains: options.disabledSites,
                resourceTypes: DNR_RESOURCE_TYPES.filter(type => type !== "main_frame")
            }
        });
    }

    if (options.pingBlocking && types.includes("ping")) {
        rules.push({
            id: rules.length + 1, priority: DNR_PRIORITY.ping,
            condition: {resourceTypes: ["ping"]}, action: {type: "block"}
        });
    }

    if (options.localHostsSkipping) {
        for (const host of ["localhost|127\\.0\\.0\\.1|10(?:\\.\\d+){3}", "(?:192\\.168|169\\.254)\\.\\d+\\.\\d+",
            "172\\.(?:1[6-9]|2\\d|3[01])\\.\\d+\\.\\d+", "100\\.(?:6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])\\.\\d+\\.\\d+"]) {
            await add(DNR_PRIORITY.local, `^https?://(?:${host})(?:[:/?#]|$)`, allow, DNR_RESOURCE_TYPES);
        }
    }

    if (options.eTagFiltering) {
        rules.push({
            id: rules.length + 1, priority: DNR_PRIORITY.etag,
            condition: {resourceTypes: DNR_RESOURCE_TYPES},
            action: {type: "modifyHeaders", responseHeaders: [{header: "etag", operation: "remove"}]}
        });
    }

    const infos = providers.map(provider => {
        const pattern = provider.getURLPattern();
        const listed = new Set();
        const patterns = [];
        const all = provider.isCaneling() ? [] : provider.getRules();

        for (const rule of all) {
            let names = null;
            try {
                names = listMatches(parseRegExp(rule));
            } catch (error) { /* keep the expression */ }

            // The browser compares escaped names, so only names without special characters can be listed.
            if (names === null || !names.every(name => /^[\w.~!*'()-]*$/.test(name))) {
                patterns.push(asRawName(rule));
            } else {
                // The browser distinguishes between upper and lower case here.
                for (const name of names) listed.add(name).add(name.toLowerCase());
            }
        }

        return {
            provider, pattern, listed, patterns, all,
            expression: new RegExp(pattern, "i"),
            isOwn: isOwnProvider(provider),
            isGlobal: /^\^?(?:\.[*+]\??)?\$?$/.test(pattern) || pattern === "(?:)",
            methods: provider.getMethods(),
            // A rule for the fragment never reaches the network, see historyListener.js.
            raw: provider.getRawRules().filter(rule => !rule.startsWith("#"))
        };
    });
    const sites = infos.filter(info => !info.isGlobal && !info.isOwn);

    // Redirections. The target is escaped, and the browser cannot unescape it in a rule.
    if (types.includes("main_frame")) {
        const page = getURL("html/redirect.html") + "?u=\\0";
        for (const info of infos) {
            const anywhere = (info.pattern.startsWith("^") || info.isGlobal ? "" : "^.*") + withoutCaptures(info.pattern) + ".*";
            let useAnywhere = false;

            for (const expression of info.provider.getRedirectionExpressions()) {
                const source = withoutCaptures(expression.source);
                let regex = null;
                if (source.startsWith("^")) regex = source + ".*";
                else if (source.startsWith(".*") && !info.isGlobal && info.pattern.startsWith("^")) {
                    regex = withoutCaptures(info.pattern) + source + ".*";
                }

                if (regex === null || !(await add(DNR_PRIORITY.redirect, regex, substitute(page), ["main_frame"], info.methods))) {
                    useAnywhere = true;
                }
            }
            // The page looks at the URL itself and goes on if there is no target.
            if (useAnywhere && !info.isGlobal) {
                await add(DNR_PRIORITY.redirect, anywhere, substitute(page), ["main_frame"], info.methods);
            }
        }
    }

    await add(DNR_PRIORITY.signed, SIGNED_URL, allow);

    // Domain blocking
    for (const info of infos.filter(info => info.provider.isCaneling())) {
        const pattern = withoutCaptures(info.pattern);

        if (options.domainBlocking) {
            for (const exception of info.provider.getExceptions()) {
                await add(DNR_PRIORITY.blockSkip, exception, allow, types);
            }
            await add(DNR_PRIORITY.block, pattern + ".*",
                substitute(getURL("html/siteBlockedAlert.html") + "?source=\\0"), types.filter(type => type === "main_frame"));
            await add(DNR_PRIORITY.block, pattern, {type: "block"}, subTypes);


            // The same once more for signed URLs, above the layer that leaves them alone.
            for (const exception of info.provider.getExceptions()) {
                await add(DNR_PRIORITY.signedBlockSkip, asSigned(exception), allow, types);
            }
            await add(DNR_PRIORITY.signedBlock, asSigned(info.pattern) + ".*",
                substitute(getURL("html/siteBlockedAlert.html") + "?source=\\0"), types.filter(type => type === "main_frame"));
            await add(DNR_PRIORITY.signedBlock, asSigned(info.pattern), {type: "block"}, subTypes);
        } else {
            // Without domain blocking all fields are removed.
            await add(DNR_PRIORITY.block, pattern + "[^?#]*\\?", {
                type: "redirect", redirect: {transform: {query: ""}}
            });
        }
    }

    // Rules of the user for single sites. Like the global rules they only match if there is something to
    // remove, so they do not depend on the zones below. With the site outside of the expression, one
    // rule is enough for a site.
    for (const info of infos.filter(info => info.isOwn)) {
        const from = rules.length;
        await addPacked(DNR_PRIORITY.own, await packNames("[^?#]*", info.all.map(asRawName), isSupported));
        for (const rule of rules.slice(from)) rule.condition.requestDomains = [getOwnSite(info.provider)];
    }

    // Global rules
    for (const info of infos.filter(info => info.isGlobal)) {
        await addPacked(DNR_PRIORITY.global,
            await packNames("[^?#]*", info.all.map(asRawName), isSupported), info.methods);

        for (const exception of info.provider.getExceptions()) {
            const samples = getSamplesOrNone(exception);
            const base = getQueryBase(exception);
            const own = samples.length === 0 || base === null ? [] : sites
                .filter(site => site.all.length && samples.every(sample => site.provider.matchURL(sample)))
                .flatMap(site => site.all.map(asRawName));

            await add(DNR_PRIORITY.globalSkip, exception, allow);
            if (own.length) {
                await addPacked(DNR_PRIORITY.globalSkipOwn, await packNames(base, [...new Set(own)], isSupported));
            }
        }
    }

    await add(DNR_PRIORITY.valueless, "^[^?#]*\\?(?:[^#]*&)?[^&=#]*(?:[&#].*)?$", allow);

    // Zones: the area of each site and of each exception from it.
    const zones = [];
    for (const site of sites) {
        if (!site.all.length && !site.raw.length) continue;
        zones.push({pattern: site.pattern, site, isException: false});
        for (const exception of site.provider.getExceptions()) {
            zones.push({pattern: exception, site, isException: true});
        }
    }
    for (const zone of zones) {
        zone.samples = getSamplesOrNone(zone.pattern);
        zone.expression = new RegExp(zone.pattern, "i");
    }

    for (const zone of zones) {
        const covers = test => zone.samples.length > 0 && zone.samples.every(test);
        const depth = zones.filter(other => other.pattern !== zone.pattern &&
            covers(sample => other.expression.test(sample))).length;
        const priority = DNR_PRIORITY.zone + Math.min(depth, 80) * 10;
        const active = sites.filter(site => site === zone.site ? !zone.isException
            : covers(sample => site.provider.matchURL(sample)));

        const listed = [...new Set(active.flatMap(site => [...site.listed]))];
        const patterns = [...new Set(active.flatMap(site => site.patterns))];
        const methods = zone.isException ? [] : zone.site.methods;

        await add(priority, zone.pattern, listed.length ? removeParams(listed) : allow, cleanedTypes, methods);

        const base = getQueryBase(zone.pattern);
        if (base !== null) {
            await addPacked(priority + 5, await packNames(base, patterns, isSupported), methods);
        }
        for (const raw of new Set(active.flatMap(site => site.raw))) {
            const end = raw.endsWith("$") ? "()$" : "(.*)$";
            const hasExceptions = active.some(site => site.provider.getExceptions().length);
            await add(hasExceptions ? priority + 6 : DNR_PRIORITY.raw, `^(${withoutCaptures(zone.pattern).replace(/^\^/, "")}.*)${withoutCaptures(raw).replace(/\$$/, "")}${end}`,
                substitute("\\1\\2"), cleanedTypes, methods);
        }
    }

    return rules;
}

/**
 * Samples as URLs: a host alone gets the "/" that the browser always adds. Without it, a pattern
 * that ends after the host does not count as part of one that ends with "/".
 */
function getSamplesOrNone(pattern) {
    try {
        const expression = new RegExp(pattern, "i");
        return getSamples(pattern).map(sample =>
            /^https?:\/\/[^/?#]+$/.test(sample) && expression.test(sample + "/") ? sample + "/" : sample);
    } catch (error) {
        return [];
    }
}

/**
 * Compile the rules and hand them over to the browser, if something has changed.
 * The browser keeps them, also when it is closed.
 */
let networkRulesQueue = Promise.resolve();

// Settings that change the network rules.
const NETWORK_SETTINGS = ["globalStatus", "types", "pingBlocking", "localHostsSkipping", "eTagFiltering",
    "domainBlocking", "referralMarketing", "disabledSites", "ownRules"];

function updateNetworkRules() {
    networkRulesQueue = networkRulesQueue.then(async () => {
        const options = {};
        for (const key of NETWORK_SETTINGS) options[key] = storage[key];

        const signature = await sha256(JSON.stringify([browser.runtime.getManifest().version,
            browser.runtime.getURL(""), options, EXTRA_RULES, storage.ClearURLsData]));
        const stored = await browser.storage.local.get("networkRules");
        if (stored.networkRules === signature) return;

        let rules = await compileNetworkRules(options, async regex => (await browser.declarativeNetRequest.isRegexSupported({
            regex, isCaseSensitive: false, requireCapturing: true
        })).isSupported, path => browser.runtime.getURL(path));

        const maximum = browser.declarativeNetRequest.MAX_NUMBER_OF_REGEX_RULES || 1000;
        if (rules.length > maximum) {
            console.warn(`[ClearURLs]: ${rules.length} network rules, only ${maximum} are possible.`);
            // The global rules have a higher priority than the rules of single sites.
            rules = rules.sort((a, b) => b.priority - a.priority).slice(0, maximum);
        }

        const old = await browser.declarativeNetRequest.getDynamicRules();
        await browser.declarativeNetRequest.updateDynamicRules({
            removeRuleIds: old.map(rule => rule.id),
            addRules: rules
        });
        await browser.storage.local.set({networkRules: signature});
    }).catch(handleError);

    return networkRulesQueue;
}
