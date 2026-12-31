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
* The entry "Copy link address" in the menu of the browser copies the clean address.
*
* The browser reads the address of the link right after the event "contextmenu". It is replaced for
* that moment only, so the page never works with a changed link. The clean address comes from the
* service worker and has to be there by then. Therefore it is asked for as soon as the mouse rests
* on a link, or the link is pressed or focused.
*/
(() => {
    const HOVER_TIME = 60;
    const FRESH_TIME = 5000;
    const MAX_ANSWERS = 200;
    // The shortest things that a rule can remove or open.
    const CAN_BE_CLEANED = /[?#=]|%3a|.\/https?:/i;

    const answers = new Map();
    let timer;

    function findLink(event) {
        return event.composedPath().find(node =>
            (node.localName === "a" || node.localName === "area") && typeof node.href === "string" && node.href !== "");
    }

    function ask(link) {
        const url = link.href;
        if (!/^https?:/.test(url) || !CAN_BE_CLEANED.test(url.slice(8))) return;

        const known = answers.get(url);
        if (known && Date.now() - known.time < FRESH_TIME) return;
        if (!chrome.runtime?.id) return stop(); // the add-on was updated or removed

        if (answers.size >= MAX_ANSWERS) answers.clear();
        // An older answer is used until the new one arrives.
        answers.set(url, {time: Date.now(), clean: known?.clean});
        chrome.runtime.sendMessage({function: "cleanCopiedURLs", params: [[url]]}).then(answer => {
            answers.set(url, {time: Date.now(), clean: answer?.response?.[0]});
        }, () => answers.delete(url));
    }

    function askLater(event) {
        clearTimeout(timer);
        const link = findLink(event);
        if (link) timer = setTimeout(ask, HOVER_TIME, link);
    }

    function askNow(event) {
        const link = findLink(event);
        if (!link) return;
        ask(link);
        // Some sites put their own address into the link when it is pressed.
        setTimeout(ask, 0, link);
    }

    function replaceForMenu(event) {
        const link = findLink(event);
        const clean = link && answers.get(link.href)?.clean;
        if (!clean || clean === link.href) return;

        const original = link.getAttribute("href");
        link.setAttribute("href", clean);
        setTimeout(() => {
            if (link.getAttribute("href") === clean) link.setAttribute("href", original);
        }, 0);
    }

    const listeners = [["pointerover", askLater, true], ["focusin", askLater, true], ["pointerdown", askNow, true],
        // Before and after the scripts of the page.
        ["contextmenu", replaceForMenu, true], ["contextmenu", replaceForMenu, false]];

    function stop() {
        for (const [name, listener, capture] of listeners) window.removeEventListener(name, listener, {capture});
    }

    for (const [name, listener, capture] of listeners) window.addEventListener(name, listener, {capture, passive: true});
})();
