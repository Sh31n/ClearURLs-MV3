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
*   decode        read the target of a redirection in a frame, an image or a script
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
*   zone          rules of single sites, the most specific URL pattern first. Like the global
*                 rules they only match if there is something to remove
*   plainSkip     URLs with a parameter without "=", for the next layer
*   plain         sites whose URL pattern reaches into the query. The browser removes the names
*                 itself there, which changes "?a&b=1" to "?a=&b=1"
*   embeddedSkip  redirections in frames with a target that takes too many steps
*   embedded      redirections in frames, images and scripts. They cannot use a page, so the decode
*                 layer reads the target
*/
const DNR_PRIORITY = {
    disabledSite: 9700,
    ping: 9500,
    bypass: 9000,
    decode: 8600,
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
    zone: 5000,
    plainSkip: 4900,
    plain: 4000,
    embeddedSkip: 3950,
    embedded: 3900
};

// Order within a zone. An exception ends with a rule that stops the zones around it.
const ZONE_STEP = 10;
const ZONE_RAW = 6;
const ZONE_NAMES = 2;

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
 * How many entries of a list fit into the rules that make() returns for them.
 */
async function countFitting(list, make, isSupported) {
    let count = 0;
    for (let step = 2 ** Math.floor(Math.log2(list.length)); step >= 1; step /= 2) {
        if (count + step > list.length) continue;
        const rules = make(list.slice(0, count + step));
        if ((await Promise.all(rules.map(rule => isSupported(rule.regexFilter)))).every(Boolean)) count += step;
    }
    return count;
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
    base = shortenBase(base);
    const packed = [];
    // The browser needs less memory if names with the same beginning are next to each other.
    let rest = [...new Set(names)].sort();

    while (rest.length) {
        // One rule for everything if there are only a few names, else two rules for as many as possible.
        const single = packSingle(base, rest);
        if (await isSupported(single.regexFilter)) return packed.concat(single);

        const count = await countFitting(rest, names => packPair(base, names), isSupported);
        if (count) {
            packed.push(...packPair(base, rest.slice(0, count)));
            rest = rest.slice(count);
            continue;
        }

        // One expression with many names is too long: take the names one by one.
        const names = splitName(rest[0]);
        if (names.length < 2) console.warn("[ClearURLs]: No network rule possible for", rest[0]);
        rest = (names.length < 2 ? [] : names).concat(rest.slice(1));
    }

    return packed;
}

function splitName(name) {
    const names = listMatches(parseRegExp(name)) || [];
    return names.every(name => /^[\w.~-]+$/.test(name)) ? names.sort().map(name => name.replace(/\./g, "\\.")) : [];
}

/**
 * Write the usual parts of a URL pattern in a shorter way, so that there is more space for names.
 */
function shortenBase(base) {
    return base
        .replace(/^https\?:\\\/\\\//, "[^/]*//")
        .replace("//(?:[a-z0-9-]+\\.)*?", "//(?:[^/?#]*\\.)?")
        // More letters and more levels are part of what follows.
        .replace(/\(\?:\\\.\[a-z\]\{2,\}\)\{1,\}\[\^\?#\]\*$/, "\\.[a-z][a-z][^?#]*");
}

function packSingle(base, names) {
    const field = `(?:${names.join("|")})(?:=[^&#]*)?`;
    const later = `(\\?[^#]*?)(?:&${field})+((?:[&#].*)?)`;
    const first = `(\\?)(?:${field}&)+(.*)`;
    const only = `\\?${field}((?:#.*)?)`;

    return {regexFilter: `^(${base})(?:${later}|${first}|${only})$`, regexSubstitution: "\\1\\2\\3\\4\\5\\6"};
}

/**
 * The names are only once in each expression, so there is space for more of them.
 */
function packPair(base, names) {
    const field = `(?:${names.join("|")})(?:=[^&#]*)?`;

    return [
        // Fields with another one behind them
        {regexFilter: `^(${base}\\?(?:[^#]*?&)??)(?:${field}&)+(.*)$`, regexSubstitution: "\\1\\2"},
        // The last field
        {regexFilter: `^(${base})(?:(\\?[^#]*)&|\\?)${field}(#.*)?$`, regexSubstitution: "\\1\\2\\3"}
    ];
}

/**
 * Exceptions such as "^https?://example.com/[^?]*\\?.*?name=." only apply to URLs with a parameter. The
 * names can be in front of it or behind it.
 */
const PARAMETER_EXCEPTION = /^(\^https\?:(?:(?!\\\?).)+)\\\?\.\*\??(\w+=\.)$/;

function hasParameter(pattern) {
    return PARAMETER_EXCEPTION.test(pattern);
}

function packAroundParameter(pattern, names) {
    const [, base, parameter] = PARAMETER_EXCEPTION.exec(withoutCaptures(pattern));
    const start = base.replace(/^\^/, "");
    const field = `(?:${names.join("|")})(?:=[^&#]*)?`;

    return [
        {regexFilter: `^(${start}\\?[^#]*?${parameter}[^#]*?)&${field}((?:[&#].*)?)$`, regexSubstitution: "\\1\\2"},
        {regexFilter: `^(${start}\\?(?:[^#]*?&)??)${field}&([^#]*?${parameter}.*)$`, regexSubstitution: "\\1\\2"}
    ];
}

/**
 * Return the hosts of a URL pattern that stands for whole sites with their subdomains, else null.
 */
function getPatternHosts(pattern) {
    const start = /^\^?https\?:\\\/\\\/(?:\(\?:\[a-z0-9-\]\+\\\.\)\*\?|\(\[a-z0-9-\.\]\*\\\.\))/.exec(pattern);
    if (!start) return null;

    let hosts = null;
    try {
        // A point without a backslash is meant as a point.
        const host = pattern.slice(start[0].length).replace(/\\\/$/, "").replace(/\\?\./g, "\\.");
        hosts = listMatches(parseRegExp(host));
    } catch (error) { /* not a plain host */ }
    return hosts?.length && hosts.every(host => /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)) ? hosts : null;
}

/**
 * Join patterns for whole URLs with the same end into as few expressions as possible.
 *
 * @param {String[]} patterns   without groups that capture. Each starts with "^https?://"
 * @param {String} end          expression for the rest of the URL
 * @param {String[]} [tooLong]  gets the patterns that are too long, else there is a warning
 * @param isSupported           asks the browser if it can use an expression
 * @return {Promise<String[]>}
 */
async function joinPatterns(patterns, end, isSupported, tooLong = null) {
    const make = list => [{regexFilter: `^[^/]*//(?:${list.join("|")})${end}`}];
    const joined = [];
    let rest = [...new Set(patterns)].map(pattern => pattern.replace(/^\^https\?:\\?\/\\?\//, "")
        .replace(/^\(\?:\[a-z0-9-\]\+\\\.\)\*\?/, "(?:[^/?#]*\\.)?")).sort();

    while (rest.length) {
        const count = await countFitting(rest, make, isSupported);
        if (count) joined.push(make(rest.slice(0, count))[0].regexFilter);
        else if (tooLong) tooLong.push(rest[0]);
        else console.warn("[ClearURLs]: No network rule possible for", rest[0]);
        rest = rest.slice(count || 1);
    }
    return joined;
}

/*
* Redirections in frames, images and scripts. A rule cannot decode the target, but it can replace
* escaped characters, and the browser asks again after each rule. So the request walks through these
* steps, with a mark in front of the part that is still escaped:
*
*   https://www.google.com/url?q=https%3A%2F%2Fb.example%2Fc%2Fd%3Fq%3D%252F    the redirection
*   https://b.example/~clearurls~c%2Fd%3Fq%3D%252F                 getEmbeddedRedirections
*   https://b.example/~clearurls~c/d%3Fq%3D%252F                   getDecodingRules, one character
*   https://b.example/~clearurls~c/d?q=%252F                       after the other
*   https://b.example/c/d?q=%~clearurls2~2F                        then "%25", from left to right, so
*   https://b.example/c/d?q=%2F                                    that nothing is decoded twice
*
* All of it happens before a request is sent.
*/
const DECODE_MARK = "~clearurls~";
const DECODE_MARK_PERCENT = "~clearurls2~";
const DECODE_HASH = "~clearurls-hash~";

// Escaped characters that have a meaning in a URL. The others stay escaped, as the browser would do.
// "atOnce": a rule takes so many of them in one step, as many as possible.
// "inFrames": the browser stops the request of a frame after 20 steps, others go on. Up to these numbers
// there are never more than 17 steps together, see tests/decoding.test.cjs.
const DECODED_CHARACTERS = {
    "/": {atOnce: [1, 2, 3, 4, 5, 6, 7], inFrames: 14},
    "=": {atOnce: [1, 2, 3, 7], inFrames: 10},
    "&": {atOnce: [1, 2, 3, 7], inFrames: 10},
    "%": {atOnce: [1, 2, 3, 7], inFrames: 10},
    ":": {atOnce: [1, 2, 3], inFrames: 3},
    "+": {atOnce: [1, 2, 3], inFrames: 3},
    ",": {atOnce: [1, 2, 3], inFrames: 3},
    "?": {atOnce: [1], inFrames: 1},
    ";": {atOnce: [1], inFrames: 1},
    "@": {atOnce: [1], inFrames: 1},
    "$": {atOnce: [1], inFrames: 1}
};

function getDecodingRules() {
    const anyMark = "~clearurls2?~";
    const rule = (priority, regexFilter, regexSubstitution) => ({regexFilter, regexSubstitution, priority: DNR_PRIORITY.decode + priority});
    // "^(.*?)MARK(.*?)%2F(.*?)%2F(.*)$" -> "\1MARK\2/\3/\4"
    const several = (char, count) => Array.from({length: count}, (_, i) => [
        encodeURIComponent(char) + (i < count - 1 ? "(.*?)" : "(.*)$"), char + "\\" + (i + 3)]);
    const join = (parts, index) => parts.map(part => part[index]).join("");

    return [
        ...Object.entries(DECODED_CHARACTERS).filter(([char]) => char !== "%").flatMap(([char, {atOnce}]) => atOnce.map(count => {
            const parts = several(char, count);
            return rule(30 + count, `^(.*?)${DECODE_MARK}(.*?)${join(parts, 0)}`, `\\1${DECODE_MARK}\\2${join(parts, 1)}`);
        })),
        // Nothing behind a real "#" is part of the request, so it comes at the end. A second one stays escaped.
        rule(20, `^(.*?)${DECODE_MARK}(.*?)%23(.*)$`, `\\1${DECODE_MARK_PERCENT}\\2${DECODE_HASH}\\3`),
        // The mark moves behind the last of them.
        ...DECODED_CHARACTERS["%"].atOnce.map(count => {
            const parts = several("%", count);
            return rule(10 + count, `^(.*?)${anyMark}(.*?)${join(parts, 0)}`,
                `\\1\\2${join(parts, 1).replace(/(?=\\\d+$)/, DECODE_MARK_PERCENT)}`);
        }),
        rule(1, `^(.*?)${anyMark}(.*?)${DECODE_HASH}(.*)$`, "\\1\\2#\\3"),
        rule(1, `^(.*?)${DECODE_HASH}(.*?)${anyMark}(.*)$`, "\\1#\\2\\3"),
        rule(0, `^(.*?)${anyMark}(.*)$`, "\\1\\2")
    ];
}

/**
 * Filters for redirections in frames that could need too many steps: "%2F*%2F*%2F" and so on. An expression
 * that counts as far would be too long for the browser.
 */
function getSkippedInFrames() {
    return Object.entries(DECODED_CHARACTERS).map(([char, {inFrames}]) =>
        Array(inFrames + 1).fill(encodeURIComponent(char)).join("*"));
}

// The ends of redirections: what the target looks like in the expression, which characters it can have,
// and what follows it.
const EMBEDDED_ENDS = [
    // One parameter: "[^&]*", "https?[^&]+", "https?(?::|%3A)[^&#]+" and the like
    {source: /\((?:https\?(?:\(\?:.*\)(?:\{2\})?)?(?:%3A%2F%2F)?)?\[\^&#?\][*+]\)$/i, chars: "[^&#]*", end: "(?:[&#].*)?$"},
    // The same with a checksum behind an escaped ":"
    {source: /\(\[\^&\]\*\)%3A$/i, chars: "[^&#]*", end: "%3A[^&#]*(?:[&#].*)?$"},
    // The whole rest of the URL
    {source: /\((?:http|https\?:\\\/\\\/)?\.[*+]\)$/, chars: ".*", end: "$"},
    // One part of the path
    {source: /\(https\?\.\*\?\)\\\/$/, chars: "[^/#]*", end: "/.*$"}
];

/**
 * Rules for redirections whose target is a whole URL with its scheme.
 *
 * @param {String[]} sources    expressions for whole URLs, the target in brackets
 * @param isSupported           asks the browser if it can use an expression
 */
async function getEmbeddedRedirections(sources, isSupported) {
    const regexSubstitution = `\\1://\\2/${DECODE_MARK}\\3\\4`;
    const redirections = [];

    for (const {source: isEnd, chars, end} of EMBEDDED_ENDS) {
        const target = `(https?)(?::|%3A)(?:/|%2F)(?:/|%2F)([a-z0-9.-]+)(?:(?:/|%2F|([?]|%3F))(${chars}))?${end}`;
        const others = [];
        const hosts = new Map(); // names -> hosts with a redirection at any path

        for (const source of sources) {
            if (!source.startsWith("^https?:") || !isEnd.test(source)) continue;
            const before = withoutCaptures(source.replace(isEnd, ""))
                // "google.com", "google.co.uk": shorter, so that there is space for the target.
                .replace(/\(\?:\\\.\[a-z\]\{2,\}\)(?:\{1,\})?\\\//, "\\.[a-z.]+\\/");

            const [, host, name] = /^(.+?)(?:\\\/)?\.\*\??((?:\w+|\(\?:[\w|]+\))=)$/.exec(before) || [];
            const condition = host && getSimpleCondition(host);
            if (condition?.requestDomains) hosts.set(name, [...(hosts.get(name) || []), ...condition.requestDomains]);
            else others.push(before);
        }

        const tooLong = [];
        for (const regexFilter of await joinPatterns(others, target, isSupported, tooLong)) {
            redirections.push({regexFilter, regexSubstitution});
        }
        for (const pattern of tooLong) {
            // A shorter target, without "https://example.com?a=1". Then also less of the names, or the host
            // outside of the expression.
            const shorter = target.replace("(?:/|%2F|([?]|%3F))", "()(?:/|%2F)");
            const [, host, path] = /^(?:\(\?:\[[^\]]+\]\*\\\.\)\?)?(.+?\\\.[a-z]+)(\\\/.*)$/.exec(pattern) || [];
            const requestDomains = host && listMatches(parseRegExp(host));
            const candidates = [
                {regexFilter: `^[^/]*//${pattern}${shorter}`},
                {regexFilter: `^[^/]*//${pattern.replace("[a-z.]+\\/.*?", ".*?").replace(/(\.\*\?)\w+(\w{12}=)/, "$1$2")}${shorter}`}
            ];
            if (requestDomains) candidates.push({regexFilter: `^[^/]*//[^/]*${path}${shorter}`, requestDomains});

            let isFound = false;
            for (const candidate of candidates) {
                if (isFound || !(await isSupported(candidate.regexFilter))) continue;
                isFound = true;
                redirections.push({...candidate, regexSubstitution});
            }
            if (!isFound) console.warn("[ClearURLs]: No network rule possible for", pattern);
        }
        for (const [name, requestDomains] of hosts) {
            redirections.push({regexFilter: `^[^#]*?${name}${target}`, regexSubstitution, requestDomains});
        }
    }

    return redirections;
}

/**
 * Return a condition for a URL pattern that needs no regular expression, because the browser allows
 * only 1000 of them, or null: "||example.com/path" for a host and the beginning of a path.
 */
function getSimpleCondition(pattern) {
    const parts = /^\^https\?:\\\/\\\/(\(\?:\[a-z0-9-\]\+\\\.\)\*\?)?((?:[a-z0-9-]|\\\.)+)((?:\\\/(?:[\w-]|\\\.)*)*)$/i.exec(pattern);
    if (!parts) return null;

    const [, subdomains, host, path] = parts.map(part => part?.replace(/\\/g, ""));
    // "||" includes subdomains. For a host such as login.example.com that makes no difference.
    if (!subdomains && host.split(".").length < 3) return null;
    if (!host.includes(".") || host.endsWith(".")) return null;
    return path ? {urlFilter: "||" + host + path, isUrlFilterCaseSensitive: false} : {requestDomains: [host]};
}

/**
 * Extend a URL pattern up to the query. Returns null if the pattern reaches into the query.
 */
function getQueryBase(pattern) {
    const base = withoutCaptures(pattern).replace(/^\^/, "");

    if (base.endsWith("\\?")) {
        const path = base.slice(0, -2);
        return path.includes("\\?") || !/^(?:\^|https\?:)/.test(pattern) ? null : path;
    }
    // "[^?" and "(?" are no question marks in the URL.
    if (base.includes("\\?") || !/^(?:\^|https\?:)/.test(pattern)) return null;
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
 * @param {Function} getURL         getPageURL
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

    // For actions that do not need the parts of the URL.
    async function addSimple(priority, pattern, action, resourceTypes = cleanedTypes) {
        const condition = getSimpleCondition(pattern);
        if (condition === null) return add(priority, pattern, action, resourceTypes);
        if (resourceTypes.length) rules.push({id: rules.length + 1, priority, condition: {...condition, resourceTypes}, action});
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
        const page = substitute(getURL("html/redirect.html") + "?u=\\0");
        const starts = [];
        const addPage = async (regex, methods) => {
            if (!(await isSupported(regex + ".*"))) return false;
            if (/^\^https\?:/.test(regex) && !methods.length) starts.push(regex);
            else await add(DNR_PRIORITY.redirect, regex + ".*", page, ["main_frame"], methods);
            return true;
        };

        for (const info of infos) {
            const pattern = withoutCaptures(info.pattern);
            let useAnywhere = false;

            for (const expression of info.provider.getRedirectionExpressions()) {
                const source = withoutCaptures(expression.source);
                let regex = null;
                if (source.startsWith("^")) regex = source;
                else if (source.startsWith(".*") && !info.isGlobal && info.pattern.startsWith("^")) regex = pattern + source;

                if (regex === null || !(await addPage(regex, info.methods))) useAnywhere = true;
            }
            // The page looks at the URL itself and goes on if there is no target.
            if (useAnywhere && !info.isGlobal) {
                await addPage((info.pattern.startsWith("^") ? "" : "^.*") + pattern, info.methods);
            }
        }
        for (const regex of await joinPatterns(starts, ".*", isSupported)) {
            await add(DNR_PRIORITY.redirect, regex, page, ["main_frame"]);
        }
    }

    await add(DNR_PRIORITY.signed, SIGNED_URL, allow);

    // Domain blocking
    const blocked = infos.filter(info => info.provider.isCaneling());
    if (options.domainBlocking) {
        const page = substitute(getURL("html/siteBlockedAlert.html") + "?source=\\0");
        const pageTypes = types.filter(type => type === "main_frame");
        const patterns = blocked.map(info => withoutCaptures(info.pattern));
        const exceptions = blocked.flatMap(info => info.provider.getExceptions());

        for (const exception of exceptions) await addSimple(DNR_PRIORITY.blockSkip, exception, allow, types);
        for (const regex of await joinPatterns(patterns, ".*", isSupported)) {
            await add(DNR_PRIORITY.block, regex, page, pageTypes);
            await add(DNR_PRIORITY.block, regex, {type: "block"}, subTypes);
        }

        // The same once more for signed URLs, above the layer that leaves them alone.
        for (const exception of exceptions) await add(DNR_PRIORITY.signedBlockSkip, asSigned(exception), allow, types);
        const bases = patterns.map(pattern => "^" + (getQueryBase(pattern) ?? pattern.slice(1)));
        for (const regex of await joinPatterns(bases, SIGNED_QUERY + ".*", isSupported)) {
            await add(DNR_PRIORITY.signedBlock, regex, page, pageTypes);
            await add(DNR_PRIORITY.signedBlock, regex, {type: "block"}, subTypes);
        }
    } else {
        // Without domain blocking all fields are removed.
        for (const info of blocked) {
            await add(DNR_PRIORITY.block, withoutCaptures(info.pattern) + "[^?#]*\\?", {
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
            const own = samples.length === 0 || base === null && !hasParameter(exception) ? [] : sites
                .filter(site => site.all.length && samples.every(sample => site.provider.matchURL(sample)))
                .flatMap(site => site.all.map(asRawName));

            await addSimple(DNR_PRIORITY.globalSkip, exception, allow);
            if (own.length) {
                await addPacked(DNR_PRIORITY.globalSkipOwn, base === null ? packAroundParameter(exception, [...new Set(own)])
                    : await packNames(base, [...new Set(own)], isSupported));
            }
        }
    }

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

    let hasPlain = false;
    for (const zone of zones) {
        const covers = test => zone.samples.length > 0 && zone.samples.every(test);
        const depth = zones.filter(other => other.pattern !== zone.pattern &&
            covers(sample => other.expression.test(sample))).length;
        const priority = DNR_PRIORITY.zone + Math.min(depth, 80) * ZONE_STEP;
        // The rules of a zone around this one are used as well. Only an exception stops them, so it
        // brings the names of all other sites that it belongs to.
        const active = !zone.isException ? [zone.site]
            : sites.filter(site => site !== zone.site && covers(sample => site.provider.matchURL(sample)));

        const names = [...new Set(active.flatMap(site => site.all))].map(asRawName);
        const methods = zone.isException ? [] : zone.site.methods;
        const hosts = getPatternHosts(zone.pattern);
        const base = hosts ? "[^?#]*" : getQueryBase(zone.pattern);
        const from = rules.length;

        if (base !== null) {
            await addPacked(priority + ZONE_NAMES, await packNames(base, names, isSupported), methods);
        } else if (!zone.isException) {
            const listed = [...zone.site.listed];
            if (listed.length) {
                hasPlain = true;
                await add(DNR_PRIORITY.plain + Math.min(depth, 80) * ZONE_STEP, zone.pattern, removeParams(listed), cleanedTypes, methods);
            }
        }
        if (zone.isException) await addSimple(priority, zone.pattern, allow);
        if (hosts) for (const rule of rules.slice(from)) rule.condition.requestDomains = hosts;

        for (const raw of new Set(active.flatMap(site => site.raw))) {
            const end = raw.endsWith("$") ? "()$" : "(.*)$";
            const hasExceptions = active.some(site => site.provider.getExceptions().length);
            await add(hasExceptions ? priority + ZONE_RAW : DNR_PRIORITY.raw, `^(${withoutCaptures(zone.pattern).replace(/^\^/, "")}.*)${withoutCaptures(raw).replace(/\$$/, "")}${end}`,
                substitute("\\1\\2"), cleanedTypes, methods);
        }
    }

    const embeddedTypes = cleanedTypes.filter(type => type !== "main_frame");
    if (embeddedTypes.length) {
        // Redirections of a blocked domain have to be above the blocking.
        for (const isBlocked of [false, true]) {
            const sources = infos.filter(info => !info.isGlobal && !info.methods.length && info.provider.isCaneling() === isBlocked)
                .flatMap(({pattern, provider}) => provider.getRedirectionExpressions()
                    .map(({source}) => source.startsWith(".*") ? pattern + source : source));

            for (const {regexFilter, regexSubstitution, requestDomains} of await getEmbeddedRedirections(sources, isSupported)) {
                const isAdded = await add(isBlocked ? DNR_PRIORITY.redirect : DNR_PRIORITY.embedded, regexFilter,
                    substitute(regexSubstitution), embeddedTypes);
                if (isAdded && requestDomains) rules.at(-1).condition.requestDomains = requestDomains;
            }
        }
        for (const urlFilter of embeddedTypes.includes("sub_frame") ? getSkippedInFrames() : []) {
            rules.push({
                id: rules.length + 1, priority: DNR_PRIORITY.embeddedSkip, action: allow,
                condition: {urlFilter, isUrlFilterCaseSensitive: false, resourceTypes: ["sub_frame"]}
            });
        }
        for (const {regexFilter, regexSubstitution, priority} of getDecodingRules()) {
            await add(priority, regexFilter, substitute(regexSubstitution), embeddedTypes);
        }
    }

    if (hasPlain) await add(DNR_PRIORITY.plainSkip, "^[^?#]*\\?(?:[^#]*&)?[^&=#]*(?:[&#].*)?$", allow);

    return rules;
}

/**
 * Samples as URLs: a host alone gets the "/" that the browser always adds. Without it, a pattern
 * that ends after the host does not count as part of one that ends with "/".
 */
function getSamplesOrNone(pattern) {
    try {
        // A point without a backslash is meant as a point, such as in "twitter.com".
        pattern = pattern.replace(/([a-z0-9])\.(?=[a-z])/g, "$1\\.");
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

// The browser is asked about more than 2000 expressions, which takes long if it is busy. Most of them stay the same
// if a setting changes.
const supportedRegexes = new Map();

async function isRegexSupported(regex) {
    if (!supportedRegexes.has(regex)) {
        const {isSupported} = await browser.declarativeNetRequest.isRegexSupported({
            regex, isCaseSensitive: false, requireCapturing: true
        });
        supportedRegexes.set(regex, isSupported);
    }
    return supportedRegexes.get(regex);
}

// Settings that change the network rules.
const NETWORK_SETTINGS = ["globalStatus", "types", "pingBlocking", "localHostsSkipping", "eTagFiltering",
    "domainBlocking", "referralMarketing", "disabledSites", "ownRules"];

/**
 * The address of a page for the rules. runtime.getURL() returns another ID for these pages, one that
 * is only valid until the browser is closed ("use_dynamic_url" in the manifest). Rules of the browser
 * can open them with the real ID. A web page cannot, so it cannot find out that the add-on is there.
 */
function getPageURL(path) {
    return `chrome-extension://${browser.runtime.id}/${path}`;
}

function updateNetworkRules() {
    networkRulesQueue = networkRulesQueue.then(async () => {
        const options = {};
        for (const key of NETWORK_SETTINGS) options[key] = storage[key];

        const signature = await sha256(JSON.stringify([browser.runtime.getManifest().version,
            browser.runtime.id, options, EXTRA_RULES, storage.ClearURLsData]));
        const stored = await browser.storage.local.get("networkRules");
        const old = await browser.declarativeNetRequest.getDynamicRules();
        // The number shows whether the browser still has the rules.
        if (stored.networkRules === `${signature}:${old.length}`) return;

        let rules = await compileNetworkRules(options, isRegexSupported, getPageURL);

        const maximum = browser.declarativeNetRequest.MAX_NUMBER_OF_REGEX_RULES || 1000;
        const count = rules.filter(rule => rule.condition.regexFilter).length;
        if (count > maximum) {
            console.warn(`[ClearURLs]: ${count} regular expressions, only ${maximum} are possible.`);
            // The global rules have a higher priority than the rules of single sites.
            let left = maximum;
            rules = rules.sort((a, b) => b.priority - a.priority).filter(rule => !rule.condition.regexFilter || left-- > 0);
        }

        await browser.declarativeNetRequest.updateDynamicRules({
            removeRuleIds: old.map(rule => rule.id),
            addRules: rules
        });
        await browser.storage.local.set({networkRules: `${signature}:${rules.length}`});
    }).catch(handleError);

    return networkRulesQueue;
}
